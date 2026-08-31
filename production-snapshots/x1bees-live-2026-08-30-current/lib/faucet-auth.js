'use strict';

const nacl = require('tweetnacl');
const bs58Module = require('bs58');
const bs58 = bs58Module.default || bs58Module;
const { PublicKey } = require('@solana/web3.js');
const { challengeMessage, parseWallet } = require('./faucet-policy');

const CHALLENGE_TTL_MS = 5 * 60 * 1000;

class AuthError extends Error {
  constructor(code) {
    super(code === 'invalid_signature' ? 'Invalid wallet signature' : 'Faucet authentication failed');
    this.code = code;
  }
}

function createChallengeService({ allowedOrigin, store, now = Date.now, nonce }) {
  if (!allowedOrigin || !store?.createChallenge || !nonce) throw new Error('Faucet unavailable');
  return {
    async issue({ method, origin, wallet }) {
      if (method !== 'POST') throw new AuthError('method_not_allowed');
      if (origin !== allowedOrigin) throw new AuthError('origin_denied');
      try { wallet = parseWallet(wallet); } catch { throw new AuthError('invalid_request'); }
      const issuedMs = Number(now());
      if (!Number.isFinite(issuedMs)) throw new Error('Faucet unavailable');
      const nonceValue = nonce();
      const issuedAt = new Date(issuedMs).toISOString();
      const expiresAt = new Date(issuedMs + CHALLENGE_TTL_MS).toISOString();
      const message = challengeMessage({ origin, wallet, nonce: nonceValue, issuedAt, expiresAt });
      return store.createChallenge({ nonce: nonceValue, wallet, origin, message, issuedAt, expiresAt, consumedAt: null });
    },
  };
}

function verifyWalletSignature({ wallet, message, signature }) {
  try {
    const publicKey = new PublicKey(parseWallet(wallet)).toBytes();
    if (typeof message !== 'string' || typeof signature !== 'string') throw new Error();
    const bytes = bs58.decode(signature);
    if (bytes.length !== nacl.sign.signatureLength || !nacl.sign.detached.verify(Buffer.from(message, 'utf8'), bytes, publicKey)) throw new Error();
    return true;
  } catch {
    throw new AuthError('invalid_signature');
  }
}

module.exports = { CHALLENGE_TTL_MS, AuthError, createChallengeService, verifyWalletSignature };
