(() => {
  'use strict';

  const els = {
    connectX1: document.querySelector('#dripConnectX1'),
    connectBackpack: document.querySelector('#dripConnectBackpack'),
    wallet: document.querySelector('#dripWallet'),
    claim: document.querySelector('#dripClaim'),
    status: document.querySelector('#dripStatus'),
    turnstile: document.querySelector('#dripTurnstile'),
    receipt: document.querySelector('#dripReceipt'),
  };
  if (!els.claim) return;

  let config = null;
  let selectedWalletKind = null;
  let selectedProvider = null;
  let selectedWallet = null;
  let turnstileToken = null;
  let turnstileWidgetId = null;
  let busy = false;

  const short = value => value ? `${value.slice(0, 4)}…${value.slice(-4)}` : '';
  const setStatus = (message, kind = '') => {
    els.status.textContent = message;
    els.status.dataset.kind = kind;
  };
  const updateClaim = () => {
    els.claim.disabled = busy || !config?.enabled || !selectedWallet || !turnstileToken;
  };

  function providerFor(kind) {
    if (kind === 'x1') {
      const candidates = [window.x1Wallet, window.x1?.solana, window.x1]
        .filter(Boolean);
      return candidates.find(provider => provider.isX1Wallet || provider.isX1 || provider.name === 'X1 Wallet')
        || candidates[0] || null;
    }
    const candidates = [window.backpack?.solana, window.backpack, window.solana]
      .filter(Boolean);
    return candidates.find(provider => provider.isBackpack === true) || null;
  }

  function publicKeyText(value) {
    const key = value?.publicKey ?? value?.account?.publicKey ?? value;
    if (typeof key === 'string') return key;
    if (typeof key?.toBase58 === 'function') return key.toBase58();
    if (typeof key?.toString === 'function') {
      const text = key.toString();
      if (text && text !== '[object Object]') return text;
    }
    return null;
  }

  function signatureBytes(result) {
    const value = result?.signature ?? result;
    if (value instanceof Uint8Array) return value;
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (Array.isArray(value)) return Uint8Array.from(value);
    throw new Error('Wallet returned an unsupported message signature.');
  }

  function bytesBase58(bytes) {
    const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    const digits = [0];
    for (const byte of bytes) {
      let carry = byte;
      for (let index = 0; index < digits.length; index += 1) {
        carry += digits[index] << 8;
        digits[index] = carry % 58;
        carry = Math.floor(carry / 58);
      }
      while (carry) { digits.push(carry % 58); carry = Math.floor(carry / 58); }
    }
    let output = '';
    for (let index = 0; index < bytes.length - 1 && bytes[index] === 0; index += 1) output += '1';
    for (let index = digits.length - 1; index >= 0; index -= 1) output += alphabet[digits[index]];
    return output;
  }

  async function jsonRequest(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: { 'content-type': 'application/json', ...(options.headers || {}) },
      cache: 'no-store',
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(body.error || 'Honey Drip is temporarily unavailable.');
      error.code = body.error || body.code;
      error.nextEligibleAt = body.nextEligibleAt;
      throw error;
    }
    return body;
  }

  async function submitWithReconciliation(payload) {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try {
        return await jsonRequest('/api/faucet/claim', {
          method: 'POST', body: JSON.stringify(payload),
        });
      } catch (error) {
        const settlementPending = error.code === 'settlement_pending';
        const serviceUnavailable = error.code === 'service_unavailable';
        if (!settlementPending && !serviceUnavailable) throw error;
        setStatus(settlementPending
          ? 'Finalizing your 100 BEE delivery… Do not Claim again.'
          : 'Checking your 100 BEE delivery… Do not Claim again.', 'busy');
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
    throw new Error('Unable to confirm your 100 BEE delivery yet. Do not Claim again; check your wallet or receipt shortly.');
  }

  async function connect(kind) {
    const provider = providerFor(kind);
    if (!provider || typeof provider.connect !== 'function' || typeof provider.signMessage !== 'function') {
      throw new Error(`${kind === 'x1' ? 'X1 Wallet' : 'Backpack'} is not available in this browser.`);
    }
    busy = true; updateClaim();
    try {
      const result = await provider.connect();
      const wallet = publicKeyText(result) || publicKeyText(provider.publicKey);
      if (!wallet) throw new Error('The selected wallet did not return an account.');
      selectedWalletKind = kind;
      selectedProvider = provider;
      selectedWallet = wallet;
      els.connectX1.classList.toggle('selected', kind === 'x1');
      els.connectBackpack.classList.toggle('selected', kind === 'backpack');
      els.wallet.textContent = `${kind === 'x1' ? 'X1 Wallet' : 'Backpack'} · ${short(wallet)}`;
      setStatus(config?.enabled
        ? 'Complete the human check, then Claim 100 BEE.'
        : 'Wallet connected. Honey Drip is not stocked yet.', config?.enabled ? 'ready' : 'pending');
    } finally {
      busy = false; updateClaim();
    }
  }

  function loadTurnstile(siteKey) {
    if (!siteKey) return;
    const render = () => {
      if (!window.turnstile || turnstileWidgetId !== null) return;
      turnstileWidgetId = window.turnstile.render(els.turnstile, {
        sitekey: siteKey,
        action: 'honey-drip',
        theme: 'dark',
        callback(token) { turnstileToken = token; updateClaim(); },
        'expired-callback'() { turnstileToken = null; updateClaim(); },
        'error-callback'() { turnstileToken = null; setStatus('Human verification could not load.', 'error'); updateClaim(); },
      });
    };
    if (window.turnstile) return render();
    window.__x1BeesTurnstileReady = render;
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__x1BeesTurnstileReady';
    script.async = true; script.defer = true;
    document.head.append(script);
  }

  async function claim() {
    if (!config?.enabled || !selectedProvider || !selectedWallet || !turnstileToken || busy) return;
    busy = true; updateClaim(); els.receipt.hidden = true;
    try {
      setStatus('Preparing your one-time wallet message…', 'busy');
      const challenge = await jsonRequest('/api/faucet/challenge', {
        method: 'POST', body: JSON.stringify({ wallet: selectedWallet, turnstileToken }),
      });
      const bytes = new TextEncoder().encode(challenge.message);
      const signed = await selectedProvider.signMessage(bytes, 'utf8');
      const currentWallet = publicKeyText(selectedProvider.publicKey);
      if (currentWallet && currentWallet !== selectedWallet) {
        throw new Error('The selected wallet account changed. Reconnect and try again.');
      }
      setStatus('Sending 100 BEE from the Honey Drip…', 'busy');
      const result = await submitWithReconciliation({
        wallet: selectedWallet,
        nonce: challenge.nonce,
        signature: bytesBase58(signatureBytes(signed)),
      });
      if (!result.signature) throw new Error('Honey Drip did not return a transaction receipt.');
      setStatus('100 BEE delivered. You are ready for HoneyBound.', 'success');
      els.receipt.href = `https://x1bench.vercel.app/?network=mainnet#${encodeURIComponent(result.signature)}`;
      els.receipt.hidden = false;
      turnstileToken = null;
      if (window.turnstile && turnstileWidgetId !== null) window.turnstile.reset(turnstileWidgetId);
    } catch (error) {
      if (error.nextEligibleAt) {
        const when = new Date(error.nextEligibleAt).toLocaleString();
        setStatus(`Already claimed. This wallet can use Honey Drip again after ${when}.`, 'error');
      } else {
        const message = error?.code === 'service_unavailable'
          ? 'Honey Drip could not confirm the result yet. Check your wallet before trying again.'
          : (error?.message || 'Honey Drip is temporarily unavailable.');
        setStatus(message, 'error');
      }
      turnstileToken = null;
      if (window.turnstile && turnstileWidgetId !== null) window.turnstile.reset(turnstileWidgetId);
    } finally {
      busy = false; updateClaim();
    }
  }

  els.connectX1.addEventListener('click', () => connect('x1').catch(error => setStatus(error.message, 'error')));
  els.connectBackpack.addEventListener('click', () => connect('backpack').catch(error => setStatus(error.message, 'error')));
  els.claim.addEventListener('click', claim);

  jsonRequest('/api/faucet/config')
    .then(value => {
      config = value;
      if (!config.enabled) {
        setStatus(config.message || 'Honey Drip is being stocked. Check back soon.', 'pending');
        updateClaim(); return;
      }
      setStatus('Connect the wallet that should receive 100 BEE.', 'ready');
      loadTurnstile(config.turnstileSiteKey);
      updateClaim();
    })
    .catch(() => {
      config = { enabled: false };
      setStatus('Honey Drip is not active yet. No wallet action was requested.', 'pending');
      updateClaim();
    });
})();
