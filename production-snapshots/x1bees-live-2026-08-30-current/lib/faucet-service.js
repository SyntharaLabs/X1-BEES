'use strict';

const crypto = require('node:crypto');
const { CLAIM_INTERVAL_MS, parseWallet } = require('./faucet-policy');
const { verifyWalletSignature } = require('./faucet-auth');

class FaucetError extends Error {
  constructor(code, status = 422, details = {}) {
    super('Honey Drip request could not be completed');
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function keyedIpHash(ip, key) {
  if (typeof ip !== 'string' || !ip || ip.length > 128
    || typeof key !== 'string' || key.length < 32) throw new Error('Faucet unavailable');
  return crypto.createHmac('sha256', key).update(ip, 'utf8').digest('hex');
}
function utcDay(ms) { return new Date(ms).toISOString().slice(0, 10); }
function samePrepared(left, right) {
  return left?.id === right?.id && left?.wallet === right?.wallet
    && left?.nonce === right?.nonce && left?.signature === right?.signature
    && left?.signedBytesBase64 === right?.signedBytesBase64;
}

function createFaucetService({
  store, allowedOrigin, now = Date.now, ipHashKey,
  globalDailyCap, ipDailyCap, transfer,
}) {
  if (!store?.withClaimLock || !transfer?.prepare
    || !transfer?.submit || !allowedOrigin || !ipHashKey) throw new Error('Faucet unavailable');
  if (!Number.isSafeInteger(globalDailyCap) || globalDailyCap <= 0
    || !Number.isSafeInteger(ipDailyCap) || ipDailyCap <= 0) throw new Error('Faucet unavailable');

  return {
    async claim(request) {
      if (request?.method !== 'POST') throw new FaucetError('method_not_allowed', 405);
      if (request.origin !== allowedOrigin) throw new FaucetError('origin_denied', 403);
      let wallet;
      try { wallet = parseWallet(request.wallet); } catch { throw new FaucetError('invalid_request', 400); }
      if (typeof request.nonce !== 'string' || typeof request.signature !== 'string') {
        throw new FaucetError('invalid_request', 400);
      }

      const current = Number(now());
      if (!Number.isFinite(current)) throw new FaucetError('service_unavailable', 503);
      const ipHash = keyedIpHash(request.ip, ipHashKey);
      const day = utcDay(current);
      const identity = { wallet, ipHash, utcDay: day };

      const durable = await store.withClaimLock(identity, async tx => {
        const challenge = await tx.getChallenge(request.nonce);
        if (!challenge || challenge.wallet !== wallet || challenge.origin !== allowedOrigin) {
          throw new FaucetError('invalid_challenge', 401);
        }
        const existing = await tx.findAttemptByNonce(request.nonce);
        if (existing) {
          if (existing.wallet !== wallet || existing.walletSignature !== request.signature) {
            throw new FaucetError('replay_conflict', 409);
          }
          if (existing.result) return { result: existing.result };
          if (!existing.signedBytesBase64 || !existing.signature) {
            throw new FaucetError('service_unavailable', 503);
          }
          return { prepared: existing, reconcileOnly: existing.status === 'uncertain' };
        }
        if (Date.parse(challenge.expiresAt) < current) {
          throw new FaucetError('challenge_expired', 401);
        }
        try {
          verifyWalletSignature({ wallet, message: challenge.message, signature: request.signature });
        } catch {
          throw new FaucetError('invalid_signature', 401);
        }
        const attempts = await tx.listAttempts();
        const active = attempts.filter(item => item.status !== 'failed');
        const recent = active.find(item => item.wallet === wallet
          && current - item.createdAt < CLAIM_INTERVAL_MS);
        if (recent) {
          throw new FaucetError('wallet_not_eligible', 409, {
            nextEligibleAt: new Date(recent.createdAt + CLAIM_INTERVAL_MS).toISOString(),
          });
        }
        const recentIp = active.find(item => item.ipHash === ipHash
          && current - item.createdAt < CLAIM_INTERVAL_MS);
        if (recentIp) {
          throw new FaucetError('ip_not_eligible', 409, {
            nextEligibleAt: new Date(recentIp.createdAt + CLAIM_INTERVAL_MS).toISOString(),
          });
        }
        if (active.filter(item => item.utcDay === day).length >= globalDailyCap) {
          throw new FaucetError('global_cap_reached', 429);
        }
        if (active.filter(item => item.utcDay === day && item.ipHash === ipHash).length >= ipDailyCap) {
          throw new FaucetError('ip_cap_reached', 429);
        }
        const attempt = {
          id: crypto.createHash('sha256').update(`${wallet}\0${request.nonce}`).digest('hex'),
          nonce: request.nonce,
          wallet,
          walletSignature: request.signature,
          ipHash,
          createdAt: current,
          utcDay: day,
          status: 'authorized',
          result: null,
        };
        await tx.consumeChallenge(request.nonce, new Date(current).toISOString());
        await tx.insertAttempt(attempt);
        const prepared = await transfer.prepare(attempt);
        if (prepared.status !== 'prepared' || !prepared.signedBytesBase64 || !prepared.signature) {
          throw new FaucetError('service_unavailable', 503);
        }
        await tx.updateAttempt(prepared);
        return { prepared, reconcileOnly: false };
      });

      if (durable.result) return durable.result;
      const prepared = durable.prepared;
      // withClaimLock has committed before this call. Only persisted bytes may be broadcast.
      let result;
      try {
        if (durable.reconcileOnly) {
          if (typeof transfer.reconcile !== 'function') throw new FaucetError('service_unavailable', 503);
          result = await transfer.reconcile(prepared);
        } else {
          result = await transfer.submit(prepared, {
            onBroadcast: async () => store.withClaimLock(identity, async tx => {
              const existing = await tx.findAttemptByNonce(request.nonce);
              if (!samePrepared(existing, prepared)) throw new FaucetError('replay_conflict', 409);
              if (!existing.result) {
                existing.status = 'uncertain';
                await tx.updateAttempt(existing);
              }
            }),
          });
        }
      } catch (error) {
        if (error?.code === 'settlement_pending') throw new FaucetError('settlement_pending', 409);
        throw error;
      }
      await store.withClaimLock(identity, async tx => {
        const existing = await tx.findAttemptByNonce(request.nonce);
        if (!samePrepared(existing, prepared)) throw new FaucetError('replay_conflict', 409);
        existing.result = result;
        existing.status = result.status;
        await tx.updateAttempt(existing);
      });
      return result;
    },
  };
}

module.exports = { FaucetError, createFaucetService, keyedIpHash };
