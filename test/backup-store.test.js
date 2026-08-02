import test from "node:test";
import assert from "node:assert/strict";
import {
  BACKUP_FILE_NAME,
  BackupStoreError,
  chooseBackupDirectory,
  clearBackupDirectoryHandle,
  ensureDirectoryPermission,
  loadBackupDirectoryHandle,
  readBackupFromDirectory,
  resolveBackupDirectoryHandle,
  saveBackupDirectoryHandle,
  supportsDirectoryBackups,
  writeBackupToDirectory
} from "../public/backup-store.js";

class FakeEvents {
  constructor() {
    this.listeners = new Map();
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) || [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  emit(type) {
    for (const listener of this.listeners.get(type) || []) listener({ target: this });
  }
}

function completeRequest(transaction, operation) {
  const request = new FakeEvents();
  queueMicrotask(() => {
    request.result = operation();
    request.emit("success");
    queueMicrotask(() => transaction.emit("complete"));
  });
  return request;
}

function fakeIndexedDB() {
  const values = new Map();
  let hasStore = false;
  const database = {
    objectStoreNames: { contains: () => hasStore },
    createObjectStore() { hasStore = true; },
    close() {},
    transaction() {
      const transaction = new FakeEvents();
      transaction.error = null;
      transaction.objectStore = () => ({
        get: key => completeRequest(transaction, () => values.get(key)),
        put: (value, key) => completeRequest(transaction, () => values.set(key, value)),
        delete: key => completeRequest(transaction, () => values.delete(key))
      });
      return transaction;
    }
  };

  return {
    open() {
      const request = new FakeEvents();
      queueMicrotask(() => {
        request.result = database;
        request.emit("upgradeneeded");
        request.emit("success");
      });
      return request;
    }
  };
}

function writableDirectory({ existingText = null, permission = "granted" } = {}) {
  let contents = existingText;
  const writes = [];
  const handle = {
    kind: "directory",
    name: "Pilot Backups",
    async queryPermission() { return permission; },
    async requestPermission() { return permission; },
    async getFileHandle(name, options = {}) {
      assert.equal(name, BACKUP_FILE_NAME);
      if (contents === null && !options.create) {
        const error = new Error("missing");
        error.name = "NotFoundError";
        throw error;
      }
      return {
        async createWritable() {
          return {
            async write(value) { contents = value; writes.push(value); },
            async close() {}
          };
        },
        async getFile() {
          return {
            size: new TextEncoder().encode(contents).byteLength,
            async text() { return contents; }
          };
        }
      };
    }
  };
  return { handle, writes, contents: () => contents };
}

test("directory backup support requires both a picker and IndexedDB", () => {
  assert.equal(supportsDirectoryBackups({ showDirectoryPicker() {}, indexedDB: {} }), true);
  assert.equal(supportsDirectoryBackups({ indexedDB: {} }), false);
  assert.equal(supportsDirectoryBackups({ showDirectoryPicker() {} }), false);
});

test("the selected directory handle survives an IndexedDB round-trip", async () => {
  const indexedDBApi = fakeIndexedDB();
  const directory = writableDirectory().handle;
  let pickerOptions;
  const selected = await chooseBackupDirectory({
    indexedDBApi,
    showDirectoryPicker: async options => {
      pickerOptions = options;
      return directory;
    }
  });

  assert.equal(selected, directory);
  assert.equal(pickerOptions.mode, "readwrite");
  assert.equal(await loadBackupDirectoryHandle(indexedDBApi), directory);
  await clearBackupDirectoryHandle(indexedDBApi);
  assert.equal(await loadBackupDirectoryHandle(indexedDBApi), undefined);
});

test("one-click resolution reloads the stored handle before using the session copy", async () => {
  const session = writableDirectory().handle;
  const stored = writableDirectory().handle;
  stored.name = "Stored backups";
  let loads = 0;
  const resolved = await resolveBackupDirectoryHandle({
    currentHandle: session,
    loadHandle: async () => {
      loads += 1;
      return stored;
    }
  });

  assert.equal(loads, 1);
  assert.equal(resolved.handle, stored);
  assert.equal(resolved.source, "stored");
  assert.equal(resolved.loadError, null);
});

test("one-click resolution keeps a valid session handle when IndexedDB is unavailable", async () => {
  const session = writableDirectory().handle;
  const failure = new Error("IndexedDB unavailable");
  const resolved = await resolveBackupDirectoryHandle({
    currentHandle: session,
    loadHandle: async () => { throw failure; }
  });

  assert.equal(resolved.handle, session);
  assert.equal(resolved.source, "session");
  assert.equal(resolved.loadError, failure);
});

test("one-click resolution reports an unbound origin without inventing a handle", async () => {
  const resolved = await resolveBackupDirectoryHandle({
    loadHandle: async () => undefined
  });

  assert.equal(resolved.handle, null);
  assert.equal(resolved.source, "none");
  assert.equal(resolved.loadError, null);
});

test("one-click backup overwrites the fixed JSON file and can read it back", async () => {
  const directory = writableDirectory();
  const serialized = '{"format":"project-pilot","version":1}';
  const result = await writeBackupToDirectory(directory.handle, serialized);

  assert.equal(result.fileName, BACKUP_FILE_NAME);
  assert.equal(directory.writes.length, 1);
  assert.equal(directory.contents(), serialized);
  assert.deepEqual(await readBackupFromDirectory(directory.handle), {
    fileName: BACKUP_FILE_NAME,
    size: new TextEncoder().encode(serialized).byteLength,
    text: serialized
  });
});

test("directory permission is requested when it is not already granted", async () => {
  let requested = false;
  const handle = {
    async queryPermission() { return "prompt"; },
    async requestPermission(options) {
      requested = options.mode === "readwrite";
      return "granted";
    }
  };
  assert.equal(await ensureDirectoryPermission(handle), true);
  assert.equal(requested, true);
});

test("missing files and denied permissions produce stable backup errors", async () => {
  const missing = writableDirectory();
  await assert.rejects(() => readBackupFromDirectory(missing.handle), error => (
    error instanceof BackupStoreError && error.code === "BACKUP_NOT_FOUND"
  ));

  const denied = writableDirectory({ permission: "denied" });
  await assert.rejects(() => writeBackupToDirectory(denied.handle, "{}"), error => (
    error instanceof BackupStoreError && error.code === "PERMISSION_DENIED"
  ));
});

test("only directory handles can be persisted", async () => {
  await assert.rejects(
    () => saveBackupDirectoryHandle({ kind: "file" }, fakeIndexedDB()),
    error => error instanceof BackupStoreError && error.code === "INVALID_HANDLE"
  );
});
