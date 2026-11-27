import { Logger } from "../core/log.ts";
import { ComponentType, Entity, World } from "./ecs.ts";
import {
  AnimationController,
  AudioSource,
  Camera,
  CharacterController,
  Collider,
  Light,
  Material,
  MeshRenderer,
  ParticleEmitter,
  RigidBody,
  ScriptComponent,
  Skin,
} from "./components.ts";
import { Transform } from "./transform.ts";

import { Query } from "./ecs.ts";

const log = new Logger("SceneSerializer");
import { AABB } from "../core/math.ts";

export const SCHEMA_VERSION = 2;

const REGISTRY: Array<{ type: ComponentType<object>; key: string; versionAdded: number }> = [
  { type: Transform as unknown as ComponentType<object>, key: "transform", versionAdded: 1 },
  { type: Camera as unknown as ComponentType<object>, key: "camera", versionAdded: 1 },
  { type: Material as unknown as ComponentType<object>, key: "material", versionAdded: 1 },
  { type: Light as unknown as ComponentType<object>, key: "light", versionAdded: 1 },
  { type: MeshRenderer as unknown as ComponentType<object>, key: "meshRenderer", versionAdded: 1 },
  { type: Skin as unknown as ComponentType<object>, key: "skin", versionAdded: 1 },
  { type: RigidBody as unknown as ComponentType<object>, key: "rigidBody", versionAdded: 1 },
  { type: Collider as unknown as ComponentType<object>, key: "collider", versionAdded: 1 },
  { type: CharacterController as unknown as ComponentType<object>, key: "characterController", versionAdded: 1 },
  { type: AudioSource as unknown as ComponentType<object>, key: "audioSource", versionAdded: 1 },
  { type: ParticleEmitter as unknown as ComponentType<object>, key: "particleEmitter", versionAdded: 1 },
  { type: AnimationController as unknown as ComponentType<object>, key: "animationController", versionAdded: 2 },
  { type: ScriptComponent as unknown as ComponentType<object>, key: "script", versionAdded: 2 },
];

const KEY_TO_TYPE = new Map(REGISTRY.map((r) => [r.key, r.type]));

export interface SceneFile {
  magic: "maker-scene";
  version: number;
  entities: SerializedEntity[];
}

export interface SerializedEntity {
  id: number;
  name: string;
  parent: number | null;
  components: Record<string, object>;
}

function migrate(data: object, fromVersion: number): object {
  let v = fromVersion;
  let d = { ...data };
  if (v < 2) {
    if ("mesh" in d && !("meshAsset" in d)) {
      d = { ...d, meshAsset: (d as Record<string, unknown>).mesh as string };
      delete (d as Record<string, unknown>).mesh;
      v = 2;
    }
  }
  return d;
}

function serializeValue(value: unknown): unknown {
  if (value instanceof Float32Array) return Array.from(value);
  if (value instanceof Uint32Array) return Array.from(value);
  if (value instanceof Uint16Array) return Array.from(value);
  if (value instanceof Uint8Array) return Array.from(value);
  if (Array.isArray(value)) return value.map(serializeValue);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (typeof v === "function" || v instanceof AABB) continue;
      out[k] = serializeValue(v);
    }
    return out;
  }
  return value;
}

function deserializeValue(value: unknown, template: unknown): unknown {
  if (template instanceof Float32Array && Array.isArray(value)) {
    const out = new Float32Array(template.length);
    out.set(value.slice(0, template.length).map(Number));
    return out;
  }
  if (template instanceof Uint32Array && Array.isArray(value)) {
    const out = new Uint32Array(template.length);
    out.set(value.slice(0, template.length).map(Number));
    return out;
  }
  if (template instanceof Uint16Array && Array.isArray(value)) {
    const out = new Uint16Array(template.length);
    out.set(value.slice(0, template.length).map(Number));
    return out;
  }
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object" && template && typeof template === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, tv] of Object.entries(template)) {
      out[k] = k in (value as object) ? deserializeValue((value as Record<string, unknown>)[k], tv) : tv;
    }
    return out;
  }
  return value;
}

export function serializeScene(world: World): SceneFile {
  const entities: SerializedEntity[] = [];
  for (const e of world.allEntities()) {
    const parent = world.parent(e);
    const comps: Record<string, object> = {};
    for (const { type, key } of REGISTRY) {
      const value = world.get(e, type);
      if (value) comps[key] = serializeValue(value) as object;
    }
    entities.push({
      id: e,
      name: world.name(e),
      parent: parent ?? null,
      components: comps,
    });
  }
  return { magic: "maker-scene", version: SCHEMA_VERSION, entities };
}

export function deserializeScene(world: World, file: SceneFile): Entity[] {
  if (file.magic !== "maker-scene") {
    log.error("Unknown scene file magic, refusing to load");
    return [];
  }
  let version = file.version;
  while (version < SCHEMA_VERSION) {
    version++;
    log.info(`Migrating scene schema to version ${version}`);
  }
  const created = new Map<number, Entity>();
  for (const se of file.entities) {
    const e = world.createEntity(se.name);
    created.set(se.id, e);
  }
  for (const se of file.entities) {
    const e = created.get(se.id)!;
    if (se.parent != null) {
      const parent = created.get(se.parent);
      if (parent !== undefined) world.setParent(e, parent);
    }
    for (const [key, data] of Object.entries(se.components)) {
      const type = KEY_TO_TYPE.get(key);
      if (!type) {
        log.warn(`Unknown component '${key}' in scene file, skipped`);
        continue;
      }
      const migrated = migrate(data, version);
      const value = type.defaults();
      const merged = deserializeValue(migrated, value);
      world.add(e, type);
      Object.assign(world.get(e, type)!, merged as object);
    }
  }
  return [...created.values()];
}

export function saveSceneToJSON(world: World): string {
  return JSON.stringify(serializeScene(world), null, 2);
}

export function loadSceneFromJSON(world: World, json: string): Entity[] {
  try {
    return deserializeScene(world, JSON.parse(json) as SceneFile);
  } catch (err) {
    log.error("Failed to parse scene JSON", err);
    return [];
  }
}
