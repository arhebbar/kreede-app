const DB_NAME = "kreede-auction-db";
const STORE = "meta";
const HANDLE_KEY = "consolidated-xlsx";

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

export async function getStoredConsolidatedHandle(): Promise<FileSystemFileHandle | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const get = tx.objectStore(STORE).get(HANDLE_KEY);
      get.onsuccess = () =>
        resolve((get.result as FileSystemFileHandle | undefined) ?? null);
      get.onerror = () => reject(get.error);
    });
  } catch {
    return null;
  }
}

export async function clearStoredConsolidatedHandle(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(HANDLE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function fileSystemAccessSupported(): boolean {
  return typeof window !== "undefined" && "showOpenFilePicker" in window;
}

async function writeArrayBufferToHandle(handle: FileSystemFileHandle, buffer: ArrayBuffer) {
  // queryPermission/requestPermission are not available in all TS DOM libs;
  // we rely on ambient typings.
  const opts = { mode: "readwrite" as const };
  if ((await handle.queryPermission(opts)) !== "granted") {
    if ((await handle.requestPermission(opts)) !== "granted") {
      throw new Error("Write permission denied for consolidated sheet.");
    }
  }

  const w = await handle.createWritable();
  await w.write(
    new Blob([buffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
  await w.close();
}

async function openAndStoreExcelFileHandle(): Promise<FileSystemFileHandle | null> {
  if (!fileSystemAccessSupported()) return null;
  const handles = await window.showOpenFilePicker({
    multiple: false,
    types: [
      {
        description: "Excel",
        accept: { "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"] },
      },
    ],
  } as any);
  if (!handles[0]) return null;
  const handle = handles[0]!;

  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(handle, HANDLE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return handle;
}

export async function chooseAndStoreConsolidatedFile(): Promise<FileSystemFileHandle | null> {
  const handle = await openAndStoreExcelFileHandle();
  if (handle) return handle;
  return null;
}

export async function readLinkedConsolidatedFile(handle: FileSystemFileHandle): Promise<ArrayBuffer> {
  const file = await handle.getFile();
  return await file.arrayBuffer();
}

export async function tryWriteLinkedConsolidatedFile(
  buffer: ArrayBuffer,
): Promise<void> {
  const handle = await getStoredConsolidatedHandle();
  if (!handle) return;
  await writeArrayBufferToHandle(handle, buffer);
}

