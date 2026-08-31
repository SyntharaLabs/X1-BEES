import { encodeTranscript } from "../app/bee-x1x/verified-gameplay.mjs";
import { sha256Bytes } from "../app/bee-x1x/verified-sha256.mjs";

const STORAGE_KEY = "hb2:verified-preview:token-inert:v1";
const encoder = new TextEncoder();
const fixedHash = label => sha256Bytes(encoder.encode(label));
const DEFAULT_BUILD_HASH = fixedHash("HB2_VERIFIED_PREVIEW_TOKEN_INERT_BUILD_V1");
const DEFAULT_RULESET_HASH = fixedHash("HB2_VERIFIED_PREVIEW_RULESET_V1");
const loopback = hostname => hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]";
const approvedPublicQa = location => location?.protocol === "https:" && location.hostname === "hb2-desktop-preview.vercel.app";
const bytes = value => Uint8Array.from(value || []);
const bytesEqual = (a, b) => a.length === b.length && a.every((value, index) => value === b[index]);

const base64 = value => {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary);
};
const unbase64 = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));
const stringify = value => JSON.stringify(value, (_key, item) => {
  if (typeof item === "bigint") return { __hb2BigInt: item.toString() };
  if (item instanceof Uint8Array) return { __hb2Bytes: base64(item) };
  return item;
});
const parse = value => JSON.parse(value, (_key, item) => {
  if (item?.__hb2BigInt !== undefined) return BigInt(item.__hb2BigInt);
  if (item?.__hb2Bytes !== undefined) return unbase64(item.__hb2Bytes);
  return item;
});

export const qaTranscriptBytes = transcript => transcript instanceof Uint8Array
  ? Uint8Array.from(transcript)
  : encodeTranscript(transcript);

function workerReplay(transcript) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./verified-replay-worker.mjs", import.meta.url), { type: "module" });
    const timeout = setTimeout(() => { worker.terminate(); reject(new Error("Replay worker timed out")); }, 30_000);
    worker.onmessage = event => {
      clearTimeout(timeout);
      worker.terminate();
      if (event.data?.ok !== true) reject(new Error(event.data?.error || "Replay worker returned an invalid envelope"));
      else resolve(event.data.result);
    };
    worker.onerror = event => { clearTimeout(timeout); worker.terminate(); reject(new Error(event.message || "Replay worker failed")); };
    worker.postMessage({ transcript: qaTranscriptBytes(transcript) });
  });
}

export function createLoopbackQaAdapter(options = {}) {
  const location = options.location || globalThis.location;
  if (!location || (!loopback(location.hostname) && !approvedPublicQa(location))) throw new Error("Token-inert QA adapter requires loopback or the approved isolated HTTPS Preview");
  const storage = options.storage || globalThis.localStorage;
  if (!storage) throw new Error("Token-inert recovery storage unavailable");
  const now = options.now || (() => Date.now());
  const replay = options.replay || workerReplay;
  const random = options.randomBytes || (length => {
    const out = new Uint8Array(length);
    globalThis.crypto.getRandomValues(out);
    return out;
  });
  const minimumMs = options.minimumMs || Array(100).fill(34_230);
  if (!Array.isArray(minimumMs) || minimumMs.length !== 100 || minimumMs.some(value => !Number.isFinite(value) || value < 0)) throw new Error("100 QA physical minima required");
  const buildHash = bytes(options.buildHash || DEFAULT_BUILD_HASH);
  const rulesetHash = bytes(options.rulesetHash || DEFAULT_RULESET_HASH);
  let current = null;
  let identity = null;
  let nonce = 0n;

  const persist = () => {
    if (!current || !identity) return;
    storage.setItem(STORAGE_KEY, stringify({ ...current, identityPlayer: identity.player }));
  };
  const fresh = length => {
    const out = bytes(random(length));
    if (out.length !== length || !out.some(Boolean)) throw new Error("QA randomness unavailable");
    return out;
  };
  const requireCurrent = attempt => {
    if (!current) throw new Error("No active QA attempt");
    const a = current.attempt.authorization, b = attempt?.authorization;
    if (!b || a.expectedWave !== b.expectedWave || a.attemptNonce !== b.attemptNonce || !bytesEqual(a.challenge, b.challenge)) throw new Error("QA attempt binding mismatch");
  };
  const issue = wave => {
    if (!Number.isInteger(wave) || wave < 1 || wave > 100) throw new Error("Invalid QA wave");
    nonce++;
    const authorization = {
      expectedWave: BigInt(wave),
      attemptNonce: nonce,
      challenge: fresh(32),
      buildHash: Uint8Array.from(buildHash),
      rulesetHash: Uint8Array.from(rulesetHash),
      runId: current?.attempt?.authorization?.runId || fresh(32),
    };
    const attempt = { authorization, signature: null, startSlot: BigInt(Math.floor(now())), startedAtMs: now(), tokenInert: true };
    current = { attempt, transcript: null, verification: { status: "started-token-inert" } };
    persist();
    return attempt;
  };
  const mature = () => {
    if (current?.verification?.status !== "waiting-physical-minimum") return current?.verification;
    if (now() < current.verification.eligibleAtMs) return current.verification;
    current.verification = {
      status: "verified-token-inert",
      transcriptHash: current.verification.transcriptHash,
      snapshot: current.verification.snapshot,
      qaOnly: true,
    };
    persist();
    return current.verification;
  };

  return {
    progressIntervalTicks: 120,
    tokenInert: true,
    async connect(walletKind) {
      identity = { player: `LOCAL_QA_${walletKind === "backpack" ? "BACKPACK" : "X1"}`, walletKind, tokenInert: true };
      return identity;
    },
    async startAttempt({ wave }) {
      if (!identity) throw new Error("Connect token-inert QA identity first");
      return issue(wave);
    },
    async retryAttempt({ wave }) {
      if (!identity) throw new Error("Connect token-inert QA identity first");
      return issue(wave);
    },
    async saveProgress({ attempt, transcript, identity: suppliedIdentity }) {
      requireCurrent(attempt);
      if (!suppliedIdentity || suppliedIdentity.player !== identity.player) throw new Error("QA identity mismatch");
      current.transcript = qaTranscriptBytes(transcript);
      persist();
    },
    async recover({ identity: suppliedIdentity }) {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const recovered = parse(raw);
      if (recovered.identityPlayer !== suppliedIdentity.player) return null;
      current = { attempt: recovered.attempt, transcript: recovered.transcript, verification: recovered.verification };
      nonce = BigInt(current.attempt.authorization.attemptNonce);
      return { attempt: current.attempt, transcript: current.transcript, verification: current.verification, tokenInert: true };
    },
    async submitTranscript({ attempt, transcript, identity: suppliedIdentity }) {
      requireCurrent(attempt);
      if (!suppliedIdentity || suppliedIdentity.player !== identity.player) throw new Error("QA identity mismatch");
      const canonical = qaTranscriptBytes(transcript);
      if (current.transcript && !bytesEqual(current.transcript, canonical)) throw new Error("Different transcript submitted for QA attempt");
      current.transcript = canonical;
      const result = await replay(canonical);
      if (!result?.accepted) {
        current.verification = { status: "failed", reason: result?.reason || "gameplay-failure", qaOnly: true };
        persist();
        return current.verification;
      }
      const eligibleAtMs = current.attempt.startedAtMs + minimumMs[Number(current.attempt.authorization.expectedWave) - 1];
      current.verification = now() < eligibleAtMs
        ? { status: "waiting-physical-minimum", eligibleAtMs, transcriptHash: result.transcriptHash, snapshot: result.snapshot, qaOnly: true }
        : { status: "verified-token-inert", transcriptHash: result.transcriptHash, snapshot: result.snapshot, qaOnly: true };
      persist();
      return current.verification;
    },
    async readStatus({ attempt, identity: suppliedIdentity }) {
      requireCurrent(attempt);
      if (!suppliedIdentity || suppliedIdentity.player !== identity.player) throw new Error("QA identity mismatch");
      return mature();
    },
    async claim() { throw new Error("Claim is disabled in token-inert QA"); },
    async payContinue() { throw new Error("Paid Continue is disabled in token-inert QA"); },
  };
}
