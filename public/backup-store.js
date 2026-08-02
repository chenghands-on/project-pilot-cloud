export const BACKUP_FILE_NAME = "project-pilot-backup.json";

const DATABASE_NAME = "project-pilot-local-backup";
const DATABASE_VERSION = 1;
const STORE_NAME = "handles";
const DIRECTORY_HANDLE_KEY = "backup-directory";

export class BackupStoreError extends Error {
  constructor(message, code, cause) {
    super(message, cause ? { cause } : undefined);
    this.name = "BackupStoreError";
    this.code = code;
  }
}

export function supportsDirectoryBackups(environment = globalThis) {
  return typeof environment?.showDirectoryPicker === "function" && Boolean(environment?.indexedDB);
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.addEventListener("success", () => resolve(request.result), { once: true });
    request.addEventListener("error", () => reject(request.error), { once: true });
  });
}

function transactionResult(transaction) {
  return new Promise((resolve, reject) => {
    transaction.addEventListener("complete", () => resolve(), { once: true });
    transaction.addEventListener("abort", () => reject(transaction.error), { once: true });
    transaction.addEventListener("error", () => reject(transaction.error), { once: true });
  });
}

function openDatabase(indexedDBApi) {
  if (!indexedDBApi) {
    throw new BackupStoreError("此浏览器不支持保存备份文件夹。", "UNSUPPORTED");
  }
  return new Promise((resolve, reject) => {
    const request = indexedDBApi.open(DATABASE_NAME, DATABASE_VERSION);
    request.addEventListener("upgradeneeded", () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
    });
    request.addEventListener("success", () => resolve(request.result), { once: true });
    request.addEventListener("error", () => reject(request.error), { once: true });
    request.addEventListener("blocked", () => {
      reject(new BackupStoreError("无法更新本地备份设置，请关闭其他 Project Pilot 页面后重试。", "DATABASE_BLOCKED"));
    }, { once: true });
  });
}

async function useHandleStore(mode, operation, indexedDBApi) {
  const database = await openDatabase(indexedDBApi);
  try {
    const transaction = database.transaction(STORE_NAME, mode);
    const completion = transactionResult(transaction);
    const result = await requestResult(operation(transaction.objectStore(STORE_NAME)));
    await completion;
    return result;
  } catch (error) {
    if (error instanceof BackupStoreError) throw error;
    throw new BackupStoreError("无法读取或保存本地备份设置。", "DATABASE_ERROR", error);
  } finally {
    database.close();
  }
}

export function loadBackupDirectoryHandle(indexedDBApi = globalThis.indexedDB) {
  return useHandleStore("readonly", store => store.get(DIRECTORY_HANDLE_KEY), indexedDBApi);
}

export async function resolveBackupDirectoryHandle({
  currentHandle = null,
  loadHandle = () => loadBackupDirectoryHandle()
} = {}) {
  let storedHandle = null;
  let loadError = null;
  try {
    storedHandle = await loadHandle();
  } catch (error) {
    loadError = error;
  }

  if (storedHandle?.kind === "directory") {
    return { handle: storedHandle, source: "stored", loadError };
  }
  if (currentHandle?.kind === "directory") {
    return { handle: currentHandle, source: "session", loadError };
  }
  return { handle: null, source: "none", loadError };
}

export async function saveBackupDirectoryHandle(handle, indexedDBApi = globalThis.indexedDB) {
  if (!handle || handle.kind !== "directory") {
    throw new BackupStoreError("选择的备份位置不是文件夹。", "INVALID_HANDLE");
  }
  await useHandleStore("readwrite", store => store.put(handle, DIRECTORY_HANDLE_KEY), indexedDBApi);
  return handle;
}

export async function clearBackupDirectoryHandle(indexedDBApi = globalThis.indexedDB) {
  await useHandleStore("readwrite", store => store.delete(DIRECTORY_HANDLE_KEY), indexedDBApi);
}

export async function chooseBackupDirectory({
  showDirectoryPicker = globalThis.showDirectoryPicker,
  indexedDBApi = globalThis.indexedDB
} = {}) {
  if (typeof showDirectoryPicker !== "function") {
    throw new BackupStoreError("此浏览器不支持固定备份文件夹，请使用下载 JSON。", "UNSUPPORTED");
  }
  const handle = await showDirectoryPicker.call(globalThis, {
    id: "project-pilot-backups",
    mode: "readwrite",
    startIn: "documents"
  });
  return saveBackupDirectoryHandle(handle, indexedDBApi);
}

export async function ensureDirectoryPermission(handle, mode = "readwrite") {
  if (!handle || typeof handle.queryPermission !== "function") {
    throw new BackupStoreError("备份文件夹授权已失效，请重新选择文件夹。", "INVALID_HANDLE");
  }
  const options = { mode };
  if (await handle.queryPermission(options) === "granted") return true;
  if (typeof handle.requestPermission !== "function") return false;
  return await handle.requestPermission(options) === "granted";
}

export async function writeBackupToDirectory(handle, serialized) {
  if (typeof serialized !== "string") {
    throw new BackupStoreError("备份内容必须是 JSON 文本。", "INVALID_BACKUP");
  }
  if (!await ensureDirectoryPermission(handle, "readwrite")) {
    throw new BackupStoreError("未获得备份文件夹的写入权限。", "PERMISSION_DENIED");
  }

  let writable;
  try {
    const fileHandle = await handle.getFileHandle(BACKUP_FILE_NAME, { create: true });
    writable = await fileHandle.createWritable();
    await writable.write(serialized);
    await writable.close();
  } catch (error) {
    try {
      await writable?.abort?.();
    } catch {
      // Preserve the original write error.
    }
    throw new BackupStoreError("无法写入本地 JSON 备份。", "WRITE_FAILED", error);
  }

  return {
    fileName: BACKUP_FILE_NAME,
    bytes: new TextEncoder().encode(serialized).byteLength
  };
}

export async function readBackupFromDirectory(handle) {
  if (!await ensureDirectoryPermission(handle, "read")) {
    throw new BackupStoreError("未获得备份文件夹的读取权限。", "PERMISSION_DENIED");
  }
  try {
    const fileHandle = await handle.getFileHandle(BACKUP_FILE_NAME);
    const file = await fileHandle.getFile();
    return {
      fileName: BACKUP_FILE_NAME,
      size: file.size,
      text: await file.text()
    };
  } catch (error) {
    if (error?.name === "NotFoundError") {
      throw new BackupStoreError("该文件夹中还没有 Project Pilot 备份。", "BACKUP_NOT_FOUND", error);
    }
    if (error instanceof BackupStoreError) throw error;
    throw new BackupStoreError("无法读取本地 JSON 备份。", "READ_FAILED", error);
  }
}
