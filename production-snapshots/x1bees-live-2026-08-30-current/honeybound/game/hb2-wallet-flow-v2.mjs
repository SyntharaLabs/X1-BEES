const WALLET_KINDS = new Set(["x1", "backpack"]);

function requireFunction(value, name) {
  if (typeof value !== "function") throw new TypeError(`${name} is required`);
  return value;
}

function identityText(value) {
  if (typeof value === "string") return value;
  if (value && typeof value.toBase58 === "function") return value.toBase58();
  throw new Error("Start authorization contains an invalid wallet identity");
}

export function createHb2WalletFlow(options = {}) {
  const resolveProvider = requireFunction(options.resolveProvider, "resolveProvider");
  const wallet = options.wallet;
  const verifier = options.verifier;
  const currentFinalizedSlot = requireFunction(options.currentFinalizedSlot, "currentFinalizedSlot");
  const minimumMargin = BigInt(options.minimumAuthorizationMarginSlots ?? 20n);
  if (!wallet || !verifier) throw new TypeError("wallet and verifier are required");

  let session = null;
  let operation = null;
  const exclusive = work => {
    if (operation) return operation;
    operation = Promise.resolve().then(work).finally(() => { operation = null; });
    return operation;
  };
  const connected = () => {
    if (!session) throw new Error("Connect X1 Wallet or Backpack first");
    return session;
  };

  return Object.freeze({
    state() {
      return session ? Object.freeze({ connected: true, identity: session.identity, walletKind: session.kind }) : Object.freeze({ connected: false });
    },

    async connect(kind) {
      if (!WALLET_KINDS.has(kind)) throw new Error("Unsupported wallet kind");
      if (session) {
        if (session.kind !== kind) throw new Error("Wallet provider is pinned; disconnect before switching wallets");
        return session.identity;
      }
      const provider = await resolveProvider(kind);
      if (!provider) throw new Error(`${kind === "x1" ? "X1 Wallet" : "Backpack"} is unavailable`);
      const identity = await wallet.connect(provider, kind);
      if (!identity?.player || identity.walletKind !== kind) throw new Error("Wallet returned a conflicting identity");
      session = Object.freeze({ provider, kind, identity: Object.freeze({ ...identity }) });
      return session.identity;
    },

    disconnect() {
      session = null;
    },

    startWaveOne() {
      return exclusive(async () => {
        const active = connected();
        const intent = await verifier.createFreshStart({ identity: active.identity, wave: 1 });
        if (!intent?.authorization || !intent?.intentToken) throw new Error("Verifier did not issue a fresh inert Start intent");
        if (intent.recoveredActive === true || intent.recoveredVerified === true) throw new Error("Verifier returned a stale Start authorization");
        if (identityText(intent.authorization.player) !== active.identity.player) throw new Error("Start authorization belongs to another wallet");
        const prepared = await verifier.prepareStart({ identity: active.identity, authorization: intent.authorization, intentToken: intent.intentToken, replacement: intent.replacement });
        const currentSlot = BigInt(await currentFinalizedSlot());
        const expirySlot = BigInt(intent.authorization.expirySlot);
        if (expirySlot - currentSlot < minimumMargin) {
          await verifier.retireUnstarted({ identity: active.identity, authorization: intent.authorization, intentToken: intent.intentToken, reason: "insufficient-wallet-review-margin" });
          throw new Error("A fresh Start authorization is required before wallet review");
        }
        const settlement = await wallet.submitPrepared(active.provider, Object.freeze({ ...prepared, authorization: intent.authorization, authorizationSignature: intent.signature, replacement: intent.replacement }));
        if (settlement?.status !== "finalized" || typeof settlement.startSlot !== "bigint" || typeof settlement.signature !== "string") throw new Error("Start transaction did not finalize");
        const marked = await verifier.markStarted({ identity: active.identity, authorization: intent.authorization, signature: intent.signature, intentToken: intent.intentToken, settlement });
        if (marked?.status !== "started") throw new Error("Verifier did not accept finalized Start");
        return Object.freeze({ ...marked, signature: intent.signature, chainSignature: settlement.signature, startSlot: settlement.startSlot, authorization: intent.authorization });
      });
    },

    recoverStart(evidence) {
      return exclusive(async () => {
        const active = connected();
        if (!evidence || typeof evidence.signature !== "string") throw new Error("Finalized Start signature is required for recovery");
        const result = await verifier.recoverFinalizedStart({ identity: active.identity, signature: evidence.signature });
        if (result?.status !== "started") throw new Error("Start is not finalized");
        return Object.freeze({ ...result });
      });
    },
  });
}
