import { Logger } from "../core/log.ts";
import { V3 } from "../core/math.ts";

const log = new Logger("Nav");

export interface NavGridConfig {
  width: number;
  depth: number;
  cellSize: number;
  origin: [number, number, number];
}

export interface NavSample {
  walkable: boolean;
  cost: number;
}

interface HierarchyCell {
  walkable: boolean;
  regionId: number;
}

export class NavGrid {
  readonly width: number;
  readonly depth: number;
  readonly cellSize: number;
  readonly origin: [number, number, number];
  private cells: NavSample[];
  private coarse: HierarchyCell[];
  private coarseScale = 4;
  private heights: Float32Array;

  constructor(config: NavGridConfig) {
    this.width = config.width;
    this.depth = config.depth;
    this.cellSize = config.cellSize;
    this.origin = config.origin;
    this.cells = new Array(config.width * config.depth);
    for (let i = 0; i < this.cells.length; i++) this.cells[i] = { walkable: true, cost: 1 };
    this.heights = new Float32Array(config.width * config.depth);
    this.coarse = new Array(Math.ceil(config.width / this.coarseScale) * Math.ceil(config.depth / this.coarseScale));
    for (let i = 0; i < this.coarse.length; i++) this.coarse[i] = { walkable: true, regionId: 0 };
    this.computeCoarse();
  }

  index(x: number, z: number): number {
    return z * this.width + x;
  }

  worldToCell(x: number, z: number): [number, number] {
    const cx = Math.floor((x - this.origin[0]) / this.cellSize);
    const cz = Math.floor((z - this.origin[2]) / this.cellSize);
    return [Math.min(Math.max(cx, 0), this.width - 1), Math.min(Math.max(cz, 0), this.depth - 1)];
  }

  cellToWorld(x: number, z: number): [number, number, number] {
    return [
      this.origin[0] + (x + 0.5) * this.cellSize,
      this.heights[this.index(x, z)],
      this.origin[2] + (z + 0.5) * this.cellSize,
    ];
  }

  setCellHeight(x: number, z: number, height: number): void {
    if (x < 0 || z < 0 || x >= this.width || z >= this.depth) return;
    this.heights[this.index(x, z)] = height;
  }

  buildFromHeights(heightAt: (x: number, z: number) => number, slopeLimit = 0.8, maxHeight = 1000): void {
    for (let z = 0; z < this.depth; z++) {
      for (let x = 0; x < this.width; x++) {
        const h = heightAt(x, z);
        this.setCellHeight(x, z, Math.min(h, maxHeight));
        const hx = heightAt(x + 1, z);
        const hz = heightAt(x, z + 1);
        const dx = (hx - h) / this.cellSize;
        const dz = (hz - h) / this.cellSize;
        const slope = Math.hypot(dx, dz);
        const cell = this.cells[this.index(x, z)];
        cell.walkable = slope <= slopeLimit;
        cell.cost = 1 + slope;
      }
    }
    this.computeCoarse();
    let blocked = 0;
    for (const cell of this.cells) if (!cell.walkable) blocked++;
    log.info(`nav grid built: ${this.width}x${this.depth}, ${blocked} blocked cells`);
  }

  markObstacle(cx: number, cz: number, radiusCells: number): void {
    const r = Math.ceil(radiusCells);
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const x = cx + dx;
        const z = cz + dz;
        if (x < 0 || z < 0 || x >= this.width || z >= this.depth) continue;
        if (dx * dx + dz * dz > radiusCells * radiusCells) continue;
        this.cells[this.index(x, z)].walkable = false;
      }
    }
    this.computeCoarse();
  }

  isWalkable(x: number, z: number): boolean {
    const [cx, cz] = this.worldToCell(x, z);
    return this.cells[this.index(cx, cz)].walkable;
  }

  private computeCoarse(): void {
    const cw = Math.ceil(this.width / this.coarseScale);
    for (let cz = 0; cz < Math.ceil(this.depth / this.coarseScale); cz++) {
      for (let cx = 0; cx < cw; cx++) {
        let walkable = true;
        for (let dz = 0; dz < this.coarseScale && walkable; dz++) {
          for (let dx = 0; dx < this.coarseScale; dx++) {
            const x = cx * this.coarseScale + dx;
            const z = cz * this.coarseScale + dz;
            if (x < this.width && z < this.depth && !this.cells[this.index(x, z)].walkable) {
              walkable = false;
              break;
            }
          }
        }
        this.coarse[cz * cw + cx] = { walkable, regionId: 0 };
      }
    }
  }

  findPath(start: [number, number, number], goal: [number, number, number]): Array<[number, number, number]> {
    const [sx, sz] = this.worldToCell(start[0], start[2]);
    const [gx, gz] = this.worldToCell(goal[0], goal[2]);
    const startIndex = this.index(sx, sz);
    const goalIndex = this.index(gx, gz);
    if (!this.cells[startIndex].walkable || !this.cells[goalIndex].walkable) {
      const nearestStart = this.nearestWalkable(sx, sz);
      const nearestGoal = this.nearestWalkable(gx, gz);
      if (nearestStart === null || nearestGoal === null) return [];
      return this.findPath(this.cellToWorld(nearestStart % this.width, Math.floor(nearestStart / this.width)), this.cellToWorld(nearestGoal % this.width, Math.floor(nearestGoal / this.width)));
    }

    const open: number[] = [startIndex];
    const cameFrom = new Map<number, number>();
    const gScore = new Map<number, number>([[startIndex, 0]]);
    const fScore = new Map<number, number>([[startIndex, this.heuristic(sx, sz, gx, gz)]]);
    const inOpen = new Set<number>([startIndex]);

    while (open.length > 0) {
      let bestIdx = 0;
      let bestF = Infinity;
      for (let i = 0; i < open.length; i++) {
        const f = fScore.get(open[i]) ?? Infinity;
        if (f < bestF) {
          bestF = f;
          bestIdx = i;
        }
      }
      const current = open.splice(bestIdx, 1)[0];
      inOpen.delete(current);
      if (current === goalIndex) return this.reconstruct(cameFrom, current);

      const cx = current % this.width;
      const cz = Math.floor(current / this.width);
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          const nx = cx + dx;
          const nz = cz + dz;
          if (nx < 0 || nz < 0 || nx >= this.width || nz >= this.depth) continue;
          const neighbor = this.index(nx, nz);
          if (!this.cells[neighbor].walkable) continue;
          if (dx !== 0 && dz !== 0) {
            if (!this.cells[this.index(cx + dx, cz)].walkable || !this.cells[this.index(cx, cz + dz)].walkable) continue;
          }
          const stepCost = (dx !== 0 && dz !== 0 ? 1.41421356 : 1) * this.cells[neighbor].cost;
          const tentativeG = (gScore.get(current) ?? Infinity) + stepCost;
          if (tentativeG < (gScore.get(neighbor) ?? Infinity)) {
            cameFrom.set(neighbor, current);
            gScore.set(neighbor, tentativeG);
            fScore.set(neighbor, tentativeG + this.heuristic(nx, nz, gx, gz));
            if (!inOpen.has(neighbor)) {
              open.push(neighbor);
              inOpen.add(neighbor);
            }
          }
        }
      }
    }
    return [];
  }

  private heuristic(x: number, z: number, gx: number, gz: number): number {
    const dx = Math.abs(x - gx);
    const dz = Math.abs(z - gz);
    return (dx + dz) + (1.41421356 - 2) * Math.min(dx, dz);
  }

  private nearestWalkable(x: number, z: number): number | null {
    for (let r = 0; r < Math.max(this.width, this.depth); r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          const nx = x + dx;
          const nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= this.width || nz >= this.depth) continue;
          if (this.cells[this.index(nx, nz)].walkable) return this.index(nx, nz);
        }
      }
    }
    return null;
  }

  private reconstruct(cameFrom: Map<number, number>, current: number): Array<[number, number, number]> {
    const path: number[] = [current];
    let node = current;
    while (cameFrom.has(node)) {
      node = cameFrom.get(node)!;
      path.unshift(node);
    }
    const waypoints: Array<[number, number, number]> = [];
    for (const idx of path) {
      const x = idx % this.width;
      const z = Math.floor(idx / this.width);
      waypoints.push(this.cellToWorld(x, z));
    }
    return this.smoothPath(waypoints);
  }

  private smoothPath(waypoints: Array<[number, number, number]>): Array<[number, number, number]> {
    if (waypoints.length <= 2) return waypoints;
    const result: Array<[number, number, number]> = [waypoints[0]];
    let i = 0;
    while (i < waypoints.length - 1) {
      let j = waypoints.length - 1;
      for (; j > i + 1; j--) {
        if (this.lineOfWalk(waypoints[i], waypoints[j])) break;
      }
      result.push(waypoints[j]);
      i = j;
    }
    return result;
  }

  private lineOfWalk(a: [number, number, number], b: [number, number, number]): boolean {
    const dist = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const steps = Math.ceil(dist / (this.cellSize * 0.5));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = a[0] + (b[0] - a[0]) * t;
      const z = a[2] + (b[2] - a[2]) * t;
      if (!this.isWalkable(x, z)) return false;
    }
    return true;
  }
}

export type BehaviorStatus = "running" | "success" | "failure";

export interface Blackboard {
  [key: string]: number | boolean | string | null;
}

export interface BehaviorNode {
  name: string;
  tick(blackboard: Blackboard, dt: number): BehaviorStatus;
}

export class Selector implements BehaviorNode {
  name: string;
  private children: BehaviorNode[];
  private activeIndex = 0;

  constructor(name: string, children: BehaviorNode[]) {
    this.name = name;
    this.children = children;
  }

  tick(blackboard: Blackboard, dt: number): BehaviorStatus {
    for (let i = this.activeIndex; i < this.children.length; i++) {
      const status = this.children[i].tick(blackboard, dt);
      if (status === "running") {
        this.activeIndex = i;
        return "running";
      }
      if (status === "success") {
        this.activeIndex = 0;
        return "success";
      }
    }
    this.activeIndex = 0;
    return "failure";
  }
}

export class Sequence implements BehaviorNode {
  name: string;
  private children: BehaviorNode[];
  private activeIndex = 0;

  constructor(name: string, children: BehaviorNode[]) {
    this.name = name;
    this.children = children;
  }

  tick(blackboard: Blackboard, dt: number): BehaviorStatus {
    for (let i = this.activeIndex; i < this.children.length; i++) {
      const status = this.children[i].tick(blackboard, dt);
      if (status === "running") {
        this.activeIndex = i;
        return "running";
      }
      if (status === "failure") {
        this.activeIndex = 0;
        return "failure";
      }
    }
    this.activeIndex = 0;
    return "success";
  }
}

export class Condition implements BehaviorNode {
  name: string;
  private predicate: (blackboard: Blackboard) => boolean;

  constructor(name: string, predicate: (blackboard: Blackboard) => boolean) {
    this.name = name;
    this.predicate = predicate;
  }

  tick(blackboard: Blackboard): BehaviorStatus {
    return this.predicate(blackboard) ? "success" : "failure";
  }
}

export class Action implements BehaviorNode {
  name: string;
  private fn: (blackboard: Blackboard, dt: number) => BehaviorStatus;

  constructor(name: string, fn: (blackboard: Blackboard, dt: number) => BehaviorStatus) {
    this.name = name;
    this.fn = fn;
  }

  tick(blackboard: Blackboard, dt: number): BehaviorStatus {
    return this.fn(blackboard, dt);
  }
}

export class BehaviorTree {
  root: BehaviorNode;
  blackboard: Blackboard = {};

  constructor(root: BehaviorNode) {
    this.root = root;
  }

  tick(dt: number): BehaviorStatus {
    return this.root.tick(this.blackboard, dt);
  }
}

export interface PerceptionTarget {
  entity: number;
  position: [number, number, number];
  noiseLevel: number;
}

export interface PerceptionResult {
  entity: number;
  distance: number;
  kind: "sight" | "hearing";
}

export class Perception {
  position: [number, number, number] = [0, 0, 0];
  forward: [number, number, number] = [0, 0, -1];
  visionAngle = Math.PI / 3;
  visionRange = 30;
  hearingRange = 12;
  hasLineOfSight: (from: [number, number, number], to: [number, number, number]) => boolean = () => true;

  detect(targets: PerceptionTarget[]): PerceptionResult[] {
    const results: PerceptionResult[] = [];
    for (const target of targets) {
      const dx = target.position[0] - this.position[0];
      const dy = target.position[1] - this.position[1];
      const dz = target.position[2] - this.position[2];
      const distance = Math.hypot(dx, dy, dz);
      if (distance <= this.hearingRange && target.noiseLevel > 0.1) {
        results.push({ entity: target.entity, distance, kind: "hearing" });
        continue;
      }
      if (distance > this.visionRange) continue;
      const dir = V3.normalize(V3.create(dx, dy, dz), V3.create(dx, dy, dz));
      const fwd = V3.normalize(V3.create(this.forward[0], this.forward[1], this.forward[2]), V3.create(this.forward[0], this.forward[1], this.forward[2]));
      const cos = V3.dot(dir, fwd);
      if (cos < Math.cos(this.visionAngle)) continue;
      if (!this.hasLineOfSight(this.position, target.position)) continue;
      results.push({ entity: target.entity, distance, kind: "sight" });
    }
    results.sort((a, b) => a.distance - b.distance);
    return results;
  }
}
