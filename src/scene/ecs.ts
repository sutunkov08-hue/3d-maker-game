import { Delegate } from "../core/events.ts";

export interface ComponentType<T> {
  readonly id: number;
  readonly name: string;
  readonly defaults: () => T;
}

let nextComponentTypeId = 0;

export function defineComponent<T extends object>(name: string, defaults: () => T): ComponentType<T> {
  return { id: nextComponentTypeId++, name, defaults };
}

export type Entity = number;

export interface Archetype {
  readonly mask: bigint;
  readonly types: ComponentType<unknown>[];
  entities: Entity[];
  columns: Map<number, unknown[]>;
  rowOf: Map<Entity, number>;
}

export class Query {
  constructor(
    public all: ComponentType<unknown>[],
    public none: ComponentType<unknown>[] = [],
  ) {}
}

export class World {
  private nextEntity: Entity = 1;
  private archetypes = new Map<string, Archetype>();
  private entityArchetype = new Map<Entity, Archetype>();
  private alive = new Set<Entity>();
  private entityNames = new Map<Entity, string>();
  private parents = new Map<Entity, Entity>();
  private children = new Map<Entity, Entity[]>();
  private pendingDestroy = new Set<Entity>();
  private deferredOps = false;

  onEntityCreated = new Delegate<Entity>();
  onEntityDestroyed = new Delegate<Entity>();

  createEntity(name?: string, parent?: Entity): Entity {
    const e = this.nextEntity++;
    this.alive.add(e);
    if (name) this.entityNames.set(e, name);
    if (parent !== undefined && this.alive.has(parent)) {
      this.parents.set(e, parent);
      const list = this.children.get(parent);
      if (list) list.push(e);
      else this.children.set(parent, [e]);
    }
    this.onEntityCreated.broadcast(e);
    return e;
  }

  destroyEntity(e: Entity): void {
    if (!this.alive.has(e)) return;
    if (this.deferredOps) {
      this.pendingDestroy.add(e);
      return;
    }
    for (const child of this.children.get(e) ?? []) this.destroyEntity(child);
    this.children.delete(e);
    const parent = this.parents.get(e);
    if (parent !== undefined) {
      const list = this.children.get(parent);
      if (list) {
        const idx = list.indexOf(e);
        if (idx >= 0) list.splice(idx, 1);
      }
      this.parents.delete(e);
    }
    const arch = this.entityArchetype.get(e);
    if (arch) this.removeFromArchetype(arch, e);
    this.alive.delete(e);
    this.entityNames.delete(e);
    this.onEntityDestroyed.broadcast(e);
  }

  private keyFor(types: ComponentType<unknown>[]): string {
    return types
      .map((t) => t.id)
      .sort((a, b) => a - b)
      .join(",");
  }

  private getArchetype(types: ComponentType<unknown>[]): Archetype {
    const key = this.keyFor(types);
    let arch = this.archetypes.get(key);
    if (!arch) {
      const mask = types.reduce((acc, t) => acc | (1n << BigInt(t.id)), 0n);
      arch = {
        mask,
        types: [...types].sort((a, b) => a.id - b.id),
        entities: [],
        columns: new Map(),
        rowOf: new Map(),
      };
      for (const t of arch.types) arch.columns.set(t.id, []);
      this.archetypes.set(key, arch);
    }
    return arch;
  }

  private removeFromArchetype(arch: Archetype, e: Entity): void {
    const row = arch.rowOf.get(e);
    if (row === undefined) return;
    const last = arch.entities.length - 1;
    for (const [, column] of arch.columns) {
      column[row] = column[last];
      column.pop();
    }
    const moved = arch.entities[last];
    arch.entities[row] = moved;
    arch.entities.pop();
    if (moved !== undefined && moved !== e) arch.rowOf.set(moved, row);
    arch.rowOf.delete(e);
  }

  add<T extends object>(e: Entity, type: ComponentType<T>): T {
    const current = this.entityArchetype.get(e);
    if (current && current.columns.has(type.id)) {
      return current.columns.get(type.id)![current.rowOf.get(e)!] as T;
    }
    const types = current ? [...current.types, type as ComponentType<unknown>] : [type as ComponentType<unknown>];
    const target = this.getArchetype(types);
    const value = type.defaults();
    if (current) {
      const row = current.rowOf.get(e)!;
      const dstRow = target.entities.length;
      target.entities.push(e);
      target.rowOf.set(e, dstRow);
      for (const t of target.types) {
        target.columns.get(t.id)!.push(t.id === type.id ? value : current.columns.get(t.id)![row]);
      }
      this.removeFromArchetype(current, e);
    } else {
      const row = target.entities.length;
      target.entities.push(e);
      target.rowOf.set(e, row);
      for (const t of target.types) target.columns.get(t.id)!.push(t.id === type.id ? value : t.defaults());
    }
    this.entityArchetype.set(e, target);
    return value;
  }

  remove(e: Entity, type: ComponentType<unknown>): void {
    const current = this.entityArchetype.get(e);
    if (!current || !current.columns.has(type.id)) return;
    const types = current.types.filter((t) => t.id !== type.id);
    if (types.length === 0) {
      this.removeFromArchetype(current, e);
      this.entityArchetype.delete(e);
      return;
    }
    const target = this.getArchetype(types);
    const row = current.rowOf.get(e)!;
    target.entities.push(e);
    target.rowOf.set(e, row);
    for (const t of target.types) target.columns.get(t.id)!.push(current.columns.get(t.id)![row]);
    this.removeFromArchetype(current, e);
    this.entityArchetype.set(e, target);
  }

  get<T extends object>(e: Entity, type: ComponentType<T>): T | undefined {
    const arch = this.entityArchetype.get(e);
    if (!arch || !arch.columns.has(type.id)) return undefined;
    return arch.columns.get(type.id)![arch.rowOf.get(e)!] as T;
  }

  has(e: Entity, type: ComponentType<unknown>): boolean {
    const arch = this.entityArchetype.get(e);
    return !!arch && arch.columns.has(type.id);
  }

  query(...all: ComponentType<unknown>[]): Query {
    return new Query(all);
  }

  *iterate(query: Query): Generator<[Entity, number]> {
    const allMask = query.all.reduce((acc, t) => acc | (1n << BigInt(t.id)), 0n);
    for (const arch of this.archetypes.values()) {
      if ((arch.mask & allMask) !== allMask) continue;
      if (query.none.some((t) => arch.columns.has(t.id))) continue;
      for (let row = arch.entities.length - 1; row >= 0; row--) {
        const e = arch.entities[row];
        if (!this.alive.has(e)) continue;
        yield [e, row];
      }
    }
  }

  getComponent<T extends object>(e: Entity, type: ComponentType<T>, row: number): T {
    const arch = this.entityArchetype.get(e)!;
    return arch.columns.get(type.id)![row] as T;
  }

  isAlive(e: Entity): boolean {
    return this.alive.has(e);
  }

  name(e: Entity): string {
    return this.entityNames.get(e) ?? `Entity_${e}`;
  }

  setName(e: Entity, name: string): void {
    this.entityNames.set(e, name);
  }

  parent(e: Entity): Entity | undefined {
    return this.parents.get(e);
  }

  setParent(e: Entity, parent: Entity | undefined): void {
    const old = this.parents.get(e);
    if (old !== undefined) {
      const list = this.children.get(old);
      if (list) {
        const idx = list.indexOf(e);
        if (idx >= 0) list.splice(idx, 1);
      }
    }
    this.parents.delete(e);
    if (parent !== undefined && this.alive.has(parent)) {
      this.parents.set(e, parent);
      const list = this.children.get(parent);
      if (list) list.push(e);
      else this.children.set(parent, [e]);
    }
  }

  childEntities(e: Entity): Entity[] {
    return [...(this.children.get(e) ?? [])];
  }

  *allEntities(): Generator<Entity> {
    for (const e of this.alive) yield e;
  }

  countAlive(): number {
    return this.alive.size;
  }

  archetypeCount(): number {
    return this.archetypes.size;
  }

  beginDeferred(): void {
    this.deferredOps = true;
  }

  endDeferred(): void {
    this.deferredOps = false;
    for (const e of this.pendingDestroy) this.destroyEntity(e);
    this.pendingDestroy.clear();
  }
}

export const NullEntity: Entity = 0;
