const DB_NAME = "studyroute_files";
const STORE_NAME = "pdfs";
const DB_VERSION = 1;

function openPdfDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDBのオープンに失敗しました"));
  });
}

export async function savePdf(
  id: string,
  file: Blob | ArrayBuffer,
): Promise<void> {
  const db = await openPdfDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(file, id);
    req.onsuccess = () => resolve();
    req.onerror = () =>
      reject(req.error ?? new Error("PDFの保存に失敗しました"));
    tx.oncomplete = () => db.close();
  });
}

export async function getPdf(id: string): Promise<Blob | null> {
  const db = await openPdfDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(id);
    req.onsuccess = () => {
      const result = req.result;
      if (!result) {
        resolve(null);
      } else if (result instanceof Blob) {
        resolve(result);
      } else if (result instanceof ArrayBuffer) {
        resolve(new Blob([result], { type: "application/pdf" }));
      } else {
        resolve(null);
      }
    };
    req.onerror = () =>
      reject(req.error ?? new Error("PDFの取得に失敗しました"));
    tx.oncomplete = () => db.close();
  });
}

export async function deletePdf(id: string): Promise<void> {
  const db = await openPdfDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () =>
      reject(req.error ?? new Error("PDFの削除に失敗しました"));
    tx.oncomplete = () => db.close();
  });
}
