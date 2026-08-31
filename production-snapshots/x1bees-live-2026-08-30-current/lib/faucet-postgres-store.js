'use strict';

const { Pool } = require('pg');
const { isDeepStrictEqual } = require('node:util');

function unavailable() { throw new Error('Honey Drip unavailable'); }
function createFaucetPoolOptions(databaseUrl) {
  try {
    const parsed = new URL(databaseUrl);
    if (!/^postgres(ql)?:$/.test(parsed.protocol) || parsed.searchParams.get('sslmode') !== 'require') unavailable();
    parsed.search = '';
    return {
      connectionString: parsed.toString().replace(/\/$/, ''),
      ssl: { rejectUnauthorized: true },
      max: 5, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 5_000,
    };
  } catch (error) { if (error?.message === 'Honey Drip unavailable') throw error; unavailable(); }
}
function createFaucetPool(databaseUrl) { return new Pool(createFaucetPoolOptions(databaseUrl)); }

async function beginProtectedTransaction(client) {
  await client.query('BEGIN');
  await client.query(`SET LOCAL search_path = public, pg_catalog;
    SET LOCAL statement_timeout = '15s';
    SET LOCAL lock_timeout = '5s'`);
}

class PostgresFaucetStore {
  constructor(pool) { if (!pool?.connect) unavailable(); this.pool = pool; }

  async attestSchema() {
    const client = await this.pool.connect();
    try {
      const identity = await client.query(`SELECT version, migration
        FROM public.honey_drip_schema_version WHERE singleton = true`);
      if (identity.rows.length !== 1 || identity.rows[0].version !== 1
        || identity.rows[0].migration !== 'honey-drip-v1') unavailable();
      const constraints = await client.query(`SELECT conname
        FROM pg_catalog.pg_constraint
        WHERE conrelid = 'public.honey_drip_attempts'::regclass`);
      const actual = new Set(constraints.rows.map(row => row.conname));
      const required = [
        'honey_drip_attempts_nonce_key',
        'honey_drip_attempts_wallet_signature_key',
        'honey_drip_attempts_transfer_signature_key',
        'honey_drip_attempts_status_check',
        'honey_drip_attempts_signed_pair_check',
        'honey_drip_attempts_nonce_fkey',
      ];
      if (!required.every(name => actual.has(name))) unavailable();
      return true;
    } catch (error) {
      if (error?.message === 'Honey Drip unavailable') throw error;
      unavailable();
    } finally { client.release(); }
  }

  async createChallenge(challenge) {
    const client = await this.pool.connect();
    try {
      await beginProtectedTransaction(client);
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`nonce:${challenge.nonce}`]);
      await client.query(`INSERT INTO public.honey_drip_challenges (nonce, wallet, expires_at, payload)
        VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT (nonce) DO NOTHING`, [challenge.nonce, challenge.wallet, challenge.expiresAt, JSON.stringify(challenge)]);
      const found = await client.query('SELECT payload FROM public.honey_drip_challenges WHERE nonce=$1', [challenge.nonce]);
      if (found.rows.length !== 1 || !isDeepStrictEqual(found.rows[0].payload, challenge)) throw new Error('Challenge collision');
      await client.query('COMMIT');
      return found.rows[0].payload;
    } catch (error) { try { await client.query('ROLLBACK'); } catch {} throw error; } finally { client.release(); }
  }

  async withClaimLock(identity, fn) {
    const client = await this.pool.connect();
    try {
      await beginProtectedTransaction(client);
      const locks = [`wallet:${identity.wallet}`, `ip:${identity.ipHash}`, `global:${identity.utcDay}`].sort();
      for (const lock of locks) await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lock]);
      const tx = {
        getChallenge: async nonce => (await client.query('SELECT payload FROM public.honey_drip_challenges WHERE nonce=$1 FOR UPDATE', [nonce])).rows[0]?.payload,
        findAttemptByNonce: async nonce => (await client.query('SELECT payload FROM public.honey_drip_attempts WHERE nonce=$1 FOR UPDATE', [nonce])).rows[0]?.payload,
        listAttempts: async () => (await client.query('SELECT payload FROM public.honey_drip_attempts WHERE created_at >= now() - interval \'24 hours\' OR utc_day = (now() AT TIME ZONE \'UTC\')::date FOR UPDATE')).rows.map(x => x.payload),
        insertAttempt: async attempt => {
          await client.query(`INSERT INTO public.honey_drip_attempts
            (id, nonce, wallet, wallet_signature, ip_hash, created_at, utc_day, status, transfer_signature, signed_bytes, payload)
            VALUES ($1,$2,$3,$4,$5,to_timestamp($6/1000.0),$7,$8,$9,$10,$11::jsonb)`,
          [attempt.id, attempt.nonce, attempt.wallet, attempt.walletSignature, attempt.ipHash, attempt.createdAt, attempt.utcDay, attempt.status, attempt.signature || null, attempt.signedBytesBase64 ? Buffer.from(attempt.signedBytesBase64, 'base64') : null, JSON.stringify(attempt)]);
          return attempt;
        },
        updateAttempt: async attempt => {
          const result = await client.query(`UPDATE public.honey_drip_attempts SET status=$2, transfer_signature=$3,
            signed_bytes=$4, payload=$5::jsonb, updated_at=now() WHERE id=$1`,
          [attempt.id, attempt.status, attempt.signature || null, attempt.signedBytesBase64 ? Buffer.from(attempt.signedBytesBase64, 'base64') : null, JSON.stringify(attempt)]);
          if (result.rowCount === 0) throw new Error('Attempt missing');
          return attempt;
        },
        consumeChallenge: async (nonce, consumedAt) => {
          const result = await client.query('UPDATE public.honey_drip_challenges SET consumed_at=COALESCE(consumed_at,$2) WHERE nonce=$1', [nonce, consumedAt]);
          if (result.rowCount === 0) throw new Error('Challenge missing');
        },
      };
      const result = await fn(tx);
      await client.query('COMMIT');
      return result;
    } catch (error) { try { await client.query('ROLLBACK'); } catch {} throw error; } finally { client.release(); }
  }
}

module.exports = { PostgresFaucetStore, createFaucetPool, createFaucetPoolOptions };
