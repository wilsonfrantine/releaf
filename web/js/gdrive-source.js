/** Google Drive integration (scope: drive.file + Google Picker, lazy-loaded on demand). */

import { attachFileSource } from "./sources.js";
import {
  exportReleafBackupPayload,
  importReleafBackupPayload,
  isValidReleafBackup,
} from "./storage.js";

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const CONFIG_STORAGE_KEY = "releaf-gdrive-config";
const STATE_STORAGE_KEY = "releaf-gdrive-state";
const TOKEN_STORAGE_KEY = "releaf-gdrive-token";
const DRIVE_SYNC_FILENAME = "releaf-sync.json";

const DEFAULT_GDRIVE_CONFIG = {
  clientId: "916507136450-1u7cvre1s2ijjqtf95rgkhvs1ajd4j6i.apps.googleusercontent.com",
  apiKey: "AIzaSyAljqALxBzCi_GBbnY5wxc219_xwEIR4kc",
};

const GIS_URL = "https://accounts.google.com/gsi/client";
const GAPI_URL = "https://apis.google.com/js/api.js";

let gisLoadPromise = null;
let gapiLoadPromise = null;
let pickerReadyPromise = null;

function loadPersistedDriveToken() {
  try {
    const raw = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return { accessToken: null, expiresAt: 0 };
    const parsed = JSON.parse(raw);
    const accessToken = typeof parsed?.accessToken === "string" ? parsed.accessToken : null;
    const expiresAt = Number(parsed?.expiresAt || 0);
    if (!accessToken || Date.now() >= expiresAt - 30_000) {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      return { accessToken: null, expiresAt: 0 };
    }
    return { accessToken, expiresAt };
  } catch {
    return { accessToken: null, expiresAt: 0 };
  }
}

const tokenState = loadPersistedDriveToken();

function persistDriveToken() {
  try {
    if (tokenState.accessToken && tokenState.expiresAt > Date.now()) {
      localStorage.setItem(
        TOKEN_STORAGE_KEY,
        JSON.stringify({ accessToken: tokenState.accessToken, expiresAt: tokenState.expiresAt }),
      );
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function loadCustomGdriveConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return { clientId: "", apiKey: "" };
    const parsed = JSON.parse(raw);
    return {
      clientId: String(parsed?.clientId || "").trim(),
      apiKey: String(parsed?.apiKey || "").trim(),
    };
  } catch {
    return { clientId: "", apiKey: "" };
  }
}

export function loadGdriveConfig() {
  const custom = loadCustomGdriveConfig();
  return {
    clientId: custom.clientId || DEFAULT_GDRIVE_CONFIG.clientId,
    apiKey: custom.apiKey || DEFAULT_GDRIVE_CONFIG.apiKey,
  };
}

export function saveGdriveConfig({ clientId = "", apiKey = "" } = {}) {
  const clean = {
    clientId: String(clientId || "").trim(),
    apiKey: String(apiKey || "").trim(),
  };
  try {
    if (!clean.clientId && !clean.apiKey) {
      localStorage.removeItem(CONFIG_STORAGE_KEY);
    } else {
      localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
  clearDriveToken();
  return loadGdriveConfig();
}

export function isGdriveConfigured() {
  const cfg = loadGdriveConfig();
  return Boolean(cfg.clientId && cfg.apiKey);
}

export function clearDriveToken() {
  tokenState.accessToken = null;
  tokenState.expiresAt = 0;
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function hasDriveToken() {
  if (!tokenState.accessToken) {
    const restored = loadPersistedDriveToken();
    tokenState.accessToken = restored.accessToken;
    tokenState.expiresAt = restored.expiresAt;
  }
  return Boolean(tokenState.accessToken && Date.now() < tokenState.expiresAt - 30_000);
}

export function getGdriveLinkState() {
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

function saveGdriveLinkState(patch) {
  const next = { ...getGdriveLinkState(), ...patch };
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

export function isGdriveLinked() {
  return getGdriveLinkState().linked;
}

export async function connectDrive() {
  if (!isGdriveConfigured()) {
    return { ok: false, reason: "unconfigured" };
  }
  if (globalThis.navigator?.onLine === false) {
    return { ok: false, reason: "offline" };
  }
  try {
    await ensureDriveToken({ prompt: "consent" });
    saveGdriveLinkState({ linked: true });
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: "error", error: err };
  }
}

export async function disconnectDrive() {
  const token = tokenState.accessToken;
  clearDriveToken();
  saveGdriveLinkState({ linked: false, lastSyncedAt: 0 });
  if (token && globalThis.google?.accounts?.oauth2?.revoke) {
    try {
      await new Promise((resolve) => {
        globalThis.google.accounts.oauth2.revoke(token, () => resolve());
      });
    } catch {
      // Ignore revoke errors when offline
    }
  }
  return { ok: true };
}

function loadScriptOnce(src, isLoaded) {
  if (isLoaded()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error(`Falha ao carregar ${src}`)), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Falha ao carregar ${src}`));
    document.head.appendChild(script);
  });
}

async function ensureGisLoaded() {
  if (!gisLoadPromise) {
    gisLoadPromise = loadScriptOnce(
      GIS_URL,
      () => Boolean(globalThis.google?.accounts?.oauth2?.initTokenClient),
    ).catch((err) => {
      gisLoadPromise = null;
      throw err;
    });
  }
  await gisLoadPromise;
}

async function ensurePickerLoaded() {
  if (!gapiLoadPromise) {
    gapiLoadPromise = loadScriptOnce(
      GAPI_URL,
      () => Boolean(globalThis.gapi?.load),
    ).catch((err) => {
      gapiLoadPromise = null;
      throw err;
    });
  }
  await gapiLoadPromise;

  if (!pickerReadyPromise) {
    pickerReadyPromise = new Promise((resolve, reject) => {
      try {
        globalThis.gapi.load("picker", {
          callback: () => resolve(),
          onerror: () => reject(new Error("Não foi possível inicializar o Google Picker.")),
        });
      } catch (err) {
        reject(err);
      }
    }).catch((err) => {
      pickerReadyPromise = null;
      throw err;
    });
  }
  await pickerReadyPromise;
}

export async function ensureDriveToken({ prompt = "" } = {}) {
  if (tokenState.accessToken && Date.now() < tokenState.expiresAt - 30_000) {
    return tokenState.accessToken;
  }
  const { clientId } = loadGdriveConfig();
  if (!clientId) {
    throw new Error("Configure o Client ID do Google Drive nas configurações da estante.");
  }

  await ensureGisLoaded();

  return new Promise((resolve, reject) => {
    try {
      const client = globalThis.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: DRIVE_SCOPE,
        callback: (resp) => {
          if (resp?.error || !resp?.access_token) {
            reject(new Error(resp?.error_description || resp?.error || "Autorização cancelada."));
            return;
          }
          const expiresIn = Math.max(60, Number(resp.expires_in) || 3600);
          tokenState.accessToken = resp.access_token;
          tokenState.expiresAt = Date.now() + expiresIn * 1000;
          persistDriveToken();
          saveGdriveLinkState({ linked: true });
          resolve(resp.access_token);
        },
        error_callback: (err) => {
          reject(new Error(err?.message || "Não foi possível autorizar o Google Drive."));
        },
      });
      client.requestAccessToken({ prompt });
    } catch (err) {
      reject(err);
    }
  });
}

export async function pickDriveFiles({ multiple = false, pdfOnly = false } = {}) {
  const cfg = loadGdriveConfig();
  if (!cfg.clientId || !cfg.apiKey) {
    return { ok: false, reason: "unconfigured", files: [] };
  }
  if (!globalThis.navigator?.onLine && globalThis.navigator?.onLine === false) {
    return { ok: false, reason: "offline", files: [] };
  }

  try {
    const [token] = await Promise.all([ensureDriveToken(), ensurePickerLoaded()]);
    const pickerApi = globalThis.google?.picker;
    if (!pickerApi) {
      return { ok: false, reason: "picker-unavailable", files: [] };
    }

    const mimeTypes = pdfOnly
      ? "application/pdf"
      : "application/pdf,application/epub+zip,text/markdown,text/x-markdown,text/plain";

    return await new Promise((resolve) => {
      const view = new pickerApi.DocsView(pickerApi.ViewId.DOCS)
        .setIncludeFolders(true)
        .setMimeTypes(mimeTypes);

      const builder = new pickerApi.PickerBuilder()
        .addView(view)
        .setOAuthToken(token)
        .setDeveloperKey(cfg.apiKey)
        .setLocale("pt-BR");

      const appId = cfg.clientId.split("-")[0];
      if (/^\d+$/.test(appId)) {
        builder.setAppId(appId);
      }

      builder.setCallback((data) => {
          const action = data?.[pickerApi.Response.ACTION];
          if (action === pickerApi.Action.PICKED) {
            const docs = data?.[pickerApi.Response.DOCUMENTS] || [];
            const files = docs.map((d) => ({
              id: d[pickerApi.Document.ID],
              name: d[pickerApi.Document.NAME] || "documento",
              mimeType: d[pickerApi.Document.MIME_TYPE] || "application/octet-stream",
              sizeBytes: Number(d[pickerApi.Document.SIZE_BYTES] || 0),
            })).filter((d) => Boolean(d.id));
            resolve({ ok: true, cancelled: false, files });
          } else if (action === pickerApi.Action.CANCEL) {
            resolve({ ok: false, cancelled: true, files: [] });
          }
        });

      if (multiple && pickerApi.Feature?.MULTISELECT_ENABLED) {
        builder.enableFeature(pickerApi.Feature.MULTISELECT_ENABLED);
      }

      builder.build().setVisible(true);
    });
  } catch (err) {
    return { ok: false, reason: "error", error: err, files: [] };
  }
}

async function driveFetch(url, options = {}, { retryAuth = true } = {}) {
  const token = await ensureDriveToken();
  const headers = new Headers(options.headers || {});
  headers.set("Authorization", `Bearer ${token}`);
  const res = await fetch(url, { ...options, headers });

  if (res.status === 401 && retryAuth) {
    clearDriveToken();
    const freshToken = await ensureDriveToken({ prompt: "consent" });
    headers.set("Authorization", `Bearer ${freshToken}`);
    return fetch(url, { ...options, headers });
  }
  return res;
}

export async function downloadDriveFile(driveFileId, { name = "documento", mimeType = "" } = {}) {
  if (!driveFileId) {
    return { ok: false, reason: "not-found", file: null };
  }
  if (!isGdriveConfigured()) {
    return { ok: false, reason: "unconfigured", file: null };
  }
  if (globalThis.navigator?.onLine === false) {
    return { ok: false, reason: "offline", file: null };
  }

  try {
    const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media`;
    const res = await driveFetch(url);
    if (res.status === 404) {
      return { ok: false, reason: "not-found", file: null };
    }
    if (res.status === 401 || res.status === 403) {
      return { ok: false, reason: "permission-denied", file: null };
    }
    if (!res.ok) {
      return { ok: false, reason: "error", file: null };
    }

    const blob = await res.blob();
    const resolvedType = mimeType || blob.type || "application/octet-stream";
    const file = new File([blob], name || "documento", {
      type: resolvedType,
      lastModified: Date.now(),
    });
    attachFileSource(file, {
      kind: "gdrive",
      driveFileId,
      name: file.name,
      mimeType: file.type,
    });
    return { ok: true, reason: null, file };
  } catch (err) {
    return { ok: false, reason: "error", error: err, file: null };
  }
}

export async function syncBackupWithDrive({ appVersion = "0.9.0" } = {}) {
  if (!isGdriveConfigured()) {
    return { ok: false, reason: "unconfigured" };
  }
  if (globalThis.navigator?.onLine === false) {
    return { ok: false, reason: "offline" };
  }

  try {
    const query = encodeURIComponent(`name='${DRIVE_SYNC_FILENAME}' and trashed=false`);
    const listUrl = `https://www.googleapis.com/drive/v3/files?q=${query}&spaces=drive&fields=files(id,name,modifiedTime)&pageSize=5`;
    const listRes = await driveFetch(listUrl);
    if (!listRes.ok) {
      return { ok: false, reason: listRes.status === 401 || listRes.status === 403 ? "permission-denied" : "error" };
    }
    const listJson = await listRes.json();
    const existingFile = Array.isArray(listJson?.files) ? listJson.files[0] : null;

    let mergedFromDrive = null;
    if (existingFile?.id) {
      const dlUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(existingFile.id)}?alt=media`;
      const dlRes = await driveFetch(dlUrl);
      if (!dlRes.ok) {
        return {
          ok: false,
          reason: dlRes.status === 401 || dlRes.status === 403 ? "permission-denied" : "error",
        };
      }
      try {
        const parsed = await dlRes.json();
        if (isValidReleafBackup(parsed)) {
          mergedFromDrive = await importReleafBackupPayload(parsed, { mode: "merge" });
        }
      } catch {
        // Ignore malformed remote JSON and overwrite with fresh merged export
      }
    }

    const payload = await exportReleafBackupPayload(appVersion);
    const boundary = `releaf_boundary_${Date.now().toString(36)}`;
    const metadata = existingFile?.id
      ? { name: DRIVE_SYNC_FILENAME, mimeType: "application/json" }
      : { name: DRIVE_SYNC_FILENAME, mimeType: "application/json" };

    const body =
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(payload, null, 2)}\r\n` +
      `--${boundary}--`;

    const uploadUrl = existingFile?.id
      ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFile.id)}?uploadType=multipart`
      : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart`;

    const upRes = await driveFetch(uploadUrl, {
      method: existingFile?.id ? "PATCH" : "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body,
    });

    if (!upRes.ok) {
      return { ok: false, reason: "error" };
    }
    const upJson = await upRes.json();
    const syncedAt = Date.now();
    saveGdriveLinkState({ linked: true, lastSyncedAt: syncedAt });
    return {
      ok: true,
      fileId: upJson?.id || existingFile?.id || null,
      mergedFromDrive,
      exportedDocs: payload.libraryMeta.length,
      syncedAt,
    };
  } catch (err) {
    return { ok: false, reason: "error", error: err };
  }
}
