import { ed25519 } from "@noble/curves/ed25519";
import { PublicKey } from "@solana/web3.js";
import { Buffer } from "buffer";
import { decodeTranscript, encodeTranscript } from "../app/bee-x1x/verified-gameplay.mjs";
import {
  ABANDON_DOMAIN,
  ATTEMPT_DOMAIN,
  PREPARATION_DOMAIN,
  VOUCHER_DOMAIN,
  serializeAttemptAuthorization,
  serializeVerifiedVoucher,
} from "../app/bee-x1x/verified-instructions.mjs";
import { BEE_MINT, PROGRAM_ID, STATE, X1X_MINT } from "../app/bee-x1x/instructions.mjs";
import { createBrowserGateway } from "../app/bee-x1x/browser-gateway.mjs";
import { createContinueController } from "../app/bee-x1x/continue.mjs";
import { selectWalletProvider } from "../app/bee-x1x/wallet-provider.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const STORAGE_KEY = "hb2:verified-production:attempt:v1";
const bytesEqual = (a, b) => Buffer.from(a).equals(Buffer.from(b));
const canonicalPlayer = value => new PublicKey(value).toBase58();
const hex32 = (value, label) => {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value) || /^0+$/.test(value)) throw new Error(`${label} must be canonical 32-byte hex`);
  return value;
};
const u64 = (value, label) => {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value)) throw new Error(`${label} must be canonical u64`);
  const out = BigInt(value);
  if (out > 0xffff_ffff_ffff_ffffn) throw new Error(`${label} must be canonical u64`);
  return out;
};
const canonicalBase64 = (value, length, label) => {
  if (typeof value !== "string" || value.length % 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw new Error(`${label} must be canonical base64`);
  const out = Buffer.from(value, "base64");
  if (out.length !== length || out.toString("base64") !== value) throw new Error(`${label} must be ${length} canonical bytes`);
  return Uint8Array.from(out);
};
const wireBytes = value => Buffer.from(value).toString("base64");
const runHex = value => Buffer.from(value).toString("hex");
const wireAuthorization = value => ({
  domain: wireBytes(value.domain), version: value.version, program: value.program.toBase58(), state: value.state.toBase58(),
  player: value.player.toBase58(), verifier: value.verifier.toBase58(), runId: wireBytes(value.runId), expectedWave: value.expectedWave.toString(),
  challenge: wireBytes(value.challenge), attemptNonce: value.attemptNonce.toString(), configVersion: value.configVersion.toString(),
  rulesetHash: wireBytes(value.rulesetHash), buildHash: wireBytes(value.buildHash), issuedSlot: value.issuedSlot.toString(), expirySlot: value.expirySlot.toString(),
});
const variableBase64 = (value, max, label) => {
  if (typeof value !== "string" || !value.length || value.length % 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw new Error(`${label} is malformed`);
  const out = Buffer.from(value, "base64"); if (!out.length || out.length > max) throw new Error(`${label} is malformed`); if (out.toString("base64") !== value) throw new Error(`${label} is noncanonical`); return Uint8Array.from(out);
};
const authMessage = (player, nonce, binding) => encoder.encode(`HB2-WALLET-AUTH-V1\n${player}\n${nonce}\n${binding.runId}\n${binding.wave}\n${binding.attemptNonce}`);
const signAuthMessage = (provider, message) => provider.isX1Wallet === true
  ? provider.signMessage(decoder.decode(message), "utf8")
  : provider.signMessage(message);

function requireConfig(config, location) {
  if (!config || !Object.isFrozen(config)) throw new Error("Verified production config must be immutable");
  if (config.appOrigin !== location?.origin) throw new Error("Verified production config must be bound to the same-origin application");
  let endpoint;
  try { endpoint = new URL(config.verifierOrigin); } catch { throw new Error("Pinned verifier origin is invalid"); }
  if (endpoint.protocol !== "https:") throw new Error("Pinned verifier origin must use HTTPS");
  if (endpoint.origin !== config.verifierOrigin || endpoint.username || endpoint.password || endpoint.pathname !== "/" || endpoint.search || endpoint.hash)
    throw new Error("Pinned verifier origin must be an exact HTTPS origin");
  let verifierPublicKey;
  try { verifierPublicKey = new PublicKey(config.verifierPublicKey); } catch { throw new Error("Pinned verifier public key is invalid"); }
  if (verifierPublicKey.toBase58() !== config.verifierPublicKey) throw new Error("Pinned verifier public key is noncanonical");
  return { origin: endpoint.origin, verifierPublicKey };
}

function decodeAuthorization(value) {
  if (!value || Object.getPrototypeOf(value) !== Object.prototype || Object.keys(value).length !== 15) throw new Error("Authorization envelope is malformed");
  return {
    domain: canonicalBase64(value.domain, 8, "authorization domain"),
    version: value.version,
    program: new PublicKey(value.program), state: new PublicKey(value.state), player: new PublicKey(value.player), verifier: new PublicKey(value.verifier),
    runId: canonicalBase64(value.runId, 32, "authorization runId"), expectedWave: u64(value.expectedWave, "authorization wave"),
    challenge: canonicalBase64(value.challenge, 32, "authorization challenge"), attemptNonce: u64(value.attemptNonce, "authorization nonce"),
    configVersion: u64(value.configVersion, "authorization configVersion"), rulesetHash: canonicalBase64(value.rulesetHash, 32, "authorization rulesetHash"),
    buildHash: canonicalBase64(value.buildHash, 32, "authorization buildHash"), issuedSlot: u64(value.issuedSlot, "authorization issuedSlot"), expirySlot: u64(value.expirySlot, "authorization expirySlot"),
  };
}

function decodeVoucher(value) {
  const expectedKeys = ["attemptNonce","attemptStartSlot","beeMint","buildHash","burnAmount","challenge","claimId","configVersion","domain","epochId","expirySlot","issuedSlot","mintAmount","player","program","rulesetHash","runId","state","transcriptHash","verifier","version","wave","x1xMint"];
  if (!value || Object.getPrototypeOf(value) !== Object.prototype || Object.keys(value).sort().join(",") !== expectedKeys.join(",")) throw new Error("Voucher envelope is malformed");
  return {
    domain: canonicalBase64(value.domain, 8, "voucher domain"), version: value.version,
    program: new PublicKey(value.program), state: new PublicKey(value.state), player: new PublicKey(value.player), verifier: new PublicKey(value.verifier),
    beeMint: new PublicKey(value.beeMint), x1xMint: new PublicKey(value.x1xMint), runId: canonicalBase64(value.runId, 32, "voucher runId"),
    wave: u64(value.wave, "voucher wave"), challenge: canonicalBase64(value.challenge, 32, "voucher challenge"), attemptNonce: u64(value.attemptNonce, "voucher nonce"),
    transcriptHash: canonicalBase64(value.transcriptHash, 32, "voucher transcriptHash"), configVersion: u64(value.configVersion, "voucher configVersion"),
    rulesetHash: canonicalBase64(value.rulesetHash, 32, "voucher rulesetHash"), buildHash: canonicalBase64(value.buildHash, 32, "voucher buildHash"),
    burnAmount: u64(value.burnAmount, "voucher burnAmount"), mintAmount: u64(value.mintAmount, "voucher mintAmount"),
    claimId: canonicalBase64(value.claimId, 32, "voucher claimId"), attemptStartSlot: u64(value.attemptStartSlot, "voucher attemptStartSlot"),
    issuedSlot: u64(value.issuedSlot, "voucher issuedSlot"), expirySlot: u64(value.expirySlot, "voucher expirySlot"), epochId: u64(value.epochId, "voucher epochId"),
  };
}

function strictWalletSignature(result, player) {
  const raw = typeof result === "string"
    ? result
    : result instanceof Uint8Array || result instanceof ArrayBuffer
      ? result
      : result?.signature;
  let signature = null;
  if (raw instanceof Uint8Array) signature = Uint8Array.from(raw);
  else if (raw instanceof ArrayBuffer) signature = new Uint8Array(raw);
  else if (ArrayBuffer.isView(raw)) signature = Uint8Array.from(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
  else if (Array.isArray(raw) && raw.length === 64 && raw.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)) signature = Uint8Array.from(raw);
  else if (raw?.type === "Buffer" && Array.isArray(raw.data) && raw.data.length === 64 && raw.data.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)) signature = Uint8Array.from(raw.data);
  else if (typeof raw === "string" && /^[A-Za-z0-9+/_-]{86}(?:==)?$/.test(raw)) {
    const normalized = raw.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
    const decoded = Buffer.from(padded, "base64");
    if (decoded.length === 64 && decoded.toString("base64").replace(/=+$/, "") === normalized.replace(/=+$/, "")) signature = Uint8Array.from(decoded);
  }
  if (!signature || signature.length !== 64) throw new Error("Wallet returned an invalid message signature");
  const returnedPlayer = result && typeof result === "object" ? (result.publicKey ?? result.address ?? null) : null;
  if (returnedPlayer && canonicalPlayer(returnedPlayer) !== player) throw new Error("Wallet signMessage identity changed");
  return signature;
}

const jsonTranscript = transcript => {
  const canonical = encodeTranscript(transcript);
  const decoded = transcript instanceof Uint8Array ? null : transcript;
  if (decoded && typeof decoded === "object") return JSON.parse(JSON.stringify(decoded, (_key, item) => typeof item === "bigint" ? item.toString() : item instanceof Uint8Array ? Array.from(item) : item));
  throw new Error(`Transcript object required for verifier HTTP (${canonical.length} canonical bytes retained)`);
};

export function createVerifiedPreviewApiAdapter(options = {}) {
  const location = options.location || globalThis.location;
  const policy = requireConfig(options.config, location), origin = policy.origin;
  const fetcher = options.fetcher || globalThis.fetch;
  if (typeof fetcher !== "function") throw new Error("Verifier HTTP unavailable");
  const walletResolver = options.walletResolver || (kind => selectWalletProvider(options.scope || globalThis, { kind }));
  const gateway = options.gateway;
  if (!gateway || typeof gateway.connect !== "function" || typeof gateway.submitAuthorization !== "function") throw new Error("Verified browser gateway unavailable");
  const storage = options.storage ?? globalThis.localStorage ?? null;
  const gameplayStorage = Object.hasOwn(options, "gameplayStorage") ? options.gameplayStorage : null;
  if (!gameplayStorage) { try { storage?.removeItem?.(STORAGE_KEY); } catch {} }
  const random = options.randomBytes || (length => { const out = new Uint8Array(length); globalThis.crypto.getRandomValues(out); return out; });
  const makeContinueGateway = options.createContinueGateway || (wallet => createBrowserGateway(wallet));
  const makeContinueController = options.createContinueController || createContinueController;
  const wait = options.sleep || (milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)));
  let identity = null, provider = null, current = null, pendingRecovery = null, continueController = null;

  const persistRecord = record => { if (typeof gameplayStorage?.setItem === "function") gameplayStorage.setItem(STORAGE_KEY, JSON.stringify(record)); };
  const persistExpected = (expected, lane) => persistRecord({ version: 3, phase: "expected", player: identity.player,
    runId: runHex(expected.runId), wave: expected.wave, attemptNonce: expected.attemptNonce, lane });
  const persistCurrent = (started = false) => {
    const attempt = current.attempt;
    persistRecord({ version: 3, phase: "authorized", player: identity.player, lane: current.lane,
      authorization: wireAuthorization(attempt.authorization), signature: wireBytes(attempt.signature),
      replacement: attempt.replacement ? { authorization: wireAuthorization(attempt.replacement.authorization), signature: wireBytes(attempt.replacement.signature) } : null,
      startSlot: attempt.startSlot === null ? null : attempt.startSlot.toString(), chainSignature: attempt.chainSignature ?? null,
      transcript: current.transcript ? wireBytes(current.transcript) : null, started });
  };

  const post = async (path, body) => {
    const response = await fetcher(`${origin}${path}`, { method: "POST", headers: { "content-type": "application/json" }, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", body: JSON.stringify(body) });
    let value; try { value = await response.json(); } catch { throw new Error("Verifier returned invalid JSON"); }
    if (!response.ok) throw new Error(typeof value?.error === "string" ? value.error : "Verifier request rejected");
    if (!value || Object.getPrototypeOf(value) !== Object.prototype) throw new Error("Verifier response envelope is malformed");
    return value;
  };
  const binding = attempt => ({ player: identity.player, runId: runHex(attempt.authorization.runId), wave: Number(attempt.authorization.expectedWave), attemptNonce: attempt.authorization.attemptNonce.toString() });
  const capabilityBody = attempt => ({ ...binding(attempt), sessionToken: current?.sessionToken });
  const assertIdentity = supplied => {
    if (!identity || !supplied || canonicalPlayer(supplied.player) !== identity.player) throw new Error("Wallet identity mismatch");
  };
  const requireCurrentAttempt = supplied => {
    const active = current?.attempt;
    let matches = Boolean(active && supplied);
    try {
      matches = matches
        && bytesEqual(serializeAttemptAuthorization(supplied.authorization), serializeAttemptAuthorization(active.authorization))
        && bytesEqual(supplied.signature, active.signature)
        && supplied.startSlot === active.startSlot
        && (supplied.chainSignature ?? null) === (active.chainSignature ?? null)
        && active.authorization.player.equals(new PublicKey(identity.player));
    } catch { matches = false; }
    if (!matches) throw new Error("Attempt binding mismatch");
    return active;
  };
  const validateAttempt = (response, expected, { allowRecoveredActive = false, requireCapability = true } = {}) => {
    if (requireCapability && (typeof response.sessionToken !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(response.sessionToken))) throw new Error("Attempt capability is malformed");
    const authorization = decodeAuthorization(response.authorization);
    const signature = canonicalBase64(response.signature, 64, "authorization signature");
    const message = serializeAttemptAuthorization(authorization, ATTEMPT_DOMAIN);
    const recoveredActive = response.recoveredActive === true, recoveredVerified = response.recoveredVerified === true;
    if (recoveredActive && !allowRecoveredActive) throw new Error("Unexpected active authorization recovery");
    const expectedBinding = recoveredActive || recoveredVerified ? { runId: authorization.runId, wave: Number(authorization.expectedWave), attemptNonce: authorization.attemptNonce.toString() } : expected;
    if (!authorization.verifier.equals(policy.verifierPublicKey)) throw new Error("Authorization does not match the pinned verifier");
    if (!authorization.player.equals(new PublicKey(identity.player)) || !authorization.program.equals(PROGRAM_ID) || !authorization.state.equals(STATE) ||
        !bytesEqual(authorization.runId, expectedBinding.runId) || authorization.expectedWave !== BigInt(expectedBinding.wave) || authorization.attemptNonce !== BigInt(expectedBinding.attemptNonce))
      throw new Error("Authorization identity binding mismatch");
    if (!ed25519.verify(signature, message, authorization.verifier.toBytes())) throw new Error("Authorization verifier signature is invalid");
    let replacement = null;
    if (response.replacement !== undefined) {
      if (!response.replacement || Object.getPrototypeOf(response.replacement) !== Object.prototype || Object.keys(response.replacement).sort().join(",") !== "authorization,signature") throw new Error("Replacement envelope is malformed");
      const replacementAuthorization = decodeAuthorization(response.replacement.authorization), replacementSignature = canonicalBase64(response.replacement.signature, 64, "replacement signature");
      if (!bytesEqual(replacementAuthorization.domain, ABANDON_DOMAIN) || !replacementAuthorization.player.equals(new PublicKey(identity.player)) || !replacementAuthorization.verifier.equals(policy.verifierPublicKey) ||
          !replacementAuthorization.program.equals(PROGRAM_ID) || !replacementAuthorization.state.equals(STATE) ||
          !ed25519.verify(replacementSignature, serializeAttemptAuthorization(replacementAuthorization, ABANDON_DOMAIN), policy.verifierPublicKey.toBytes()))
        throw new Error("Replacement wallet binding mismatch");
      replacement = { authorization: replacementAuthorization, signature: replacementSignature };
    }
    return { authorization, signature, replacement, sessionToken: requireCapability ? response.sessionToken : null, recoveredActive, recoveredVerified };
  };
  const decodePreparation = (response, authorization, mode) => {
    const expectedKeys=["authorizationHash","blockhash","domain","lastValidBlockHeight","message","messageHash","mode","player","signature","simulationSlot","verifier","version"];
    if(!response||Object.getPrototypeOf(response)!==Object.prototype||Object.keys(response).sort().join(",")!==expectedKeys.join(","))throw new Error("Start preparation envelope is malformed");
    const domain=canonicalBase64(response.domain,8,"preparation domain"),verifierKey=canonicalPlayer(response.verifier),playerKey=canonicalPlayer(response.player),blockhash=canonicalPlayer(response.blockhash);
    if(!bytesEqual(domain,PREPARATION_DOMAIN)||response.version!==1||response.mode!==mode||verifierKey!==authorization.verifier.toBase58()||playerKey!==identity.player)throw new Error("Start preparation identity binding mismatch");
    return {domain,version:1,mode,verifier:verifierKey,player:playerKey,blockhash,lastValidBlockHeight:u64(response.lastValidBlockHeight,"preparation lastValidBlockHeight"),simulationSlot:u64(response.simulationSlot,"preparation simulationSlot"),message:variableBase64(response.message,1232,"preparation message"),authorizationHash:canonicalBase64(response.authorizationHash,32,"preparation authorizationHash"),messageHash:canonicalBase64(response.messageHash,32,"preparation messageHash"),signature:canonicalBase64(response.signature,64,"preparation signature")};
  };
  const consumeGatewayRecovery = async result => {
    if (!result || result.status !== "finalized") return result;
    if (result.action === "claim") return result;
    const authorization = result.context?.authorization, signature = result.context?.signature;
    if (result.action === "abandon") {
      if (!authorization || !signature || !authorization.verifier?.equals?.(policy.verifierPublicKey) ||
          !authorization.player?.equals?.(new PublicKey(identity.player)) ||
          !ed25519.verify(signature, serializeAttemptAuthorization(authorization, ABANDON_DOMAIN), policy.verifierPublicKey.toBytes()))
        throw new Error("Recovered finalized reset binding mismatch");
      return result;
    }
    if (!authorization || !signature || !authorization.verifier?.equals?.(policy.verifierPublicKey) ||
        !authorization.player?.equals?.(new PublicKey(identity.player)) ||
        !ed25519.verify(signature, serializeAttemptAuthorization(authorization), policy.verifierPublicKey.toBytes()))
      throw new Error("Recovered finalized authorization binding mismatch");
    if (typeof result.startSlot !== "bigint") throw new Error("Recovered finalized attempt start slot is malformed");
    const expected = { runId: authorization.runId, wave: Number(authorization.expectedWave), attemptNonce: authorization.attemptNonce.toString() };
    const nonceResponse = await post("/v1/auth/nonces", { player: identity.player });
    if (typeof nonceResponse.nonce !== "string" || !nonceResponse.nonce.length || nonceResponse.nonce.length > 256) throw new Error("Verifier auth nonce is malformed");
    const message = authMessage(identity.player, nonceResponse.nonce, { runId: runHex(expected.runId), wave: expected.wave, attemptNonce: expected.attemptNonce });
    const walletSignature = strictWalletSignature(await signAuthMessage(provider, message), identity.player);
    if (!ed25519.verify(walletSignature, message, new PublicKey(identity.player).toBytes())) throw new Error("Wallet message signature is invalid");
    const recovered = validateAttempt(await post("/v1/attempts/recover", { player: identity.player, runId: runHex(expected.runId), wave: expected.wave,
      attemptNonce: expected.attemptNonce, authNonce: nonceResponse.nonce, walletSignature: wireBytes(walletSignature) }), expected);
    if (!bytesEqual(serializeAttemptAuthorization(recovered.authorization), serializeAttemptAuthorization(authorization)) || !bytesEqual(recovered.signature, signature))
      throw new Error("Recovered authorization changed");
    const attempt = Object.freeze({ authorization, signature: Uint8Array.from(signature), startSlot: result.startSlot, chainSignature: result.signature ?? null });
    current = { attempt, sessionToken: recovered.sessionToken, transcript: null, lane: result.action };
    await post("/v1/attempts/start", { ...binding(attempt), startSlot: attempt.startSlot.toString(), sessionToken: recovered.sessionToken });
    persistCurrent(true);
    return { ...result, attempt };
  };
  const resumeCurrent = async () => {
    if (!current?.attempt || current.attempt.startSlot !== null) throw new Error("Pending attempt recovery is unavailable");
    const { attempt, lane } = current;
    const preparationMode = lane === "start" && attempt.replacement ? "replace" : lane;
    const preparation = decodePreparation(await post("/v1/attempts/prepare", { ...binding(attempt), mode: lane, sessionToken: current.sessionToken }), attempt.authorization, preparationMode);
    const settlement = await gateway.submitAuthorization({ mode: lane, authorization: attempt.authorization, signature: attempt.signature, replacement: attempt.replacement, preparation });
    if (settlement?.status !== "finalized" || typeof settlement.startSlot !== "bigint") throw new Error("Verified attempt transaction is not finalized");
    current.attempt = Object.freeze({ ...attempt, replacement: null, startSlot: settlement.startSlot, chainSignature: settlement.signature });
    persistCurrent(false);
    await post("/v1/attempts/start", { ...binding(current.attempt), startSlot: settlement.startSlot.toString(), sessionToken: current.sessionToken });
    persistCurrent(true);
    return current.attempt;
  };
  const recoverExpected = async (expected, lane) => {
    const nonceResponse = await post("/v1/auth/nonces", { player: identity.player });
    if (typeof nonceResponse.nonce !== "string" || !nonceResponse.nonce.length || nonceResponse.nonce.length > 256) throw new Error("Verifier auth nonce is malformed");
    const message = authMessage(identity.player, nonceResponse.nonce, { runId: runHex(expected.runId), wave: expected.wave, attemptNonce: expected.attemptNonce });
    const walletSignature = strictWalletSignature(await signAuthMessage(provider, message), identity.player);
    if (!ed25519.verify(walletSignature, message, new PublicKey(identity.player).toBytes())) throw new Error("Wallet message signature is invalid");
    const recovered = validateAttempt(await post("/v1/attempts/recover", { player: identity.player, runId: runHex(expected.runId), wave: expected.wave,
      attemptNonce: expected.attemptNonce, authNonce: nonceResponse.nonce, walletSignature: wireBytes(walletSignature) }), expected);
    current = { attempt: Object.freeze({ authorization: recovered.authorization, signature: recovered.signature, replacement: recovered.replacement, startSlot: null, chainSignature: null }),
      sessionToken: recovered.sessionToken, transcript: null, lane };
    persistCurrent(false);
    return resumeCurrent();
  };
  const issueFreshStart = async expected => {
    const response = await post("/v2/start-intents", { player: identity.player, runId: runHex(expected.runId), wave: expected.wave, attemptNonce: expected.attemptNonce, mode: "start" });
    if (typeof response.intentToken !== "string" || response.intentToken.length > 8192 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(response.intentToken)) throw new Error("Start intent capability is malformed");
    const decoded = validateAttempt(response, expected, { requireCapability: false });
    const preparationMode = decoded.replacement ? "replace" : "start";
    const preparation = decodePreparation(await post("/v2/start-intents/prepare", { intentToken: response.intentToken }), decoded.authorization, preparationMode);
    const settlement = await gateway.submitAuthorization({ mode: "start", authorization: decoded.authorization, signature: decoded.signature, replacement: decoded.replacement, preparation });
    if (settlement?.status !== "finalized" || typeof settlement.startSlot !== "bigint") throw new Error("Verified attempt transaction is not finalized");
    if (typeof settlement.signature !== "string" || !settlement.signature.length) throw new Error("Verified attempt transaction signature is malformed");
    const activation = await post("/v2/start-intents/activate", { intentToken: response.intentToken, transactionSignature: settlement.signature, startSlot: settlement.startSlot.toString() });
    if (!activation || Object.keys(activation).sort().join(",") !== "sessionToken,startSlot,status" || activation.status !== "started" ||
        u64(activation.startSlot, "activated startSlot") !== settlement.startSlot || typeof activation.sessionToken !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(activation.sessionToken))
      throw new Error("Start activation envelope is malformed");
    const attempt = Object.freeze({ authorization: decoded.authorization, signature: decoded.signature, replacement: null, startSlot: settlement.startSlot, chainSignature: settlement.signature });
    current = { attempt, sessionToken: activation.sessionToken, transcript: null, lane: "start" };
    persistCurrent(true);
    return attempt;
  };
  const issue = async ({ wave, mode, continueSignature, recoverVerified }) => {
    if (!Number.isInteger(wave) || wave < 1 || wave > 100) throw new Error("Invalid verified wave");
    if (current?.attempt?.startSlot === null) {
      if (Number(current.attempt.authorization.expectedWave) !== wave) throw new Error("Pending attempt wave mismatch");
      return resumeCurrent();
    }
    if (current?.expected) {
      if (current.expected.wave !== wave) throw new Error("Pending attempt wave mismatch");
      return recoverExpected(current.expected, current.lane);
    }
    const freshRun = mode === "start" || !current;
    const runId = freshRun ? Uint8Array.from(random(32)) : Uint8Array.from(current.attempt.authorization.runId);
    if (runId.length !== 32 || !runId.some(Boolean)) throw new Error("Secure run identity unavailable");
    const attemptNonce = freshRun ? 1n : current.attempt.authorization.attemptNonce + 1n;
    if (mode === "retry" && current) {
      const failedWave = Number(current.attempt.authorization.expectedWave);
      if (wave !== failedWave) throw new Error("Retry must resume the exact failed wave");
      if (failedWave === 1) {
        if (continueSignature !== undefined) throw new Error("Wave 1 cannot use paid Continue");
        await post("/v1/failures", capabilityBody(current.attempt));
      } else {
        if (typeof continueSignature !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(continueSignature)) throw new Error("Finalized Continue signature is required");
        await post("/v1/failures", { ...capabilityBody(current.attempt), continueSignature });
      }
    }
    const expected = { runId, wave, attemptNonce: attemptNonce.toString() };
    const lane = mode === "start" ? "start" : mode === "retry" ? "retry" : "begin";
    if (mode === "start") return issueFreshStart(expected);
    persistExpected(expected, lane);
    current = { expected, lane };
    const nonceResponse = await post("/v1/auth/nonces", { player: identity.player });
    if (typeof nonceResponse.nonce !== "string" || !nonceResponse.nonce.length || nonceResponse.nonce.length > 256) throw new Error("Verifier auth nonce is malformed");
    const message = authMessage(identity.player, nonceResponse.nonce, { runId: runHex(runId), wave, attemptNonce: attemptNonce.toString() });
    const walletSignature = strictWalletSignature(await signAuthMessage(provider, message), identity.player);
    if (!ed25519.verify(walletSignature, message, new PublicKey(identity.player).toBytes())) throw new Error("Wallet message signature is invalid");
    const createBody = { player: identity.player, runId: runHex(runId), wave, attemptNonce: attemptNonce.toString(), authNonce: nonceResponse.nonce, walletSignature: wireBytes(walletSignature) };
    if (recoverVerified === false) createBody.recoverVerified = false;
    const response = await post("/v1/attempts", createBody);
    const decoded = validateAttempt(response, expected, { allowRecoveredActive: true });
    if(decoded.recoveredVerified){
      const attempt=Object.freeze({authorization:decoded.authorization,signature:decoded.signature,startSlot:u64(response.startSlot,"recovered verified startSlot"),chainSignature:null});
      current={attempt,sessionToken:decoded.sessionToken,transcript:null,lane:"claim"};
      const verification=validateVerification(response.verification);
      persistCurrent(true);
      return Object.freeze({...attempt,recoveredVerified:true,verification});
    }
    if(decoded.recoveredActive&&typeof gateway.observeAuthorization==="function"){
      let observed=null;try{observed=await gateway.observeAuthorization(decoded.authorization);}catch{}
      if(typeof observed?.startSlot==="bigint"){
        const attempt=Object.freeze({authorization:decoded.authorization,signature:decoded.signature,startSlot:observed.startSlot,chainSignature:null});
        current={attempt,sessionToken:decoded.sessionToken,transcript:null,lane};
        await post("/v1/attempts/start",{...binding(attempt),startSlot:attempt.startSlot.toString(),sessionToken:decoded.sessionToken});
        persistCurrent(true);
        return attempt;
      }
    }
    const attempt = Object.freeze({ authorization: decoded.authorization, signature: decoded.signature, replacement: decoded.replacement, startSlot: null, chainSignature: null });
    current = { attempt, sessionToken: decoded.sessionToken, transcript: null, lane };
    persistCurrent(false);
    return resumeCurrent();
  };
  const validateVerification = value => {
    if (value.status !== "verified") return value;
    const voucher = decodeVoucher(value.voucher);
    const signature = canonicalBase64(value.signature, 64, "voucher signature");
    const auth = current?.attempt?.authorization;
    if (!voucher.verifier.equals(policy.verifierPublicKey)) throw new Error("Voucher does not match the pinned verifier");
    if (!auth || !voucher.player.equals(new PublicKey(identity.player)) || !voucher.program.equals(PROGRAM_ID) || !voucher.state.equals(STATE) ||
      !voucher.beeMint.equals(BEE_MINT) || !voucher.x1xMint.equals(X1X_MINT) || !voucher.verifier.equals(auth.verifier) ||
      !bytesEqual(voucher.runId, auth.runId) || voucher.wave !== auth.expectedWave || voucher.attemptNonce !== auth.attemptNonce ||
      !bytesEqual(voucher.challenge, auth.challenge) || !bytesEqual(voucher.buildHash, auth.buildHash) || !bytesEqual(voucher.rulesetHash, auth.rulesetHash))
      throw new Error("Voucher identity binding mismatch");
    if (!ed25519.verify(signature, serializeVerifiedVoucher(voucher), voucher.verifier.toBytes())) throw new Error("Voucher verifier signature is invalid");
    return { status: "verified", voucher, signature };
  };
  const ensureContinueController = async () => {
    if (continueController) return continueController;
    if (!identity || !provider || (typeof options.createContinueGateway !== "function" && typeof provider.signTransaction !== "function"))
      throw new Error("Paid Continue gateway is not configured");
    const continueGateway = makeContinueGateway(provider);
    if (!continueGateway || typeof continueGateway.connect !== "function") throw new Error("Paid Continue gateway is unavailable");
    const continuePlayer = canonicalPlayer(await continueGateway.connect());
    if (continuePlayer !== identity.player) throw new Error("Paid Continue wallet identity mismatch");
    continueController = makeContinueController({ gateway: continueGateway, storage, player: identity.player });
    if (!continueController || typeof continueController.state !== "function" || typeof continueController.purchase !== "function")
      throw new Error("Paid Continue controller is unavailable");
    return continueController;
  };

  return Object.freeze({
    progressIntervalTicks: 120,
    statusPollMs: 1000,
    async connect(walletKind) {
      if (walletKind !== "x1" && walletKind !== "backpack") throw new Error("Unsupported wallet kind");
      const previousPlayer = identity?.player ?? null;
      provider = walletResolver(walletKind);
      if (!provider || typeof provider.connect !== "function" || typeof provider.signMessage !== "function") throw new Error(`${walletKind === "backpack" ? "Backpack" : "X1 Wallet"} signMessage capability unavailable`);
      const player = canonicalPlayer(await gateway.connect(provider, walletKind));
      if (previousPlayer !== null && previousPlayer !== player) {
        current = null;
        pendingRecovery = null;
        continueController = null;
      }
      identity = Object.freeze({ player, walletKind });
      if (typeof gateway.recoverPending === "function") pendingRecovery = await consumeGatewayRecovery(await gateway.recoverPending());
      return identity;
    },
    async reconcilePending() {
      if (pendingRecovery) { const result = pendingRecovery; pendingRecovery = null; return result; }
      return typeof gateway.recoverPending === "function" ? await consumeGatewayRecovery(await gateway.recoverPending()) : null;
    },
    async clearReviewedPending({ identity: supplied }) {
      assertIdentity(supplied);
      if (typeof gateway.clearReviewedPending !== "function") throw new Error("Reviewed transaction recovery is unavailable");
      await gateway.clearReviewedPending();
      pendingRecovery = null;
    },
    startAttempt({ wave, identity: supplied, mode, recoverVerified }) { assertIdentity(supplied); return issue({ wave, mode: mode === "start" ? "start" : "begin", recoverVerified }); },
    async retryAttempt({ wave, identity: supplied, paidContinue=false, continueSignature }) {
      assertIdentity(supplied);
      if ((wave === 1 && paidContinue) || (wave > 1 && !paidContinue)) throw new Error("Retry payment mode does not match the wave");
      const attempt = await issue({ wave, mode: "retry", continueSignature });
      if (paidContinue && typeof continueController?.resetAfterRestart === "function") continueController.resetAfterRestart();
      return attempt;
    },
    async saveProgress({ attempt, transcript, identity: supplied }) {
      assertIdentity(supplied); const active = requireCurrentAttempt(attempt);
      current.transcript = encodeTranscript(transcript);
      if (typeof gameplayStorage?.setItem === "function") gameplayStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 2, player: identity.player,
        authorization: wireAuthorization(active.authorization), signature: wireBytes(active.signature), startSlot: active.startSlot.toString(),
        chainSignature: active.chainSignature ?? null, transcript: wireBytes(current.transcript), started: true }));
    },
    async recover({ identity: supplied }) {
      assertIdentity(supplied);
      let record;
      try { record = JSON.parse(typeof gameplayStorage?.getItem === "function" ? gameplayStorage.getItem(STORAGE_KEY) || "null" : "null"); } catch { return null; }
      if (!record || Object.getPrototypeOf(record) !== Object.prototype || ![2,3].includes(record.version) || record.player !== identity.player || Object.hasOwn(record, "sessionToken")) return null;
      try {
        let expected, authorization, signature, replacement = null;
        if (record.version === 3 && record.phase === "expected") {
          expected = { runId: Buffer.from(hex32(record.runId, "recovered runId"), "hex"), wave: record.wave, attemptNonce: record.attemptNonce };
          if (!Number.isInteger(expected.wave) || expected.wave < 1 || expected.wave > 100 || !["start","begin","retry"].includes(record.lane)) throw new Error("Recovered pending attempt is malformed");
        } else {
          authorization = decodeAuthorization(record.authorization);
          signature = canonicalBase64(record.signature, 64, "recovered authorization signature");
          if (record.replacement) {
            const replacementAuthorization = decodeAuthorization(record.replacement.authorization), replacementSignature = canonicalBase64(record.replacement.signature, 64, "recovered replacement signature");
            if (!bytesEqual(replacementAuthorization.domain, ABANDON_DOMAIN) || !replacementAuthorization.player.equals(new PublicKey(identity.player)) || !ed25519.verify(replacementSignature, serializeAttemptAuthorization(replacementAuthorization, ABANDON_DOMAIN), policy.verifierPublicKey.toBytes())) throw new Error("Recovered replacement binding mismatch");
            replacement = { authorization: replacementAuthorization, signature: replacementSignature };
          }
          expected = { runId: authorization.runId, wave: Number(authorization.expectedWave), attemptNonce: authorization.attemptNonce.toString() };
        }
        if (authorization && (!authorization.verifier.equals(policy.verifierPublicKey) || !authorization.player.equals(new PublicKey(identity.player)) || !ed25519.verify(signature, serializeAttemptAuthorization(authorization), policy.verifierPublicKey.toBytes()))) throw new Error("Recovered authorization binding mismatch");
        const nonceResponse = await post("/v1/auth/nonces", { player: identity.player });
        u64(expected.attemptNonce, "recovered attemptNonce");
        const message = authMessage(identity.player, nonceResponse.nonce, { runId: runHex(expected.runId), wave: expected.wave, attemptNonce: expected.attemptNonce });
        const walletSignature = strictWalletSignature(await signAuthMessage(provider, message), identity.player);
        if (!ed25519.verify(walletSignature, message, new PublicKey(identity.player).toBytes())) throw new Error("Wallet message signature is invalid");
        const recovered = validateAttempt(await post("/v1/attempts/recover", { player: identity.player, runId: runHex(expected.runId), wave: expected.wave, attemptNonce: expected.attemptNonce, authNonce: nonceResponse.nonce, walletSignature: wireBytes(walletSignature) }), expected);
        if (authorization && (!bytesEqual(serializeAttemptAuthorization(recovered.authorization), serializeAttemptAuthorization(authorization)) || !bytesEqual(recovered.signature, signature))) throw new Error("Recovered authorization changed");
        authorization = recovered.authorization; signature = recovered.signature; replacement = recovered.replacement;
        const pendingStart = record.version === 3 && (record.phase === "expected" || record.startSlot === null);
        const attempt = Object.freeze({ authorization, signature, replacement, startSlot: pendingStart ? null : u64(record.startSlot, "recovered startSlot"), chainSignature: record.chainSignature ?? null });
        current = { attempt, sessionToken: recovered.sessionToken, transcript: null, lane: record.lane ?? "begin" };
        if (pendingStart) { persistCurrent(false); return { attempt: await resumeCurrent(), transcript: null }; }
        if (!record.started) await post("/v1/attempts/start", { ...binding(attempt), startSlot: attempt.startSlot.toString(), sessionToken: recovered.sessionToken });
        const transcript = record.transcript === null ? null : variableBase64(record.transcript, 1_000_000, "recovered transcript");
        if (transcript) { const decoded = decodeTranscript(transcript); if (decoded.wave !== Number(authorization.expectedWave) || decoded.attemptNonce !== authorization.attemptNonce || !bytesEqual(decoded.challenge, authorization.challenge)) throw new Error("Recovered transcript binding mismatch"); }
        current = { attempt, sessionToken: recovered.sessionToken, transcript, lane: record.lane ?? "begin" };
        if (!record.started && typeof gameplayStorage?.setItem === "function") gameplayStorage.setItem(STORAGE_KEY, JSON.stringify({ ...record, started: true }));
        return { attempt, transcript };
      } catch { return null; }
    },
    async submitTranscript({ attempt, transcript, identity: supplied }) {
      assertIdentity(supplied); const active = requireCurrentAttempt(attempt);
      current.transcript = encodeTranscript(transcript);
      const value = await post("/v1/transcripts", { ...capabilityBody(active), transcript: jsonTranscript(transcript) });
      return validateVerification(value);
    },
    async readStatus({ attempt, identity: supplied }) { assertIdentity(supplied); const active = requireCurrentAttempt(attempt); return validateVerification(await post("/v1/status", capabilityBody(active))); },
    async claim({ verification, attempt, identity: supplied }) {
      assertIdentity(supplied); requireCurrentAttempt(attempt); if (verification?.status !== "verified") throw new Error("Verified voucher not ready");
      const claimPlayer = canonicalPlayer(await gateway.connect(provider, identity.walletKind));
      if (claimPlayer !== identity.player || !verification.voucher.player.equals(new PublicKey(claimPlayer)))
        throw new Error("Verified Claim wallet changed after gameplay");
      return gateway.submitClaim({ voucher: verification.voucher, signature: verification.signature });
    },
    async payContinue(input) {
      assertIdentity(input.identity);
      if (typeof options.payContinue === "function") return options.payContinue(input);
      if (!Number.isSafeInteger(input.wave) || input.wave < 2 || input.wave > 100) throw new Error("Paid Continue requires Wave 2 through 100");
      await ensureContinueController();
      const intent = binding(input.priorAttempt);
      if (intent.wave !== input.wave) throw new Error("Continue attempt binding mismatch");
      let state = continueController.state();
      if (state.phase === "confirmed" && state.wave === input.wave && state.runId === intent.runId && state.attemptNonce === intent.attemptNonce) return state;
      if (!state.canReconcile && (state.phase !== "ready" || state.armedWave !== input.wave || state.phase === "confirmed")) state = continueController.arm(input.wave, intent);
      if (!state.canReconcile) state = await continueController.purchase(input.wave, intent);
      const deadline = Date.now() + 5 * 60_000;
      while (state.phase !== "confirmed" && state.canReconcile && Date.now() < deadline) {
        await wait(1_200);
        state = await continueController.reconcile();
      }
      if (state.phase !== "confirmed" || state.wave !== input.wave || state.runId !== intent.runId || state.attemptNonce !== intent.attemptNonce)
        throw new Error(state.error || "Paid Continue has not finalized; check the existing payment without approving another");
      return state;
    },
  });
}
