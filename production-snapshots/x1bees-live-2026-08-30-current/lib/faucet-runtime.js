'use strict';

const crypto = require('node:crypto');
const { loadFaucetConfig } = require('./faucet-config');
const { createFaucetPool, PostgresFaucetStore } = require('./faucet-postgres-store');
const { createChallengeService } = require('./faucet-auth');
const { createFaucetService } = require('./faucet-service');
const { createTransferExecutor } = require('./faucet-transfer');
const { createTurnstileVerifier } = require('./faucet-turnstile');
const { createX1Rpc } = require('./faucet-x1-rpc');
const { createChallengeHandler, createClaimHandler } = require('./faucet-http');

let singleton;

async function createFaucetRuntime(env = process.env, dependencies = {}) {
  const config = loadFaucetConfig(env);
  const pool = dependencies.pool || createFaucetPool(config.databaseUrl);
  const store = dependencies.store || new PostgresFaucetStore(pool);
  if (typeof store.attestSchema !== 'function') throw new Error('Honey Drip unavailable');
  await store.attestSchema();
  const rpc = dependencies.rpc || createX1Rpc({ rpcUrl: config.rpcUrl });
  const transfer = dependencies.transfer || createTransferExecutor({
    rpc,
    signer: config.signer,
    mint: config.mint,
    tokenProgram: config.tokenProgram,
    amountRaw: config.amountRaw,
    decimals: config.decimals,
  });
  const hostname = new URL(config.allowedOrigin).hostname;
  const turnstile = dependencies.turnstile || createTurnstileVerifier({
    secret: config.turnstileSecret,
    allowedHostname: hostname,
  });
  const challengeService = createChallengeService({
    allowedOrigin: config.allowedOrigin,
    store,
    nonce: dependencies.nonce || (() => crypto.randomBytes(24).toString('base64url')),
  });
  const faucetService = createFaucetService({
    store,
    allowedOrigin: config.allowedOrigin,
    ipHashKey: config.ipHashKey,
    globalDailyCap: config.globalDailyCap,
    ipDailyCap: config.ipDailyCap,
    transfer,
  });
  return Object.freeze({
    config,
    challengeHandler: createChallengeHandler({ allowedOrigin: config.allowedOrigin, challengeService, turnstile }),
    claimHandler: createClaimHandler({ allowedOrigin: config.allowedOrigin, faucetService }),
  });
}

function getFaucetRuntime() {
  if (!singleton) singleton = createFaucetRuntime();
  return singleton;
}

module.exports = { createFaucetRuntime, getFaucetRuntime };
