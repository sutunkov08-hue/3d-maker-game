import { Logger } from "../core/log.ts";

const log = new Logger("AssetStorage");

const DB_NAME = "maker-assets";
const DB_VERSION = 1;
const CHUNK_STORE = "chunks";
const META_STORE = "meta";
const CHUNK_SIZE = 1 << 22;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CHUNK_STORE)) db.createObjectStore(CHUNK_STORE);
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("indexedDB.open failed"));
  });
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("indexedDB request failed"));
  });
}

export interface AssetMetaEntry {
  key: string;
  size: number;
  etag: string;
  lastAccess: number;
}

export class IndexedDBCache {
  private db: IDBDatabase | null = null;
  private opening: Promise<IDBDatabase> | null = null;
  private memCache = new Map<string, ArrayBuffer>();

  private async ensureDb(): Promise<IDBDatabase | null> {
    if (this.db) return this.db;
    if (typeof indexedDB === "undefined") return null;
    if (!this.opening) {
      this.opening = openDb().then((db) => {
        this.db = db;
        return db;
      }).catch((err: unknown) => {
        log.warn(`IndexedDB unavailable: ${err instanceof Error ? err.message : String(err)}`);
        return null as unknown as IDBDatabase;
      });
    }
    return this.opening;
  }

  async get(key: string): Promise<ArrayBuffer | null> {
    const mem = this.memCache.get(key);
    if (mem) return mem;
    const db = await this.ensureDb();
    if (!db) return null;
    try {
      const tx = db.transaction(CHUNK_STORE, "readonly");
      const value = await requestToPromise(tx.objectStore(CHUNK_STORE).get(key)) as ArrayBuffer | undefined;
      if (value) {
        this.memCache.set(key, value);
        this.touchMeta(key, value.byteLength).catch(() => {});
        return value;
      }
    } catch (err: unknown) {
      log.warn(`cache read failed for ${key}: ${err instanceof Error ? err.message : String(err)}`);
    }
    return null;
  }

  async put(key: string, data: ArrayBuffer, etag = ""): Promise<void> {
    this.memCache.set(key, data);
    const db = await this.ensureDb();
    if (!db) return;
    try {
      const tx = db.transaction([CHUNK_STORE, META_STORE], "readwrite");
      tx.objectStore(CHUNK_STORE).put(data, key);
      tx.objectStore(META_STORE).put({ key, size: data.byteLength, etag, lastAccess: Date.now() } satisfies AssetMetaEntry, key);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("cache write failed"));
      });
    } catch (err: unknown) {
      log.warn(`cache write failed for ${key}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async delete(key: string): Promise<void> {
    this.memCache.delete(key);
    const db = await this.ensureDb();
    if (!db) return;
    const tx = db.transaction([CHUNK_STORE, META_STORE], "readwrite");
    tx.objectStore(CHUNK_STORE).delete(key);
    tx.objectStore(META_STORE).delete(key);
  }

  async clear(): Promise<void> {
    this.memCache.clear();
    const db = await this.ensureDb();
    if (!db) return;
    const tx = db.transaction([CHUNK_STORE, META_STORE], "readwrite");
    tx.objectStore(CHUNK_STORE).clear();
    tx.objectStore(META_STORE).clear();
  }

  async evictOlderThan(maxAgeMs: number): Promise<number> {
    const db = await this.ensureDb();
    if (!db) return 0;
    const tx = db.transaction(META_STORE, "readonly");
    const all = await requestToPromise(tx.objectStore(META_STORE).getAll()) as AssetMetaEntry[];
    const cutoff = Date.now() - maxAgeMs;
    let removed = 0;
    for (const entry of all) {
      if (entry.lastAccess < cutoff) {
        await this.delete(entry.key);
        removed++;
      }
    }
    return removed;
  }

  private async touchMeta(key: string, size: number): Promise<void> {
    const db = await this.ensureDb();
    if (!db) return;
    const tx = db.transaction(META_STORE, "readwrite");
    tx.objectStore(META_STORE).put({ key, size, etag: "", lastAccess: Date.now() } satisfies AssetMetaEntry, key);
  }
}

function supported(): boolean {
  return typeof navigator !== "undefined" && !!navigator.storage && "getDirectory" in navigator.storage;
}

export class OPFSStorage {
  private root: FileSystemDirectoryHandle | null = null;
  private enabling: Promise<FileSystemDirectoryHandle | null> | null = null;

  async ensure(): Promise<FileSystemDirectoryHandle | null> {
    if (this.root) return this.root;
    if (!supported()) return null;
    if (!this.enabling) {
      this.enabling = navigator.storage.getDirectory().then((root) => {
        this.root = root;
        return root;
      }).catch((err: unknown) => {
        log.warn(`OPFS unavailable: ${err instanceof Error ? err.message : String(err)}`);
        return null;
      });
    }
    return this.enabling;
  }

  async write(name: string, data: ArrayBuffer): Promise<boolean> {
    const root = await this.ensure();
    if (!root) return false;
    try {
      const file = await root.getFileHandle(name, { create: true });
      const writable = await file.createWritable();
      await writable.write(data);
      await writable.close();
      return true;
    } catch (err: unknown) {
      log.warn(`OPFS write failed for ${name}: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  async read(name: string): Promise<ArrayBuffer | null> {
    const root = await this.ensure();
    if (!root) return null;
    try {
      const file = await root.getFileHandle(name, { create: false });
      const fileHandle = await file.getFile();
      return await fileHandle.arrayBuffer();
    } catch {
      return null;
    }
  }

  async remove(name: string): Promise<void> {
    const root = await this.ensure();
    if (!root) return;
    try {
      await root.removeEntry(name);
    } catch {
      /* already gone */
    }
  }

  async estimate(): Promise<{ usage: number; quota: number } | null> {
    if (!navigator.storage?.estimate) return null;
    const est = await navigator.storage.estimate();
    return { usage: est.usage ?? 0, quota: est.quota ?? 0 };
  }
}

export function splitIntoChunks(data: ArrayBuffer, chunkSize = CHUNK_SIZE): ArrayBuffer[] {
  const chunks: ArrayBuffer[] = [];
  const bytes = new Uint8Array(data);
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    chunks.push(bytes.slice(offset, Math.min(offset + chunkSize, bytes.length)).buffer);
  }
  return chunks;
}

export const ASSET_CHUNK_SIZE = CHUNK_SIZE;
