import { Q, V3 } from "../core/math.ts";
import { World, type Entity } from "../scene/ecs.ts";
import { Camera, CharacterController, Collider, Light, Material, Mesh, MeshRenderer, RigidBody, type MaterialData, type ColliderShape } from "../scene/components.ts";
import { Transform, setLocalPosition, setLocalRotation, setLocalScale } from "../scene/transform.ts";
import type { Renderer } from "../render/renderer.ts";
import { createCapsule, createCube, createSphere, createTerrain, createTree, createWaterPlane, terrainHeight } from "../render/primitives.ts";

function mulberry(seed: number): () => number {
  let a = seed;
  return (): number => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeMaterial(overrides: Partial<MaterialData>): MaterialData {
  return {
    kind: "pbr",
    baseColorFactor: [0.8, 0.8, 0.8, 1],
    metallicFactor: 0,
    roughnessFactor: 0.8,
    emissiveFactor: [0, 0, 0],
    emissiveIntensity: 1,
    normalScale: 1,
    baseColorTexture: -1,
    normalTexture: -1,
    metallicRoughnessTexture: -1,
    emissiveTexture: -1,
    aoTexture: -1,
    doubleSided: false,
    alphaMode: "opaque",
    alphaCutoff: 0.5,
    uvScale: [1, 1],
    windStrength: 0,
    roughnessOverride: -1,
    ...overrides,
  };
}

export interface DemoSceneHandles {
  player: Entity;
  camera: Entity;
  sun: Entity;
  emitterOrigin: [number, number, number];
}

export function buildDemoScene(world: World, renderer: Renderer): DemoSceneHandles {
  const terrainSize = 120;
  const resolution = 96;
  const heightAt = (x: number, z: number): number => terrainHeight(x, z, 3.5);

  const terrainMesh = createTerrain({ size: terrainSize, resolution, heightAt });
  renderer.registerMesh("terrain", terrainMesh);
  renderer.registerMesh("water", createWaterPlane(terrainSize * 1.5, 48));
  renderer.registerMesh("cube", createCube(1));
  renderer.registerMesh("sphere", createSphere(0.5, 24, 16));
  renderer.registerMesh("capsule", createCapsule(0.35, 1.4, 16));
  renderer.registerMesh("tree", createTree());

  const terrain = world.createEntity("Terrain");
  world.add(terrain, Transform);
  setLocalPosition(world, terrain, 0, 0, 0);
  world.add(terrain, Mesh);
  world.get(terrain, Mesh)!.name = "terrain";
  world.add(terrain, MeshRenderer);
  world.add(terrain, Material);
  Object.assign(world.get(terrain, Material)!, makeMaterial({
    kind: "terrain",
    roughnessFactor: 0.95,
    uvScale: [12, 12],
  }));
  world.add(terrain, RigidBody);
  Object.assign(world.get(terrain, RigidBody)!, { bodyType: "static" as const });
  world.add(terrain, Collider);
  const terrainPrim = terrainMesh.primitives[0];
  const terrainCollider: ColliderShape = { type: "trimesh", positions: terrainPrim.positions, indices: terrainPrim.indices };
  world.get(terrain, Collider)!.shape = terrainCollider;

  const water = world.createEntity("Water");
  world.add(water, Transform);
  setLocalPosition(world, water, 0, -0.6, 0);
  world.add(water, Mesh);
  world.get(water, Mesh)!.name = "water";
  world.add(water, MeshRenderer);
  Object.assign(world.get(water, MeshRenderer)!, { castShadows: false });
  world.add(water, Material);
  Object.assign(world.get(water, Material)!, makeMaterial({
    kind: "water",
    alphaMode: "blend",
    baseColorFactor: [0.12, 0.36, 0.52, 0.72],
    roughnessFactor: 0.08,
    metallicFactor: 0.1,
    doubleSided: true,
  }));

  const sun = world.createEntity("Sun");
  world.add(sun, Transform);
  setLocalPosition(world, sun, 30, 50, 20);
  const sunDir = V3.normalize(V3.create(0.45, -0.75, 0.3), V3.create(0.45, -0.75, 0.3));
  setLocalRotation(world, sun, Q.lookRotation(V3.create(0, 0, 0), V3.create(-sunDir[0], -sunDir[1], -sunDir[2]), V3.create(0, 0, 1)));
  world.add(sun, Light);
  Object.assign(world.get(sun, Light)!, {
    kind: "directional" as const,
    color: [1.0, 0.96, 0.86] as [number, number, number],
    intensity: 3.2,
    castShadows: true,
  });

  const lampColors: [number, number, number][] = [
    [1, 0.6, 0.35],
    [0.4, 0.7, 1],
    [0.6, 1, 0.5],
  ];
  for (let i = 0; i < 3; i++) {
    const lamp = world.createEntity(`Lamp${i}`);
    world.add(lamp, Transform);
    const px = -14 + i * 14;
    const pz = i === 1 ? -10 : 8;
    setLocalPosition(world, lamp, px, heightAt(px, pz) + 2.4, pz);
    world.add(lamp, Mesh);
    world.get(lamp, Mesh)!.name = "sphere";
    world.add(lamp, MeshRenderer);
    setLocalScale(world, lamp, V3.create(0.25, 0.25, 0.25));
    world.add(lamp, Material);
    Object.assign(world.get(lamp, Material)!, makeMaterial({
      kind: "unlit",
      emissiveFactor: lampColors[i],
      emissiveIntensity: 4,
      baseColorFactor: [...lampColors[i], 1] as [number, number, number, number],
    }));
    world.add(lamp, Light);
    Object.assign(world.get(lamp, Light)!, {
      kind: "point" as const,
      color: lampColors[i],
      intensity: 24,
      range: 30,
    });
  }

  const rand = mulberry(0x5eed);
  for (let i = 0; i < 48; i++) {
    const x = (rand() - 0.5) * (terrainSize - 12);
    const z = (rand() - 0.5) * (terrainSize - 12);
    if (Math.hypot(x, z) < 10) continue;
    if (heightAt(x, z) < -0.3) continue;
    const tree = world.createEntity(`Tree${i}`);
    world.add(tree, Transform);
    const scale = 0.8 + rand() * 0.9;
    setLocalPosition(world, tree, x, heightAt(x, z) - 0.1, z);
    setLocalRotation(world, tree, Q.setAxisAngle(V3.create(0, 0, 0), V3.create(0, 1, 0), rand() * Math.PI * 2));
    setLocalScale(world, tree, V3.create(scale, scale * (0.9 + rand() * 0.4), scale));
    world.add(tree, Mesh);
    world.get(tree, Mesh)!.name = "tree";
    world.add(tree, MeshRenderer);
    world.add(tree, Material);
    Object.assign(world.get(tree, Material)!, makeMaterial({
      kind: "foliage",
      windStrength: 0.35,
      roughnessFactor: 0.9,
    }));
    const trunkMat = world.get(tree, Material)!;
    void trunkMat;
  }

  for (let layer = 0; layer < 4; layer++) {
    const count = 5 - layer;
    for (let i = 0; i < count; i++) {
      const crate = world.createEntity(`Crate_${layer}_${i}`);
      world.add(crate, Transform);
      setLocalPosition(world, crate, -2 + i * 1.05 + layer * 0.2, 0.5 + layer * 1.02, 4);
      setLocalRotation(world, crate, Q.setAxisAngle(V3.create(0, 0, 0), V3.create(0, 1, 0), (rand() - 0.5) * 0.2));
      world.add(crate, Mesh);
      world.get(crate, Mesh)!.name = "cube";
      setLocalScale(world, crate, V3.create(1, 1, 1));
      world.add(crate, MeshRenderer);
      world.add(crate, Material);
      Object.assign(world.get(crate, Material)!, makeMaterial({
        baseColorFactor: [0.72, 0.5, 0.28, 1],
        roughnessFactor: 0.75,
      }));
      world.add(crate, RigidBody);
      Object.assign(world.get(crate, RigidBody)!, {
        bodyType: "dynamic" as const,
        mass: 4,
        friction: 0.7,
        restitution: 0.15,
      });
      world.add(crate, Collider);
      Object.assign(world.get(crate, Collider)!, {
        shape: { type: "box" as const, halfExtent: [0.5, 0.5, 0.5] as [number, number, number] },
        friction: 0.7,
        restitution: 0.15,
      });
    }
  }

  for (let i = 0; i < 5; i++) {
    const ball = world.createEntity(`Ball${i}`);
    world.add(ball, Transform);
    setLocalPosition(world, ball, 5 + i * 1.2, 1.5 + i * 0.8, -3);
    world.add(ball, Mesh);
    world.get(ball, Mesh)!.name = "sphere";
    world.add(ball, MeshRenderer);
    world.add(ball, Material);
    Object.assign(world.get(ball, Material)!, makeMaterial({
      metallicFactor: 0.9,
      roughnessFactor: 0.18,
      baseColorFactor: [0.9, 0.89, 0.85, 1],
    }));
    world.add(ball, RigidBody);
    world.add(ball, Collider);
    Object.assign(world.get(ball, Collider)!, {
      shape: { type: "sphere" as const, radius: 0.5 },
      restitution: 0.6,
    });
  }

  const platform = world.createEntity("Platform");
  world.add(platform, Transform);
  setLocalPosition(world, platform, 0, heightAt(0, -3) + 0.4, -3);
  setLocalScale(world, platform, V3.create(14, 0.6, 8));
  world.add(platform, Mesh);
  world.get(platform, Mesh)!.name = "cube";
  world.add(platform, MeshRenderer);
  world.add(platform, Material);
  Object.assign(world.get(platform, Material)!, makeMaterial({
    baseColorFactor: [0.55, 0.58, 0.62, 1],
    roughnessFactor: 0.6,
    metallicFactor: 0.1,
  }));
  world.add(platform, RigidBody);
  Object.assign(world.get(platform, RigidBody)!, { bodyType: "static" as const });
  world.add(platform, Collider);
  Object.assign(world.get(platform, Collider)!, {
    shape: { type: "box" as const, halfExtent: [7, 0.3, 4] as [number, number, number] },
  });

  const player = world.createEntity("Player");
  world.add(player, Transform);
  setLocalPosition(world, player, 0, heightAt(0, 3) + 1.6, 3);
  world.add(player, Mesh);
  world.get(player, Mesh)!.name = "capsule";
  world.add(player, MeshRenderer);
  world.add(player, Material);
  Object.assign(world.get(player, Material)!, makeMaterial({
    baseColorFactor: [0.9, 0.35, 0.25, 1],
    roughnessFactor: 0.55,
  }));
  world.add(player, CharacterController);

  const camera = world.createEntity("Camera");
  world.add(camera, Transform);
  setLocalPosition(world, camera, 0, heightAt(0, 3) + 3.2, 7);
  world.add(camera, Camera);

  const emitterOrigin: [number, number, number] = [8, heightAt(8, 6) + 1.2, 6];
  const fire = world.createEntity("FireEmitter");
  world.add(fire, Transform);
  setLocalPosition(world, fire, ...emitterOrigin);
  world.add(fire, Mesh);
  world.get(fire, Mesh)!.name = "sphere";
  world.add(fire, MeshRenderer);
  setLocalScale(world, fire, V3.create(0.3, 0.3, 0.3));
  world.add(fire, Material);
  Object.assign(world.get(fire, Material)!, makeMaterial({
    kind: "unlit",
    emissiveFactor: [1, 0.55, 0.15],
    emissiveIntensity: 6,
  }));
  world.add(fire, Light);
  Object.assign(world.get(fire, Light)!, {
    kind: "point" as const,
    color: [1, 0.6, 0.25] as [number, number, number],
    intensity: 18,
    range: 14,
  });

  return { player, camera, sun, emitterOrigin };
}
