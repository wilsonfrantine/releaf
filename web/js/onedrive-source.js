/** Microsoft OneDrive integration (OAuth 2.0 PKCE + Microsoft Graph REST API, zero external SDK). */

import { attachFileSource } from "./sources.js";
import {
  exportReleafBackupPayload,
  importReleafBackupPayload,
  isValidReleafBackup,
  sha256Hex,
} from "./storage.js";

const ONEDRIVE_SCOPES = "Files.Read Files.ReadWrite.AppFolder";
const CONFIG_STORAGE_KEY = "releaf-onedrive-config";
const STATE_STORAGE_KEY = "releaf-onedrive-state";
const SYNC_FILENAME = "releaf-sync.json";

const AUTH_ENDPOINT = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
const TOKEN_ENDPOINT = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
const GRAPH_BASE = "https://graph.microsoft.com/v1.0";

const DEFAULT_ONEDRIVE_CONFIG = {
  clientId: "50e34465-d16f-4ab4-9989-fee90772d3f1",
};

const SUPPORTED_EXT_RE = /\.(pdf|epub|md|markdown|txt)$/i;

const tokenState = {
  accessToken: null,
  expiresAt: 0,
};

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
  return loadOneDriveConfig();
}

export function isOneDriveConfigured() {
  return Boolean(loadOneDriveConfig().clientId);
}

export function clearOneDriveToken() {
  tokenState.accessToken = null;
  tokenState.expiresAt = 0;
}

export function hasOneDriveToken() {
  return Boolean(tokenState.accessToken && Date.now() < tokenState.expiresAt - 30_000);
}

export function getOneDriveLinkState() {
  try {
    const raw = localStorage.getItem(STATE_STORAGE_KEY);
    if (!raw) return { linked: false, lastSyncedAt: 0 };
    const parsed = JSON.parse(raw);
    return {
      linked: Boolean(parsed?.linked),
      lastSyncedAt: Number(parsed?.lastSyncedAt || 0),
    };
  } catch {
    return { linked: false, lastSyncedAt: 0 };
  }
}

function saveOneDriveLinkState(patch) {
  const next = { ...getOneDriveLinkState(), ...patch };
  try {
    if (!next.linked && !next.lastSyncedAt) {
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

async function computePkceChallenge(verifier) {
  const encoded = new TextEncoder().encode(verifier);
  if (globalThis.crypto?.subtle?.digest) {
    try {
      const digest = await globalThis.crypto.subtle.digest("SHA-256", encoded);
      return bytesToBase64Url(new Uint8Array(digest));
    } catch {
      // Fallback below
    }
  }
  return bytesToBase64Url(hexToBytes(sha256Hex(encoded)));
}

export function _setMockOneDriveTokenForTest(token, expiresInSec = 3600) {
  tokenState.accessToken = token;
  tokenState.expiresAt = Date.now() + expiresInSec * 1000;
  if (token) saveOneDriveLinkState({ linked: true });
}

export async function ensureOneDriveToken({ prompt = "" } = {}) {
  if (tokenState.accessToken && Date.now() < tokenState.expiresAt - 30_000) {
    return tokenState.accessToken;
  }
  const { clientId } = loadOneDriveConfig();
  if (!clientId) {
    throw new Error("Configure o Client ID do OneDrive nas configurações da estante (Avançado).");
  }

  const redirectUri = getOneDriveRedirectUri();
  const state = randomBase64Url(16);
  const verifier = randomBase64Url(48);
  const challenge = await computePkceChallenge(verifier);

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

  const authCode = await new Promise((resolve, reject) => {
    let settled = false;
    let timeoutId = null;
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      globalThis.removeEventListener("message", onMsg);
      clearTimeout(timeoutId);
      fn(val);
    };

    const onMsg = (e) => {
      if (e.origin !== globalThis.location.origin) return;
      const data = e.data;
      if (!data || data.type !== "RELEAF_ONEDRIVE_AUTH") return;
      if (data.state !== state) return;
      if (data.error || !data.code) {
        finish(reject, new Error(data.errorDescription || data.error || "Autorização cancelada."));
        return;
      }
      finish(resolve, data.code);
    };

    globalThis.addEventListener("message", onMsg);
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
  saveOneDriveLinkState({ linked: true });
  return tokenState.accessToken;
}

export async function connectOneDrive() {
  if (!isOneDriveConfigured()) {
    return { ok: false, reason: "unconfigured" };
  }
  if (globalThis.navigator?.onLine === false) {
    return { ok: false, reason: "offline" };
  }
  try {
    await ensureOneDriveToken({ prompt: "select_account" });
    saveOneDriveLinkState({ linked: true });
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: "error", error: err };
  }
}

export async function disconnectOneDrive() {
  clearOneDriveToken();
  saveOneDriveLinkState({ linked: false, lastSyncedAt: 0 });
  return { ok: true };
}

async function graphFetch(path, options = {}, { retryAuth = true } = {}) {
  const token = await ensureOneDriveToken();
  const headers = new Headers(options.headers || {});
  headers.set("Authorization", `Bearer ${token}`);
  const url = path.startsWith("http") ? path : `${GRAPH_BASE}${path}`;
  const res = await fetch(url, { ...options, headers });

  if (res.status === 401 && retryAuth) {
    clearOneDriveToken();
    const freshToken = await ensureOneDriveToken({ prompt: "select_account" });
    headers.set("Authorization", `Bearer ${freshToken}`);
    return fetch(url, { ...options, headers });
  }
  return res;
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
    const endpoint = trimmed
      ? `/me/drive/root/search(q='${encodeURIComponent(trimmed.replace(/'/g, "''"))}')?$select=${encodeURIComponent(select)}&$top=80`
      : folderId
        ? `/me/drive/items/${encodeURIComponent(folderId)}/children?$select=${encodeURIComponent(select)}&$top=200`
        : `/me/drive/root/children?$select=${encodeURIComponent(select)}&$top=200`;

    const res = await graphFetch(endpoint);
    if (res.status === 401 || res.status === 403) {
      return { ok: false, reason: "permission-denied", items: [] };
    }
    if (!res.ok) {
      return { ok: false, reason: "error", items: [] };
    }

    const json = await res.json();
    const raw = Array.isArray(json?.value) ? json.value : [];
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

export async function downloadOneDriveFile(itemId, { name = "documento", mimeType = "", downloadUrl = "" } = {}) {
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
    let resolvedUrl = downloadUrl;
    let resolvedName = name;
    let resolvedMime = mimeType;
    let fileRes = null;

    if (resolvedUrl) {
      try {
        const directRes = await fetch(resolvedUrl);
        if (directRes.ok) fileRes = directRes;
      } catch {
        // Fall back to Graph /content or fresh item metadata below
      }
    }

    if (!fileRes) {
      const contentRes = await graphFetch(`/me/drive/items/${encodeURIComponent(itemId)}/content`);
      if (contentRes.ok) {
        fileRes = contentRes;
      } else if (contentRes.status === 401 || contentRes.status === 403) {
        return { ok: false, reason: "permission-denied", file: null };
      } else {
        const metaRes = await graphFetch(`/me/drive/items/${encodeURIComponent(itemId)}`);
        if (metaRes.status === 404) {
          return { ok: false, reason: "not-found", file: null };
        }
        if (metaRes.ok) {
          const meta = await metaRes.json();
          resolvedUrl = meta?.["@microsoft.graph.downloadUrl"] || "";
          resolvedName = meta?.name || resolvedName;
          resolvedMime = meta?.file?.mimeType || resolvedMime;
          if (resolvedUrl) {
            const retryRes = await fetch(resolvedUrl);
            if (retryRes.ok) fileRes = retryRes;
          }
        }
        if (!fileRes) {
          return {
            ok: false,
            reason: contentRes.status === 404 ? "not-found" : "error",
            error: new Error(`HTTP ${contentRes.status}`),
            file: null,
          };
        }
      }
    }

    const blob = await fileRes.blob();
    const finalType = resolvedMime || blob.type || "application/octet-stream";
    const file = new File([blob], resolvedName || "documento", {
      type: finalType,
      lastModified: Date.now(),
    });
    attachFileSource(file, {
      kind: "onedrive",
      onedriveItemId: itemId,
      name: file.name,
      mimeType: file.type,
    });
    return { ok: true, reason: null, file };
  } catch (err) {
    return { ok: false, reason: "error", error: err, file: null };
  }
}

export async function syncBackupWithOneDrive({ appVersion = "0.9.0" } = {}) {
  if (!isOneDriveConfigured()) {
    return { ok: false, reason: "unconfigured" };
  }
  if (globalThis.navigator?.onLine === false) {
    return { ok: false, reason: "offline" };
  }

  try {
    let mergedFromOneDrive = null;
    const metaPath = `/me/drive/special/approot:/${encodeURIComponent(SYNC_FILENAME)}?$select=id,name,@microsoft.graph.downloadUrl`;
    const metaRes = await graphFetch(metaPath);
    if (metaRes.status === 401 || metaRes.status === 403) {
      return { ok: false, reason: "permission-denied" };
    }
    if (metaRes.ok) {
      const meta = await metaRes.json();
      const dlUrl = meta?.["@microsoft.graph.downloadUrl"];
      if (dlUrl) {
        const dlRes = await fetch(dlUrl);
        if (dlRes.ok) {
          try {
            const parsed = await dlRes.json();
            if (isValidReleafBackup(parsed)) {
              mergedFromOneDrive = await importReleafBackupPayload(parsed, { mode: "merge" });
            }
          } catch {
            // Overwrite malformed remote JSON below
          }
        }
      }
    }

    const payload = await exportReleafBackupPayload(appVersion);
    const putPath = `/me/drive/special/approot:/${encodeURIComponent(SYNC_FILENAME)}:/content`;
    const putRes = await graphFetch(putPath, {
      method: "PUT",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(payload, null, 2),
    });

    if (!putRes.ok) {
      return { ok: false, reason: putRes.status === 401 || putRes.status === 403 ? "permission-denied" : "error" };
    }

    const syncedAt = Date.now();
    saveOneDriveLinkState({ linked: true, lastSyncedAt: syncedAt });
    return {
      ok: true,
      mergedFromOneDrive,
      exportedDocs: payload.libraryMeta.length,
      syncedAt,
    };
  } catch (err) {
    return { ok: false, reason: "error", error: err };
  }
}
