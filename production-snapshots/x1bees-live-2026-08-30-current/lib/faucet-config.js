'use strict';

const bs58Module = require('bs58');
const bs58 = bs58Module.default || bs58Module;
const { Keypair, PublicKey } = require('@solana/web3.js');
const { FAUCET_AMOUNT_RAW } = require('./faucet-policy');

const BEE_MINT = '7qV75Nyk7JBvYpHLTeVHP4vxcoSGAbZfekYpPg2oY2Ua';
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const X1_RPC = 'https://rpc.mainnet.x1.xyz/';

function fail(code = 'invalid') {
  const error = new Error('Honey Drip unavailable');
  error.code = code;
  throw error;
}
function positiveInt(value, code) { const n = Number(value); if (!Number.isSafeInteger(n) || n <= 0) fail(code); return n; }
function parseUrl(value, code) { try { return new URL(value); } catch { fail(code); } }
function parsePublicKey(value) { try { return new PublicKey(value); } catch { fail('signer_public_key'); } }
function parseSignerSecret(value) {
  try {
    const decoded = bs58.decode(value || '');
    if (decoded.length !== 64) fail('signer_secret');
    const signer = Keypair.fromSecretKey(Uint8Array.from(decoded));
    decoded.fill(0);
    return signer;
  } catch (error) {
    if (error?.message === 'Honey Drip unavailable') throw error;
    fail('signer_secret');
  }
}

function loadFaucetConfig(env = process.env) {
  try {
    if (env.HONEY_DRIP_ENABLED !== 'true') fail('enabled');
    const allowedOrigin = parseUrl(env.HONEY_DRIP_ALLOWED_ORIGIN, 'origin');
    if (allowedOrigin.protocol !== 'https:' || allowedOrigin.origin !== env.HONEY_DRIP_ALLOWED_ORIGIN || allowedOrigin.pathname !== '/') fail('origin');
    const db = parseUrl(env.HONEY_DRIP_DATABASE_URL, 'database');
    if (!/^postgres(ql)?:$/.test(db.protocol) || db.searchParams.get('sslmode') !== 'require') fail('database');
    if (!env.HONEY_DRIP_TURNSTILE_SECRET || env.HONEY_DRIP_TURNSTILE_SECRET.length < 8) fail('turnstile_secret');
    if (!env.HONEY_DRIP_TURNSTILE_SITE_KEY || env.HONEY_DRIP_TURNSTILE_SITE_KEY.length < 8) fail('turnstile_site_key');
    if (!env.HONEY_DRIP_IP_HASH_KEY || env.HONEY_DRIP_IP_HASH_KEY.length < 32) fail('ip_hash_key');
    const expected = parsePublicKey(env.HONEY_DRIP_SIGNER_PUBLIC_KEY);
    const signer = parseSignerSecret(env.HONEY_DRIP_SIGNER_SECRET);
    if (!signer.publicKey.equals(expected)) fail('signer_mismatch');
    return Object.freeze({
      allowedOrigin: allowedOrigin.origin,
      databaseUrl: env.HONEY_DRIP_DATABASE_URL,
      turnstileSecret: env.HONEY_DRIP_TURNSTILE_SECRET,
      turnstileSiteKey: env.HONEY_DRIP_TURNSTILE_SITE_KEY,
      ipHashKey: env.HONEY_DRIP_IP_HASH_KEY,
      globalDailyCap: positiveInt(env.HONEY_DRIP_GLOBAL_DAILY_CAP, 'global_daily_cap'),
      ipDailyCap: positiveInt(env.HONEY_DRIP_IP_DAILY_CAP, 'ip_daily_cap'),
      signer, signerPublicKey: expected,
      rpcUrl: X1_RPC, mint: new PublicKey(BEE_MINT), tokenProgram: new PublicKey(TOKEN_2022_PROGRAM),
      amountRaw: FAUCET_AMOUNT_RAW, decimals: 9,
    });
  } catch (error) {
    if (error?.message === 'Honey Drip unavailable') throw error;
    fail('invalid');
  }
}

module.exports = { BEE_MINT, TOKEN_2022_PROGRAM, X1_RPC, loadFaucetConfig };
