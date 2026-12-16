/** Google Drive integration (scope: drive.file + Google Picker, lazy-loaded on demand). */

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
} from "./storage.js";

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const CONFIG_STORAGE_KEY = "releaf-gdrive-config";
const STATE_STORAGE_KEY = "releaf-gdrive-state";
const TOKEN_STORAGE_KEY = "releaf-gdrive-token";
const STAMPS_STORAGE_KEY = "releaf-gdrive-doc-stamps";

const LEGACY_SYNC_FILENAME = "releaf-sync.json";
const INDEX_SYNC_FILENAME = "releaf-index.json";
const APP_FOLDER_NAME = "Releaf";
const SIMPLE_UPLOAD_MAX_BYTES = 4_000_000;
const RESUMABLE_CHUNK_BYTES = 262_144 * 12; // 3 MiB (strict multiple of 256 KiB)

const DEFAULT_GDRIVE_CONFIG = {
  clientId: "916507136450-1u7cvre1s2ijjqtf95rgkhvs1ajd4j6i.apps.googleusercontent.com",
  apiKey: "AIzaSyAljqALxBzCi_GBbnY5wxc219_xwEIR4kc",
};

const GIS_URL = "https://accounts.google.com/gsi/client";
const GAPI_URL = "https://apis.google.com/js/api.js";

let gisLoadPromise = null;
let gapiLoadPromise = null;
let pickerReadyPromise = null;
let interactiveAuthInFlight = null;

const cachedFolders = {
  accountId: null,
  rootId: null,
  docsId: null,
  booksId: null,
  coversId: null,
};

function resetFolderCache() {
  cachedFolders.accountId = null;
  cachedFolders.rootId = null;
  cachedFolders.docsId = null;
  cachedFolders.booksId = null;
  cachedFolders.coversId = null;
}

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

function syncTokenFromStorage() {
  const restored = loadPersistedDriveToken();
  if (restored.accessToken && (!tokenState.accessToken || restored.expiresAt > tokenState.expiresAt)) {
    tokenState.accessToken = restored.accessToken;
    tokenState.expiresAt = restored.expiresAt;
  } else if (!restored.accessToken && tokenState.accessToken && Date.now() >= tokenState.expiresAt - 30_000) {
    tokenState.accessToken = null;
    tokenState.expiresAt = 0;
  }
}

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
  resetFolderCache();
  saveGdriveLinkState({
    linked: false,
    sessionExpired: false,
    lastSyncedAt: 0,
    lastError: "",
    accountId: null,
    accountEmail: "",
    accountName: "",
  });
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
  syncTokenFromStorage();
  return Boolean(tokenState.accessToken && Date.now() < tokenState.expiresAt - 30_000);
}

export function getGdriveLinkState() {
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

function saveGdriveLinkState(patch) {
  const next = { ...getGdriveLinkState(), ...patch };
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

export function isGdriveLinked() {
  return getGdriveLinkState().linked;
}

async function fetchDriveProfile({ silent = true } = {}) {
  try {
    const res = await driveFetch(
      "https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress,permissionId)",
      {},
      { silent, retryAuth: false },
    );
    if (!res.ok) return null;
    const json = await res.json();
    const user = json?.user;
    if (!user) return null;
    const accountId = user.permissionId ? String(user.permissionId) : user.emailAddress || null;
    const accountEmail = String(user.emailAddress || "");
    const accountName = String(user.displayName || "");
    if (accountId || accountEmail) {
      saveGdriveLinkState({ accountId, accountEmail, accountName });
    }
    return { accountId, accountEmail, accountName };
  } catch {
    return null;
  }
}

export async function connectDrive({ prompt = "select_account" } = {}) {
  if (!isGdriveConfigured()) {
    return { ok: false, reason: "unconfigured" };
  }
  if (globalThis.navigator?.onLine === false) {
    return { ok: false, reason: "offline" };
  }
  try {
    const prevAccountId = getGdriveLinkState().accountId;
    await ensureDriveToken({ prompt });
    const profile = await fetchDriveProfile({ silent: true });
    if (prevAccountId && profile?.accountId && prevAccountId !== profile.accountId) {
      resetFolderCache();
    }
    saveGdriveLinkState({ linked: true, sessionExpired: false, lastError: "" });
    return {
      ok: true,
      profile,
      accountChanged: Boolean(prevAccountId && profile?.accountId && prevAccountId !== profile.accountId),
    };
  } catch (err) {
    return { ok: false, reason: "error", error: err };
  }
}

export async function disconnectDrive() {
  const token = tokenState.accessToken;
  clearDriveToken();
  resetFolderCache();
  saveSyncedDocStamps({});
  saveGdriveLinkState({
    linked: false,
    sessionExpired: false,
    lastSyncedAt: 0,
    lastError: "",
    accountId: null,
    accountEmail: "",
    accountName: "",
  });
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

export async function ensureDriveToken({ prompt = "", silent = false } = {}) {
  syncTokenFromStorage();
  if (!prompt && tokenState.accessToken && Date.now() < tokenState.expiresAt - 30_000) {
    return tokenState.accessToken;
  }
  if (silent) {
    if (isGdriveLinked()) {
      saveGdriveLinkState({
        sessionExpired: true,
        lastError: "Sessão de ~1h expirada — toque para reconectar.",
      });
    }
    throw new Error("Sessão do Google Drive expirada.");
  }

  const { clientId } = loadGdriveConfig();
  if (!clientId) {
    throw new Error("Configure o Client ID do Google Drive nas configurações da estante.");
  }

  if (interactiveAuthInFlight) return interactiveAuthInFlight;

  interactiveAuthInFlight = (async () => {
    await ensureGisLoaded();

    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error("Tempo esgotado na autorização do Google Drive."));
      }, 180_000);

      const finish = (fn, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(val);
      };

      try {
        const client = globalThis.google.accounts.oauth2.initTokenClient({
          client_id: clientId,
          scope: DRIVE_SCOPE,
          callback: (resp) => {
            if (resp?.error || !resp?.access_token) {
              finish(reject, new Error(resp?.error_description || resp?.error || "Autorização cancelada."));
              return;
            }
            const expiresIn = Math.max(60, Number(resp.expires_in) || 3600);
            tokenState.accessToken = resp.access_token;
            tokenState.expiresAt = Date.now() + expiresIn * 1000;
            persistDriveToken();
            saveGdriveLinkState({ linked: true, sessionExpired: false, lastError: "" });
            finish(resolve, resp.access_token);
          },
          error_callback: (err) => {
            finish(reject, new Error(err?.message || "Não foi possível autorizar o Google Drive."));
          },
        });
        client.requestAccessToken({ prompt });
      } catch (err) {
        finish(reject, err);
      }
    });
  })().finally(() => {
    interactiveAuthInFlight = null;
  });

  return interactiveAuthInFlight;
}

export async function pickDriveFiles({ multiple = false, pdfOnly = false } = {}) {
  const cfg = loadGdriveConfig();
  if (!cfg.clientId || !cfg.apiKey) {
    return { ok: false, reason: "unconfigured", files: [] };
  }
  if (globalThis.navigator?.onLine === false) {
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

async function driveFetch(url, options = {}, { retryAuth = true, silent = false } = {}) {
  const token = await ensureDriveToken({ silent });
  const headers = new Headers(options.headers || {});
  headers.set("Authorization", `Bearer ${token}`);
  const res = await fetch(url, { ...options, headers });

  if (res.status === 401 && retryAuth) {
    clearDriveToken();
    if (silent) {
      if (isGdriveLinked()) {
        saveGdriveLinkState({
          sessionExpired: true,
          lastError: "Sessão de ~1h expirada — toque para reconectar.",
        });
      }
      return res;
    }
    const freshToken = await ensureDriveToken({ prompt: "select_account", silent: false });
    headers.set("Authorization", `Bearer ${freshToken}`);
    return fetch(url, { ...options, headers });
  }
  return res;
}

async function findOrCreateDriveFolder(name, parentId = null, { silent = false } = {}) {
  const escapedName = String(name).replace(/'/g, "\\'");
  const parentClause = parentId ? ` and '${parentId}' in parents` : " and 'root' in parents";
  const q = encodeURIComponent(
    `name='${escapedName}' and mimeType='application/vnd.google-apps.folder' and trashed=false${parentClause}`,
  );
  const listRes = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&spaces=drive&orderBy=createdTime&fields=files(id,name,mimeType)&pageSize=5`,
    {},
    { silent },
  );
  if (listRes.status === 401 || listRes.status === 403) {
    return { ok: false, status: listRes.status, id: null };
  }
  if (listRes.ok) {
    const json = await listRes.json().catch(() => null);
    const found = Array.isArray(json?.files)
      ? json.files.find((f) => f?.name === name && (!f.mimeType || f.mimeType === "application/vnd.google-apps.folder"))
      : null;
    if (found?.id) {
      return { ok: true, id: found.id };
    }
  }

  const metadata = {
    name,
    mimeType: "application/vnd.google-apps.folder",
    ...(parentId ? { parents: [parentId] } : {}),
  };
  const createRes = await driveFetch(
    "https://www.googleapis.com/drive/v3/files?fields=id",
    {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify(metadata),
    },
    { silent },
  );
  if (!createRes.ok) {
    return { ok: false, status: createRes.status, id: null };
  }
  const created = await createRes.json().catch(() => null);
  return created?.id ? { ok: true, id: created.id } : { ok: false, status: 500, id: null };
}

async function ensureDriveFolders({ silent = false, needDocs = false, needBooks = false, needCovers = false } = {}) {
  const curAccount = getGdriveLinkState().accountId || "__default__";
  if (cachedFolders.accountId !== curAccount) {
    resetFolderCache();
    cachedFolders.accountId = curAccount;
  }

  if (!cachedFolders.rootId) {
    const root = await findOrCreateDriveFolder(APP_FOLDER_NAME, null, { silent });
    if (!root.ok) return root;
    cachedFolders.rootId = root.id;
  }
  if (needDocs && !cachedFolders.docsId) {
    const docs = await findOrCreateDriveFolder("docs", cachedFolders.rootId, { silent });
    if (!docs.ok) return docs;
    cachedFolders.docsId = docs.id;
  }
  if (needBooks && !cachedFolders.booksId) {
    const books = await findOrCreateDriveFolder("books", cachedFolders.rootId, { silent });
    if (!books.ok) return books;
    cachedFolders.booksId = books.id;
  }
  if (needCovers && !cachedFolders.coversId) {
    const covers = await findOrCreateDriveFolder("covers", cachedFolders.rootId, { silent });
    if (!covers.ok) return covers;
    cachedFolders.coversId = covers.id;
  }
  return {
    ok: true,
    rootId: cachedFolders.rootId,
    docsId: cachedFolders.docsId,
    booksId: cachedFolders.booksId,
    coversId: cachedFolders.coversId,
  };
}

async function findDriveFileInFolder(name, parentId, { silent = false } = {}) {
  const escaped = String(name).replace(/'/g, "\\'");
  const parentClause = parentId ? ` and '${parentId}' in parents` : "";
  const query = encodeURIComponent(`name='${escaped}' and trashed=false${parentClause}`);
  const url = `https://www.googleapis.com/drive/v3/files?q=${query}&spaces=drive&orderBy=modifiedTime%20desc&fields=files(id,name,modifiedTime,size)&pageSize=5`;
  const res = await driveFetch(url, {}, { silent });
  if (res.status === 401 || res.status === 403) {
    return { ok: false, status: res.status, file: null };
  }
  if (!res.ok) {
    return { ok: false, status: res.status, file: null };
  }
  const json = await res.json().catch(() => null);
  const files = Array.isArray(json?.files) ? json.files : [];
  const exact = files.find((f) => f?.name === name) || files[0] || null;
  return { ok: true, status: 200, file: exact };
}

export async function downloadDriveFile(driveFileId, { name = "documento", mimeType = "", silent = false } = {}) {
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
    const res = await driveFetch(url, {}, { silent });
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
    const expired = String(err?.message || "").includes("expirada");
    return { ok: false, reason: expired ? "session-expired" : "error", error: err, file: null };
  }
}

async function initiateDriveResumableSession(uploadUrl, method, metadata, contentType, totalSize, token) {
  // Use XMLHttpRequest in browsers so CORS exposes the Location header reliably
  if (typeof XMLHttpRequest === "function") {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(method, uploadUrl, true);
      xhr.setRequestHeader("Authorization", `Bearer ${token}`);
      xhr.setRequestHeader("Content-Type", "application/json; charset=UTF-8");
      xhr.setRequestHeader("X-Upload-Content-Type", contentType);
      xhr.setRequestHeader("X-Upload-Content-Length", String(totalSize));
      xhr.onload = () => {
        if (xhr.status === 200 || xhr.status === 201) {
          resolve({ ok: true, status: xhr.status, location: xhr.getResponseHeader("Location") });
        } else {
          resolve({ ok: false, status: xhr.status, location: null });
        }
      };
      xhr.onerror = () => reject(new Error("Erro de rede ao iniciar upload no Google Drive."));
      xhr.send(JSON.stringify(metadata));
    });
  }

  const res = await fetch(uploadUrl, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": contentType,
      "X-Upload-Content-Length": String(totalSize),
    },
    body: JSON.stringify(metadata),
  });
  return {
    ok: res.ok,
    status: res.status,
    location: res.headers?.get?.("Location") || null,
  };
}

function sendDriveChunkXhr(sessionUri, chunk, contentRange, contentType) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", sessionUri, true);
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.setRequestHeader("Content-Range", contentRange);
    xhr.onload = () => {
      let json = null;
      try {
        json = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        json = null;
      }
      resolve({ status: xhr.status, json });
    };
    xhr.onerror = () => reject(new Error("Erro de rede ao enviar bloco para o Google Drive."));
    xhr.send(chunk);
  });
}

async function uploadDriveRawFile({
  name,
  parentId = null,
  existingFileId = null,
  data,
  contentType = "application/octet-stream",
  onProgress = null,
  silent = false,
}) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: contentType });
  const totalSize = blob.size;
  const metadata = existingFileId
    ? { name, mimeType: contentType }
    : { name, mimeType: contentType, ...(parentId ? { parents: [parentId] } : {}) };

  // Text/JSON small payloads use multipart/related for simplicity & existing test compatibility
  if (totalSize <= SIMPLE_UPLOAD_MAX_BYTES && contentType.startsWith("application/json")) {
    const textBody = await blob.text();
    const boundary = `releaf_boundary_${Date.now().toString(36)}`;
    const body =
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${textBody}\r\n` +
      `--${boundary}--`;
    const uploadUrl = existingFileId
      ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=multipart&fields=id,modifiedTime`
      : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime`;
    const upRes = await driveFetch(
      uploadUrl,
      {
        method: existingFileId ? "PATCH" : "POST",
        headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
        body,
      },
      { silent },
    );
    if (upRes.status === 401 || upRes.status === 403) {
      return { ok: false, reason: "permission-denied", file: null };
    }
    if (!upRes.ok) {
      return { ok: false, reason: "error", file: null };
    }
    const upJson = await upRes.json().catch(() => null);
    onProgress?.(totalSize, totalSize);
    return { ok: true, file: upJson };
  }

  // Binary or > 4 MB payloads use resumable upload (multiple of 256 KiB chunks)
  const token = await ensureDriveToken({ silent });
  const initUrl = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=resumable&fields=id,modifiedTime,size`
    : `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,modifiedTime,size`;
  const initRes = await initiateDriveResumableSession(
    initUrl,
    existingFileId ? "PATCH" : "POST",
    metadata,
    contentType,
    totalSize,
    token,
  );
  if (initRes.status === 401 || initRes.status === 403) {
    return { ok: false, reason: "permission-denied", file: null };
  }
  if (!initRes.ok || !initRes.location) {
    return { ok: false, reason: "error", file: null };
  }

  let start = 0;
  let finalJson = null;
  while (start < totalSize) {
    const end = Math.min(start + RESUMABLE_CHUNK_BYTES, totalSize);
    const chunk = blob.slice(start, end);
    const contentRange = `bytes ${start}-${end - 1}/${totalSize}`;
    let chunkRes;
    if (typeof XMLHttpRequest === "function") {
      chunkRes = await sendDriveChunkXhr(initRes.location, chunk, contentRange, contentType);
    } else {
      const r = await fetch(initRes.location, {
        method: "PUT",
        headers: {
          "Content-Type": contentType,
          "Content-Range": contentRange,
        },
        body: chunk,
      });
      chunkRes = { status: r.status, json: await r.json().catch(() => null) };
    }
    if (chunkRes.status === 200 || chunkRes.status === 201) {
      finalJson = chunkRes.json;
      onProgress?.(end, totalSize);
      break;
    }
    if (chunkRes.status !== 308) {
      return { ok: false, reason: "error", file: null };
    }
    onProgress?.(end, totalSize);
    start = end;
  }

  return { ok: true, file: finalJson };
}

export async function uploadDriveAppFile(
  folderKind,
  filename,
  data,
  { contentType = "application/octet-stream", onProgress = null, silent = false } = {},
) {
  const folders = await ensureDriveFolders({
    silent,
    needBooks: folderKind === "books",
    needDocs: folderKind === "docs",
    needCovers: folderKind === "covers",
  });
  if (!folders.ok) {
    return { ok: false, reason: folders.status === 401 || folders.status === 403 ? "permission-denied" : "error" };
  }
  const parentId =
    folderKind === "books" ? folders.booksId
      : folderKind === "docs" ? folders.docsId
        : folderKind === "covers" ? folders.coversId
          : folders.rootId;

  const existing = await findDriveFileInFolder(filename, parentId, { silent });
  if (!existing.ok) {
    return { ok: false, reason: existing.status === 401 || existing.status === 403 ? "permission-denied" : "error" };
  }
  return uploadDriveRawFile({
    name: filename,
    parentId,
    existingFileId: existing.file?.id || null,
    data,
    contentType,
    onProgress,
    silent,
  });
}

export async function deleteDriveAppFile(fileId, { silent = false } = {}) {
  if (!fileId) return { ok: true };
  try {
    const res = await driveFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
      { method: "DELETE" },
      { silent },
    );
    if (res.ok || res.status === 404) return { ok: true };
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "permission-denied" };
    return { ok: false, reason: "error" };
  } catch (err) {
    return { ok: false, reason: "error", error: err };
  }
}

export async function listDriveAppBooks({ silent = false } = {}) {
  if (!isGdriveConfigured()) return { ok: false, reason: "unconfigured", items: [] };
  if (globalThis.navigator?.onLine === false) return { ok: false, reason: "offline", items: [] };
  try {
    const folders = await ensureDriveFolders({ silent, needBooks: true });
    if (!folders.ok) {
      return { ok: false, reason: folders.status === 401 || folders.status === 403 ? "permission-denied" : "error", items: [] };
    }
    const q = encodeURIComponent(`'${folders.booksId}' in parents and trashed=false`);
    const res = await driveFetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&spaces=drive&fields=files(id,name,size,mimeType,modifiedTime)&pageSize=200`,
      {},
      { silent },
    );
    if (!res.ok) return { ok: false, reason: "error", items: [] };
    const json = await res.json();
    const items = (Array.isArray(json?.files) ? json.files : []).map((f) => ({
      id: f.id,
      name: f.name || "documento",
      size: Number(f.size || 0),
      mimeType: f.mimeType || "application/octet-stream",
      lastModified: f.modifiedTime || "",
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

async function runDriveSyncRound({ appVersion, silent, forceOverwrite }) {
  let diff = emptyDiffStats();
  let mergedFromDrive = null;
  let remoteIndex = null;
  let existingIndexFile = null;
  let usedLegacyRootFallback = false;
  const localSyncedStamps = loadSyncedDocStamps();

  const folders = await ensureDriveFolders({ silent, needDocs: true, needCovers: true });
  const canUseFolders = folders.ok;

  if (!canUseFolders) {
    if (folders.status === 401 || folders.status === 403) {
      return { ok: false, reason: "permission-denied" };
    }
    // Fallback to legacy root search when Releaf/ folder cannot be created (e.g. minimal test mocks)
    usedLegacyRootFallback = true;
  }

  if (!forceOverwrite) {
    if (canUseFolders) {
      const idxLookup = await findDriveFileInFolder(INDEX_SYNC_FILENAME, folders.rootId, { silent });
      if (!idxLookup.ok) {
        return {
          ok: false,
          reason: idxLookup.status === 401 || idxLookup.status === 403 ? "permission-denied" : "remote-read-error",
        };
      }
      existingIndexFile = idxLookup.file;
    }

    if (existingIndexFile?.id) {
      const dlRes = await driveFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(existingIndexFile.id)}?alt=media`,
        {},
        { silent },
      );
      if (dlRes.status === 401 || dlRes.status === 403) {
        return { ok: false, reason: "permission-denied" };
      }
      if (!dlRes.ok) {
        return { ok: false, reason: "remote-read-error", error: new Error(`HTTP ${dlRes.status}`) };
      }
      const text = await dlRes.text();
      if (text && text.trim()) {
        try {
          remoteIndex = JSON.parse(text);
        } catch {
          return { ok: false, reason: "remote-read-error", error: new Error("Índice remoto do Google Drive corrompido.") };
        }
        const compat = getBackupCompatibility(remoteIndex);
        if (compat === "incompatible-version") {
          return { ok: false, reason: "incompatible-schema" };
        }
        if (compat !== "ok") {
          return { ok: false, reason: "remote-read-error" };
        }
      }
    } else {
      // Check legacy root releaf-sync.json
      const legacyLookup = await findDriveFileInFolder(LEGACY_SYNC_FILENAME, null, { silent });
      if (!legacyLookup.ok) {
        return {
          ok: false,
          reason: legacyLookup.status === 401 || legacyLookup.status === 403 ? "permission-denied" : "remote-read-error",
        };
      }
      const legacyFile = legacyLookup.file;
      if (usedLegacyRootFallback && legacyFile?.id) {
        existingIndexFile = legacyFile;
      }
      if (legacyFile?.id) {
        const dlRes = await driveFetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(legacyFile.id)}?alt=media`,
          {},
          { silent },
        );
        if (dlRes.status === 401 || dlRes.status === 403) {
          return { ok: false, reason: "permission-denied" };
        }
        if (!dlRes.ok) {
          return { ok: false, reason: "remote-read-error", error: new Error(`HTTP ${dlRes.status}`) };
        }
        const legacyText = await dlRes.text();
        if (legacyText && legacyText.trim()) {
          let parsedLegacy = null;
          try {
            parsedLegacy = JSON.parse(legacyText);
          } catch {
            return { ok: false, reason: "remote-read-error", error: new Error("Backup legado do Google Drive malformado.") };
          }
          const compat = getBackupCompatibility(parsedLegacy);
          if (compat === "incompatible-version") {
            return { ok: false, reason: "incompatible-schema" };
          }
          if (compat !== "ok") {
            return { ok: false, reason: "remote-read-error" };
          }
          mergedFromDrive = await importReleafBackupPayload(parsedLegacy, { mode: "merge" });
          diff = mergeDiffStats(diff, mergedFromDrive);
        }
      }
    }

    if (remoteIndex) {
      mergedFromDrive = await importReleafBackupPayload(remoteIndex, { mode: "merge" });
      diff = mergeDiffStats(diff, mergedFromDrive);

      if (canUseFolders) {
        const remoteDocStamps = remoteIndex.docStamps && typeof remoteIndex.docStamps === "object"
          ? remoteIndex.docStamps
          : {};
        const tombstones = remoteIndex.tombstones || {};
        const keysToPull = Object.entries(remoteDocStamps)
          .filter(([k, rStamp]) => Number(rStamp || 0) !== Number(localSyncedStamps[k] || 0))
          .map(([k]) => k);

        for (const k of keysToPull) {
          const docFileName = `${sanitizeDocKeyForFilename(k)}.json`;
          const docLookup = await findDriveFileInFolder(docFileName, folders.docsId, { silent });
          if (!docLookup.ok || !docLookup.file?.id) continue;
          const docRes = await driveFetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(docLookup.file.id)}?alt=media`,
            {},
            { silent },
          );
          if (!docRes.ok) {
            if (docRes.status === 401 || docRes.status === 403) {
              return { ok: false, reason: "permission-denied" };
            }
            return { ok: false, reason: "remote-read-error" };
          }
          try {
            const docPayload = JSON.parse(await docRes.text());
            const docImport = await importReleafDocPayload(docPayload, { tombstones });
            if (docImport.annotsChanged) diff = mergeDiffStats(diff, { changedAnnotsDocs: [k] });
            if (docImport.bookmarksChanged) diff = mergeDiffStats(diff, { changedBookmarksDocs: [k] });
          } catch {
            return { ok: false, reason: "remote-read-error" };
          }
        }

        // Best-effort cover download
        for (const inc of remoteIndex.libraryMeta || []) {
          if (!inc?.key || !inc.hasCloudCover) continue;
          const localMeta = await idbGetLibraryMeta(inc.key);
          if (localMeta && !localMeta.coverDataUrl) {
            try {
              const covLookup = await findDriveFileInFolder(`${sanitizeDocKeyForFilename(inc.key)}.jpg`, folders.coversId, { silent: true });
              if (covLookup.ok && covLookup.file?.id) {
                const covRes = await driveFetch(
                  `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(covLookup.file.id)}?alt=media`,
                  {},
                  { silent: true },
                );
                if (covRes.ok) {
                  const dataUrl = await blobToDataUrl(await covRes.blob());
                  if (dataUrl) {
                    await idbSaveLibraryMeta({ ...localMeta, coverDataUrl: dataUrl });
                    diff = mergeDiffStats(diff, { changedMetaDocs: [inc.key] });
                  }
                }
              }
            } catch {
              // Best-effort cover download
            }
          }
        }
      }
    }
  }

  // Optimistic concurrency check: verify remote modifiedTime didn't change mid-sync
  if (canUseFolders && existingIndexFile?.id && existingIndexFile.modifiedTime && !forceOverwrite) {
    const check = await findDriveFileInFolder(INDEX_SYNC_FILENAME, folders.rootId, { silent });
    if (check.ok && check.file?.modifiedTime && check.file.modifiedTime !== existingIndexFile.modifiedTime) {
      return { ok: false, reason: "etag-conflict" };
    }
  }

  if (usedLegacyRootFallback) {
    // Minimal mock / legacy mode: upload compact single-file payload
    const payload = await exportReleafSyncIndex(appVersion);
    const up = await uploadDriveRawFile({
      name: existingIndexFile?.name || LEGACY_SYNC_FILENAME,
      existingFileId: existingIndexFile?.id || null,
      data: JSON.stringify(payload),
      contentType: "application/json",
      silent,
    });
    if (!up.ok) return up;
    const syncedAt = Date.now();
    saveSyncedDocStamps(payload.docStamps || {});
    saveGdriveLinkState({ linked: true, sessionExpired: false, lastSyncedAt: syncedAt, lastError: "" });
    return {
      ok: true,
      fileId: up.file?.id || existingIndexFile?.id || null,
      mergedFromDrive,
      ...diff,
      exportedDocs: payload.libraryMeta.length,
      syncedAt,
    };
  }

  const nextIndex = await exportReleafSyncIndex(appVersion);
  const remoteStamps = remoteIndex?.docStamps && typeof remoteIndex.docStamps === "object"
    ? remoteIndex.docStamps
    : {};

  // Best-effort cover upload
  for (const m of nextIndex.libraryMeta) {
    if (m.hasCloudCover) continue;
    const fullMeta = await idbGetLibraryMeta(m.key);
    if (fullMeta?.coverDataUrl) {
      const blob = dataUrlToBlob(fullMeta.coverDataUrl);
      if (blob && blob.size <= 250_000) {
        try {
          const covName = `${sanitizeDocKeyForFilename(m.key)}.jpg`;
          const covLookup = await findDriveFileInFolder(covName, folders.coversId, { silent: true });
          const upCov = await uploadDriveRawFile({
            name: covName,
            parentId: folders.coversId,
            existingFileId: covLookup.file?.id || null,
            data: blob,
            contentType: blob.type || "image/jpeg",
            silent: true,
          });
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
    const docFileName = `${sanitizeDocKeyForFilename(k)}.json`;
    const docLookup = await findDriveFileInFolder(docFileName, folders.docsId, { silent });
    const upDoc = await uploadDriveRawFile({
      name: docFileName,
      parentId: folders.docsId,
      existingFileId: docLookup.file?.id || null,
      data: JSON.stringify(docPayload),
      contentType: "application/json",
      silent,
    });
    if (!upDoc.ok) return upDoc;
  }

  const upIdx = await uploadDriveRawFile({
    name: INDEX_SYNC_FILENAME,
    parentId: folders.rootId,
    existingFileId: existingIndexFile?.id || null,
    data: JSON.stringify(nextIndex),
    contentType: "application/json",
    silent,
  });
  if (!upIdx.ok) return upIdx;

  saveSyncedDocStamps(nextIndex.docStamps || {});
  const syncedAt = Date.now();
  saveGdriveLinkState({
    linked: true,
    sessionExpired: false,
    lastSyncedAt: syncedAt,
    lastError: "",
  });

  return {
    ok: true,
    fileId: upIdx.file?.id || existingIndexFile?.id || null,
    mergedFromDrive,
    ...diff,
    exportedDocs: nextIndex.libraryMeta.length,
    syncedAt,
  };
}

export async function syncBackupWithDrive({ appVersion = "0.10.2", silent = false, forceOverwrite = false } = {}) {
  if (!isGdriveConfigured()) {
    return { ok: false, reason: "unconfigured" };
  }
  if (globalThis.navigator?.onLine === false) {
    return { ok: false, reason: "offline" };
  }

  try {
    let res = await runDriveSyncRound({ appVersion, silent, forceOverwrite });
    if (!res.ok && res.reason === "etag-conflict" && !forceOverwrite) {
      res = await runDriveSyncRound({ appVersion, silent, forceOverwrite: false });
    }
    if (!res.ok && res.reason && res.reason !== "offline") {
      saveGdriveLinkState({
        lastError: res.error?.message || (res.reason === "permission-denied" ? "Permissão negada." : "Falha ao sincronizar."),
      });
    }
    return res;
  } catch (err) {
    const expired = String(err?.message || "").includes("expirada");
    saveGdriveLinkState({
      sessionExpired: expired || getGdriveLinkState().sessionExpired,
      lastError: err?.message || "Erro ao sincronizar no Google Drive.",
    });
    return {
      ok: false,
      reason: expired ? "session-expired" : "error",
      error: err,
    };
  }
}
