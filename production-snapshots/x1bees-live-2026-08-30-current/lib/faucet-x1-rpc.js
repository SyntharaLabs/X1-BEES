'use strict';

const { Connection, PublicKey } = require('@solana/web3.js');

function keyAt(message, index) {
  const key = message?.accountKeys?.[index];
  if (typeof key === 'string') return key;
  if (typeof key?.toBase58 === 'function') return key.toBase58();
  return null;
}
function tokenRaw(entries, accountIndex, mint) {
  const entry = (entries || []).find(item => item?.accountIndex === accountIndex && item?.mint === mint);
  const raw = entry?.uiTokenAmount?.amount;
  if (raw == null) return 0n;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) throw new Error('Invalid token evidence');
  return BigInt(raw);
}

function createX1Rpc({ rpcUrl, fetchImpl = globalThis.fetch }) {
  if (typeof rpcUrl !== 'string' || !rpcUrl.startsWith('https://') || typeof fetchImpl !== 'function') {
    throw new Error('Faucet unavailable');
  }
  const connection = new Connection(rpcUrl, { commitment: 'finalized', confirmTransactionInitialTimeout: 15_000 });
  return {
    async validateMint({ address, tokenProgram, commitment }) {
      const info = await connection.getAccountInfo(new PublicKey(address), commitment);
      if (!info) return null;
      const data = Buffer.from(info.data);
      return {
        owner: info.owner.toBase58(),
        decimals: data.length >= 46 ? data[44] : -1,
        initialized: data.length >= 46 && data[45] === 1,
        tokenProgram,
      };
    },
    async validateSource({ address, tokenProgram, commitment }) {
      const info = await connection.getAccountInfo(new PublicKey(address), commitment);
      if (!info) return null;
      const data = Buffer.from(info.data);
      if (info.owner.toBase58() !== tokenProgram || data.length < 165) return null;
      return {
        mint: new PublicKey(data.subarray(0, 32)).toBase58(),
        owner: new PublicKey(data.subarray(32, 64)).toBase58(),
        amountRaw: data.readBigUInt64LE(64).toString(),
        state: data[108] === 1 ? 'initialized' : data[108] === 2 ? 'frozen' : 'uninitialized',
      };
    },
    latestBlockhash: commitment => connection.getLatestBlockhash(commitment),
    async simulateExact(bytes, config) {
      const payload = {
        jsonrpc: '2.0', id: 1, method: 'simulateTransaction',
        params: [Buffer.from(bytes).toString('base64'), { ...config, encoding: 'base64' }],
      };
      const response = await fetchImpl(rpcUrl, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error('X1 RPC unavailable');
      const result = await response.json();
      if (result?.error || !result?.result?.value) throw new Error('X1 RPC unavailable');
      return result.result.value;
    },
    broadcastExact: (bytes, options) => connection.sendRawTransaction(Buffer.from(bytes), options),
    async finalizedEvidence(signature, { recipientAta, mint, commitment }) {
      const statuses = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
      const status = statuses?.value?.[0];
      if (!status || status.confirmationStatus !== 'finalized') return { finalized: false };
      const landed = await connection.getTransaction(signature, {
        commitment, maxSupportedTransactionVersion: 0,
      });
      if (!landed) return { finalized: false };
      const index = landed.transaction.message.accountKeys.findIndex(key => key.toBase58() === recipientAta);
      if (index < 0) throw new Error('Recipient account missing from landed transaction');
      // Require that the selected index still resolves to the exact canonical account.
      if (keyAt(landed.transaction.message, index) !== recipientAta) throw new Error('Recipient account mismatch');
      return {
        finalized: true,
        err: landed.meta?.err ?? null,
        messageBytes: landed.transaction.message.serialize(),
        recipientPreRaw: tokenRaw(landed.meta?.preTokenBalances, index, mint),
        recipientPostRaw: tokenRaw(landed.meta?.postTokenBalances, index, mint),
      };
    },
  };
}

module.exports = { createX1Rpc, keyAt, tokenRaw };
