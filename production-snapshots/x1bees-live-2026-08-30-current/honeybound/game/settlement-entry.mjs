import { createBrowserGateway } from "../app/bee-x1x/browser-gateway.mjs";
import { claimAmounts } from "../app/bee-x1x/instructions.mjs";
import { createBeeX1xController } from "../app/bee-x1x/reward-machine.mjs";
import { CONTINUE, continuePolicy, createContinueController } from "../app/bee-x1x/continue.mjs";
import { waitForWalletProvider } from "../app/bee-x1x/wallet-provider.mjs";
import { Buffer } from "buffer";

globalThis.Buffer ??= Buffer;

const X1BENCH = "https://x1bench.vercel.app/#";
const text = error => error instanceof Error ? error.message : String(error || "Unknown error");
const amountText = baseUnits => (baseUnits / 1_000_000_000n).toLocaleString("en-US");

export function claimCopy(wave) {
  const amounts = claimAmounts(wave);
  return { wave, bee: amountText(amounts.bee), x1x: amountText(amounts.x1x) };
}

export function x1BenchUrl(signature) {
  return typeof signature === "string" && signature.length ? `${X1BENCH}${encodeURIComponent(signature)}` : null;
}

export function deathAction(wave) {
  const policy = continuePolicy(wave);
  return policy.kind === "free"
    ? { kind: "restart", label: "Restart Game at Wave 1 — Free", detail: "Return to Wave 1. Wallet review is required, but no 0.05 XNT Continue is charged." }
    : { kind: "paid", label: `Continue Wave ${wave} — 0.05 XNT`, detail: "Buy AGI with 0.05 XNT and burn it atomically" };
}

export function paidContinuePreview(wave) {
  const policy = continuePolicy(wave);
  if (policy.kind !== "paid") throw new Error("Wave 1 retry is free");
  return `Continue Wave ${wave}: 0.05 XNT on X1 Mainnet → XDEX pool ${CONTINUE.pool} via program ${CONTINUE.xdexProgram}; buy AGI and burn the guaranteed output atomically.`;
}

export function transitionWaitingLabel(kind, wave = 1) {
  const labels = {
    start: `AUTHORIZING WAVE ${wave}…`,
    restart: "RESTARTING AT WAVE 1…",
    claim: "PROCESSING REWARD…",
    next: "STARTING NEXT WAVE…",
    continue: `PROCESSING WAVE ${wave} CONTINUE…`,
  };
  return labels[kind] || "PLEASE WAIT…";
}

export function startAction(state) {
  if (!state || state.phase === "disconnected") return "connect";
  if (state.phase === "connected" || state.phase === "terminal") return "start";
  if (state.phase === "resume-ready") return "restart";
  if (state.phase === "start-verified") return "mark-started";
  if (state.phase === "restart-verified") return "mark-restarted";
  if (state.phase === "verified") return "restart-after-claim";
  if (state.phase === "running" && state.authorizedWave !== 1) return "restart";
  return "wait";
}

export function installHB2Settlement(scope = globalThis, doc = scope.document, dependencies = {}) {
  if (!doc) return null;
  const waitForProvider = dependencies.waitForProvider || waitForWalletProvider;
  const createGateway = dependencies.createGateway || createBrowserGateway;
  const createRewardController = dependencies.createRewardController || createBeeX1xController;
  const createContinue = dependencies.createContinueController || createContinueController;
  const el = id => doc.getElementById(id);
  const ui = {
    wallet: el("btn-wallet"), backpack: el("btn-backpack"), walletState: el("wallet-state"), start: el("btn-start"),
    startStatus: el("start-chain-status"), claimCard: el("claim-card"), claimTitle: el("claim-title"),
    claimDetail: el("claim-detail"), claimStatus: el("claim-status"), claim: el("btn-claim"),
    receipt: el("claim-receipt"), levelAction: el("btn-level-restart"),
    newRunStart: el("btn-new-run-start"), newRunOver: el("btn-new-run-over"), newRunPause: el("btn-new-run-pause"),
    deathContinue: el("btn-restart"), deathStatus: el("continue-status"),
  };
  let gateway = null;
  let rewardController = null;
  let continueController = null;
  let busy = false;
  let pendingContinue = null;
  let rewardReconcileTimer = null;
  let continueReconcileTimer = null;
  let launchReconcileTimer = null;
  let mintSoundArmed = false;
  let playedMintSignature = null;
  let walletKind = null;
  let connected = false;
  let awaitingLaunch = false;
  let awaitingContinue = false;
  let continueDetached = false;
  let activeTransition = null;
  let pendingLaunch = null;
  const defaultStartLabel = ui.start?.textContent || "Start Wave 1";
  let startActionLabel = defaultStartLabel;

  function scheduleRewardReconcile(state) {
    if (rewardReconcileTimer) { scope.clearTimeout(rewardReconcileTimer); rewardReconcileTimer = null; }
    if (state?.transaction !== "claim" || !state.canReconcile || !rewardController) return;
    rewardReconcileTimer = scope.setTimeout(() => { reconcileClaim(); }, 600);
  }

  function scheduleContinueReconcile(state) {
    if (continueReconcileTimer) { scope.clearTimeout(continueReconcileTimer); continueReconcileTimer = null; }
    if (!state?.canReconcile || !continueController) return;
    continueReconcileTimer = scope.setTimeout(async () => {
      try {
        const next = await continueController.reconcile();
        if (!continueDetached) {
          if (next.phase === "confirmed") { clearTransition(); setStatus("Continue finalized and verified on X1 Mainnet.", "success"); }
          else {
            if (!next.canReconcile) clearTransition();
            setStatus(next.error || "Checking the existing Continue transaction. Do not approve another.", "pending");
          }
        }
        scheduleContinueReconcile(next);
      } catch (error) {
        setStatus(text(error), "error");
        scheduleContinueReconcile(continueController.state());
      }
    }, 1200);
  }

  const setStatus = (message, kind = "") => {
    if (ui.startStatus) { ui.startStatus.textContent = message || ""; ui.startStatus.dataset.kind = kind; }
    if (ui.deathStatus) { ui.deathStatus.textContent = message || ""; ui.deathStatus.dataset.kind = kind; }
  };
  const setClaimStatus = (message, kind = "") => {
    if (ui.claimStatus) { ui.claimStatus.textContent = message || ""; ui.claimStatus.dataset.kind = kind; }
  };
  const transitionTargets = kind => {
    if (kind === "start") return [ui.start];
    if (kind === "restart") return [ui.newRunStart, ui.newRunOver, ui.newRunPause];
    if (kind === "claim") return [ui.claim];
    if (kind === "next") return [ui.levelAction];
    if (kind === "continue") return [ui.deathContinue];
    return [];
  };
  const updateTransitionUi = () => {
    const all = [ui.start, ui.claim, ui.levelAction, ui.deathContinue, ui.newRunStart, ui.newRunOver, ui.newRunPause];
    for (const button of all) button?.setAttribute?.("aria-busy", "false");
    if (!activeTransition) {
      if (ui.claim) ui.claim.textContent = "Claim Reward";
      if (ui.levelAction && !ui.levelAction.hidden) ui.levelAction.textContent = "Next Wave";
      return;
    }
    const label = transitionWaitingLabel(activeTransition.kind, activeTransition.wave);
    for (const button of transitionTargets(activeTransition.kind)) {
      if (!button) continue;
      button.textContent = label;
      button.disabled = true;
      button.setAttribute?.("aria-busy", "true");
    }
  };
  const setTransition = (kind, wave = 1) => { activeTransition = { kind, wave }; setBusy(busy); };
  const clearTransition = () => { activeTransition = null; setBusy(busy); };
  const setBusy = value => {
    busy = Boolean(value);
    for (const button of [ui.wallet, ui.backpack, ui.claim, ui.newRunStart, ui.newRunOver, ui.newRunPause, ui.deathContinue]) if (button) button.disabled = busy;
    for (const button of [ui.wallet, ui.backpack]) if (button && connected) button.disabled = true;
    if (ui.levelAction) ui.levelAction.disabled = busy || awaitingContinue;
    if (ui.start) {
      ui.start.disabled = busy || awaitingLaunch || awaitingContinue;
      if (!activeTransition) ui.start.textContent = awaitingLaunch ? "CHECKING X1 MAINNET…" : startActionLabel;
    }
    updateTransitionUi();
  };
  const setAwaitingLaunch = value => {
    awaitingLaunch = Boolean(value);
    setBusy(busy);
  };
  const setAwaitingContinue = value => {
    awaitingContinue = Boolean(value);
    setBusy(busy);
  };
  const detachContinueLaunch = () => {
    continueDetached = true;
    pendingContinue = null;
    setAwaitingContinue(false);
  };
  const resetContinueAfterRestart = () => {
    detachContinueLaunch();
    if (!continueController) return;
    const state = continueController.state?.() || {};
    try { continueController.resetAfterRestart?.(); }
    catch (error) {
      const unresolved = Boolean(state.canReconcile) || ["wallet-pending", "signed", "submitted", "submission-unknown", "duplicate-settlement", "verification-error"].includes(state.phase);
      if (!unresolved) throw error;
      scheduleContinueReconcile(state);
    }
  };
  const shorten = address => address && address.length > 12 ? `${address.slice(0, 5)}…${address.slice(-5)}` : address;

  const renderReward = state => {
    if (!state) return;
    if (activeTransition?.kind === "claim" && !state.canReconcile && ["verified", "terminal"].includes(state.phase)) activeTransition = null;
    connected = Boolean(state.player);
    const walletName = walletKind === "backpack" ? "Backpack" : "X1 Wallet";
    if (ui.wallet) ui.wallet.textContent = state.player && walletKind === "x1" ? shorten(state.player) : "Connect X1 Wallet";
    if (ui.backpack) ui.backpack.textContent = state.player && walletKind === "backpack" ? shorten(state.player) : "Connect Backpack";
    for (const button of [ui.wallet, ui.backpack]) if (button) button.disabled = busy || connected;
    if (ui.walletState) ui.walletState.textContent = state.player ? `${walletName} connected to X1 Mainnet` : "Wallet not connected";
    const wave = state.wave || state.authorizedWave || 1;
    startActionLabel = "Start Wave 1";
    if (ui.start && !awaitingLaunch) ui.start.textContent = startActionLabel;
    if (ui.newRunStart) ui.newRunStart.hidden = true;
    const copy = claimCopy(Math.max(1, Math.min(100, wave)));
    if (ui.claimTitle) ui.claimTitle.textContent = `Wave ${copy.wave} Reward`;
    if (ui.claimDetail) ui.claimDetail.textContent = `Burn ${copy.bee} BEE → Mint ${copy.x1x} X1X`;
    const claimVisible = ["claim-ready", "claim-submitted", "claim-confirmed", "submission-unknown", "chain-error", "expired", "verified", "terminal"].includes(state.phase);
    if (ui.claimCard) ui.claimCard.hidden = !claimVisible;
    if (ui.claim) {
      if (activeTransition?.kind !== "claim") ui.claim.textContent = "Claim Reward";
      ui.claim.hidden = state.phase !== "claim-ready" && !(activeTransition?.kind === "claim" && state.canReconcile);
    }
    if (ui.receipt) {
      const signature = state.lastSignature || (state.phase === "terminal" ? state.lastSignature : null);
      const href = x1BenchUrl(signature);
      ui.receipt.hidden = !href;
      if (href) ui.receipt.href = href;
    }
    if (state.phase === "claim-ready") setClaimStatus("Ready for wallet review. Nothing happens until you press Claim.");
    else if (state.phase === "claim-submitted") setClaimStatus("Claim submitted. Waiting for finalized X1 evidence…", "pending");
    else if (state.phase === "claim-confirmed") setClaimStatus("Claim confirmed. Waiting for finalization…", "pending");
    else if (state.phase === "verified" || state.phase === "terminal") setClaimStatus(`Success: ${copy.bee} BEE burned and ${copy.x1x} X1X minted.`, "success");
    else if (state.error) setClaimStatus(state.error, "error");
    const finalizedMintSignature = ["verified", "terminal"].includes(state.phase) ? state.lastSignature : null;
    if (mintSoundArmed && finalizedMintSignature && finalizedMintSignature !== playedMintSignature) {
      scope.HONEYB_AUDIO?.playMintSuccess?.();
      playedMintSignature = finalizedMintSignature;
      mintSoundArmed = false;
    }
    if (ui.levelAction && state.phase === "verified" && state.authorizedWave) {
      ui.levelAction.textContent = "Next Wave";
      ui.levelAction.hidden = false;
    }
    scheduleRewardReconcile(state);
    updateTransitionUi();
  };

  const clearSavedBrowserState = () => {
    const keys = [
      "honeybound-bee-x1x-pending", "honeybound-bee-x1x-receipt", "honeybound:continue:v1",
      "honeyb2.best", "honeyb2.muted", "honeyb2.runs",
    ];
    for (const key of keys) { try { scope.localStorage?.removeItem?.(key); } catch {} }
  };

  const connect = async (requestedKind = "x1") => {
    if (busy) return null;
    if (connected) return rewardController?.state() || null;
    clearSavedBrowserState();
    const requestedName = requestedKind === "backpack" ? "Backpack" : "X1 Wallet";
    setBusy(true);
    setStatus(`Looking for ${requestedName}…`, "pending");
    try {
      const provider = await waitForProvider(scope, { kind: requestedKind, attempts: 20, delay: 200 });
      if (!provider) throw new Error(`${requestedName} was not found. Open this dapp inside ${requestedName} or install its desktop extension.`);
      gateway = createGateway(provider);
      rewardController = createRewardController({ gateway, storage: null, reconciliation: { attempts: 1 } });
      const state = await rewardController.connect();
      walletKind = requestedKind;
      continueController = createContinue({
        gateway, storage: null, player: state.player,
        onContinued: wave => {
          const callback = pendingContinue;
          if (!continueDetached) {
            setAwaitingContinue(false);
            clearTransition();
          }
          pendingContinue = null;
          if (callback) callback(wave);
        },
      });
      renderReward(state);
      setStatus("Connected. Start Wave 1 to begin a fresh session.", "success");
      return state;
    } catch (error) {
      gateway = null;
      rewardController = null;
      continueController = null;
      walletKind = null;
      connected = false;
      setStatus(text(error), "error");
      throw error;
    } finally { setBusy(false); }
  };

  const finishVerifiedLaunch = state => {
    if (!state || !rewardController) return false;
    if (state.phase === "start-verified") state = rewardController.markRunStarted();
    else if (state.phase === "restart-verified") state = rewardController.markRunRestarted();
    else return false;
    resetContinueAfterRestart();
    clearTransition();
    renderReward(state);
    setStatus("Wave 1 authorized on X1 Mainnet. Take flight!", "success");
    const launch = pendingLaunch;
    pendingLaunch = null;
    setAwaitingLaunch(false);
    launch?.();
    return true;
  };

  const scheduleLaunchReconcile = (delay = 1_200) => {
    if (!awaitingLaunch || !rewardController || launchReconcileTimer) return;
    launchReconcileTimer = scope.setTimeout(async () => {
      launchReconcileTimer = null;
      try {
        const state = await rewardController.reconcile();
        renderReward(state);
        if (finishVerifiedLaunch(state)) return;
        if (state?.canReconcile) {
          setStatus("Start submitted. Checking finalized X1 Mainnet state automatically…", "pending");
          scheduleLaunchReconcile();
          return;
        }
        pendingLaunch = null;
        setAwaitingLaunch(false);
        clearTransition();
        setStatus(state?.error || "Start did not finalize. No second transaction was sent.", "error");
      } catch (error) {
        const state = rewardController.state();
        renderReward(state);
        if (state?.canReconcile || state?.signature) {
          setStatus("Start submitted. X1 status is temporarily unavailable; checking automatically…", "pending");
          scheduleLaunchReconcile();
          return;
        }
        pendingLaunch = null;
        setAwaitingLaunch(false);
        clearTransition();
        setStatus(text(error), "error");
      }
    }, delay);
  };

  const resumeLaunchReconcile = () => {
    if (awaitingLaunch && !launchReconcileTimer) scheduleLaunchReconcile(0);
  };
  scope.addEventListener?.("pageshow", resumeLaunchReconcile);
  scope.addEventListener?.("focus", resumeLaunchReconcile);
  doc.addEventListener?.("visibilitychange", () => {
    if (doc.visibilityState === "visible") resumeLaunchReconcile();
  });

  const requestPaidWaveContinue = async (wave, onVerified) => {
    let completed = false;
    pendingContinue = settledWave => {
      if (completed || settledWave !== wave) return;
      completed = true;
      setAwaitingContinue(false);
      onVerified?.(wave);
    };
    let state = continueController.state();
    if (state.phase === "confirmed" && state.wave === wave) {
      pendingContinue(wave);
      return true;
    }
    if (state.canReconcile) {
      setAwaitingContinue(true);
      setStatus(`${paidContinuePreview(wave)} Existing payment found; checking it without requesting another approval.`, "pending");
      scheduleContinueReconcile(state);
      return false;
    }
    if (state.phase !== "ready" || state.armedWave !== wave) state = continueController.arm(wave);
    setAwaitingContinue(true);
    setStatus(paidContinuePreview(wave), "pending");
    try {
      state = await continueController.purchase(wave);
    } catch (error) {
      state = continueController.state();
      setAwaitingContinue(Boolean(state.canReconcile));
      throw error;
    }
    scheduleContinueReconcile(state);
    if (state.phase !== "confirmed")
      setStatus(state.error || `${paidContinuePreview(wave)} Submitted; checking X1 Mainnet. Do not approve another transaction.`, "pending");
    if (state.phase !== "confirmed" && !state.canReconcile) setAwaitingContinue(false);
    return state.phase === "confirmed";
  };

  const requestStart = async startGame => {
    if (busy || awaitingLaunch) return false;
    if (!rewardController) { setStatus("Connect X1 Wallet or Backpack first.", "error"); return false; }
    setBusy(true);
    try {
      let state = rewardController.state();
      let action = startAction(state);
      if (action === "connect") { setStatus("Connect X1 Wallet or Backpack first.", "error"); return false; }
      const launchKind = action === "restart" || action === "restart-after-claim" ? "restart" : "start";
      if (launchKind === "restart") detachContinueLaunch();
      setTransition(launchKind, action === "resume" ? (state.authorizedWave || 1) : 1);
      if (action === "wait" && state.canReconcile) {
        pendingLaunch = startGame;
        setAwaitingLaunch(true);
        setStatus("Existing Start is unresolved. Checking X1 Mainnet automatically…", "pending");
        scheduleLaunchReconcile(0);
        return false;
      }
      if (action === "start") {
        setStatus("Review Start Session in your wallet. No BEE is burned by Start.", "pending");
        state = await rewardController.startRun();
        renderReward(state);
        if (state.phase !== "start-verified") {
          if (state.canReconcile) {
            pendingLaunch = startGame;
            setAwaitingLaunch(true);
            setStatus("Start submitted. Checking finalized X1 Mainnet state automatically…", "pending");
            scheduleLaunchReconcile();
          } else { clearTransition(); setStatus(state.error || "Start was not submitted. You can try again.", "error"); }
          return false;
        }
        action = "mark-started";
      } else if (action === "restart-after-claim") {
        rewardController.continueAfterVerifiedClaim();
        action = "restart";
      }
      if (action === "restart") {
        setStatus("Review Restart Session in your wallet to return this HB2 build to Wave 1.", "pending");
        state = await rewardController.restartRun();
        renderReward(state);
        if (state.phase !== "restart-verified") {
          if (state.canReconcile) {
            pendingLaunch = startGame;
            setAwaitingLaunch(true);
            setStatus("Restart submitted. Checking finalized X1 Mainnet state automatically…", "pending");
            scheduleLaunchReconcile();
          } else { clearTransition(); setStatus(state.error || "Restart was not submitted. You can try again.", "error"); }
          return false;
        }
        action = "mark-restarted";
      }
      const resumedExistingWave = action === "resume";
      if (action === "resume") state = rewardController.resumeRun();
      else if (action === "mark-started") state = rewardController.markRunStarted();
      else if (action === "mark-restarted") state = rewardController.markRunRestarted();
      else if (action === "wait") { setStatus("Existing transaction is unresolved. Check its status before starting.", "pending"); return false; }
      if (!resumedExistingWave) resetContinueAfterRestart();
      clearTransition();
      renderReward(state);
      setStatus(`Wave ${state.authorizedWave || 1} authorized on X1 Mainnet. Take flight!`, "success");
      startGame?.(state.authorizedWave || 1);
      return true;
    } catch (error) {
      setStatus(text(error), "error");
      const state = rewardController.state();
      if (!state?.canReconcile && !state?.signature) clearTransition();
      renderReward(state);
      return false;
    } finally { setBusy(false); }
  };

  const requestRestart = async startGame => {
    if (busy || awaitingLaunch) return false;
    if (!rewardController) { setStatus("Connect X1 Wallet or Backpack first.", "error"); return false; }
    setBusy(true);
    try {
      let state = rewardController.state();
      if (!state.player) { setStatus("Connect X1 Wallet or Backpack first.", "error"); return false; }
      detachContinueLaunch();
      setTransition("restart", 1);
      if (state.transaction === "restart" && state.canReconcile) {
        pendingLaunch = startGame;
        setAwaitingLaunch(true);
        setStatus("Existing Restart is unresolved. Checking X1 Mainnet automatically…", "pending");
        scheduleLaunchReconcile(0);
        return false;
      }
      setStatus("Review Restart Session in your wallet to return to Wave 1. This is not a paid Continue.", "pending");
      state = await rewardController.restartRun();
      renderReward(state);
      if (state.phase !== "restart-verified") {
        if (state.canReconcile) {
          pendingLaunch = startGame;
          setAwaitingLaunch(true);
          setStatus("Restart submitted. Checking finalized X1 Mainnet state automatically…", "pending");
          scheduleLaunchReconcile();
        } else { clearTransition(); setStatus(state.error || "Restart was not submitted. You can try again.", "error"); }
        return false;
      }
      state = rewardController.markRunRestarted();
      resetContinueAfterRestart();
      clearTransition();
      renderReward(state);
      setStatus("Wave 1 authorized on X1 Mainnet. Take flight!", "success");
      startGame?.(1);
      return true;
    } catch (error) {
      setStatus(text(error), "error");
      const state = rewardController.state();
      if (!state?.canReconcile && !state?.signature) clearTransition();
      renderReward(state);
      return false;
    } finally { setBusy(false); }
  };

  const completeWave = async wave => {
    if (!rewardController) { setClaimStatus("Connect the wallet used to authorize this run.", "error"); return null; }
    try {
      const state = await rewardController.completeWaveAuthoritatively(wave);
      renderReward(state);
      return state;
    } catch (error) {
      setClaimStatus(text(error), "error");
      return null;
    }
  };

  const requestNextWave = async startGame => {
    if (!rewardController || busy) return false;
    setBusy(true);
    try {
      const before = rewardController.state();
      if (before.phase !== "verified" || !before.authorizedWave)
        throw new Error("A finalized Claim is required before entering the next wave.");
      const nextWave = before.authorizedWave;
      setTransition("next", nextWave);
      const progressed = rewardController.continueAfterVerifiedClaim();
      clearTransition();
      renderReward(progressed);
      if (ui.levelAction) ui.levelAction.textContent = "Next Wave";
      setStatus(`Claim verified. Wave ${nextWave} authorized—next wave is free.`, "success");
      startGame?.(nextWave);
      return true;
    } catch (error) {
      setStatus(text(error), "error");
      return false;
    } finally { setBusy(false); }
  };

  const claim = async () => {
    if (!rewardController || busy) return null;
    const before = rewardController.state();
    mintSoundArmed = before.phase === "claim-ready";
    setTransition("claim", before.wave || before.authorizedWave || 1);
    setBusy(true);
    try {
      setClaimStatus("Preparing and simulating the exact BEE burn → X1X mint transaction…", "pending");
      const state = await rewardController.claim();
      renderReward(state);
      if (!state.canReconcile) clearTransition();
      return state;
    } catch (error) {
      const failure = text(error);
      const state = rewardController.state();
      if (!state?.canReconcile && !state?.signature) clearTransition();
      renderReward(state);
      // renderReward restores claim-ready presentation; write the actionable
      // pre-sign failure last so Backpack cannot silently reset the button.
      setClaimStatus(failure, "error");
      return null;
    } finally { setBusy(false); }
  };

  const reconcileClaim = async () => {
    if (!rewardController || busy) return null;
    const before = rewardController.state();
    setTransition("claim", before.wave || before.authorizedWave || 1);
    setBusy(true);
    try {
      const state = await rewardController.reconcile();
      renderReward(state);
      if (!state.canReconcile) clearTransition();
      return state;
    }
    catch (error) {
      setClaimStatus(text(error), "error");
      const state = rewardController.state();
      if (!state?.canReconcile && !state?.signature) clearTransition();
      return null;
    }
    finally { setBusy(false); }
  };

  const armDeath = wave => {
    rewardController?.failedWave();
    const policy = deathAction(wave);
    if (policy.kind === "paid") continueController?.arm(wave);
    return policy;
  };

  const requestContinue = async (wave, restartGame) => {
    if (wave === 1) {
      setStatus("Wave 1 uses Restart Session approval, not Continue.", "error");
      return false;
    }
    if (!continueController || busy) return false;
    pendingContinue = restartGame;
    continueDetached = false;
    setTransition("continue", wave);
    setAwaitingContinue(true);
    setBusy(true);
    try {
      const policy = deathAction(wave);
      const existing = continueController.state();
      if (policy.kind === "paid" && existing.canReconcile) {
        setStatus("Payment already submitted. Checking X1 Mainnet now—do not approve another transaction.", "pending");
        scheduleContinueReconcile(existing);
        return false;
      }
      setStatus(policy.kind === "free" ? "Wave 1 retry is free. No wallet transaction." : "Preparing Wave " + wave + " Continue. Wallet review will open after XDEX checks finish.", "pending");
      const state = await continueController.purchase(wave);
      scheduleContinueReconcile(state);
      if (state.phase === "confirmed") { clearTransition(); setAwaitingContinue(false); setStatus(policy.kind === "free" ? "Free Wave 1 retry ready." : "Continue finalized and verified on X1 Mainnet.", "success"); }
      else {
        if (!state.canReconcile) { clearTransition(); setAwaitingContinue(false); }
        setStatus(state.error || "Continue submitted. Check status before approving anything else.", "pending");
      }
      return state.phase === "confirmed";
    } catch (error) {
      setStatus(text(error), "error");
      const state = continueController.state();
      if (!state?.canReconcile) { clearTransition(); setAwaitingContinue(false); }
      return false;
    } finally { setBusy(false); }
  };

  ui.wallet?.addEventListener("click", () => { connect("x1").catch(() => {}); });
  ui.backpack?.addEventListener("click", () => { connect("backpack").catch(() => {}); });
  ui.claim?.addEventListener("click", () => { claim(); });
  renderReward({ phase: "disconnected", player: null, authorizedWave: 1 });

  const api = { connect, requestStart, requestRestart, requestNextWave, completeWave, claim, reconcileClaim, armDeath, requestContinue,
    rewardState: () => rewardController?.state() || null,
    continueState: () => continueController?.state() || null };
  scope.HB2Settlement = api;
  return api;
}

if (typeof window !== "undefined" && window.document) {
  if (window.document.readyState === "loading") window.document.addEventListener("DOMContentLoaded", () => installHB2Settlement(window));
  else installHB2Settlement(window);
}
