'use strict';

const bs58Module = require('bs58');
const bs58 = bs58Module.default || bs58Module;
const { PublicKey, Transaction } = require('@solana/web3.js');
const {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} = require('@solana/spl-token');
const { FAUCET_AMOUNT_RAW } = require('./faucet-policy');

class TransferError extends Error {
  constructor(code, retryable = false) {
    super('Honey Drip transfer could not be verified');
    this.code = code;
    this.retryable = retryable;
  }
}
function equalBytes(a, b) { return Buffer.from(a).equals(Buffer.from(b)); }

function createTransferExecutor({
  rpc, signer, mint, tokenProgram, amountRaw, decimals,
  wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
  finalityAttempts = 20,
}) {
  if (!rpc?.validateMint || !rpc?.validateSource || !rpc?.latestBlockhash
    || !rpc?.simulateExact || !rpc?.broadcastExact || !rpc?.finalizedEvidence) {
    throw new Error('Faucet unavailable');
  }
  if (!signer?.publicKey || !signer?.secretKey || !(mint instanceof PublicKey)
    || !(tokenProgram instanceof PublicKey)) throw new Error('Faucet unavailable');
  if (amountRaw !== FAUCET_AMOUNT_RAW || decimals !== 9) throw new Error('Faucet unavailable');
  if (typeof wait !== 'function' || !Number.isSafeInteger(finalityAttempts)
    || finalityAttempts < 1 || finalityAttempts > 40) throw new Error('Faucet unavailable');
  const sourceAta = getAssociatedTokenAddressSync(
    mint, signer.publicKey, false, tokenProgram, ASSOCIATED_TOKEN_PROGRAM_ID);

  function validatePrepared(attempt) {
    if (!attempt?.signedBytesBase64 || !attempt?.messageBase64 || !attempt?.signature) {
      throw new TransferError('persisted_transfer_invalid');
    }
    const signedBytes = Buffer.from(attempt.signedBytesBase64, 'base64');
    const parsed = Transaction.from(signedBytes);
    const derived = bs58.encode(parsed.signature);
    if (derived !== attempt.signature
      || !equalBytes(parsed.serializeMessage(), Buffer.from(attempt.messageBase64, 'base64'))) {
      throw new TransferError('persisted_transfer_invalid');
    }
    return { signedBytes, parsed };
  }

  async function reconcile(attempt, signedBytes) {
    const transaction = Transaction.from(signedBytes);
    const evidence = await rpc.finalizedEvidence(attempt.signature, {
      recipientAta: attempt.recipientAta,
      mint: mint.toBase58(),
      tokenProgram: tokenProgram.toBase58(),
      commitment: 'finalized',
    });
    if (!evidence?.finalized) throw new TransferError('settlement_pending', true);
    if (evidence.err != null) throw new TransferError('transaction_failed');
    if (!equalBytes(evidence.messageBytes, transaction.serializeMessage())) {
      throw new TransferError('landed_message_mismatch');
    }
    const pre = BigInt(evidence.recipientPreRaw);
    const post = BigInt(evidence.recipientPostRaw);
    if (post - pre !== amountRaw) throw new TransferError('recipient_delta_mismatch');
    return Object.freeze({
      status: 'finalized',
      signature: attempt.signature,
      wallet: attempt.wallet,
      amountRaw: amountRaw.toString(),
      sourceAta: attempt.sourceAta,
      recipientAta: attempt.recipientAta,
    });
  }

  return {
    async prepare(attempt) {
      if (attempt?.signedBytesBase64) return { ...attempt };
      const wallet = new PublicKey(attempt.wallet);
      const recipientAta = getAssociatedTokenAddressSync(
        mint, wallet, false, tokenProgram, ASSOCIATED_TOKEN_PROGRAM_ID);
      const mintState = await rpc.validateMint({
        address: mint.toBase58(), tokenProgram: tokenProgram.toBase58(), commitment: 'finalized',
      });
      if (!mintState || mintState.owner !== tokenProgram.toBase58()
        || mintState.decimals !== decimals || mintState.initialized !== true) {
        throw new TransferError('invalid_mint');
      }
      const sourceState = await rpc.validateSource({
        address: sourceAta.toBase58(), tokenProgram: tokenProgram.toBase58(), commitment: 'finalized',
      });
      if (!sourceState || sourceState.mint !== mint.toBase58()
        || sourceState.owner !== signer.publicKey.toBase58()
        || sourceState.state !== 'initialized'
        || BigInt(sourceState.amountRaw) < amountRaw) throw new TransferError('invalid_source');
      const latest = await rpc.latestBlockhash('finalized');
      if (!latest?.blockhash || !Number.isSafeInteger(latest.lastValidBlockHeight)) {
        throw new TransferError('rpc_unavailable', true);
      }
      const transaction = new Transaction({
        feePayer: signer.publicKey,
        blockhash: latest.blockhash,
        lastValidBlockHeight: latest.lastValidBlockHeight,
      });
      transaction.add(
        createAssociatedTokenAccountIdempotentInstruction(
          signer.publicKey, recipientAta, wallet, mint, tokenProgram, ASSOCIATED_TOKEN_PROGRAM_ID),
        createTransferCheckedInstruction(
          sourceAta, mint, recipientAta, signer.publicKey, amountRaw, decimals, [], tokenProgram),
      );
      transaction.sign(signer);
      const signedBytes = transaction.serialize({ requireAllSignatures: true, verifySignatures: true });
      const simulation = await rpc.simulateExact(signedBytes, {
        sigVerify: true, replaceRecentBlockhash: false, commitment: 'finalized',
      });
      if (!simulation || simulation.err != null) throw new TransferError('simulation_failed');
      const prepared = {
        ...attempt,
        status: 'prepared',
        sourceAta: sourceAta.toBase58(),
        recipientAta: recipientAta.toBase58(),
        signedBytesBase64: Buffer.from(signedBytes).toString('base64'),
        messageBase64: transaction.serializeMessage().toString('base64'),
        signature: bs58.encode(transaction.signature),
        blockhash: latest.blockhash,
        lastValidBlockHeight: latest.lastValidBlockHeight,
      };
      validatePrepared(prepared);
      return prepared;
    },

    async reconcile(prepared) {
      const { signedBytes } = validatePrepared(prepared);
      return reconcile(prepared, signedBytes);
    },

    async submit(prepared, { onBroadcast } = {}) {
      const { signedBytes } = validatePrepared(prepared);
      if (onBroadcast != null && typeof onBroadcast !== 'function') {
        throw new TransferError('persisted_transfer_invalid');
      }
      const returned = await rpc.broadcastExact(signedBytes, { skipPreflight: false, maxRetries: 0 });
      if (returned !== prepared.signature) throw new TransferError('broadcast_signature_mismatch');
      if (onBroadcast) await onBroadcast(returned);
      for (let attempt = 0; attempt < finalityAttempts; attempt += 1) {
        try { return await reconcile(prepared, signedBytes); }
        catch (error) {
          if (!(error instanceof TransferError) || !error.retryable
            || attempt + 1 >= finalityAttempts) throw error;
          await wait(500);
        }
      }
      throw new TransferError('settlement_pending', true);
    },
  };
}

module.exports = { TransferError, createTransferExecutor };
