'use strict';

const net = require('node:net');
const { FaucetError } = require('./faucet-service');
const { AuthError } = require('./faucet-auth');

function unavailable() { throw new Error('Honey Drip unavailable'); }
function setSecurityHeaders(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
}
function exactBody(req, fields) {
  const contentType = String(req.headers?.['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') throw new FaucetError('invalid_request', 400);
  const declaredLength = Number(req.headers?.['content-length'] || 0);
  if (!Number.isFinite(declaredLength) || declaredLength < 0 || declaredLength > 4096) {
    throw new FaucetError('request_too_large', 413);
  }
  let body = req.body;
  const serialized = typeof body === 'string' ? body : JSON.stringify(body ?? null);
  if (Buffer.byteLength(serialized, 'utf8') > 4096) throw new FaucetError('request_too_large', 413);
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { throw new FaucetError('invalid_request', 400); }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new FaucetError('invalid_request', 400);
  const keys = Object.keys(body).sort();
  const expected = [...fields].sort();
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) {
    throw new FaucetError('invalid_request', 400);
  }
  return body;
}
function originOf(req) { return String(req.headers?.origin || ''); }
function requestIp(req) {
  const raw = String(req.headers?.['x-vercel-forwarded-for'] || '');
  const value = raw.trim();
  if (!value || value.length > 128 || value.includes(',')) throw new FaucetError('invalid_request', 400);
  const version = net.isIP(value);
  if (version === 4) return value;
  if (version === 6 && !value.includes('%')) {
    return new URL(`http://[${value}]/`).hostname.slice(1, -1);
  }
  throw new FaucetError('invalid_request', 400);
}
function publicFailure(error) {
  if (error instanceof FaucetError) {
    const body = { error: error.code };
    if (['wallet_not_eligible', 'ip_not_eligible'].includes(error.code)
      && error.details?.nextEligibleAt) {
      body.nextEligibleAt = error.details.nextEligibleAt;
    }
    return { status: error.status, body };
  }
  if (error instanceof AuthError) {
    const statuses = { method_not_allowed: 405, origin_denied: 403, invalid_request: 400 };
    return { status: statuses[error.code] || 401, body: { error: error.code } };
  }
  return { status: 503, body: { error: 'service_unavailable' } };
}
function permitOrigin(req, res, allowedOrigin) {
  const origin = originOf(req);
  if (origin !== allowedOrigin) throw new FaucetError('origin_denied', 403);
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Vary', 'Origin');
  return origin;
}

function createChallengeHandler({ allowedOrigin, challengeService, turnstile }) {
  if (!allowedOrigin || !challengeService?.issue || !turnstile?.verify) unavailable();
  return async function challengeHandler(req, res) {
    setSecurityHeaders(res);
    try {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        throw new FaucetError('method_not_allowed', 405);
      }
      const origin = permitOrigin(req, res, allowedOrigin);
      const body = exactBody(req, ['wallet', 'turnstileToken']);
      const ip = requestIp(req);
      let captchaOkay = false;
      try { captchaOkay = await turnstile.verify({ token: body.turnstileToken, ip }); }
      catch { throw new FaucetError('service_unavailable', 502); }
      if (!captchaOkay) throw new FaucetError('abuse_check_failed', 403);
      const challenge = await challengeService.issue({ method: req.method, origin, wallet: body.wallet });
      return res.status(200).json({
        nonce: challenge.nonce,
        message: challenge.message,
        expiresAt: challenge.expiresAt,
        wallet: challenge.wallet,
      });
    } catch (error) {
      const failure = publicFailure(error);
      return res.status(failure.status).json(failure.body);
    }
  };
}

function createClaimHandler({ allowedOrigin, faucetService }) {
  if (!allowedOrigin || !faucetService?.claim) unavailable();
  return async function claimHandler(req, res) {
    setSecurityHeaders(res);
    try {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        throw new FaucetError('method_not_allowed', 405);
      }
      const origin = permitOrigin(req, res, allowedOrigin);
      const body = exactBody(req, ['wallet', 'nonce', 'signature']);
      const result = await faucetService.claim({
        method: req.method,
        origin,
        wallet: body.wallet,
        nonce: body.nonce,
        signature: body.signature,
        ip: requestIp(req),
      });
      return res.status(200).json(result);
    } catch (error) {
      const failure = publicFailure(error);
      return res.status(failure.status).json(failure.body);
    }
  };
}

module.exports = {
  createChallengeHandler,
  createClaimHandler,
  exactBody,
  publicFailure,
  requestIp,
};
