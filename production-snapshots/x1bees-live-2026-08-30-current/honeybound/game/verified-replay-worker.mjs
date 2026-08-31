import { verifySuccessfulTranscript } from "../app/bee-x1x/verified-gameplay.mjs";

let corePromise;
self.onmessage = async event => {
  try {
    const core = await corePromise;
    const result = verifySuccessfulTranscript(Uint8Array.from(event.data.transcript), {
      core,
      minimumTicks: 1,
      maxTicks: 120 * 180,
    });
    self.postMessage({ ok: true, result });
  } catch (error) {
    const message = error && typeof error.message === "string" && error.message
      ? error.message
      : String(error ?? "Unknown replay error");
    self.postMessage({ ok: false, error: message });
  }
};

corePromise = import("./core.js").then(() => {
  const core = globalThis.HONEYB2;
  if (!core) throw new Error("Independent HB2 worker core unavailable");
  return core;
});
