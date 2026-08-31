import { installVerifiedPreview } from "./verified-preview-entry.mjs";

const loadClassic = source => new Promise((resolve, reject) => {
  const script = document.createElement("script");
  script.src = source;
  script.onload = resolve;
  script.onerror = () => reject(new Error(`Unable to load ${source}`));
  document.body.appendChild(script);
});

let adapter = window.HB2_VERIFIED_ADAPTER;
const hostname = window.location.hostname;
const isLoopback = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]";
const isApprovedPublicQa = window.location.protocol === "https:" && hostname === "hb2-desktop-preview.vercel.app";
const qaMode = new URLSearchParams(window.location.search).get("qa");
if (!adapter && (isLoopback || isApprovedPublicQa) && qaMode === "token-inert") {
  const { createLoopbackQaAdapter } = await import("./verified-preview-local-qa-adapter.mjs");
  adapter = createLoopbackQaAdapter({ location: window.location, storage: window.localStorage });
  window.HB2_VERIFIED_ADAPTER = adapter;
  document.body.classList.add("token-inert-qa");
  const note = document.querySelector(".reward-note");
  if (note) note.textContent = "TOKEN-INERT BROWSER QA · INDEPENDENT REPLAY · NO WALLET · NO BEE BURN · NO X1X MINT";
  const x1 = document.getElementById("btn-wallet");
  const backpack = document.getElementById("btn-backpack");
  if (x1) x1.textContent = "USE TOKEN-INERT X1 IDENTITY";
  if (backpack) backpack.textContent = "USE TOKEN-INERT BACKPACK IDENTITY";
}

if (!adapter && qaMode !== "token-inert" && window.HB2_VERIFIED_CONFIG !== undefined) {
  const config = window.HB2_VERIFIED_CONFIG;
  if (!Object.isFrozen(config)) throw new Error("Verified production config must be immutable");
  const { requireCompiledProductionActivation } = await import("../app/bee-x1x/verified-production-config.mjs");
  requireCompiledProductionActivation(config, window.location);
  const [{ createVerifiedBrowserGateway }, { createVerifiedPreviewApiAdapter }] = await Promise.all([
    import("../app/bee-x1x/verified-browser-gateway.mjs"),
    import("./verified-preview-api-adapter.mjs"),
  ]);
  const gateway = createVerifiedBrowserGateway({ storage: window.localStorage });
  adapter = createVerifiedPreviewApiAdapter({
    config,
    location: window.location,
    scope: window,
    storage: window.localStorage,
    gameplayStorage: window.localStorage,
    gateway,
  });
  window.HB2_VERIFIED_ADAPTER = adapter;
  document.body.classList.add("verified-production-client");
}

installVerifiedPreview(window, document, adapter);
await loadClassic("game/render.js?v=7c726a5f59da1803");
await loadClassic("game/hb1-audio.js?v=2e04327a49f30efa");
