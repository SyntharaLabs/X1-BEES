import {
  actionsFromMask,
  challengeSeed,
  createTranscriptRecorder,
  resumeTranscriptRecorder,
} from "../app/bee-x1x/verified-gameplay.mjs";
import { claimAmounts } from "../app/bee-x1x/instructions.mjs";

const missingAdapter = () => { throw new Error("Verified Preview adapter is not configured"); };
const defaultAdapter = Object.freeze({
  connect: missingAdapter,
  startAttempt: missingAdapter,
  retryAttempt: missingAdapter,
  payContinue: missingAdapter,
  submitTranscript: missingAdapter,
  readStatus: missingAdapter,
  claim: missingAdapter,
});

const setText = (document, id, text) => {
  const node = document?.getElementById?.(id);
  if (node) node.textContent = text;
};
const amountText = baseUnits => (baseUnits / 1_000_000_000n).toLocaleString("en-US");
export const verifiedRewardCopy = wave => {
  const number = Number(wave);
  const amounts = claimAmounts(number);
  return { wave: number, bee: amountText(amounts.bee), x1x: amountText(amounts.x1x) };
};
const showClaimEconomics = (document, wave) => {
  const copy = verifiedRewardCopy(wave);
  setText(document, "claim-title", `Wave ${copy.wave} Reward`);
  setText(document, "claim-detail", `Burn ${copy.bee} BEE → Mint ${copy.x1x} X1X`);
};
const showClaim = (document, visible) => {
  const card = document?.getElementById?.("claim-card");
  if (card) card.hidden = !visible;
};
const showVerification = (document, visible) => {
  const card = document?.getElementById?.("verified-status-card");
  if (card) card.hidden = !visible;
};
export function installVerifiedPreview(scope = globalThis, document = scope.document, suppliedAdapter) {
  if (document?.documentElement?.dataset?.hb2VerifiedPreview !== "v1") throw new Error("Verified controller may install only in Preview shell");
  const core = scope.HONEYB2;
  if (!core?.newState || !core?.simulate) throw new Error("HB2 core unavailable");
  const adapter = suppliedAdapter || scope.HB2_VERIFIED_ADAPTER || defaultAdapter;
  const originalNewState = core.newState.bind(core);
  const originalSimulate = core.simulate.bind(core);
  const schedule = typeof scope.setTimeout === "function" ? scope.setTimeout.bind(scope) : globalThis.setTimeout;
  const state = {
    connected: false,
    walletKind: null,
    attempt: null,
    recorder: null,
    transcript: null,
    verification: null,
    recoveryTranscript: null,
    recoveredAttempt: false,
    persistenceError: null,
    pollTimer: null,
    claimFinalized: false,
    recoveredClaim: null,
    reviewedPending: false,
    busy: false,
    terminalTask: null,
    terminalPending: false,
  };

  function status(text) {
    setText(document, "start-chain-status", text);
    setText(document, "claim-status", text);
    setText(document, "verified-level-status", text);
  }
  function fail(error) {
    const message = error?.message || String(error);
    status(message);
    return { status: "error", error: message };
  }
  function applyRecoveredClaimProgression() {
    if (!state.recoveredClaim || !state.attempt) return;
    const expectedNext = BigInt(state.attempt.authorization.expectedWave) + 1n;
    if (BigInt(state.recoveredClaim.nextWave) !== expectedNext) throw new Error("Recovered Claim progression mismatch");
    state.claimFinalized = true;
  }
  const playerText = value => value?.toBase58?.() ?? String(value ?? "");
  function clearWalletBoundState() {
    if (state.pollTimer !== null && typeof scope.clearTimeout === "function") scope.clearTimeout(state.pollTimer);
    state.attempt = null;
    state.recorder = null;
    state.transcript = null;
    state.verification = null;
    state.recoveryTranscript = null;
    state.recoveredAttempt = false;
    state.persistenceError = null;
    state.pollTimer = null;
    state.claimFinalized = false;
    state.recoveredClaim = null;
    state.reviewedPending = false;
    state.terminalTask = null;
    state.terminalPending = false;
    showClaim(document, false);
    showVerification(document, false);
  }
  function applyReconciliation(result) {
    if (result?.status === "reviewed" && result.clearable === true) { state.reviewedPending = true; return; }
    if (!result || result.status !== "finalized") return;
    if (result.action === "start" && result.attempt) {
      state.attempt = result.attempt;
      state.recoveredAttempt = true;
      showClaimEconomics(document, state.attempt.wave ?? state.attempt.authorization.expectedWave);
      applyRecoveredClaimProgression();
    }
    if (result.action === "claim") {
      state.recoveredClaim = result;
      applyRecoveredClaimProgression();
    }
  }
  async function clearReviewedPending() {
    if (!state.connected || !state.reviewedPending) return fail(new Error("No unsigned reviewed transaction to clear"));
    if (typeof adapter.clearReviewedPending !== "function") return fail(new Error("Reviewed transaction recovery is unavailable"));
    try {
      await adapter.clearReviewedPending({ identity: state.identity });
      state.reviewedPending = false;
      status("Unsigned reviewed transaction cleared. A fresh wallet action may now be requested explicitly.");
      return { status: "cleared" };
    } catch (error) { return fail(error); }
  }
  async function connect(walletKind) {
    if (state.busy) return;
    state.busy = true;
    try {
      const identity = await adapter.connect(walletKind);
      if (!identity?.player) throw new Error("Wallet identity unavailable");
      if (state.identity?.player && playerText(state.identity.player) !== playerText(identity.player)) clearWalletBoundState();
      state.connected = true;
      state.walletKind = walletKind;
      state.identity = identity;
      let reconciliation = null;
      if (typeof adapter.reconcilePending === "function") {
        reconciliation = await adapter.reconcilePending({ identity });
        applyReconciliation(reconciliation);
      }
      // Ordinary Connect/Start is deliberately wallet-history agnostic. Pending
      // transaction reconciliation above remains fail-closed, but saved gameplay
      // is not resumed merely because the same wallet connected again.
      if (!state.attempt && reconciliation?.attempt) {
        state.attempt = reconciliation.attempt;
        state.recoveredAttempt = true;
      }
      applyRecoveredClaimProgression();
      if (identity.tokenInert) {
        setText(document, "wallet-state", `${walletKind === "backpack" ? "Backpack" : "X1"} token-inert identity ready · no wallet connected`);
        if (!state.recoveryTranscript) status("Token-inert identity ready. Starting QA creates no signature or transaction.");
      } else {
        setText(document, "wallet-state", `${walletKind === "backpack" ? "Backpack" : "X1 Wallet"} connected`);
        if (!state.recoveryTranscript) status("Ready. Start Wave 1 when you are ready to play.");
      }
      return identity;
    } catch (error) { return fail(error); }
    finally { state.busy = false; }
  }
  async function arm(response, wave) {
    const authorization = response?.authorization;
    if (!authorization || Number(authorization.expectedWave) !== wave) throw new Error("Verifier attempt wave mismatch");
    if (!response.startSlot && response.startSlot !== 0n) throw new Error("Finalized attempt start slot required");
    state.attempt = { ...response, wave };
    state.recorder = null;
    state.transcript = null;
    state.verification = null;
    state.terminalTask = null;
    state.claimFinalized = false;
    showClaimEconomics(document, wave);
    showClaim(document, false);
    showVerification(document, false);
    const recoveredPlay = document?.getElementById?.("btn-claim-play");
    if (recoveredPlay) recoveredPlay.hidden = true;
    status("Fresh challenge armed. Play the wave; every fixed tick will be replayed independently.");
  }
  async function requestAttempt(mode, wave, launch) {
    if (state.busy) return;
    state.busy = true;
    try {
      if (!state.connected) throw new Error("Connect X1 Wallet or Backpack first");
      if ((mode === "start" || mode === "fresh") && state.reviewedPending) {
        if (typeof adapter.clearReviewedPending !== "function") throw new Error("Reviewed transaction recovery is unavailable");
        await adapter.clearReviewedPending({ identity: state.identity });
        state.reviewedPending = false;
      }
      if ((mode === "continue" || mode === "retry") && state.terminalTask) await state.terminalTask;
      if ((mode === "continue" || mode === "retry") && state.verification?.status !== "failed") throw new Error("Authoritative failed replay required before retry");
      let response;
      if (mode === "continue") {
        if (wave < 2) throw new Error("Paid Continue is never used for Wave 1");
        const payment = await adapter.payContinue({ wave, priorAttempt: state.attempt, identity: state.identity });
        if (payment?.phase !== "confirmed" || typeof payment.settlementSignature !== "string") throw new Error("Paid Continue did not finalize");
        response = await adapter.retryAttempt({ wave, priorAttempt: state.attempt, identity: state.identity, paidContinue: true, continueSignature: payment.settlementSignature });
      } else if (mode === "retry" && state.attempt) {
        response = await adapter.retryAttempt({ wave, priorAttempt: state.attempt, identity: state.identity, paidContinue: false });
      } else {
        response = await adapter.startAttempt({
          wave,
          identity: state.identity,
          mode: mode === "fresh" ? "start" : mode,
          ...((mode === "start" || mode === "fresh") ? { recoverVerified: false } : {}),
        });
      }
      if (response?.recoveredVerified && response.verification?.status === "verified") {
        throw new Error("Fresh Wave 1 preparation returned historical reward state");
      }
      await arm(response, wave);
      launch(wave);
    } catch (error) { fail(error); }
    finally { state.busy = false; }
  }

  core.newState = function verifiedNewState(_ignoredSeed, wave) {
    if (!state.attempt) throw new Error("Fresh verifier challenge required before gameplay");
    if (Number(state.attempt.authorization.expectedWave) !== Number(wave)) throw new Error("Armed challenge does not match wave");
    const authorization = state.attempt.authorization;
    const seed = challengeSeed(authorization.challenge);
    const gameState = originalNewState(seed, Number(wave));
    if (state.recoveryTranscript) {
      const recovered = state.recoveryTranscript;
      for (const segment of recovered.segments) {
        for (let tick = 0; tick < segment.ticks; tick++) originalSimulate(gameState, 1 / 120, actionsFromMask(segment.mask));
      }
      state.recorder = resumeTranscriptRecorder(recovered);
      state.recoveryTranscript = null;
      status(`Wave ${wave} restored at fixed tick ${state.recorder.tickCount}.`);
    } else {
      state.recorder = createTranscriptRecorder({
        wave: Number(wave),
        challenge: authorization.challenge,
        attemptNonce: authorization.attemptNonce,
        buildHash: authorization.buildHash,
        rulesetHash: authorization.rulesetHash,
      });
    }
    return gameState;
  };
  core.simulate = function verifiedSimulate(gameState, dt, actions) {
    if (!state.recorder) throw new Error("Verified transcript recorder not armed");
    state.recorder.record(actions || {});
    const result = originalSimulate(gameState, dt, actions);
    const interval = Number(adapter.progressIntervalTicks || 120);
    if (typeof adapter.saveProgress === "function" && state.recorder.tickCount % interval === 0) {
      Promise.resolve(adapter.saveProgress({
        attempt: state.attempt,
        transcript: state.recorder.snapshot(),
        identity: state.identity,
      })).catch(error => {
        state.persistenceError = error?.message || String(error);
        status("Progress checkpoint failed; gameplay remains unclaimable until recovery storage is healthy.");
      });
    }
    return result;
  };

  function scheduleStatusPoll() {
    if (state.pollTimer !== null) return;
    const delay = Math.max(1, Number(adapter.statusPollMs || 1000));
    state.pollTimer = schedule(() => {
      state.pollTimer = null;
      checkStatus();
    }, delay);
  }

  async function submitTerminal(wave) {
    if (!state.recorder || !state.attempt) throw new Error("No active verified attempt");
    showVerification(document, true);
    if (!state.transcript) {
      if (typeof adapter.saveProgress === "function") {
        try {
          await adapter.saveProgress({
            attempt: state.attempt,
            transcript: state.recorder.snapshot(),
            identity: state.identity,
            terminal: true,
          });
          state.persistenceError = null;
        } catch (error) {
          state.persistenceError = error?.message || String(error);
          console.error("[HB2 verified] terminal progress checkpoint failed", error);
          return fail(new Error("Progress storage unavailable"));
        }
      }
      state.transcript = state.recorder.finish();
    }
    try {
      const result = await adapter.submitTranscript({
        attempt: state.attempt,
        transcript: state.transcript,
        wave,
        identity: state.identity,
      });
      state.verification = result;
      if (result.status === "verified") {
        showClaim(document, true);
        status("Gameplay independently verified. Claim receives separate wallet review.");
      } else if (result.status === "verified-token-inert") {
        showClaim(document, false);
        status("Gameplay independently verified in token-inert QA. No BEE was burned, no X1X was minted, and Claim remains disabled.");
      } else if (result.status === "waiting-physical-minimum") {
        showClaim(document, false);
        if (result.eligibleSlot !== undefined) status(`Gameplay verified. Waiting for physical boundary at slot ${result.eligibleSlot}.`);
        else status("Gameplay verified. Waiting for the preliminary token-inert QA time boundary.");
        scheduleStatusPoll();
      } else if (result.status === "verifier-unavailable") {
        showClaim(document, false);
        status("Verifier unavailable. Transcript preserved; status recovery performs no wallet action.");
        scheduleStatusPoll();
      } else {
        showClaim(document, false);
        status("Attempt failed verification. No BEE was burned and no X1X was minted.");
      }
      return result;
    } catch (error) { return fail(error); }
  }

  async function checkStatus() {
    if (!state.attempt) return fail(new Error("No verified attempt"));
    try {
      const result = await adapter.readStatus({ attempt: state.attempt, identity: state.identity });
      state.verification = result;
      if (result.status === "verified") {
        showClaim(document, true);
        status("Gameplay independently verified. Claim receives separate wallet review.");
      } else if (result.status === "verified-token-inert") {
        showClaim(document, false);
        status("Gameplay independently verified in token-inert QA. No BEE was burned, no X1X was minted, and Claim remains disabled.");
      } else if (result.status === "waiting-physical-minimum") {
        showClaim(document, false);
        if (result.eligibleSlot !== undefined) status(`Gameplay verified. Waiting for physical boundary at slot ${result.eligibleSlot}.`);
        else status("Gameplay verified. Waiting for the preliminary token-inert QA time boundary.");
        scheduleStatusPoll();
      } else if (result.status === "verifier-unavailable") {
        showClaim(document, false);
        status("Verifier unavailable. Transcript preserved; status recovery performs no wallet action.");
        scheduleStatusPoll();
      }
      return result;
    } catch (error) { return fail(error); }
  }

  async function claim() {
    if (state.verification?.status !== "verified") return fail(new Error("Verified voucher not ready"));
    if (state.claimFinalized) return state.verification;
    try {
      const result = await adapter.claim({ verification: state.verification, attempt: state.attempt, identity: state.identity });
      if (result?.status !== "finalized") throw new Error("Claim is not finalized");
      state.claimFinalized = true;
      status("Verified Claim finalized. Select Next Wave when ready.");
      return result;
    } catch (error) { return fail(error); }
  }

  const reconcileLifecycle = async () => {
    if (!state.connected || state.busy || typeof adapter.reconcilePending !== "function") return null;
    try { const result = await adapter.reconcilePending({ identity: state.identity }); applyReconciliation(result); return result; } catch (error) { return fail(error); }
  };
  if (typeof scope.addEventListener === "function") for (const event of ["visibilitychange", "pageshow", "focus"]) scope.addEventListener(event, reconcileLifecycle);

  const publicState = () => ({
    connected: state.connected,
    walletKind: state.walletKind,
    attempt: state.attempt ? { wave: Number(state.attempt.wave ?? state.attempt.authorization?.expectedWave), started: state.attempt.startSlot !== undefined } : null,
    verification: state.verification ? {
      status: state.verification.status,
      ...(typeof state.verification.reason === "string" ? { reason: state.verification.reason } : {}),
      ...(state.verification.eligibleSlot !== undefined ? { eligibleSlot: String(state.verification.eligibleSlot) } : {}),
    } : null,
    persistenceError: state.persistenceError,
    claimFinalized: state.claimFinalized,
    busy: state.busy,
    terminalPending: state.terminalPending,
  });
  const facade = {
    connect,
    requestStart: launch => requestAttempt("start", 1, launch),

    requestRestart: launch => requestAttempt(state.attempt ? "retry" : "restart", 1, launch),
    requestContinue: (wave, launch) => requestAttempt("continue", Number(wave), launch),
    requestNextWave: launch => {
      if (!state.claimFinalized) return fail(new Error("Finalize the verified Claim before advancing"));
      const currentWave = Number(state.attempt.wave ?? state.attempt.authorization?.expectedWave);
      const next = currentWave + 1;
      if (next > 100) return fail(new Error("Wave 100 closes the run"));
      return requestAttempt("next", next, launch);
    },
    completeWave: wave => submitTerminal(Number(wave)),
    armDeath: wave => {
      const number = Number(wave);
      if (!state.terminalTask) {
        state.terminalPending = true;
        state.terminalTask = Promise.resolve(submitTerminal(number)).catch(error => fail(error)).finally(() => { state.terminalPending = false; });
      }
      return number === 1
        ? { label: "Restart", detail: "Wave 1 Restart is free after failed replay verification." }
        : { label: "Continue · 0.05 XNT", detail: `Continue resumes Wave ${number} after exact finalized payment verification.` };
    },
    checkStatus,
    claim,
    clearReviewedPending,
    state: publicState,
  };
  scope.HB2Settlement = facade;
  scope.HB2VerifiedPreview = facade;

  document?.getElementById?.("btn-wallet")?.addEventListener("click", () => connect("x1"));
  document?.getElementById?.("btn-backpack")?.addEventListener("click", () => connect("backpack"));
  document?.getElementById?.("btn-claim")?.addEventListener("click", claim);
  if (adapter === defaultAdapter) status("Verified Preview is fail-closed: verifier adapter not configured.");
  return facade;
}
