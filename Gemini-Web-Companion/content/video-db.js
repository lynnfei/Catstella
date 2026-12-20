// Extension origin only. Never write the file or a blob URL to the host page.
globalThis.CatstellaVideoDB = (operation, id, file) => new Promise((resolve, reject) => {
  const request = indexedDB.open('catstella-local-video', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('movies');
  request.onerror = () => reject(request.error);
  request.onsuccess = () => {
    const db = request.result;
    const tx = db.transaction('movies', operation === 'get' ? 'readonly' : 'readwrite');
    const store = tx.objectStore('movies');
    tx.onabort = () => { db.close(); reject(tx.error); };
    try {
      const result = operation === 'add' ? store.add(file,id) :
        operation === 'delete' ? store.delete(id) : store.get(id);
      tx.oncomplete = () => { db.close(); resolve(result.result); };
    } catch (err) { db.close(); reject(err); }
  };
});
