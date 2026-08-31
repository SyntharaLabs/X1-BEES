'use strict';

function createTurnstileVerifier({ secret, allowedHostname, fetchImpl = globalThis.fetch }) {
  if (typeof secret !== 'string' || secret.length < 8 || typeof allowedHostname !== 'string'
    || !allowedHostname || typeof fetchImpl !== 'function') throw new Error('Faucet unavailable');
  return {
    async verify({ token, ip }) {
      if (typeof token !== 'string' || token.length < 10 || token.length > 4096
        || typeof ip !== 'string' || !ip) return false;
      const body = new URLSearchParams({ secret, response: token, remoteip: ip });
      const response = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error('Turnstile unavailable');
      const result = await response.json();
      return result?.success === true
        && result.hostname === allowedHostname
        && result.action === 'honey-drip';
    },
  };
}

module.exports = { createTurnstileVerifier };
