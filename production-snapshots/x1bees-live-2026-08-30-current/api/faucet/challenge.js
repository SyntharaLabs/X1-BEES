'use strict';

const { getFaucetRuntime } = require('../../lib/faucet-runtime');

module.exports = async function challengeApi(req, res) {
  try {
    return await (await getFaucetRuntime()).challengeHandler(req, res);
  } catch (error) {
    console.error('[honey-drip-startup]', error?.code || 'runtime');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(503).json({ error: 'service_unavailable' });
  }
};
