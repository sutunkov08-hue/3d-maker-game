import { AABB, Frustum, M4, Q, V3 } from "../core/math.ts";
import { Logger } from "../core/log.ts";
import { Octree } from "./accel.ts";
import { ParticleSystem } from "./particles.ts";
import { FrameGraph } from "./framegraph.ts";
import {
  DEPTH_SHADER_SOURCE,
  GLOBALS_SIZE,
  LINE_SHADER_SOURCE,
  LIGHTS_SIZE,
  MAX_LIGHTS,
  NUM_CASCADES,
  OBJECT_SIZE,
  PBR_SHADER_SOURCE,
  POST_SHADERS,
  SKY_SHADER_SOURCE,
} from "./shaders.ts";
import {
  BufferUsage,
  CompareFunction,
  type RHIBindGroup,
  type RHIBuffer,
  type RHIDevice,
  type RHIRenderPassEncoder,
  type RHIRenderPipeline,
  type RHISampler,
  type RHIShaderModule,
  type RHITexture,
  type VertexBufferLayout,
  ShaderStage,
  TextureUsage,
} from "../rhi/types.ts";
import {
  Camera,
  Light,
  Material,
  type MaterialData,
  Mesh,
  MeshRenderer,
} from "../scene/components.ts";
import { Transform, updateAllTransforms } from "../scene/transform.ts";
import { Entity, World } from "../scene/ecs.ts";

const log = new Logger("Renderer");

const VERTEX_LAYOUT: VertexBufferLayout = {
  arrayStride: 48,
  stepMode: "vertex",
  attributes: [
    { shaderLocation: 0, format: "float32x3", offset: 0 },
    { shaderLocation: 1, format: "float32x3", offset: 12 },
    { shaderLocation: 2, format: "float32x2", offset: 24 },
    { shaderLocation: 3, format: "float32x4", offset: 32 },
  ],
};

const SHADOW_VERTEX_LAYOUT: VertexBufferLayout = {
  arrayStride: 12,
  stepMode: "vertex",
  attributes: [{ shaderLocation: 0, format: "float32x3", offset: 0 }],
};

const LINE_VERTEX_LAYOUT: VertexBufferLayout = {
  arrayStride: 24,
  stepMode: "vertex",
  attributes: [
    { shaderLocation: 0, format: "float32x3", offset: 0 },
    { shaderLocation: 1, format: "float32x3", offset: 12 },
  ],
};

export interface RenderStats {
  drawCalls: number;
  triangles: number;
  shadowDrawCalls: number;
  culled: number;
  fps: number;
  frameMs: number;
  vramEstimate: number;
  frameGraphPasses: number;
}

export interface EnvironmentState {
  sunDirection: Float32Array;
  sunColor: [number, number, number];
  sunIntensity: number;
  ambientSky: [number, number, number];
  ambientIntensity: number;
  fogDensity: number;
  bloomStrength: number;
  vignette: number;
  filmGrain: number;
  exposure: number;
  fxaa: boolean;
}

export function defaultEnvironment(): EnvironmentState {
  return {
    sunDirection: V3.create(0.45, -0.75, 0.3),
    sunColor: [1.0, 0.96, 0.88],
    sunIntensity: 3.2,
    ambientSky: [0.55, 0.65, 0.85],
    ambientIntensity: 0.85,
    fogDensity: 0.0015,
    bloomStrength: 0.35,
    vignette: 0.35,
    filmGrain: 0.02,
    exposure: 1.15,
    fxaa: true,
  };
}

export interface GPUMeshPrimitive {
  vertexBuffer: RHIBuffer;
  indexBuffer: RHIBuffer | null;
  indexCount: number;
  vertexCount: number;
  boundingBox: AABB;
}

export interface GPUMesh {
  primitives: GPUMeshPrimitive[];
}

interface DrawItem {
  entity: Entity;
  matrix: Float32Array;
  prevMatrix: Float32Array;
  material: MaterialData;
  primitive: GPUMeshPrimitive;
  depth: number;
  transparent: boolean;
}

function interleave(meshPrim: {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Array<Float32Array>;
  tangents: Float32Array | null;
}): Float32Array {
  const vertexCount = meshPrim.positions.length / 3;
  const uv = meshPrim.uvs[0] ?? new Float32Array(vertexCount * 2);
  const tang = meshPrim.tangents ?? new Float32Array(vertexCount * 4);
  const out = new Float32Array(vertexCount * 12);
  for (let i = 0; i < vertexCount; i++) {
    const o = i * 12;
    out[o] = meshPrim.positions[i * 3];
    out[o + 1] = meshPrim.positions[i * 3 + 1];
    out[o + 2] = meshPrim.positions[i * 3 + 2];
    out[o + 3] = meshPrim.normals[i * 3];
    out[o + 4] = meshPrim.normals[i * 3 + 1];
    out[o + 5] = meshPrim.normals[i * 3 + 2];
    out[o + 6] = uv[i * 2];
    out[o + 7] = uv[i * 2 + 1];
    out[o + 8] = tang[i * 4];
    out[o + 9] = tang[i * 4 + 1];
    out[o + 10] = tang[i * 4 + 2];
    out[o + 11] = tang[i * 4 + 3];
  }
  return out;
}

export class LineBatch {
  vertices: Float32Array;
  private count = 0;
  private buffer: RHIBuffer;

  constructor(device: RHIDevice, maxLines = 4096) {
    this.vertices = new Float32Array(maxLines * 6);
    this.buffer = device.createBuffer({
      label: "line-batch",
      size: this.vertices.byteLength,
      usage: BufferUsage.Vertex | BufferUsage.CopyDst,
    });
  }

  begin(): void {
    this.count = 0;
  }

  line(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, g: number, b: number): void {
    if (this.count + 6 > this.vertices.length) return;
    const v = this.vertices;
    let o = this.count;
    v[o] = ax; v[o + 1] = ay; v[o + 2] = az; v[o + 3] = r; v[o + 4] = g; v[o + 5] = b;
    o += 6;
    v[o] = bx; v[o + 1] = by; v[o + 2] = bz; v[o + 3] = r; v[o + 4] = g; v[o + 5] = b;
    o += 6;
    this.count = o;
  }

  aabb(box: AABB, r: number, g: number, b: number): void {
    const mn = box.min;
    const mx = box.max;
    const p = (x: number, y: number, z: number) => [x, y, z];
    const corners = [
      p(mn[0], mn[1], mn[2]), p(mx[0], mn[1], mn[2]),
      p(mx[0], mn[1], mx[2]), p(mn[0], mn[1], mx[2]),
      p(mn[0], mx[1], mn[2]), p(mx[0], mx[1], mn[2]),
      p(mx[0], mx[1], mx[2]), p(mn[0], mx[1], mx[2]),
    ];
    const edges = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
    for (const [a, b] of edges) {
      this.line(corners[a][0], corners[a][1], corners[a][2], corners[b][0], corners[b][1], corners[b][2], r, g, b);
    }
  }

  commit(device: RHIDevice): { buffer: RHIBuffer; lineCount: number } {
    if (this.count > 0) {
      this.buffer.write(this.vertices.subarray(0, this.count));
    }
    void device;
    return { buffer: this.buffer, lineCount: this.count / 6 };
  }
}

export class Renderer {
  device!: RHIDevice;
  frameGraph = new FrameGraph();
  stats: RenderStats = {
    drawCalls: 0, triangles: 0, shadowDrawCalls: 0, culled: 0,
    fps: 0, frameMs: 0, vramEstimate: 0, frameGraphPasses: 0,
  };
  environment = defaultEnvironment();
  meshes = new Map<string, GPUMesh>();
  textures = new Map<number, RHITexture>();

  private globalsData = new Float32Array(GLOBALS_SIZE / 4);
  private objectData = new Float32Array(OBJECT_SIZE / 4);
  private lightsData = new Float32Array(LIGHTS_SIZE / 4);
  private postParamsData = new Float32Array(8);
  private compositeData = new Float32Array(16);

  private globalsBuffer!: RHIBuffer;
  private lightsBuffer!: RHIBuffer;
  private objectBuffer!: RHIBuffer;
  private postBuffer!: RHIBuffer;
  private compositeBuffer!: RHIBuffer;

  private pbrModule!: RHIShaderModule;
  private depthModule!: RHIShaderModule;
  private skyModule!: RHIShaderModule;
  private brightModule!: RHIShaderModule;
  private blurModule!: RHIShaderModule;
  private compositeModule!: RHIShaderModule;
  private lineModule!: RHIShaderModule;

  private pbrPipeline!: RHIRenderPipeline;
  private pbrBlendPipeline!: RHIRenderPipeline;
  private pbrMaskPipeline!: RHIRenderPipeline;
  private depthPipeline!: RHIRenderPipeline;
  private skyPipeline!: RHIRenderPipeline;
  private brightPipeline!: RHIRenderPipeline;
  private blurPipeline!: RHIRenderPipeline;
  private compositePipeline!: RHIRenderPipeline;
  private linePipeline!: RHIRenderPipeline;

  private globalsBindGroup!: RHIBindGroup;
  private objectBindGroup!: RHIBindGroup;
  private skyBindGroup!: RHIBindGroup;
  private postBindGroups: RHIBindGroup[] = [];
  private compositeBindGroup!: RHIBindGroup;
  private lineBindGroup!: RHIBindGroup;
  private textureSampler!: RHISampler;
  private shadowSampler!: RHISampler;
  private whiteTexture!: RHITexture;

  private shadowMaps: RHITexture[] = [];
  private hdrTexture: RHITexture | null = null;
  private depthTexture: RHITexture | null = null;
  private bloomA: RHITexture | null = null;
  private bloomB: RHITexture | null = null;
  private shadowSize = 2048;
  private drawList: DrawItem[] = [];
  private frustum = new Frustum();
  private currentCameraAspect = 1;
  private fullscreenVertexLayouts: VertexBufferLayout[] = [];
  private lineBatch = new LineBatch(this as unknown as RHIDevice, 8);
  particles = new ParticleSystem();

  init(device: RHIDevice, world: World): void {
    this.device = device;
    this.frameGraph.attach(device);
    const swFormat = device.swapchain.format;

    this.globalsBuffer = device.createBuffer({ label: "globals", size: GLOBALS_SIZE, usage: BufferUsage.Uniform | BufferUsage.CopyDst });
    this.lightsBuffer = device.createBuffer({ label: "lights", size: LIGHTS_SIZE, usage: BufferUsage.Uniform | BufferUsage.CopyDst });
    this.objectBuffer = device.createBuffer({ label: "object", size: OBJECT_SIZE, usage: BufferUsage.Uniform | BufferUsage.CopyDst });
    this.postBuffer = device.createBuffer({ label: "post-params", size: 32, usage: BufferUsage.Uniform | BufferUsage.CopyDst });
    this.compositeBuffer = device.createBuffer({ label: "composite-params", size: 64, usage: BufferUsage.Uniform | BufferUsage.CopyDst });
    this.lineBatch = new LineBatch(device, 8192);

    this.pbrModule = device.createShaderModule("pbr", PBR_SHADER_SOURCE[device.backend]);
    this.depthModule = device.createShaderModule("depth", DEPTH_SHADER_SOURCE[device.backend]);
    this.skyModule = device.createShaderModule("sky", SKY_SHADER_SOURCE[device.backend]);
    this.brightModule = device.createShaderModule("bright", POST_SHADERS.bright[device.backend]);
    this.blurModule = device.createShaderModule("blur", POST_SHADERS.blur[device.backend]);
    this.compositeModule = device.createShaderModule("composite", POST_SHADERS.composite[device.backend]);
    this.lineModule = device.createShaderModule("line", LINE_SHADER_SOURCE[device.backend]);

    this.fullscreenVertexLayouts = [];
    this.textureSampler = device.createSampler({ label: "tex-sampler", maxAnisotropy: 4 });
    this.shadowSampler = device.createSampler({ label: "shadow-sampler", compare: "less-equal" });
    this.whiteTexture = device.createTexture({ label: "white", width: 1, height: 1, format: "rgba8unorm", usage: TextureUsage.Sampled | TextureUsage.CopyDst });
    this.whiteTexture.write(new Uint8Array([255, 255, 255, 255]));
    this.particles.init(device, this.globalsBuffer, this.whiteTexture);

    const opaque = device.backend === "webgpu" ? swFormat : "rgba8unorm";
    const group0: never[] = [];
    void group0;

    const globalsLayout = {
      entries: [
        { binding: 0, visibility: ShaderStage.Vertex | ShaderStage.Fragment, kind: "uniform" as const, name: "Globals" },
        { binding: 1, visibility: ShaderStage.Fragment, kind: "uniform" as const, name: "Lights" },
        { binding: 2, visibility: ShaderStage.Fragment, kind: "texture" as const, name: "shadowMap0", sampleType: "depth" as const },
        { binding: 3, visibility: ShaderStage.Fragment, kind: "texture" as const, name: "shadowMap1", sampleType: "depth" as const },
        { binding: 4, visibility: ShaderStage.Fragment, kind: "texture" as const, name: "shadowMap2", sampleType: "depth" as const },
        { binding: 5, visibility: ShaderStage.Fragment, kind: "texture" as const, name: "shadowMap3", sampleType: "depth" as const },
        { binding: 6, visibility: ShaderStage.Fragment, kind: "sampler" as const, name: "shadowSampler" },
      ],
    };
    const objectLayout = {
      entries: [
        { binding: 0, visibility: ShaderStage.Vertex | ShaderStage.Fragment, kind: "uniform" as const, name: "Object" },
        { binding: 1, visibility: ShaderStage.Fragment, kind: "texture" as const, name: "baseColorTex" },
        { binding: 2, visibility: ShaderStage.Fragment, kind: "texture" as const, name: "normalTex" },
        { binding: 3, visibility: ShaderStage.Fragment, kind: "sampler" as const, name: "texSampler" },
      ],
    };
    const skyLayout = { entries: [{ binding: 0, visibility: ShaderStage.Vertex | ShaderStage.Fragment, kind: "uniform" as const, name: "Globals" }] };
    const postLayout = {
      entries: [
        { binding: 0, visibility: ShaderStage.Fragment, kind: "uniform" as const, name: "PostParams" },
        { binding: 1, visibility: ShaderStage.Fragment, kind: "texture" as const, name: "srcTex" },
        { binding: 2, visibility: ShaderStage.Fragment, kind: "sampler" as const, name: "srcSampler" },
      ],
    };
    const compositeLayout = {
      entries: [
        { binding: 0, visibility: ShaderStage.Fragment, kind: "uniform" as const, name: "PostParams" },
        { binding: 1, visibility: ShaderStage.Fragment, kind: "texture" as const, name: "srcTex" },
        { binding: 2, visibility: ShaderStage.Fragment, kind: "sampler" as const, name: "srcSampler" },
        { binding: 3, visibility: ShaderStage.Fragment, kind: "texture" as const, name: "bloomTex" },
        { binding: 4, visibility: ShaderStage.Fragment, kind: "uniform" as const, name: "CompositeParams" },
      ],
    };
    const lineLayout = { entries: [{ binding: 0, visibility: ShaderStage.Vertex | ShaderStage.Fragment, kind: "uniform" as const, name: "Globals" }] };

    const blend: import("../rhi/types.ts").BlendState = {
      color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
      alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
    };

    this.pbrPipeline = device.createRenderPipeline({
      label: "pbr-opaque",
      vertex: { module: this.pbrModule, entryPoint: "vs_main" },
      fragment: { module: this.pbrModule, entryPoint: "fs_main", targets: [{ format: "rgba16float" }] },
      primitive: { topology: "triangle-list", cullMode: "back" },
      depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less-equal" as CompareFunction },
      vertexBuffers: [VERTEX_LAYOUT],
      bindGroupLayouts: [globalsLayout, objectLayout],
    });
    this.pbrMaskPipeline = device.createRenderPipeline({
      label: "pbr-mask",
      vertex: { module: this.pbrModule, entryPoint: "vs_main" },
      fragment: { module: this.pbrModule, entryPoint: "fs_main", targets: [{ format: "rgba16float" }] },
      primitive: { topology: "triangle-list", cullMode: "back" },
      depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less-equal" as CompareFunction },
      vertexBuffers: [VERTEX_LAYOUT],
      bindGroupLayouts: [globalsLayout, objectLayout],
    });
    this.pbrBlendPipeline = device.createRenderPipeline({
      label: "pbr-blend",
      vertex: { module: this.pbrModule, entryPoint: "vs_main" },
      fragment: { module: this.pbrModule, entryPoint: "fs_main", targets: [{ format: "rgba16float", blend }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: "depth32float", depthWriteEnabled: false, depthCompare: "less-equal" as CompareFunction },
      vertexBuffers: [VERTEX_LAYOUT],
      bindGroupLayouts: [globalsLayout, objectLayout],
    });
    this.depthPipeline = device.createRenderPipeline({
      label: "shadow-depth",
      vertex: { module: this.depthModule, entryPoint: "vs_main" },
      primitive: { topology: "triangle-list", cullMode: "front" },
      depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less-equal" as CompareFunction },
      vertexBuffers: [SHADOW_VERTEX_LAYOUT],
      bindGroupLayouts: [globalsLayout, objectLayout],
    });
    this.skyPipeline = device.createRenderPipeline({
      label: "sky",
      vertex: { module: this.skyModule, entryPoint: "vs_main" },
      fragment: { module: this.skyModule, entryPoint: "fs_main", targets: [{ format: "rgba16float" }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      depthStencil: { format: "depth32float", depthWriteEnabled: false, depthCompare: "less-equal" as CompareFunction },
      vertexBuffers: [],
      bindGroupLayouts: [skyLayout],
    });
    this.brightPipeline = device.createRenderPipeline({
      label: "bright-pass",
      vertex: { module: this.brightModule, entryPoint: "vs_main" },
      fragment: { module: this.brightModule, entryPoint: "fs_main", targets: [{ format: "rgba16float" }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      vertexBuffers: [],
      bindGroupLayouts: [postLayout],
    });
    this.blurPipeline = device.createRenderPipeline({
      label: "blur-pass",
      vertex: { module: this.blurModule, entryPoint: "vs_main" },
      fragment: { module: this.blurModule, entryPoint: "fs_main", targets: [{ format: "rgba16float" }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      vertexBuffers: [],
      bindGroupLayouts: [postLayout],
    });
    this.compositePipeline = device.createRenderPipeline({
      label: "composite",
      vertex: { module: this.compositeModule, entryPoint: "vs_main" },
      fragment: { module: this.compositeModule, entryPoint: "fs_main", targets: [{ format: opaque }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      vertexBuffers: [],
      bindGroupLayouts: [compositeLayout],
    });
    this.linePipeline = device.createRenderPipeline({
      label: "lines",
      vertex: { module: this.lineModule, entryPoint: "vs_main" },
      fragment: { module: this.lineModule, entryPoint: "fs_main", targets: [{ format: "rgba16float" }] },
      primitive: { topology: "line-list", cullMode: "none" },
      depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less-equal" as CompareFunction },
      vertexBuffers: [LINE_VERTEX_LAYOUT],
      bindGroupLayouts: [lineLayout],
    });

    this.rebuildRenderTargets(Math.max(64, device.swapchain.width), Math.max(64, device.swapchain.height));

    this.ensureShadowMaps();
    this.globalsBindGroup = device.createBindGroup(globalsLayout, [
      { binding: 0, resource: { buffer: this.globalsBuffer } },
      { binding: 1, resource: { buffer: this.lightsBuffer } },
      { binding: 2, resource: { texture: this.shadowMaps[0] } },
      { binding: 3, resource: { texture: this.shadowMaps[1] } },
      { binding: 4, resource: { texture: this.shadowMaps[2] } },
      { binding: 5, resource: { texture: this.shadowMaps[3] } },
      { binding: 6, resource: { sampler: this.shadowSampler } },
    ]);
    this.objectBindGroup = device.createBindGroup(objectLayout, [
      { binding: 0, resource: { buffer: this.objectBuffer } },
      { binding: 1, resource: { texture: this.whiteTexture } },
      { binding: 2, resource: { texture: this.whiteTexture } },
      { binding: 3, resource: { sampler: this.textureSampler } },
    ]);
    this.skyBindGroup = device.createBindGroup(skyLayout, [{ binding: 0, resource: { buffer: this.globalsBuffer } }]);
    this.lineBindGroup = device.createBindGroup(lineLayout, [{ binding: 0, resource: { buffer: this.globalsBuffer } }]);

    void world;
    log.info(`Renderer initialized on ${device.backend} (${device.info.deviceDescription})`);
  }

  private rebuildRenderTargets(width: number, height: number): void {
    for (const t of [this.hdrTexture, this.depthTexture, this.bloomA, this.bloomB]) t?.destroy();
    this.hdrTexture = this.device.createTexture({ label: "hdr", width, height, format: "rgba16float", usage: TextureUsage.Sampled | TextureUsage.RenderAttachment });
    this.depthTexture = this.device.createTexture({ label: "depth", width, height, format: "depth32float", usage: TextureUsage.RenderAttachment });
    const bw = Math.max(1, width >> 1);
    const bh = Math.max(1, height >> 1);
    this.bloomA = this.device.createTexture({ label: "bloomA", width: bw, height: bh, format: "rgba16float", usage: TextureUsage.Sampled | TextureUsage.RenderAttachment });
    this.bloomB = this.device.createTexture({ label: "bloomB", width: bw, height: bh, format: "rgba16float", usage: TextureUsage.Sampled | TextureUsage.RenderAttachment });
    this.postBindGroups = [];
    this.compositeBindGroup = null as unknown as RHIBindGroup;
  }

  resize(width: number, height: number): void {
    this.rebuildRenderTargets(width, height);
  }

  registerMesh(name: string, meshData: import("../scene/components.ts").MeshData): GPUMesh {
    const primitives: GPUMeshPrimitive[] = meshData.primitives.map((prim) => {
      const interleaved = interleave(prim);
      const vertexBuffer = this.device.createBuffer({
        label: `${name}-vertices`,
        size: interleaved.byteLength,
        usage: BufferUsage.Vertex | BufferUsage.CopyDst,
        mappedData: interleaved,
      });
      const indexBuffer = this.device.createBuffer({
        label: `${name}-indices`,
        size: prim.indices.byteLength,
        usage: BufferUsage.Index | BufferUsage.CopyDst,
        mappedData: prim.indices,
      });
      return {
        vertexBuffer,
        indexBuffer,
        indexCount: prim.indices.length,
        vertexCount: prim.positions.length / 3,
        boundingBox: prim.boundingBox,
      };
    });
    const mesh = { primitives };
    this.meshes.set(name, mesh);
    return mesh;
  }

  registerTexture(id: number, texture: RHITexture): void {
    this.textures.set(id, texture);
  }

  setCameraMatrices(world: World, cameraEntity: Entity, aspect: number): void {
    const cam = world.get(cameraEntity, Camera);
    const t = world.get(cameraEntity, Transform);
    if (!cam || !t) return;
    cam.aspect = aspect;
    M4.perspective(cam.projectionMatrix, cam.fovY, aspect, cam.near, cam.far);
    const eye = V3.transformPoint(new Float32Array(3), t.worldMatrix, V3.create(0, 0, 0));
    const fwd = V3.transformDirection(new Float32Array(3), t.worldMatrix, V3.create(0, 0, -1));
    const target = V3.add(new Float32Array(3), eye, fwd);
    M4.lookAt(cam.viewMatrix, eye, target, V3.create(0, 1, 0));
    M4.multiply(cam.viewProjection, cam.projectionMatrix, cam.viewMatrix);
    M4.invert(new Float32Array(16), cam.viewProjection).forEach((v, i) => {
      this.globalsData[16 + i] = v;
    });
    this.currentCameraAspect = aspect;
  }

  private updateGlobals(world: World, cameraEntity: Entity, time: number, frameIndex: number): void {
    const cam = world.get(cameraEntity, Camera)!;
    const g = this.globalsData;
    g.set(cam.viewProjection, 0);
    M4.invert(new Float32Array(16), cam.viewProjection).forEach((v, i) => {
      g[16 + i] = v;
    });
    const eye = new Float32Array(3);
    M4.getTranslation(eye, cam.viewMatrix);
    M4.invert(new Float32Array(16), cam.viewMatrix);
    const invView = new Float32Array(16);
    M4.invert(invView, cam.viewMatrix);
    V3.transformPoint(eye, invView, V3.create(0, 0, 0));
    g[32] = eye[0]; g[33] = eye[1]; g[34] = eye[2]; g[35] = 0;
    const sun = V3.normalize(new Float32Array(3), this.environment.sunDirection);
    g[36] = sun[0]; g[37] = sun[1]; g[38] = sun[2]; g[39] = time;
    const env = this.environment;
    g[40] = env.sunColor[0]; g[41] = env.sunColor[1]; g[42] = env.sunColor[2]; g[43] = env.sunIntensity;
    g[44] = env.ambientSky[0]; g[45] = env.ambientSky[1]; g[46] = env.ambientSky[2]; g[47] = env.ambientIntensity;
    g[116] = this.device.swapchain.width; g[117] = this.device.swapchain.height;
    g[118] = time; g[119] = frameIndex;
    g[120] = this.shadowSize; g[121] = 0; g[122] = env.fogDensity; g[123] = env.exposure;
    this.globalsBuffer.write(g);
  }

  private collectLights(world: World): number {
    const data = this.lightsData;
    data.fill(0);
    let n = 0;
    const query = world.query(Light, Transform);
    for (const [e] of world.iterate(query)) {
      if (n >= MAX_LIGHTS) break;
      const light = world.get(e, Light)!;
      const t = world.get(e, Transform)!;
      const o = 4 + n * 16;
      const wp = V3.transformPoint(new Float32Array(3), t.worldMatrix, V3.create(0, 0, 0));
      const fwd = V3.transformDirection(new Float32Array(3), t.worldMatrix, V3.create(0, 0, -1));
      data[o] = wp[0]; data[o + 1] = wp[1]; data[o + 2] = wp[2];
      data[o + 3] = light.kind === "directional" ? 0 : light.kind === "point" ? 1 : 2;
      data[o + 4] = light.color[0]; data[o + 5] = light.color[1]; data[o + 6] = light.color[2];
      data[o + 7] = light.intensity;
      data[o + 8] = fwd[0]; data[o + 9] = fwd[1]; data[o + 10] = fwd[2];
      data[o + 11] = light.range;
      data[o + 12] = Math.cos(light.innerConeAngle);
      data[o + 13] = Math.cos(light.outerConeAngle);
      data[o + 14] = light.castShadows ? 1 : 0;
      data[o + 15] = 0;
      n++;
    }
    data[0] = n;
    this.lightsBuffer.write(data);
    return n;
  }

  private buildDrawList(world: World, shadowCamera: boolean): void {
    this.drawList.length = 0;
    let culled = 0;
    const query = world.query(Transform, MeshRenderer, Mesh);
    for (const [e, row] of world.iterate(query)) {
      const mr = world.getComponent(e, MeshRenderer, row);
      if (!mr.visible) continue;
      const mesh = world.getComponent(e, Mesh, row);
      const t = world.getComponent(e, Transform, row);
      const gpuMesh = this.meshes.get(mesh.name);
      if (!gpuMesh) continue;
      const material = world.get(e, Material) ?? ({ kind: "pbr", baseColorFactor: [0.8, 0.8, 0.8, 1], metallicFactor: 0, roughnessFactor: 0.8, alphaMode: "opaque", alphaCutoff: 0.5, emissiveFactor: [0, 0, 0], emissiveIntensity: 1, uvScale: [1, 1], windStrength: 0 } as MaterialData);
      const bounds = new AABB();
      for (const prim of gpuMesh.primitives) bounds.expandTransformed(prim.boundingBox, t.worldMatrix);
      if (!shadowCamera && !bounds.valid) continue;
      if (!shadowCamera && !bounds.intersectsFrustum(this.frustum)) {
        culled++;
        continue;
      }
      const center = bounds.center;
      const camPos = this.globalsData.subarray(32, 35);
      const depth = Math.hypot(center[0] - camPos[0], center[1] - camPos[1], center[2] - camPos[2]);
      for (const primitive of gpuMesh.primitives) {
        this.drawList.push({
          entity: e,
          matrix: t.worldMatrix,
          prevMatrix: t.previousWorldMatrix,
          material: material as MaterialData,
          primitive,
          depth,
          transparent: material.alphaMode === "blend" || material.kind === "water",
        });
      }
    }
    this.stats.culled = culled;
  }

  private writeObjectUniform(item: DrawItem): void {
    const o = this.objectData;
    o.set(item.matrix, 0);
    o.set(item.prevMatrix, 16);
    const bc = item.material.baseColorFactor;
    o[32] = bc[0]; o[33] = bc[1]; o[34] = bc[2]; o[35] = bc[3];
    const em = item.material.emissiveFactor;
    o[36] = em[0]; o[37] = em[1]; o[38] = em[2]; o[39] = item.material.emissiveIntensity;
    o[40] = item.material.metallicFactor;
    o[41] = item.material.roughnessOverride >= 0 ? item.material.roughnessOverride : item.material.roughnessFactor;
    o[42] = item.material.normalScale;
    o[43] = item.material.alphaCutoff;
    o[44] = item.material.uvScale[0];
    o[45] = item.material.uvScale[1];
    o[46] = item.material.kind === "pbr" ? 0 : item.material.kind === "unlit" ? 1 : item.material.kind === "water" ? 2 : item.material.kind === "foliage" ? 3 : 4;
    o[47] = item.material.alphaMode === "opaque" ? 0 : item.material.alphaMode === "mask" ? 1 : 2;
    o[48] = item.material.windStrength;
    o[49] = -1;
    o[50] = 0;
    o[51] = 0;
    this.objectBuffer.write(o);
  }

  private renderPrimitives(pass: RHIRenderPassEncoder, items: DrawItem[], indexed: boolean): void {
    for (const item of items) {
      this.writeObjectUniform(item);
      pass.setBindGroup(1, this.objectBindGroup);
      if (item.primitive.indexBuffer && indexed) {
        pass.setIndexBuffer(item.primitive.indexBuffer, "uint32");
        pass.drawIndexed(item.primitive.indexCount);
        this.stats.drawCalls++;
        this.stats.triangles += item.primitive.indexCount / 3;
      } else {
        pass.draw(item.primitive.vertexCount);
        this.stats.drawCalls++;
        this.stats.triangles += item.primitive.vertexCount / 3;
      }
    }
  }

  private fullscreenPass(
    pass: RHIRenderPassEncoder,
    pipeline: RHIRenderPipeline,
    bindGroup: RHIBindGroup,
  ): void {
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.draw(3);
    this.stats.drawCalls++;
  }

  render(world: World, cameraEntity: Entity, time: number, frameIndex: number, dt = 1 / 60): void {
    if (!this.hdrTexture || this.device.swapchain.width !== this.hdrTexture.width) {
      this.resize(this.device.swapchain.width, this.device.swapchain.height);
      this.postBindGroups = [];
      this.compositeBindGroup = null as unknown as RHIBindGroup;
    }
    const cam = world.get(cameraEntity, Camera);
    if (!cam) return;

    updateAllTransforms(world);
    this.setCameraMatrices(world, cameraEntity, cam.aspect);
    this.frustum.setFromViewProjection(cam.viewProjection);
    this.updateGlobals(world, cameraEntity, time, frameIndex);
    this.collectLights(world);
    this.stats.drawCalls = 0;
    this.stats.triangles = 0;
    this.stats.shadowDrawCalls = 0;

    const device = this.device;
    device.beginFrame();

    const shadowItems = (() => {
      this.buildDrawList(world, true);
      return [...this.drawList];
    })();

    this.renderShadowCascades(world, shadowItems, cameraEntity);

    this.particles.update(dt, time);
    const computePass = device.beginComputePass("particles");
    this.particles.simulate(computePass);
    if (computePass) computePass.end();

    this.buildDrawList(world, false);
    const opaque = this.drawList.filter((i) => !i.transparent).sort((a, b) => a.depth - b.depth);
    const transparent = this.drawList.filter((i) => i.transparent).sort((a, b) => b.depth - a.depth);

    const mainPass = device.beginRenderPass({
      label: "main",
      colorAttachments: [{ view: this.hdrTexture!, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 1] }],
      depthStencilAttachment: { view: this.depthTexture!, loadOp: "clear", storeOp: "store", depthClearValue: 1 },
    });
    mainPass.setViewport(0, 0, this.hdrTexture!.width, this.hdrTexture!.height);
    mainPass.setPipeline(this.skyPipeline);
    mainPass.setBindGroup(0, this.skyBindGroup);
    mainPass.draw(3);
    this.stats.drawCalls++;

    mainPass.setPipeline(this.pbrPipeline);
    mainPass.setBindGroup(0, this.globalsBindGroup);
    for (const item of opaque) {
      this.writeObjectUniform(item);
      mainPass.setBindGroup(1, this.objectBindGroup);
      mainPass.setVertexBuffer(0, item.primitive.vertexBuffer);
      if (item.primitive.indexBuffer) {
        mainPass.setIndexBuffer(item.primitive.indexBuffer, "uint32");
        mainPass.drawIndexed(item.primitive.indexCount);
      } else {
        mainPass.draw(item.primitive.vertexCount);
      }
      this.stats.drawCalls++;
      this.stats.triangles += item.primitive.indexBuffer ? item.primitive.indexCount / 3 : item.primitive.vertexCount / 3;
    }

    mainPass.setPipeline(this.pbrBlendPipeline);
    mainPass.setBindGroup(0, this.globalsBindGroup);
    for (const item of transparent) {
      this.writeObjectUniform(item);
      mainPass.setBindGroup(1, this.objectBindGroup);
      mainPass.setVertexBuffer(0, item.primitive.vertexBuffer);
      if (item.primitive.indexBuffer) {
        mainPass.setIndexBuffer(item.primitive.indexBuffer, "uint32");
        mainPass.drawIndexed(item.primitive.indexCount);
      } else {
        mainPass.draw(item.primitive.vertexCount);
      }
      this.stats.drawCalls++;
      this.stats.triangles += item.primitive.indexBuffer ? item.primitive.indexCount / 3 : item.primitive.vertexCount / 3;
    }

    this.particles.render(mainPass);

    const lines = this.lineBatch.commit(device);
    if (lines.lineCount > 0) {
      mainPass.setPipeline(this.linePipeline);
      mainPass.setBindGroup(0, this.lineBindGroup);
      mainPass.setVertexBuffer(0, lines.buffer);
      mainPass.draw(lines.lineCount * 2);
      this.stats.drawCalls++;
    }
    mainPass.end();

    const bw = this.bloomA!.width;
    const bh = this.bloomA!.height;
    this.postBuffer.write(new Float32Array([1.0, 0.6, 1 / bw, 1 / bh]));
    const brightPass = device.beginRenderPass({
      label: "bright",
      colorAttachments: [{ view: this.bloomA!, loadOp: "clear", storeOp: "store" }],
    });
    if (!this.postBindGroups[0]) {
      this.postBindGroups[0] = device.createBindGroup(
        {
          entries: [
            { binding: 0, visibility: ShaderStage.Fragment, kind: "uniform", name: "PostParams" },
            { binding: 1, visibility: ShaderStage.Fragment, kind: "texture", name: "srcTex" },
            { binding: 2, visibility: ShaderStage.Fragment, kind: "sampler", name: "srcSampler" },
          ],
        },
        [
          { binding: 0, resource: { buffer: this.postBuffer } },
          { binding: 1, resource: { texture: this.hdrTexture! } },
          { binding: 2, resource: { sampler: this.textureSampler } },
        ],
      );
    }
    this.fullscreenPass(brightPass, this.brightPipeline, this.postBindGroups[0]);
    brightPass.end();

    for (let i = 0; i < 2; i++) {
      const src = i % 2 === 0 ? this.bloomA! : this.bloomB!;
      const dst = i % 2 === 0 ? this.bloomB! : this.bloomA!;
      const blurPass = device.beginRenderPass({ label: `blur${i}`, colorAttachments: [{ view: dst, loadOp: "clear", storeOp: "store" }] });
      const group = device.createBindGroup(
        {
          entries: [
            { binding: 0, visibility: ShaderStage.Fragment, kind: "uniform", name: "PostParams" },
            { binding: 1, visibility: ShaderStage.Fragment, kind: "texture", name: "srcTex" },
            { binding: 2, visibility: ShaderStage.Fragment, kind: "sampler", name: "srcSampler" },
          ],
        },
        [
          { binding: 0, resource: { buffer: this.postBuffer } },
          { binding: 1, resource: { texture: src } },
          { binding: 2, resource: { sampler: this.textureSampler } },
        ],
      );
      this.fullscreenPass(blurPass, this.blurPipeline, group);
      blurPass.end();
    }

    const comp = this.compositeData;
    comp[0] = this.environment.exposure; comp[1] = 0; comp[2] = 0; comp[3] = 0;
    comp[4] = this.environment.fxaa ? 1 : 0; comp[5] = 0; comp[6] = 0; comp[7] = 0;
    comp[8] = time; comp[9] = this.environment.filmGrain; comp[10] = 0; comp[11] = 0;
    comp[12] = this.environment.bloomStrength; comp[13] = this.environment.vignette; comp[14] = 0; comp[15] = 0;
    this.compositeBuffer.write(comp);
    this.postBuffer.write(new Float32Array([1.0, 0.6, 1 / this.hdrTexture!.width, 1 / this.hdrTexture!.height]));
    const compositePass = device.beginRenderPass({
      label: "composite",
      colorAttachments: [{ view: device.swapchainTexture(), loadOp: "clear", storeOp: "store" }],
    });
    if (!this.compositeBindGroup) {
      this.compositeBindGroup = device.createBindGroup(
        {
          entries: [
            { binding: 0, visibility: ShaderStage.Fragment, kind: "uniform", name: "PostParams" },
            { binding: 1, visibility: ShaderStage.Fragment, kind: "texture", name: "srcTex" },
            { binding: 2, visibility: ShaderStage.Fragment, kind: "sampler", name: "srcSampler" },
            { binding: 3, visibility: ShaderStage.Fragment, kind: "texture", name: "bloomTex" },
            { binding: 4, visibility: ShaderStage.Fragment, kind: "uniform", name: "CompositeParams" },
          ],
        },
        [
          { binding: 0, resource: { buffer: this.postBuffer } },
          { binding: 1, resource: { texture: this.hdrTexture! } },
          { binding: 2, resource: { sampler: this.textureSampler } },
          { binding: 3, resource: { texture: this.bloomA! } },
          { binding: 4, resource: { buffer: this.compositeBuffer } },
        ],
      );
    }
    this.fullscreenPass(compositePass, this.compositePipeline, this.compositeBindGroup);
    compositePass.end();

    void device.endFrame();
  }

  private renderShadowCascades(world: World, items: DrawItem[], cameraEntity: Entity): void {
    void world;
    const cam = world.get(cameraEntity, Camera)!;
    const sun = V3.normalize(new Float32Array(3), this.environment.sunDirection);
    const eye = new Float32Array(3);
    M4.getTranslation(eye, cam.viewMatrix);
    M4.invert(new Float32Array(16), cam.viewMatrix);
    const invView = new Float32Array(16);
    M4.invert(invView, cam.viewMatrix);
    V3.transformPoint(eye, invView, V3.create(0, 0, 0));

    const near = cam.near;
    const far = Math.min(cam.far, 250);
    const splits = new Float32Array(NUM_CASCADES);
    const lambda = 0.75;
    for (let i = 1; i <= NUM_CASCADES; i++) {
      const p = i / NUM_CASCADES;
      const logSplit = near * Math.pow(far / near, p);
      const uniSplit = near + (far - near) * p;
      splits[i - 1] = lerpN(uniSplit, logSplit, lambda);
    }

    for (let c = 0; c < NUM_CASCADES; c++) {
      const prevDist = c === 0 ? near : splits[c - 1];
      const dist = splits[c];
      const fov = cam.fovY;
      const tanF = Math.tan(fov / 2);
      const hNear = 2 * tanF * prevDist;
      const hFar = 2 * tanF * dist;
      const wNear = hNear * this.currentCameraAspect;
      const wFar = hFar * this.currentCameraAspect;
      const fwd = V3.transformDirection(new Float32Array(3), invView, V3.create(0, 0, -1));
      const right = V3.transformDirection(new Float32Array(3), invView, V3.create(1, 0, 0));
      const up = V3.transformDirection(new Float32Array(3), invView, V3.create(0, 1, 0));
      const nc = V3.add(new Float32Array(3), eye, V3.scale(new Float32Array(3), fwd, prevDist));
      const fc = V3.add(new Float32Array(3), eye, V3.scale(new Float32Array(3), fwd, dist));
      const lightPos = V3.add(new Float32Array(3), eye, V3.scale(new Float32Array(3), sun, 60));
      const lightView = M4.lookAt(M4.create(), lightPos, V3.add(new Float32Array(3), eye, V3.scale(new Float32Array(3), fwd, dist * 0.5)), V3.create(0, 1, 0));
      const frustumPoints = [
        V3.add(new Float32Array(3), nc, V3.scale(new Float32Array(3), right, wNear / 2)),
        V3.add(new Float32Array(3), nc, V3.scale(new Float32Array(3), right, -wNear / 2)),
        V3.add(new Float32Array(3), fc, V3.scale(new Float32Array(3), right, wFar / 2)),
        V3.add(new Float32Array(3), fc, V3.scale(new Float32Array(3), right, -wFar / 2)),
      ];
      void frustumPoints;
      void up;
      const ext = Math.max(hFar, wFar) * 0.75 + dist * 0.1;
      const proj = M4.ortho(M4.create(), -ext, ext, -ext, ext, 0.5, 160);
      const shadowVP = M4.multiply(M4.create(), proj, lightView);
      this.globalsData.set(shadowVP, 52 + c * 16);

      this.globalsBuffer.write(this.globalsData);

      const pass = this.device.beginRenderPass({
        label: `shadow-cascade-${c}`,
        colorAttachments: [],
        depthStencilAttachment: { view: this.shadowMaps[c], loadOp: "clear", storeOp: "store", depthClearValue: 1 },
      });
      pass.setPipeline(this.depthPipeline);
      pass.setBindGroup(0, this.globalsBindGroup);
      pass.setViewport(0, 0, this.shadowSize, this.shadowSize);
      for (const item of items) {
        if (!item.material.baseColorFactor || item.primitive.indexCount === 0) continue;
        const mr = world.get(item.entity, MeshRenderer);
        if (mr && !mr.castShadows) continue;
        this.writeObjectUniform(item);
        pass.setBindGroup(1, this.objectBindGroup);
        pass.setVertexBuffer(0, item.primitive.vertexBuffer);
        if (item.primitive.indexBuffer) {
          pass.setIndexBuffer(item.primitive.indexBuffer, "uint32");
          pass.drawIndexed(item.primitive.indexCount);
        } else {
          pass.draw(item.primitive.vertexCount);
        }
        this.stats.shadowDrawCalls++;
      }
      pass.end();
    }
    this.globalsData[48] = splits[0];
    this.globalsData[49] = splits[1];
    this.globalsData[50] = splits[2];
    this.globalsData[51] = splits[3];
    this.globalsBuffer.write(this.globalsData);
  }

  ensureShadowMaps(): void {
    if (this.shadowMaps.length === NUM_CASCADES) return;
    for (const t of this.shadowMaps) t.destroy();
    this.shadowMaps = [];
    for (let i = 0; i < NUM_CASCADES; i++) {
      this.shadowMaps.push(
        this.device.createTexture({
          label: `shadow-${i}`,
          width: this.shadowSize,
          height: this.shadowSize,
          format: "depth32float",
          usage: TextureUsage.RenderAttachment | TextureUsage.Sampled,
        }),
      );
    }
  }

  beginLines(): LineBatch {
    this.lineBatch.begin();
    return this.lineBatch;
  }

  drawDebugAABBs(world: World, color: [number, number, number]): void {
    const batch = this.beginLines();
    const query = world.query(Transform, MeshRenderer, Mesh);
    for (const [e, row] of world.iterate(query)) {
      const mesh = world.getComponent(e, Mesh, row);
      const gpuMesh = this.meshes.get(mesh.name);
      if (!gpuMesh) continue;
      const t = world.getComponent(e, Transform, row);
      const bounds = new AABB();
      for (const prim of gpuMesh.primitives) bounds.expandTransformed(prim.boundingBox, t.worldMatrix);
      batch.aabb(bounds, color[0], color[1], color[2]);
    }
  }
}

function lerpN(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
