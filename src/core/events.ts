export type Listener<T> = (payload: T) => void;

export class Delegate<T> {
  private listeners = new Set<Listener<T>>();

  add(fn: Listener<T>): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  remove(fn: Listener<T>): void {
    this.listeners.delete(fn);
  }
  broadcast(payload: T): void {
    for (const fn of [...this.listeners]) fn(payload);
  }
  clear(): void {
    this.listeners.clear();
  }
  get size(): number {
    return this.listeners.size;
  }
}

export type EventMap = Record<string, unknown>;

export class EventBus<M extends EventMap> {
  private map = new Map<keyof M, Set<Listener<never>>>();

  on<K extends keyof M>(type: K, fn: Listener<M[K]>): () => void {
    let set = this.map.get(type);
    if (!set) {
      set = new Set();
      this.map.set(type, set);
    }
    set.add(fn as Listener<never>);
    return () => set!.delete(fn as Listener<never>);
  }
  off<K extends keyof M>(type: K, fn: Listener<M[K]>): void {
    this.map.get(type)?.delete(fn as Listener<never>);
  }
  emit<K extends keyof M>(type: K, payload: M[K]): void {
    const set = this.map.get(type);
    if (!set) return;
    for (const fn of [...set]) (fn as unknown as Listener<M[K]>)(payload);
  }
  clear(): void {
    this.map.clear();
  }
}
