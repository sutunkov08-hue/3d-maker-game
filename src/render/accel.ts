import { AABB, Frustum } from "../core/math.ts";

export interface AccelItem<T> {
  bounds: AABB;
  data: T;
}

interface OctreeNode {
  bounds: AABB;
  depth: number;
  children: OctreeNode[] | null;
  entries: Array<{ id: number; bounds: AABB; data: unknown }>;
}

function makeNode(bounds: AABB, depth: number): OctreeNode {
  return { bounds, depth, children: null, entries: [] };
}

export class Octree<T> {
  private root: OctreeNode | null = null;
  private items = new Map<number, AccelItem<T>>();
  private nextId = 1;

  constructor(private bounds: AABB, private maxDepth = 6, private maxItemsPerNode = 8) {}

  insert(bounds: AABB, data: T): number {
    const id = this.nextId++;
    this.items.set(id, { bounds, data });
    if (!this.root) this.root = makeNode(this.bounds.clone(), 0);
    this.insertInto(this.root, id, bounds, data, 0);
    return id;
  }

  private insertInto(node: OctreeNode, id: number, bounds: AABB, data: T, depth: number): void {
    if (node.children) {
      for (const child of node.children) {
        if (this.encloses(child.bounds, bounds)) {
          this.insertInto(child, id, bounds, data, depth + 1);
          return;
        }
      }
      node.entries.push({ id, bounds, data });
      return;
    }
    node.entries.push({ id, bounds, data });
    if (node.entries.length > this.maxItemsPerNode && depth < this.maxDepth) {
      this.subdivide(node);
    }
  }

  private encloses(outer: AABB, inner: AABB): boolean {
    return (
      outer.min[0] <= inner.min[0] && outer.min[1] <= inner.min[1] && outer.min[2] <= inner.min[2] &&
      outer.max[0] >= inner.max[0] && outer.max[1] >= inner.max[1] && outer.max[2] >= inner.max[2]
    );
  }

  private subdivide(node: OctreeNode): void {
    const c = node.bounds.center;
    node.children = [];
    for (let i = 0; i < 8; i++) {
      const b = new AABB();
      b.min[0] = i & 1 ? c[0] : node.bounds.min[0];
      b.min[1] = i & 2 ? c[1] : node.bounds.min[1];
      b.min[2] = i & 4 ? c[2] : node.bounds.min[2];
      b.max[0] = i & 1 ? node.bounds.max[0] : c[0];
      b.max[1] = i & 2 ? node.bounds.max[1] : c[1];
      b.max[2] = i & 4 ? node.bounds.max[2] : c[2];
      node.children.push(makeNode(b, node.depth + 1));
    }
    const entries = node.entries;
    node.entries = [];
    for (const entry of entries) {
      let placed = false;
      for (const child of node.children) {
        if (this.encloses(child.bounds, entry.bounds)) {
          this.insertInto(child, entry.id, entry.bounds, entry.data as T, node.depth + 1);
          placed = true;
          break;
        }
      }
      if (!placed) node.entries.push(entry);
    }
  }

  remove(id: number): boolean {
    if (!this.items.has(id)) return false;
    this.items.delete(id);
    if (this.root) this.removeFrom(this.root, id);
    return true;
  }

  private removeFrom(node: OctreeNode, id: number): boolean {
    const idx = node.entries.findIndex((en) => en.id === id);
    if (idx >= 0) {
      node.entries.splice(idx, 1);
      return true;
    }
    if (node.children) {
      for (const child of node.children) {
        if (this.removeFrom(child, id)) return true;
      }
    }
    return false;
  }

  update(id: number, newBounds: AABB): boolean {
    const item = this.items.get(id);
    if (!item) return false;
    this.remove(id);
    this.items.set(id, { bounds: newBounds, data: item.data });
    if (!this.root) this.root = makeNode(this.bounds.clone(), 0);
    this.insertInto(this.root, id, newBounds, item.data, 0);
    return true;
  }

  queryFrustum(frustum: Frustum): T[] {
    const out: T[] = [];
    if (this.root) this.queryNode(this.root, (b) => frustum.intersectsAABB(b), out);
    return out;
  }

  querySphere(center: ArrayLike<number>, radius: number): T[] {
    const out: T[] = [];
    if (this.root) this.queryNode(this.root, (b) => b.intersectsSphere(center, radius), out);
    return out;
  }

  queryRay(origin: ArrayLike<number>, dir: ArrayLike<number>, maxDist: number): Array<{ data: T; distance: number }> {
    const out: Array<{ data: T; distance: number }> = [];
    if (!this.root) return out;
    const visit = (node: OctreeNode): void => {
      const t = node.bounds.raycast(origin, dir, maxDist);
      if (t === null) return;
      for (const en of node.entries) {
        const hit = en.bounds.raycast(origin, dir, maxDist);
        if (hit !== null) out.push({ data: en.data as T, distance: hit });
      }
      if (node.children) for (const child of node.children) visit(child);
    };
    visit(this.root);
    out.sort((a, b) => a.distance - b.distance);
    return out;
  }

  private queryNode(node: OctreeNode, test: (b: AABB) => boolean, out: T[]): void {
    if (!test(node.bounds)) return;
    for (const en of node.entries) if (test(en.bounds)) out.push(en.data as T);
    if (node.children) for (const child of node.children) this.queryNode(child, test, out);
  }

  clear(): void {
    this.root = null;
    this.items.clear();
  }

  get itemCount(): number {
    return this.items.size;
  }
}
