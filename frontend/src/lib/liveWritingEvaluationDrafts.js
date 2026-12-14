let opening;
const erasedAccounts = new Set();

function database() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('acb-live-evaluation-drafts', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('keys');
      request.result.createObjectStore('drafts');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => { opening = undefined; throw error; });
  return opening;
}

async function read(store, id) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const request = db.transaction(store).objectStore(store).get(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function keyFor(account, create) {
  const existing = await read('keys', account);
  if (existing || !create) return existing;
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('keys', 'readwrite');
    const store = tx.objectStore('keys');
    const current = store.get(account);
    current.onsuccess = () => { if (!current.result && !erasedAccounts.has(account)) store.add(key, account); };
    tx.oncomplete = () => resolve(current.result ?? key);
    tx.onabort = () => reject(tx.error);
  });
}

const associated = id => new TextEncoder().encode(id);

export async function readEvaluationDrafts(account, id) {
  const record = await read('drafts', id);
  if (!record) return null;
  const key = await keyFor(account, false);
  const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: record.iv, additionalData: associated(id) }, key, record.data);
  return { raw: new TextDecoder().decode(raw), revision: record.revision };
}

export async function writeEvaluationDrafts(account, id, raw, previousRevision) {
  const record = raw ? { revision: crypto.randomUUID(), iv: crypto.getRandomValues(new Uint8Array(12)) } : null;
  if (record) {
    const key = await keyFor(account, true);
    record.data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: record.iv, additionalData: associated(id) }, key,
      new TextEncoder().encode(raw));
  }
  const db = await database();
  return new Promise((resolve, reject) => {
    if (erasedAccounts.has(account)) { reject(new Error('Hesap silindi.')); return; }
    const tx = db.transaction('drafts', 'readwrite');
    const store = tx.objectStore('drafts');
    const current = store.get(id);
    let conflict = false;
    current.onsuccess = () => {
      conflict = current.result?.revision !== previousRevision;
      if (conflict) return;
      if (record) store.put(record, id);
      else store.delete(id);
    };
    tx.oncomplete = () => conflict ? reject(new Error('Değerlendirme taslağı başka bir sekmede değişti.')) : resolve(record?.revision);
    tx.onabort = () => reject(tx.error);
  });
}

export async function eraseEvaluationDrafts(account, prefix) {
  erasedAccounts.add(account);
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['keys', 'drafts'], 'readwrite');
    tx.objectStore('keys').delete(account);
    tx.objectStore('drafts').delete(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}
