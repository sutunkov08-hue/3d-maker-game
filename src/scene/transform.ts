import { M4, Q, V3 } from "../core/math.ts";
import { ComponentType, defineComponent, Entity, World } from "./ecs.ts";

export interface TransformData {
  position: Float32Array;
  rotation: Float32Array;
  scale: Float32Array;
  localMatrix: Float32Array;
  worldMatrix: Float32Array;
  dirty: boolean;
  previousWorldMatrix: Float32Array;
}

export const Transform: ComponentType<TransformData> = defineComponent("Transform", () => ({
  position: V3.create(0, 0, 0),
  rotation: Q.identity(new Float32Array(4)),
  scale: V3.create(1, 1, 1),
  localMatrix: M4.create(),
  worldMatrix: M4.create(),
  dirty: true,
  previousWorldMatrix: M4.create(),
}));

export function markDirty(world: World, e: Entity): void {
  const t = world.get(e, Transform);
  if (t) t.dirty = true;
  for (const child of world.childEntities(e)) markDirty(world, child);
}

export function setLocalPosition(world: World, e: Entity, x: number, y: number, z: number): void {
  const t = world.get(e, Transform);
  if (!t) return;
  V3.set(t.position, x, y, z);
  t.dirty = true;
  for (const child of world.childEntities(e)) markDirty(world, child);
}

export function setLocalRotation(world: World, e: Entity, q: Float32Array): void {
  const t = world.get(e, Transform);
  if (!t) return;
  t.rotation.set(q);
  t.dirty = true;
  for (const child of world.childEntities(e)) markDirty(world, child);
}

export function setLocalScale(world: World, e: Entity, s: Float32Array): void {
  const t = world.get(e, Transform);
  if (!t) return;
  t.scale.set(s);
  t.dirty = true;
  for (const child of world.childEntities(e)) markDirty(world, child);
}

export function getWorldPosition(world: World, e: Entity, out = new Float32Array(3)): Float32Array {
  const t = world.get(e, Transform);
  if (!t) return out;
  updateWorldMatrix(world, e);
  V3.copy(out, t.worldMatrix.subarray(12, 15));
  return out;
}

export function getWorldMatrix(world: World, e: Entity): Float32Array {
  updateWorldMatrix(world, e);
  return world.get(e, Transform)!.worldMatrix;
}

export function updateWorldMatrix(world: World, e: Entity, force = false): void {
  const t = world.get(e, Transform);
  if (!t) return;
  if (t.dirty || force) {
    M4.fromRotationTranslationScale(t.localMatrix, t.rotation, t.position, t.scale);
    const parent = world.parent(e);
    if (parent !== undefined) {
      const pm = world.get(parent, Transform);
      if (pm) updateWorldMatrix(world, parent);
      M4.multiply(t.worldMatrix, pm ? pm.worldMatrix : M4.create(), t.localMatrix);
    } else {
      M4.copy(t.worldMatrix, t.localMatrix);
    }
    t.dirty = false;
  } else {
    const parent = world.parent(e);
    if (parent !== undefined && world.get(parent, Transform)?.dirty) updateWorldMatrix(world, parent);
  }
}

export function updateAllTransforms(world: World): void {
  const query = world.query(Transform);
  const toUpdate: Entity[] = [];
  for (const [e] of world.iterate(query)) toUpdate.push(e);
  for (const e of toUpdate) {
    const t = world.get(e, Transform)!;
    t.previousWorldMatrix.set(t.worldMatrix);
    updateWorldMatrix(world, e);
  }
}
