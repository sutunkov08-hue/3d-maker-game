import { clamp, lerp } from "./math.ts";

export class RefCounted {
  private refs = 1;
  retain(): void {
    this.refs++;
  }
  release(): boolean {
    this.refs--;
    return this.refs <= 0;
  }
  get refCount(): number {
    return this.refs;
  }
}

export class ObjectPool<T> {
  private free: T[] = [];
  constructor(
    private factory: () => T,
    private reset: (item: T) => void,
    initial = 0,
  ) {
    for (let i = 0; i < initial; i++) this.free.push(factory());
  }
  acquire(): T {
    const item = this.free.pop();
    return item ?? this.factory();
  }
  release(item: T): void {
    this.reset(item);
    this.free.push(item);
  }
}

export class LinearAllocator {
  private buffer: ArrayBuffer;
  private offset = 0;
  constructor(size = 1 << 20) {
    this.buffer = new ArrayBuffer(size);
  }
  alloc(bytes: number): Float32Array | Uint8Array {
    const aligned = (bytes + 3) & ~3;
    if (this.offset + aligned > this.buffer.byteLength) {
      throw new Error(`LinearAllocator exhausted (${this.offset + aligned} > ${this.buffer.byteLength})`);
    }
    const view = new Uint8Array(this.buffer, this.offset, aligned);
    this.offset += aligned;
    return new Float32Array(view.buffer, view.byteOffset, aligned / 4);
  }
  reset(): void {
    this.offset = 0;
  }
  get used(): number {
    return this.offset;
  }
  get capacity(): number {
    return this.buffer.byteLength;
  }
}

export class FrameAllocator extends LinearAllocator {
  private frame = 0;
  beginFrame(): void {
    this.reset();
    this.frame++;
  }
  get currentFrame(): number {
    return this.frame;
  }
}

export class RingBuffer<T> {
  private items: T[];
  private head = 0;
  private count = 0;
  constructor(public capacity: number) {
    this.items = new Array(capacity);
  }
  push(item: T): void {
    this.items[this.head] = item;
    this.head = (this.head + 1) % this.capacity;
    this.count = Math.min(this.count + 1, this.capacity);
  }
  get length(): number {
    return this.count;
  }
  at(indexFromNewest: number): T | undefined {
    if (indexFromNewest >= this.count) return undefined;
    const idx = (this.head - 1 - indexFromNewest + this.capacity * 2) % this.capacity;
    return this.items[idx];
  }
  clear(): void {
    this.count = 0;
    this.head = 0;
  }
}

export function exponentialSmoothing(prev: number, next: number, alpha: number): number {
  return lerp(prev, next, clamp(alpha, 0, 1));
}
