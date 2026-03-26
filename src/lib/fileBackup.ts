const DB_NAME = "kreede-auction-db";
const STORE = "meta";
const HANDLE_KEY = "backup-json";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onerror = () => reject(req.error);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
  });
}

export async function getStoredBackupHandle(): Promise<FileSystemFileHandle | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const get = tx.objectStore(STORE).get(HANDLE_KEY);
      get.onsuccess = () => resolve((get.result as FileSystemFileHandle | undefined) ?? null);
      get.onerror = () => reject(get.error);
    });
  } catch {
    return null;
  }
}

export async function storeBackupHandle(handle: FileSystemFileHandle): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(handle, HANDLE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearStoredBackupHandle(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(HANDLE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function ensureWritePermission(handle: FileSystemFileHandle): Promise<boolean> {
  const opts = { mode: "readwrite" as const };
  if ((await handle.queryPermission(opts)) === "granted") return true;
  return (await handle.requestPermission(opts)) === "granted";
}

export async function writeJsonToHandle(
  handle: FileSystemFileHandle,
  json: string,
): Promise<void> {
  if (!(await ensureWritePermission(handle))) {
    throw new Error("Write permission denied for backup file.");
  }
  const w = await handle.createWritable();
  await w.write(json);
  await w.close();
}

export function fileSystemAccessSupported(): boolean {
  return typeof window !== "undefined" && "showSaveFilePicker" in window;
}

export async function chooseAndStoreBackupFile(): Promise<FileSystemFileHandle | null> {
  if (!fileSystemAccessSupported()) return null;
  const handle = await window.showSaveFilePicker({
    suggestedName: "kreede-auction-backup.json",
    types: [
      {
        description: "JSON",
        accept: { "application/json": [".json"] },
      },
    ],
  });
  await storeBackupHandle(handle);
  return handle;
}

export function downloadJsonFile(filename: string, contents: string): void {
  const blob = new Blob([contents], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Writes to the linked file if the user chose one (Chromium / Edge). */
export async function tryWriteLinkedBackupFile(json: string): Promise<void> {
  const handle = await getStoredBackupHandle();
  if (!handle) return;
  await writeJsonToHandle(handle, json);
}
