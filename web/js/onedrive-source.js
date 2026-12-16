/** Microsoft OneDrive integration (OAuth 2.0 PKCE + Microsoft Graph REST API, zero external SDK). */

import { attachFileSource } from "./sources.js";
import {
  exportReleafDocPayload,
  exportReleafSyncIndex,
  getBackupCompatibility,
  idbGetLibraryMeta,
  idbSaveLibraryMeta,
  importReleafBackupPayload,
  importReleafDocPayload,
  sanitizeDocKeyForFilename,
  sha256Hex,
} from "./storage.js";

const ONEDRIVE_SCOPES = "Files.Read Files.ReadWrite.AppFolder offline_access";
const CONFIG_STORAGE_KEY = "releaf-onedrive-config";
const STATE_STORAGE_KEY = "releaf-onedrive-state";
const TOKEN_STORAGE_KEY = "releaf-onedrive-token";
const STAMPS_STORAGE_KEY = "releaf-onedrive-doc-stamps";
const AUTH_RESULT_STORAGE_KEY = "releaf-onedrive-auth-result";
const AUTH_CHANNEL_NAME = "releaf-onedrive-auth";

const LEGACY_SYNC_FILENAME = "releaf-sync.json";
const INDEX_SYNC_FILENAME = "releaf-index.json";
const SIMPLE_UPLOAD_MAX_BYTES = 3_500_000;
const UPLOAD_CHUNK_BYTES = 327_680 * 10; // 3.2 MiB (strict multiple of 320 KiB)

const AUTH_ENDPOINT = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
const TOKEN_ENDPOINT = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
const GRAPH_BASE = "https://graph.microsoft.com/v1.0";

const DEFAULT_ONEDRIVE_CONFIG = {
  clientId: "50e34465-d16f-4ab4-9989-fee90772d3f1",
};

const SUPPORTED_EXT_RE = /\.(pdf|epub|md|markdown|txt)$/i;

let refreshInFlight = null;

function encodeAppPath(relPath) {
  return String(relPath || "")
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

function loadPersistedOneDriveToken() {
  try {
    const raw = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return { accessToken: null, expiresAt: 0, refreshToken: null };
    const parsed = JSON.parse(raw);
    const accessToken = typeof parsed?.accessToken === "string" ? parsed.accessToken : null;
    const expiresAt = Number(parsed?.expiresAt || 0);
    const refreshToken = typeof parsed?.refreshToken === "string" ? parsed.refreshToken : null;
    const validAccess = accessToken && Date.now() < expiresAt - 30_000 ? accessToken : null;
    return {
      accessToken: validAccess,
      expiresAt: validAccess ? expiresAt : 0,
      refreshToken,
    };
  } catch {
    return { accessToken: null, expiresAt: 0, refreshToken: null };
  }
}

const tokenState = loadPersistedOneDriveToken();

function syncTokenStateFromStorage() {
  const restored = loadPersistedOneDriveToken();
  if (restored.accessToken && (!tokenState.accessToken || restored.expiresAt > tokenState.expiresAt)) {
    tokenState.accessToken = restored.accessToken;
    tokenState.expiresAt = restored.expiresAt;
  }
  if (restored.refreshToken && !tokenState.refreshToken) {
    tokenState.refreshToken = restored.refreshToken;
  }
}

function persistOneDriveToken() {
  try {
    if (tokenState.accessToken || tokenState.refreshToken) {
      localStorage.setItem(
        TOKEN_STORAGE_KEY,
        JSON.stringify({
          accessToken: tokenState.accessToken,
          expiresAt: tokenState.expiresAt,
          refreshToken: tokenState.refreshToken,
        }),
      );
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

function loadSyncedDocStamps() {
  try {
    const raw = localStorage.getItem(STAMPS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveSyncedDocStamps(stamps) {
  try {
    if (!stamps || !Object.keys(stamps).length) {
      localStorage.removeItem(STAMPS_STORAGE_KEY);
    } else {
      localStorage.setItem(STAMPS_STORAGE_KEY, JSON.stringify(stamps));
    }
  } catch {
    // Ignore storage errors
  }
}

export function loadCustomOneDriveConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return { clientId: "" };
    const parsed = JSON.parse(raw);
    return { clientId: String(parsed?.clientId || "").trim() };
  } catch {
    return { clientId: "" };
  }
}

export function loadOneDriveConfig() {
  const custom = loadCustomOneDriveConfig();
  return {
    clientId: custom.clientId || DEFAULT_ONEDRIVE_CONFIG.clientId,
  };
}

export function saveOneDriveConfig({ clientId = "" } = {}) {
  const clean = { clientId: String(clientId || "").trim() };
  try {
    if (!clean.clientId) {
      localStorage.removeItem(CONFIG_STORAGE_KEY);
    } else {
      localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    // Ignore storage errors
  }
  clearOneDriveToken();
  saveOneDriveLinkState({
    linked: false,
    sessionExpired: false,
    lastSyncedAt: 0,
    lastError: "",
    accountId: null,
    accountEmail: "",
    accountName: "",
  });
  return loadOneDriveConfig();
}

export function isOneDriveConfigured() {
  return Boolean(loadOneDriveConfig().clientId);
}

export function clearOneDriveToken({ keepRefresh = false } = {}) {
  tokenState.accessToken = null;
  tokenState.expiresAt = 0;
  if (!keepRefresh) {
    tokenState.refreshToken = null;
  }
  persistOneDriveToken();
}

export function hasOneDriveToken() {
  syncTokenStateFromStorage();
  return Boolean(
    (tokenState.accessToken && Date.now() < tokenState.expiresAt - 30_000) ||
    tokenState.refreshToken,
  );
}

export function getOneDriveLinkState() {
  try {
    const raw = localStorage.getItem(STATE_STORAGE_KEY);
    if (!raw) {
      return {
        linked: false,
        sessionExpired: false,
        lastSyncedAt: 0,
        lastError: "",
        accountId: null,
        accountEmail: "",
        accountName: "",
      };
    }
    const parsed = JSON.parse(raw);
    return {
      linked: Boolean(parsed?.linked),
      sessionExpired: Boolean(parsed?.sessionExpired),
      lastSyncedAt: Number(parsed?.lastSyncedAt || 0),
      lastError: String(parsed?.lastError || ""),
      accountId: parsed?.accountId ? String(parsed.accountId) : null,
      accountEmail: String(parsed?.accountEmail || ""),
      accountName: String(parsed?.accountName || ""),
    };
  } catch {
    return {
      linked: false,
      sessionExpired: false,
      lastSyncedAt: 0,
      lastError: "",
      accountId: null,
      accountEmail: "",
      accountName: "",
    };
  }
}

function saveOneDriveLinkState(patch) {
  const next = { ...getOneDriveLinkState(), ...patch };
  try {
    if (!next.linked && !next.lastSyncedAt && !next.accountId) {
      localStorage.removeItem(STATE_STORAGE_KEY);
    } else {
      localStorage.setItem(STATE_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage errors
  }
  return next;
}

export function isOneDriveLinked() {
  return getOneDriveLinkState().linked;
}

export function getOneDriveRedirectUri() {
  try {
    const modUrl = import.meta.url;
    if (modUrl && /^https?:/i.test(modUrl)) {
      const appRoot = new URL("../", modUrl);
      return new URL("./onedrive-callback.html", appRoot).href;
    }
  } catch {
    // Fallback below
  }
  return new URL("./onedrive-callback.html", globalThis.location.href).href;
}

function bytesToBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function randomBase64Url(byteLen = 32) {
  const arr = new Uint8Array(byteLen);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  return bytesToBase64Url(arr);
}

// Synchronous so popup open stays inside the user click gesture (Safari/Firefox)
function computePkceChallengeSync(verifier) {
  const encoded = new TextEncoder().encode(verifier);
  return bytesToBase64Url(hexToBytes(sha256Hex(encoded)));
}

export function _setMockOneDriveTokenForTest(token, expiresInSec = 3600, refreshToken = null) {
  tokenState.accessToken = token;
  tokenState.expiresAt = token ? Date.now() + expiresInSec * 1000 : 0;
  tokenState.refreshToken = refreshToken;
  persistOneDriveToken();
  if (token || refreshToken) {
    saveOneDriveLinkState({ linked: true, sessionExpired: false, lastError: "" });
  }
}

async function refreshOneDriveAccessToken(clientId) {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    syncTokenStateFromStorage();
    const usedRefreshToken = tokenState.refreshToken;
    if (!usedRefreshToken) return null;

    try {
      const body = new URLSearchParams({
        client_id: clientId,
        grant_type: "refresh_token",
        refresh_token: usedRefreshToken,
        scope: ONEDRIVE_SCOPES,
      });
      const res = await fetch(TOKEN_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.access_token) {
        if (res.status === 400 || res.status === 401) {
          // Check if another tab already rotated the refresh token
          const latest = loadPersistedOneDriveToken();
          if (latest.refreshToken && latest.refreshToken !== usedRefreshToken) {
            tokenState.refreshToken = latest.refreshToken;
            if (latest.accessToken) {
              tokenState.accessToken = latest.accessToken;
              tokenState.expiresAt = latest.expiresAt;
              return tokenState.accessToken;
            }
          } else {
            tokenState.refreshToken = null;
            persistOneDriveToken();
            if (isOneDriveLinked()) {
              saveOneDriveLinkState({
                sessionExpired: true,
                lastError: "Sessão expirada — toque para reconectar.",
              });
            }
          }
        }
        return null;
      }
      const expiresIn = Math.max(60, Number(json.expires_in) || 3600);
      tokenState.accessToken = json.access_token;
      tokenState.expiresAt = Date.now() + expiresIn * 1000;
      if (json.refresh_token) {
        tokenState.refreshToken = json.refresh_token;
      }
      persistOneDriveToken();
      saveOneDriveLinkState({ linked: true, sessionExpired: false, lastError: "" });
      return tokenState.accessToken;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export async function ensureOneDriveToken({ prompt = "", silent = false } = {}) {
  syncTokenStateFromStorage();
  if (!prompt && tokenState.accessToken && Date.now() < tokenState.expiresAt - 30_000) {
    return tokenState.accessToken;
  }
  const { clientId } = loadOneDriveConfig();
  if (!clientId) {
    throw new Error("Configure o Client ID do OneDrive nas configurações da estante (Avançado).");
  }

  if (tokenState.refreshToken && !prompt) {
    const refreshed = await refreshOneDriveAccessToken(clientId);
    if (refreshed) return refreshed;
  }

  if (silent) {
    if (isOneDriveLinked()) {
      saveOneDriveLinkState({ sessionExpired: true, lastError: "Sessão expirada — toque para reconectar." });
    }
    throw new Error("Sessão do OneDrive expirada.");
  }

  const redirectUri = getOneDriveRedirectUri();
  const state = randomBase64Url(16);
  const verifier = randomBase64Url(48);
  const challenge = computePkceChallengeSync(verifier);

  const authParams = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    response_mode: "query",
    scope: ONEDRIVE_SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  if (prompt) authParams.set("prompt", prompt);

  const authUrl = `${AUTH_ENDPOINT}?${authParams.toString()}`;
  const popup = globalThis.open(
    authUrl,
    "releaf_onedrive_auth",
    "width=520,height=640,menubar=no,toolbar=no,location=yes,status=no",
  );
  if (!popup) {
    throw new Error("Permita popups no navegador para conectar sua conta Microsoft.");
  }

  try {
    localStorage.removeItem(AUTH_RESULT_STORAGE_KEY);
  } catch {
    // Ignore
  }

  const authCode = await new Promise((resolve, reject) => {
    let settled = false;
    let timeoutId = null;
    let closePollId = null;
    let closeGraceId = null;
    let bc = null;

    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      globalThis.removeEventListener?.("message", onWindowMsg);
      globalThis.removeEventListener?.("storage", onStorage);
      clearTimeout(timeoutId);
      clearInterval(closePollId);
      clearTimeout(closeGraceId);
      try {
        bc?.close();
      } catch {
        // Ignore
      }
      try {
        localStorage.removeItem(AUTH_RESULT_STORAGE_KEY);
      } catch {
        // Ignore
      }
      fn(val);
    };

    const handlePayload = (data) => {
      if (!data || data.type !== "RELEAF_ONEDRIVE_AUTH") return;
      if (data.state !== state) return;
      if (data.error || !data.code) {
        finish(reject, new Error(data.errorDescription || data.error || "Autorização cancelada."));
        return;
      }
      finish(resolve, data.code);
    };

    const onWindowMsg = (e) => {
      if (e.origin !== globalThis.location?.origin) return;
      handlePayload(e.data);
    };

    const onStorage = (e) => {
      if (e.key !== AUTH_RESULT_STORAGE_KEY || !e.newValue) return;
      try {
        handlePayload(JSON.parse(e.newValue));
      } catch {
        // Ignore malformed storage message
      }
    };

    globalThis.addEventListener?.("message", onWindowMsg);
    globalThis.addEventListener?.("storage", onStorage);

    if (typeof BroadcastChannel === "function") {
      try {
        bc = new BroadcastChannel(AUTH_CHANNEL_NAME);
        bc.onmessage = (e) => handlePayload(e.data);
      } catch {
        bc = null;
      }
    }

    closePollId = setInterval(() => {
      try {
        if (popup.closed && !closeGraceId) {
          closeGraceId = setTimeout(() => {
            try {
              const raw = localStorage.getItem(AUTH_RESULT_STORAGE_KEY);
              if (raw) handlePayload(JSON.parse(raw));
            } catch {
              // Ignore
            }
            finish(reject, new Error("Autorização cancelada."));
          }, 1200);
        }
      } catch {
        // Ignore COOP access checks on popup.closed
      }
    }, 400);

    timeoutId = setTimeout(() => {
      finish(reject, new Error("Tempo esgotado na autorização do OneDrive."));
    }, 180_000);
  });

  const tokenBody = new URLSearchParams({
    client_id: clientId,
    grant_type: "authorization_code",
    code: authCode,
    redirect_uri: redirectUri,
    code_verifier: verifier,
    scope: ONEDRIVE_SCOPES,
  });

  const tokenRes = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenBody.toString(),
  });
  const tokenJson = await tokenRes.json().catch(() => null);
  if (!tokenRes.ok || !tokenJson?.access_token) {
    throw new Error(tokenJson?.error_description || tokenJson?.error || "Falha ao autenticar no OneDrive.");
  }

  const expiresIn = Math.max(60, Number(tokenJson.expires_in) || 3600);
  tokenState.accessToken = tokenJson.access_token;
  tokenState.expiresAt = Date.now() + expiresIn * 1000;
  if (tokenJson.refresh_token) {
    tokenState.refreshToken = tokenJson.refresh_token;
  }
  persistOneDriveToken();
  saveOneDriveLinkState({ linked: true, sessionExpired: false, lastError: "" });
  return tokenState.accessToken;
}

async function fetchOneDriveProfile({ silent = true } = {}) {
  try {
    const res = await graphFetch("/me?$select=id,displayName,mail,userPrincipalName", {}, { silent });
    if (!res.ok) return null;
    const json = await res.json();
    const accountId = json?.id ? String(json.id) : null;
    const accountEmail = String(json?.mail || json?.userPrincipalName || "");
    const accountName = String(json?.displayName || "");
    if (accountId || accountEmail) {
      saveOneDriveLinkState({ accountId, accountEmail, accountName });
    }
    return { accountId, accountEmail, accountName };
  } catch {
    return null;
  }
}

export async function connectOneDrive({ prompt = "select_account" } = {}) {
  if (!isOneDriveConfigured()) {
    return { ok: false, reason: "unconfigured" };
  }
  if (globalThis.navigator?.onLine === false) {
    return { ok: false, reason: "offline" };
  }
  try {
    const prevAccountId = getOneDriveLinkState().accountId;
    await ensureOneDriveToken({ prompt });
    const profile = await fetchOneDriveProfile({ silent: true });
    saveOneDriveLinkState({ linked: true, sessionExpired: false, lastError: "" });
    return {
      ok: true,
      profile,
      accountChanged: Boolean(prevAccountId && profile?.accountId && prevAccountId !== profile.accountId),
    };
  } catch (err) {
    return { ok: false, reason: "error", error: err };
  }
}

export async function disconnectOneDrive() {
  clearOneDriveToken();
  saveSyncedDocStamps({});
  saveOneDriveLinkState({
    linked: false,
    sessionExpired: false,
    lastSyncedAt: 0,
    lastError: "",
    accountId: null,
    accountEmail: "",
    accountName: "",
  });
  return { ok: true };
}

async function graphFetch(path, options = {}, { retryAuth = true, silent = false } = {}) {
  const token = await ensureOneDriveToken({ silent });
  const headers = new Headers(options.headers || {});
  headers.set("Authorization", `Bearer ${token}`);
  const url = path.startsWith("http") ? path : `${GRAPH_BASE}${path}`;
  const res = await fetch(url, { ...options, headers });

  if (res.status === 401 && retryAuth) {
    clearOneDriveToken({ keepRefresh: true });
    let freshToken = null;
    if (tokenState.refreshToken) {
      try {
        // Try silent refresh_token exchange first even for interactive requests
        freshToken = await ensureOneDriveToken({ silent: true });
      } catch {
        freshToken = null;
      }
    }
    if (!freshToken && !silent) {
      freshToken = await ensureOneDriveToken({ silent: false, prompt: "select_account" });
    }
    if (freshToken) {
      headers.set("Authorization", `Bearer ${freshToken}`);
      return fetch(url, { ...options, headers });
    }
    if (isOneDriveLinked()) {
      saveOneDriveLinkState({ sessionExpired: true, lastError: "Sessão expirada — toque para reconectar." });
    }
  }
  return res;
}

async function graphFetchContent(contentPath, metaPath, { silent = false } = {}) {
  let contentStatus = 0;
  try {
    const contentRes = await graphFetch(contentPath, {}, { silent });
    contentStatus = contentRes.status;
    if (contentRes.ok) {
      return {
        ok: true,
        status: contentRes.status,
        response: contentRes,
        etag: contentRes.headers?.get?.("ETag") || null,
      };
    }
    if (contentRes.status === 401 || contentRes.status === 403 || contentRes.status === 404) {
      return { ok: false, status: contentRes.status, response: contentRes, etag: null };
    }
  } catch (err) {
    // /content issues a 302 cross-origin redirect with Authorization header which browsers may block via CORS
    if (String(err?.message || "").includes("Sessão do OneDrive expirada")) {
      throw err;
    }
  }

  const metaRes = await graphFetch(metaPath, {}, { silent });
  if (metaRes.status === 401 || metaRes.status === 403 || metaRes.status === 404) {
    return { ok: false, status: metaRes.status, response: metaRes, etag: null };
  }
  if (!metaRes.ok) {
    return {
      ok: false,
      status: metaRes.status || contentStatus || 500,
      response: metaRes,
      etag: null,
    };
  }
  const meta = await metaRes.json();
  const dlUrl = meta?.["@microsoft.graph.downloadUrl"];
  const etag = meta?.eTag || meta?.["@odata.etag"] || null;
  if (!dlUrl) {
    return { ok: false, status: 500, response: null, etag, meta };
  }
  const dlRes = await fetch(dlUrl);
  if (!dlRes.ok) {
    return { ok: false, status: dlRes.status, response: dlRes, etag, meta };
  }
  return { ok: true, status: dlRes.status, response: dlRes, etag, meta };
}

export async function listOneDriveFolder(folderId = null, { query = "" } = {}) {
  if (!isOneDriveConfigured()) {
    return { ok: false, reason: "unconfigured", items: [] };
  }
  if (globalThis.navigator?.onLine === false) {
    return { ok: false, reason: "offline", items: [] };
  }

  try {
    const select = "id,name,size,folder,file,lastModifiedDateTime,@microsoft.graph.downloadUrl";
    const trimmed = String(query || "").trim();
    const safeSearch = trimmed.replace(/['%#/\\?]/g, " ").trim();
    let nextUrl = safeSearch
      ? `/me/drive/root/search(q='${encodeURIComponent(safeSearch)}')?$select=${encodeURIComponent(select)}&$top=80`
      : folderId
        ? `/me/drive/items/${encodeURIComponent(folderId)}/children?$select=${encodeURIComponent(select)}&$top=200`
        : `/me/drive/root/children?$select=${encodeURIComponent(select)}&$top=200`;

    const raw = [];
    let pages = 0;
    while (nextUrl && pages < 5) {
      const res = await graphFetch(nextUrl);
      if (res.status === 401 || res.status === 403) {
        return { ok: false, reason: "permission-denied", items: [] };
      }
      if (!res.ok) {
        return { ok: false, reason: "error", items: [] };
      }
      const json = await res.json();
      if (Array.isArray(json?.value)) raw.push(...json.value);
      nextUrl = typeof json?.["@odata.nextLink"] === "string" ? json["@odata.nextLink"] : null;
      pages++;
    }

    const items = raw
      .filter((entry) => Boolean(entry?.folder) || SUPPORTED_EXT_RE.test(entry?.name || ""))
      .map((entry) => ({
        id: entry.id,
        name: entry.name || "documento",
        size: Number(entry.size || 0),
        isFolder: Boolean(entry.folder),
        childCount: Number(entry.folder?.childCount || 0),
        mimeType: entry.file?.mimeType || "application/octet-stream",
        downloadUrl: entry["@microsoft.graph.downloadUrl"] || "",
        lastModified: entry.lastModifiedDateTime || "",
      }))
      .sort((a, b) => {
        if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
        return a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" });
      });

    return { ok: true, items };
  } catch (err) {
    return { ok: false, reason: "error", error: err, items: [] };
  }
}

export async function downloadOneDriveFile(itemId, { name = "documento", mimeType = "", downloadUrl = "", silent = false } = {}) {
  if (!itemId) {
    return { ok: false, reason: "not-found", file: null };
  }
  if (!isOneDriveConfigured()) {
    return { ok: false, reason: "unconfigured", file: null };
  }
  if (globalThis.navigator?.onLine === false) {
    return { ok: false, reason: "offline", file: null };
  }

  try {
    let resolvedName = name;
    let resolvedMime = mimeType;
    let fileRes = null;

    if (downloadUrl) {
      try {
        const directRes = await fetch(downloadUrl);
        if (directRes.ok) fileRes = directRes;
      } catch {
        // Fall back to Graph /content + metadata downloadUrl below
      }
    }

    if (!fileRes) {
      const isAppPath = String(itemId).startsWith("path:");
      const contentPath = isAppPath
        ? `/me/drive/special/approot:/${encodeAppPath(itemId.slice(5))}:/content`
        : `/me/drive/items/${encodeURIComponent(itemId)}/content`;
      const metaPath = isAppPath
        ? `/me/drive/special/approot:/${encodeAppPath(itemId.slice(5))}`
        : `/me/drive/items/${encodeURIComponent(itemId)}`;

      const fetched = await graphFetchContent(contentPath, metaPath, { silent });
      if (!fetched.ok) {
        if (fetched.status === 401 || fetched.status === 403) {
          return { ok: false, reason: "permission-denied", file: null };
        }
        if (fetched.status === 404) {
          return { ok: false, reason: "not-found", file: null };
        }
        return {
          ok: false,
          reason: "error",
          error: new Error(`HTTP ${fetched.status}`),
          file: null,
        };
      }
      fileRes = fetched.response;
      if (fetched.meta) {
        resolvedName = fetched.meta.name || resolvedName;
        resolvedMime = fetched.meta.file?.mimeType || resolvedMime;
      }
    }

    const blob = await fileRes.blob();
    const finalType = resolvedMime || blob.type || "application/octet-stream";
    const file = new File([blob], resolvedName || "documento", {
      type: finalType,
      lastModified: Date.now(),
    });
    if (!String(itemId).startsWith("path:")) {
      attachFileSource(file, {
        kind: "onedrive",
        onedriveItemId: itemId,
        name: file.name,
        mimeType: file.type,
      });
    }
    return { ok: true, reason: null, file };
  } catch (err) {
    const expired = String(err?.message || "").includes("expirada");
    return { ok: false, reason: expired ? "session-expired" : "error", error: err, file: null };
  }
}

export async function uploadOneDriveAppFile(
  relPath,
  data,
  { contentType = "application/octet-stream", ifMatch = null, onProgress = null, silent = false } = {},
) {
  const encodedPath = encodeAppPath(relPath);
  const blob = data instanceof Blob ? data : new Blob([data], { type: contentType });
  const totalSize = blob.size;

  if (totalSize <= SIMPLE_UPLOAD_MAX_BYTES) {
    const headers = { "Content-Type": contentType };
    if (ifMatch) headers["If-Match"] = ifMatch;
    const res = await graphFetch(
      `/me/drive/special/approot:/${encodedPath}:/content`,
      {
        method: "PUT",
        headers,
        body: blob,
      },
      { silent },
    );
    if (res.status === 412) {
      return { ok: false, status: 412, reason: "conflict", item: null };
    }
    if (res.status === 401 || res.status === 403) {
      return { ok: false, status: res.status, reason: "permission-denied", item: null };
    }
    if (!res.ok) {
      return { ok: false, status: res.status, reason: "error", item: null };
    }
    const item = await res.json().catch(() => null);
    onProgress?.(totalSize, totalSize);
    return {
      ok: true,
      status: res.status,
      item,
      etag: item?.eTag || item?.["@odata.etag"] || res.headers?.get?.("ETag") || null,
    };
  }

  // Resumable chunked upload session for files > 3.5 MB
  const sessionRes = await graphFetch(
    `/me/drive/special/approot:/${encodedPath}:/createUploadSession`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        item: {
          "@microsoft.graph.conflictBehavior": "replace",
        },
      }),
    },
    { silent },
  );
  if (sessionRes.status === 401 || sessionRes.status === 403) {
    return { ok: false, status: sessionRes.status, reason: "permission-denied", item: null };
  }
  if (!sessionRes.ok) {
    return { ok: false, status: sessionRes.status, reason: "error", item: null };
  }
  const sessionJson = await sessionRes.json();
  const uploadUrl = sessionJson?.uploadUrl;
  if (!uploadUrl) {
    return { ok: false, status: 500, reason: "error", item: null };
  }

  let start = 0;
  let finalItem = null;
  while (start < totalSize) {
    const end = Math.min(start + UPLOAD_CHUNK_BYTES, totalSize);
    const chunk = blob.slice(start, end);
    const range = `bytes ${start}-${end - 1}/${totalSize}`;
    // IMPORTANT: Do NOT include Authorization header on pre-authenticated uploadUrl PUTs
    const chunkRes = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Range": range,
      },
      body: chunk,
    });
    if (chunkRes.status === 200 || chunkRes.status === 201) {
      finalItem = await chunkRes.json().catch(() => null);
      onProgress?.(end, totalSize);
      break;
    }
    if (chunkRes.status !== 202) {
      return { ok: false, status: chunkRes.status, reason: "error", item: null };
    }
    onProgress?.(end, totalSize);
    start = end;
  }

  return {
    ok: true,
    status: 201,
    item: finalItem,
    etag: finalItem?.eTag || finalItem?.["@odata.etag"] || null,
  };
}

export async function deleteOneDriveAppItem(itemIdOrRelPath, { silent = false } = {}) {
  try {
    const target = String(itemIdOrRelPath || "");
    if (!target) return { ok: true };
    const endpoint = target.startsWith("path:")
      ? `/me/drive/special/approot:/${encodeAppPath(target.slice(5))}`
      : `/me/drive/items/${encodeURIComponent(target)}`;
    const res = await graphFetch(endpoint, { method: "DELETE" }, { silent });
    if (res.ok || res.status === 404) return { ok: true };
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "permission-denied" };
    return { ok: false, reason: "error" };
  } catch (err) {
    return { ok: false, reason: "error", error: err };
  }
}

export async function listOneDriveAppBooks({ silent = false } = {}) {
  if (!isOneDriveConfigured()) return { ok: false, reason: "unconfigured", items: [] };
  if (globalThis.navigator?.onLine === false) return { ok: false, reason: "offline", items: [] };
  try {
    const select = "id,name,size,file,lastModifiedDateTime,@microsoft.graph.downloadUrl";
    const res = await graphFetch(
      `/me/drive/special/approot:/books:/children?$select=${encodeURIComponent(select)}&$top=200`,
      {},
      { silent },
    );
    if (res.status === 404) return { ok: true, items: [] };
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "permission-denied", items: [] };
    if (!res.ok) return { ok: false, reason: "error", items: [] };
    const json = await res.json();
    const items = (Array.isArray(json?.value) ? json.value : []).map((entry) => ({
      id: entry.id,
      name: entry.name || "documento",
      size: Number(entry.size || 0),
      mimeType: entry.file?.mimeType || "application/octet-stream",
      downloadUrl: entry["@microsoft.graph.downloadUrl"] || "",
      lastModified: entry.lastModifiedDateTime || "",
    }));
    return { ok: true, items };
  } catch (err) {
    return { ok: false, reason: "error", error: err, items: [] };
  }
}

function emptyDiffStats() {
  return {
    changed: false,
    changedDocs: [],
    changedAnnotsDocs: [],
    changedBookmarksDocs: [],
    changedReadingDocs: [],
    changedMetaDocs: [],
  };
}

function mergeDiffStats(a, b) {
  const annots = new Set([...(a.changedAnnotsDocs || []), ...(b.changedAnnotsDocs || [])]);
  const bms = new Set([...(a.changedBookmarksDocs || []), ...(b.changedBookmarksDocs || [])]);
  const reading = new Set([...(a.changedReadingDocs || []), ...(b.changedReadingDocs || [])]);
  const meta = new Set([...(a.changedMetaDocs || []), ...(b.changedMetaDocs || [])]);
  const docs = new Set([...annots, ...bms, ...reading, ...meta]);
  return {
    changed: docs.size > 0,
    changedDocs: [...docs],
    changedAnnotsDocs: [...annots],
    changedBookmarksDocs: [...bms],
    changedReadingDocs: [...reading],
    changedMetaDocs: [...meta],
  };
}

function dataUrlToBlob(dataUrl) {
  const parts = String(dataUrl || "").split(",");
  if (parts.length < 2) return null;
  const mimeMatch = /data:([^;]+);base64/i.exec(parts[0]);
  const mime = mimeMatch ? mimeMatch[1] : "image/jpeg";
  const bin = atob(parts[1]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function blobToDataUrl(blob) {
  return new Promise((resolve) => {
    try {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    } catch {
      resolve(null);
    }
  });
}

async function runOneDriveSyncRound({ appVersion, silent, forceOverwrite }) {
  let diff = emptyDiffStats();
  let mergedFromOneDrive = null;
  let remoteIndex = null;
  let remoteEtag = null;
  let localSyncedStamps = loadSyncedDocStamps();

  if (!forceOverwrite) {
    const idxFetch = await graphFetchContent(
      `/me/drive/special/approot:/${INDEX_SYNC_FILENAME}:/content`,
      `/me/drive/special/approot:/${INDEX_SYNC_FILENAME}`,
      { silent },
    );

    if (idxFetch.status === 401 || idxFetch.status === 403) {
      return { ok: false, reason: "permission-denied" };
    }

    if (idxFetch.ok) {
      remoteEtag = idxFetch.etag;
      const text = await idxFetch.response.text();
      if (text && text.trim()) {
        try {
          remoteIndex = JSON.parse(text);
        } catch {
          return {
            ok: false,
            reason: "remote-read-error",
            error: new Error("Índice remoto do OneDrive corrompido ou ilegível."),
          };
        }
        const compat = getBackupCompatibility(remoteIndex);
        if (compat === "incompatible-version") {
          return {
            ok: false,
            reason: "incompatible-schema",
            error: new Error("Dados na nuvem pertencem a uma versão mais recente do Releaf."),
          };
        }
        if (compat !== "ok") {
          return {
            ok: false,
            reason: "remote-read-error",
            error: new Error("Formato inválido no índice remoto do OneDrive."),
          };
        }
      }
    } else if (idxFetch.status === 404) {
      // Check legacy v1 releaf-sync.json for seamless migration
      const legacyFetch = await graphFetchContent(
        `/me/drive/special/approot:/${LEGACY_SYNC_FILENAME}:/content`,
        `/me/drive/special/approot:/${LEGACY_SYNC_FILENAME}`,
        { silent },
      );
      if (legacyFetch.status === 401 || legacyFetch.status === 403) {
        return { ok: false, reason: "permission-denied" };
      }
      if (legacyFetch.ok) {
        const legacyText = await legacyFetch.response.text();
        if (legacyText && legacyText.trim()) {
          let parsedLegacy = null;
          try {
            parsedLegacy = JSON.parse(legacyText);
          } catch {
            return {
              ok: false,
              reason: "remote-read-error",
              error: new Error("Backup legado do OneDrive está malformado."),
            };
          }
          const compat = getBackupCompatibility(parsedLegacy);
          if (compat === "incompatible-version") {
            return { ok: false, reason: "incompatible-schema" };
          }
          if (compat !== "ok") {
            return { ok: false, reason: "remote-read-error" };
          }
          mergedFromOneDrive = await importReleafBackupPayload(parsedLegacy, { mode: "merge" });
          diff = mergeDiffStats(diff, mergedFromOneDrive);
        }
      } else if (legacyFetch.status !== 404) {
        return {
          ok: false,
          reason: "remote-read-error",
          error: new Error(`HTTP ${legacyFetch.status}`),
        };
      }
    } else {
      return {
        ok: false,
        reason: "remote-read-error",
        error: new Error(`HTTP ${idxFetch.status}`),
      };
    }

    if (remoteIndex) {
      mergedFromOneDrive = await importReleafBackupPayload(remoteIndex, { mode: "merge" });
      diff = mergeDiffStats(diff, mergedFromOneDrive);

      // Pull only per-doc files whose remote stamp changed or that we never synced before
      const remoteDocStamps = remoteIndex.docStamps && typeof remoteIndex.docStamps === "object"
        ? remoteIndex.docStamps
        : {};
      const tombstones = remoteIndex.tombstones || {};
      const keysToPull = Object.entries(remoteDocStamps)
        .filter(([k, rStamp]) => Number(rStamp || 0) !== Number(localSyncedStamps[k] || 0))
        .map(([k]) => k);

      for (const k of keysToPull) {
        const relDocPath = `docs/${sanitizeDocKeyForFilename(k)}.json`;
        const docFetch = await graphFetchContent(
          `/me/drive/special/approot:/${encodeAppPath(relDocPath)}:/content`,
          `/me/drive/special/approot:/${encodeAppPath(relDocPath)}`,
          { silent },
        );
        if (!docFetch.ok) {
          if (docFetch.status === 404) continue;
          if (docFetch.status === 401 || docFetch.status === 403) {
            return { ok: false, reason: "permission-denied" };
          }
          return {
            ok: false,
            reason: "remote-read-error",
            error: new Error(`Falha ao ler notas remotas (${docFetch.status})`),
          };
        }
        try {
          const docPayload = JSON.parse(await docFetch.response.text());
          const docRes = await importReleafDocPayload(docPayload, { tombstones });
          if (docRes.annotsChanged) diff = mergeDiffStats(diff, { changedAnnotsDocs: [k] });
          if (docRes.bookmarksChanged) diff = mergeDiffStats(diff, { changedBookmarksDocs: [k] });
        } catch {
          return {
            ok: false,
            reason: "remote-read-error",
            error: new Error("Arquivo de notas remoto corrompido."),
          };
        }
      }

      // Opportunistically pull missing covers (best-effort)
      for (const inc of remoteIndex.libraryMeta || []) {
        if (!inc?.key || !inc.hasCloudCover) continue;
        const localMeta = await idbGetLibraryMeta(inc.key);
        if (localMeta && !localMeta.coverDataUrl) {
          try {
            const relCover = `covers/${sanitizeDocKeyForFilename(inc.key)}.jpg`;
            const covFetch = await graphFetchContent(
              `/me/drive/special/approot:/${encodeAppPath(relCover)}:/content`,
              `/me/drive/special/approot:/${encodeAppPath(relCover)}`,
              { silent: true },
            );
            if (covFetch.ok) {
              const dataUrl = await blobToDataUrl(await covFetch.response.blob());
              if (dataUrl) {
                await idbSaveLibraryMeta({ ...localMeta, coverDataUrl: dataUrl });
                diff = mergeDiffStats(diff, { changedMetaDocs: [inc.key] });
              }
            }
          } catch {
            // Cover fetch is best-effort
          }
        }
      }
    }
  }

  // Export updated local index and push changed per-doc payloads
  const nextIndex = await exportReleafSyncIndex(appVersion);
  const remoteStamps = remoteIndex?.docStamps && typeof remoteIndex.docStamps === "object"
    ? remoteIndex.docStamps
    : {};

  // Opportunistically upload missing cloud covers
  for (const m of nextIndex.libraryMeta) {
    if (m.hasCloudCover) continue;
    const fullMeta = await idbGetLibraryMeta(m.key);
    if (fullMeta?.coverDataUrl) {
      const blob = dataUrlToBlob(fullMeta.coverDataUrl);
      if (blob && blob.size <= 250_000) {
        try {
          const upCov = await uploadOneDriveAppFile(
            `covers/${sanitizeDocKeyForFilename(m.key)}.jpg`,
            blob,
            { contentType: blob.type || "image/jpeg", silent: true },
          );
          if (upCov.ok) {
            m.hasCloudCover = true;
            await idbSaveLibraryMeta({ ...fullMeta, hasCloudCover: true });
          }
        } catch {
          // Best-effort cover upload
        }
      }
    }
  }

  const keysToPush = new Set();
  for (const [k, lStamp] of Object.entries(nextIndex.docStamps || {})) {
    if (forceOverwrite || !remoteIndex || Number(lStamp || 0) !== Number(remoteStamps[k] || 0)) {
      keysToPush.add(k);
    }
  }
  for (const k of diff.changedAnnotsDocs) keysToPush.add(k);
  for (const k of diff.changedBookmarksDocs) keysToPush.add(k);

  for (const k of keysToPush) {
    const docPayload = await exportReleafDocPayload(k);
    if (!docPayload) continue;
    const upDoc = await uploadOneDriveAppFile(
      `docs/${sanitizeDocKeyForFilename(k)}.json`,
      JSON.stringify(docPayload),
      { contentType: "application/json; charset=utf-8", silent },
    );
    if (!upDoc.ok) {
      return { ok: false, reason: upDoc.reason || "error" };
    }
  }

  const upIdx = await uploadOneDriveAppFile(
    INDEX_SYNC_FILENAME,
    JSON.stringify(nextIndex),
    {
      contentType: "application/json; charset=utf-8",
      ifMatch: forceOverwrite ? null : remoteEtag,
      silent,
    },
  );
  if (upIdx.status === 412) {
    return { ok: false, reason: "etag-conflict" };
  }
  if (!upIdx.ok) {
    return { ok: false, reason: upIdx.reason || "error" };
  }

  saveSyncedDocStamps(nextIndex.docStamps || {});
  const syncedAt = Date.now();
  saveOneDriveLinkState({
    linked: true,
    sessionExpired: false,
    lastSyncedAt: syncedAt,
    lastError: "",
  });

  return {
    ok: true,
    mergedFromOneDrive,
    ...diff,
    exportedDocs: nextIndex.libraryMeta.length,
    syncedAt,
  };
}

export async function syncBackupWithOneDrive({ appVersion = "0.10.2", silent = false, forceOverwrite = false } = {}) {
  if (!isOneDriveConfigured()) {
    return { ok: false, reason: "unconfigured" };
  }
  if (globalThis.navigator?.onLine === false) {
    return { ok: false, reason: "offline" };
  }

  try {
    let res = await runOneDriveSyncRound({ appVersion, silent, forceOverwrite });
    if (!res.ok && res.reason === "etag-conflict" && !forceOverwrite) {
      // Retry once after resolving concurrent remote update
      res = await runOneDriveSyncRound({ appVersion, silent, forceOverwrite: false });
    }
    if (!res.ok && res.reason && res.reason !== "offline") {
      saveOneDriveLinkState({
        lastError: res.error?.message || (res.reason === "permission-denied" ? "Permissão negada." : "Falha ao sincronizar."),
      });
    }
    return res;
  } catch (err) {
    const expired = String(err?.message || "").includes("expirada");
    saveOneDriveLinkState({
      sessionExpired: expired || getOneDriveLinkState().sessionExpired,
      lastError: err?.message || "Erro ao sincronizar no OneDrive.",
    });
    return {
      ok: false,
      reason: expired ? "session-expired" : "error",
      error: err,
    };
  }
}
