// Tiny promisified IndexedDB wrapper.
//
// iOS Safari can hang or drop the IndexedDB connection right after a reload / when the app returns from
// the background. So: opening has a timeout, a dead connection is re-opened once, and if storage still
// won't work we fall back to memory (flagged via `health`) instead of leaving the app on a blank screen.
const DB_NAME = 'swiftmath';
const VERSION = 1;
const OPEN_TIMEOUT = 2500;

export type StoreName = 'kv' | 'samples' | 'progress' | 'queue';

/** `degraded` = storage is unavailable, data lives in memory only and won't survive a reload. */
export const health = { degraded: false, onDegraded: null as null | (() => void) };

let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbp ??= new Promise<IDBDatabase>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('IndexedDB open timed out')), OPEN_TIMEOUT);
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, VERSION);
    } catch (e) {
      clearTimeout(timer);
      return reject(e);
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('kv');
      db.createObjectStore('samples', { autoIncrement: true }).createIndex('profile', 'profile');
      db.createObjectStore('progress', { keyPath: 'key' }).createIndex('profile', 'profile');
      db.createObjectStore('queue', { autoIncrement: true });
    };
    req.onsuccess = () => {
      clearTimeout(timer);
      const db = req.result;
      db.onclose = () => (dbp = null); // connection dropped by the browser: reopen next time
      db.onversionchange = () => {
        db.close();
        dbp = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      clearTimeout(timer);
      reject(req.error);
    };
    req.onblocked = () => {
      clearTimeout(timer);
      reject(new Error('IndexedDB blocked'));
    };
  });
  dbp.catch(() => (dbp = null)); // a failed open must not be cached forever
  return dbp;
}

const wrap = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

// ---- in-memory fallback (same semantics as the object stores above) ----
const mem: Record<StoreName, Map<IDBValidKey, unknown>> = {
  kv: new Map(),
  samples: new Map(),
  progress: new Map(),
  queue: new Map(),
};
let memSeq = 0;

async function run<T>(
  name: StoreName,
  mode: IDBTransactionMode,
  op: (s: IDBObjectStore) => Promise<T>,
  fallback: (m: Map<IDBValidKey, unknown>) => T,
): Promise<T> {
  if (!health.degraded) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await op((await open()).transaction(name, mode).objectStore(name));
      } catch {
        dbp = null; // stale/closed connection: reopen and try once more
      }
    }
    health.degraded = true;
    health.onDegraded?.();
  }
  return fallback(mem[name]);
}

export const db = {
  get<T>(name: StoreName, key: IDBValidKey): Promise<T | undefined> {
    return run(name, 'readonly', (s) => wrap(s.get(key)) as Promise<T | undefined>, (m) => m.get(key) as T | undefined);
  },
  put(name: StoreName, value: unknown, key?: IDBValidKey): Promise<IDBValidKey> {
    return run(
      name,
      'readwrite',
      (s) => wrap(s.put(value, key)),
      (m) => {
        const k = name === 'progress' ? (value as { key: string }).key : (key ?? ++memSeq);
        m.set(k, value);
        return k;
      },
    );
  },
  del(name: StoreName, key: IDBValidKey | IDBKeyRange): Promise<void> {
    return run(
      name,
      'readwrite',
      async (s) => void (await wrap(s.delete(key))),
      (m) => void m.delete(key as IDBValidKey),
    );
  },
  all<T>(name: StoreName): Promise<T[]> {
    return run(name, 'readonly', (s) => wrap(s.getAll()) as Promise<T[]>, (m) => [...m.values()] as T[]);
  },
  allKeys(name: StoreName): Promise<IDBValidKey[]> {
    return run(name, 'readonly', (s) => wrap(s.getAllKeys()), (m) => [...m.keys()]);
  },
  byProfile<T>(name: 'samples' | 'progress', profile: string): Promise<{ key: IDBValidKey; value: T }[]> {
    return run(
      name,
      'readonly',
      async (s) => {
        const idx = s.index('profile');
        const [keys, values] = await Promise.all([wrap(idx.getAllKeys(IDBKeyRange.only(profile))), wrap(idx.getAll(IDBKeyRange.only(profile)))]);
        return keys.map((key, i) => ({ key, value: values[i] as T }));
      },
      (m) => [...m].filter(([, v]) => (v as { profile?: string }).profile === profile).map(([key, value]) => ({ key, value: value as T })),
    );
  },
};
