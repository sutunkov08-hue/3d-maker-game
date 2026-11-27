import { AABB } from "../core/math.ts";
import { ComponentType, defineComponent } from "./ecs.ts";

export type CameraProjection = "perspective" | "orthographic";

export interface CameraData {
  fovY: number;
  near: number;
  far: number;
  projection: CameraProjection;
  aspect: number;
  viewMatrix: Float32Array;
  projectionMatrix: Float32Array;
  viewProjection: Float32Array;
  isActive: boolean;
  exposure: number;
  aperture: number;
  iso: number;
}

export const Camera: ComponentType<CameraData> = defineComponent("Camera", () => ({
  fovY: (60 * Math.PI) / 180,
  near: 0.1,
  far: 2000,
  projection: "perspective",
  aspect: 16 / 9,
  viewMatrix: new Float32Array(16),
  projectionMatrix: new Float32Array(16),
  viewProjection: new Float32Array(16),
  isActive: true,
  exposure: 1,
  aperture: 2.8,
  iso: 100,
}));

export type MaterialKind = "pbr" | "unlit" | "water" | "foliage" | "terrain" | "sky";

export interface MaterialData {
  kind: MaterialKind;
  baseColorFactor: [number, number, number, number];
  metallicFactor: number;
  roughnessFactor: number;
  emissiveFactor: [number, number, number];
  emissiveIntensity: number;
  normalScale: number;
  baseColorTexture: number;
  normalTexture: number;
  metallicRoughnessTexture: number;
  emissiveTexture: number;
  aoTexture: number;
  doubleSided: boolean;
  alphaMode: "opaque" | "mask" | "blend";
  alphaCutoff: number;
  uvScale: [number, number];
  windStrength: number;
  roughnessOverride: number;
}

export const Material: ComponentType<MaterialData> = defineComponent("Material", () => ({
  kind: "pbr",
  baseColorFactor: [1, 1, 1, 1],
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
}));

export type LightKind = "directional" | "point" | "spot";

export interface LightData {
  kind: LightKind;
  color: [number, number, number];
  intensity: number;
  range: number;
  innerConeAngle: number;
  outerConeAngle: number;
  castShadows: boolean;
  shadowBias: number;
}

export const Light: ComponentType<LightData> = defineComponent("Light", () => ({
  kind: "point",
  color: [1, 1, 1],
  intensity: 10,
  range: 25,
  innerConeAngle: (35 * Math.PI) / 180,
  outerConeAngle: (55 * Math.PI) / 180,
  castShadows: false,
  shadowBias: 0.002,
}));

export type MeshPrimitiveTopology = "triangle-list" | "line-list";

export interface MeshPrimitive {
  positions: Float32Array;
  normals: Float32Array;
  tangents: Float32Array | null;
  uvs: Array<Float32Array>;
  colors: Float32Array | null;
  joints: Uint16Array | null;
  weights: Float32Array | null;
  indices: Uint32Array;
  materialIndex: number;
  topology: MeshPrimitiveTopology;
  boundingBox: AABB;
}

export interface MeshData {
  primitives: MeshPrimitive[];
  name: string;
}

export const Mesh: ComponentType<MeshData> = defineComponent("Mesh", () => ({
  primitives: [],
  name: "empty",
}));

export interface MeshRendererData {
  meshAsset: string;
  castShadows: boolean;
  receiveShadows: boolean;
  lodBias: number;
  visible: boolean;
  motionScale: number;
}

export const MeshRenderer: ComponentType<MeshRendererData> = defineComponent("MeshRenderer", () => ({
  meshAsset: "",
  castShadows: true,
  receiveShadows: true,
  lodBias: 1,
  visible: true,
  motionScale: 1,
}));

export interface SkinData {
  jointEntities: number[];
  inverseBindMatrices: Float32Array[];
  jointMatrices: Float32Array;
}

export const Skin: ComponentType<SkinData> = defineComponent("Skin", () => ({
  jointEntities: [],
  inverseBindMatrices: [],
  jointMatrices: new Float32Array(0),
}));

export interface RigidBodyData {
  bodyType: "static" | "dynamic" | "kinematic";
  mass: number;
  linearDamping: number;
  angularDamping: number;
  friction: number;
  restitution: number;
  gravityScale: number;
  isSensor: boolean;
  ccd: boolean;
  handle: number;
}

export const RigidBody: ComponentType<RigidBodyData> = defineComponent("RigidBody", () => ({
  bodyType: "dynamic",
  mass: 1,
  linearDamping: 0.05,
  angularDamping: 0.05,
  friction: 0.6,
  restitution: 0.2,
  gravityScale: 1,
  isSensor: false,
  ccd: false,
  handle: -1,
}));

export type ColliderShape =
  | { type: "box"; halfExtent: [number, number, number] }
  | { type: "sphere"; radius: number }
  | { type: "capsule"; halfHeight: number; radius: number }
  | { type: "cylinder"; halfHeight: number; radius: number }
  | { type: "hull"; points: Float32Array }
  | { type: "trimesh"; positions: Float32Array; indices: Uint32Array };

export interface ColliderData {
  shape: ColliderShape;
  offset: [number, number, number];
  friction: number;
  restitution: number;
  handle: number;
}

export const Collider: ComponentType<ColliderData> = defineComponent("Collider", () => ({
  shape: { type: "box", halfExtent: [0.5, 0.5, 0.5] },
  offset: [0, 0, 0],
  friction: 0.6,
  restitution: 0.2,
  handle: -1,
}));

export interface CharacterControllerData {
  radius: number;
  halfHeight: number;
  stepOffset: number;
  slopeLimit: number;
  maxSpeed: number;
  acceleration: number;
  deceleration: number;
  airControl: number;
  jumpHeight: number;
  gravity: number;
  grounded: boolean;
  verticalVelocity: number;
  handle: number;
  velocity: Float32Array;
}

export const CharacterController: ComponentType<CharacterControllerData> = defineComponent("CharacterController", () => ({
  radius: 0.35,
  halfHeight: 0.6,
  stepOffset: 0.35,
  slopeLimit: (45 * Math.PI) / 180,
  maxSpeed: 5,
  acceleration: 40,
  deceleration: 25,
  airControl: 0.25,
  jumpHeight: 1.4,
  gravity: 18,
  grounded: false,
  verticalVelocity: 0,
  handle: -1,
  velocity: new Float32Array(3),
}));

export interface AudioSourceData {
  clip: string;
  volume: number;
  loop: boolean;
  spatial: boolean;
  rolloff: number;
  autoPlay: boolean;
  handle: number;
}

export const AudioSource: ComponentType<AudioSourceData> = defineComponent("AudioSource", () => ({
  clip: "",
  volume: 1,
  loop: false,
  spatial: true,
  rolloff: 1,
  autoPlay: false,
  handle: -1,
}));

export interface ParticleEmitterData {
  maxParticles: number;
  emitRate: number;
  lifetime: [number, number];
  initialSpeed: [number, number];
  initialSize: [number, number];
  colorStart: [number, number, number, number];
  colorEnd: [number, number, number, number];
  gravity: [number, number, number];
  drag: number;
  texture: number;
  softParticles: boolean;
  handle: number;
}

export const ParticleEmitter: ComponentType<ParticleEmitterData> = defineComponent("ParticleEmitter", () => ({
  maxParticles: 4096,
  emitRate: 256,
  lifetime: [0.8, 1.6],
  initialSpeed: [1, 3],
  initialSize: [0.05, 0.2],
  colorStart: [1, 0.9, 0.6, 1],
  colorEnd: [1, 0.3, 0.1, 0],
  gravity: [0, -2, 0],
  drag: 0.5,
  texture: -1,
  softParticles: true,
  handle: -1,
}));

export interface AnimationControllerData {
  stateMachine: string;
  timeScale: number;
  crossFade: number;
  states: Record<string, { clip: string; loop: boolean; speed: number }>;
}

export const AnimationController: ComponentType<AnimationControllerData> = defineComponent("AnimationController", () => ({
  stateMachine: "default",
  timeScale: 1,
  crossFade: 0.25,
  states: {},
}));

export interface ScriptComponentData {
  scriptId: string;
  state: Record<string, unknown>;
}

export const ScriptComponent: ComponentType<ScriptComponentData> = defineComponent("ScriptComponent", () => ({
  scriptId: "",
  state: {},
}));
