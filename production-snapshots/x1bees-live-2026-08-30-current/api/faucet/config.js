'use strict';

const { getFaucetRuntime } = require('../../lib/faucet-runtime');

module.exports = async function configHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ enabled: false, error: 'method_not_allowed' });
  }
  try {
    const { config } = await getFaucetRuntime();
    return res.status(200).json({
      enabled: true,
      amountBee: 100,
      intervalHours: 24,
      turnstileSiteKey: config.turnstileSiteKey,
      faucetAuthority: config.signerPublicKey.toBase58(),
    });
  } catch {
    return res.status(200).json({
      enabled: false,
      message: 'Honey Drip is being stocked. Check back soon.',
    });
  }
};
