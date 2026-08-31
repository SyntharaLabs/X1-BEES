'use strict';

const { PublicKey } = require('@solana/web3.js');

const FAUCET_AMOUNT_RAW = 100_000_000_000n;
const CLAIM_INTERVAL_MS = 24 * 60 * 60 * 1000;

function parseWallet(value) {
  if (typeof value !== 'string' || value.length < 32 || value.length > 44) {
    throw new Error('Invalid faucet wallet address');
  }
  try {
    const canonical = new PublicKey(value).toBase58();
    if (canonical !== value) throw new Error('non-canonical');
    return canonical;
  } catch {
    throw new Error('Invalid faucet wallet address');
  }
}

function claimEligibility(lastClaimAt, now = Date.now()) {
  if (lastClaimAt == null) return { eligible: true, nextEligibleAt: null, remainingMs: 0 };
  const prior = Number(lastClaimAt), current = Number(now);
  if (!Number.isFinite(prior) || !Number.isFinite(current)) throw new Error('Invalid faucet claim time');
  const nextEligibleAt = prior + CLAIM_INTERVAL_MS;
  const remainingMs = Math.max(0, nextEligibleAt - current);
  return { eligible: remainingMs === 0, nextEligibleAt, remainingMs };
}

function challengeMessage({ origin, wallet, nonce, issuedAt, expiresAt }) {
  wallet = parseWallet(wallet);
  if (typeof origin !== 'string' || !/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin)) throw new Error('Invalid faucet origin');
  if (typeof nonce !== 'string' || !/^[A-Za-z0-9_-]{6,128}$/.test(nonce)) throw new Error('Invalid faucet nonce');
  if (!Number.isFinite(Date.parse(issuedAt)) || !Number.isFinite(Date.parse(expiresAt))) throw new Error('Invalid faucet challenge time');
  return [
    'X1 BEES Honey Drip',
    'Authorize one faucet request. This is not a transaction.',
    `Wallet: ${wallet}`,
    'Network: X1 Mainnet',
    'Amount: 100 BEE',
    `Origin: ${origin}`,
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt}`,
    `Expires At: ${expiresAt}`,
  ].join('\n');
}

module.exports = {
  FAUCET_AMOUNT_RAW,
  CLAIM_INTERVAL_MS,
  parseWallet,
  claimEligibility,
  challengeMessage,
};
