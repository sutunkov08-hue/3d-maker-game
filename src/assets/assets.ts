import { Logger } from "../core/log.ts";
import { EventBus } from "../core/events.ts";
import { IndexedDBCache, OPFSStorage, splitIntoChunks } from "./storage.ts";
import { GLTFMeshLoader } from "./gltf.ts";
import type { MeshData } from "../scene/components.ts";

const log = new Logger("Assets");

export interface Asset<T> {
  key: string;
  data: T;
  refCount: number;
  loadedAt: number;
}

export interface Loader<T> {
  extensions: string[];
  load(buffer: ArrayBuffer, key: string): Promise<T> | T;
}

export interface LoadProgress {
  key: string;
  loaded: number;
  total: number;
}

export class AssetManager {
  events = new EventBus<{ loaded: string; failed: { key: string; error: Error }; progress: LoadProgress }>();
  private loaders = new Map<string, Loader<unknown>>();
  private cache = new Map<string, Asset<unknown>>();
  private inFlight = new Map<string, Promise<unknown>>();
  private idb = new IndexedDBCache();
  private opfs = new OPFSStorage();
  private baseUrl = "";
  private pending: Array<() => Promise<void>> = [];
  private active = 0;
  private maxConcurrent = 6;

  setBaseUrl(url: string): void {
    this.baseUrl = url.replace(/\/$/, "");
  }

  registerLoader<T>(loader: Loader<T>): void {
    for (const ext of loader.extensions) {
      this.loaders.set(ext, loader as Loader<unknown>);
    }
  }

  getStats(): { cached: number; memoryBytes: number; inFlight: number } {
    let memoryBytes = 0;
    for (const asset of this.cache.values()) {
      if (asset.data instanceof ArrayBuffer) memoryBytes += asset.data.byteLength;
      else if (asset.data instanceof Object && "primitives" in asset.data) memoryBytes += 2048;
    }
    return { cached: this.cache.size, memoryBytes, inFlight: this.inFlight.size };
  }

  private extensionOf(key: string): string {
    const clean = key.split("?")[0].split("#")[0];
    const dot = clean.lastIndexOf(".");
    return dot >= 0 ? clean.slice(dot + 1).toLowerCase() : "";
  }

  private resolveUrl(key: string): string {
    if (/^(https?:)?\/\//.test(key) || key.startsWith("data:")) return key;
    return `${this.baseUrl}/${key}`;
  }

  async fetchBytes(key: string): Promise<ArrayBuffer> {
    const cached = await this.idb.get(key);
    if (cached) return cached;

    const opfsData = await this.opfs.read(key);
    if (opfsData) {
      this.idb.put(key, opfsData).catch(() => {});
      return opfsData;
    }

    const response = await fetch(this.resolveUrl(key));
    if (!response.ok) throw new Error(`fetch ${key} failed: HTTP ${response.status}`);
    const total = Number(response.headers.get("content-length") ?? 0);
    if (!response.body) {
      const buf = await response.arrayBuffer();
      await this.cacheLarge(key, buf);
      return buf;
    }
    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      received += value.byteLength;
      this.events.emit("progress", { key, loaded: received, total });
    }
    const merged = new Uint8Array(received);
    let offset = 0;
    for (const part of parts) {
      merged.set(part, offset);
      offset += part.byteLength;
    }
    const buffer = merged.buffer;
    await this.cacheLarge(key, buffer);
    return buffer;
  }

  private async cacheLarge(key: string, data: ArrayBuffer): Promise<void> {
    if (data.byteLength > (1 << 24)) {
      await this.opfs.write(key, data);
    } else {
      await this.idb.put(key, data);
      if (data.byteLength > ASSET_SPLIT_THRESHOLD) splitIntoChunks(data);
    }
  }

  load<T>(key: string): Promise<T> {
    const existing = this.cache.get(key) as Asset<T> | undefined;
    if (existing) {
      existing.refCount++;
      return Promise.resolve(existing.data);
    }
    const running = this.inFlight.get(key) as Promise<T> | undefined;
    if (running) return running;

    const promise = new Promise<T>((resolve, reject) => {
      const run = async () => {
        try {
          const ext = this.extensionOf(key);
          const loader = this.loaders.get(ext);
          if (!loader) throw new Error(`no loader registered for .${ext} (${key})`);
          const buffer = await this.fetchBytes(key);
          const data = await loader.load(buffer, key);
          this.cache.set(key, { key, data: data as unknown, refCount: 1, loadedAt: Date.now() });
          this.events.emit("loaded", key);
          resolve(data as T);
        } catch (err: unknown) {
          const error = err instanceof Error ? err : new Error(String(err));
          this.events.emit("failed", { key, error });
          reject(error);
        } finally {
          this.inFlight.delete(key);
          this.active--;
          const next = this.pending.shift();
          if (next) {
            this.active++;
            void next();
          }
        }
      };
      if (this.active >= this.maxConcurrent) this.pending.push(run);
      else {
        this.active++;
        void run();
      }
    });
    this.inFlight.set(key, promise);
    return promise;
  }

  release(key: string): void {
    const asset = this.cache.get(key);
    if (!asset) return;
    asset.refCount--;
    if (asset.refCount <= 0) {
      this.cache.delete(key);
    }
  }

  peek<T>(key: string): T | null {
    const asset = this.cache.get(key) as Asset<T> | undefined;
    return asset ? asset.data : null;
  }

  async enableHotReload(watch: (key: string, onChange: () => void) => void): Promise<void> {
    watch("*", () => {
      for (const key of [...this.cache.keys()]) {
        const asset = this.cache.get(key)!;
        const inFlight = this.inFlight.get(key);
        if (inFlight) continue;
        this.cache.delete(key);
        this.load(asset.key).catch((err: unknown) => log.warn(`hot-reload ${asset.key} failed: ${String(err)}`));
      }
    });
  }

  async preload(keys: string[]): Promise<void> {
    await Promise.allSettled(keys.map((key) => this.load(key)));
  }
}

const ASSET_SPLIT_THRESHOLD = 8 << 20;

export interface TextureData {
  width: number;
  height: number;
  pixels: Uint8Array;
  format: "rgba8unorm" | "rgba16float";
  generateMipmaps: boolean;
}

export class TextureLoader implements Loader<TextureData> {
  extensions = ["png", "jpg", "jpeg", "webp"];

  async load(buffer: ArrayBuffer, key: string): Promise<TextureData> {
    if (typeof createImageBitmap === "undefined") throw new Error(`TextureLoader requires createImageBitmap (${key})`);
    const bitmap = await createImageBitmap(new Blob([buffer]));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error(`OffscreenCanvas 2d context unavailable for ${key}`);
    ctx.drawImage(bitmap, 0, 0);
    const imageData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    bitmap.close();
    return {
      width: bitmap.width,
      height: bitmap.height,
      pixels: new Uint8Array(imageData.data.buffer),
      format: "rgba8unorm",
      generateMipmaps: true,
    };
  }
}

export class BinaryLoader implements Loader<ArrayBuffer> {
  extensions = ["bin", "ktx2", "basis"];

  load(buffer: ArrayBuffer): ArrayBuffer {
    return buffer;
  }
}

export class JSONLoader implements Loader<unknown> {
  extensions = ["json"];

  load(buffer: ArrayBuffer): unknown {
    return JSON.parse(new TextDecoder().decode(buffer));
  }
}

export function registerDefaultLoaders(manager: AssetManager): void {
  manager.registerLoader(new TextureLoader());
  manager.registerLoader(new GLTFMeshLoader());
  manager.registerLoader(new BinaryLoader());
  manager.registerLoader(new JSONLoader());
}

