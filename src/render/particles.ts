import { Logger } from "../core/log.ts";
import {
  BufferUsage,
  ShaderStage,
  TextureUsage,
  type RHIBindGroup,
  type RHIBuffer,
  type RHIComputePassEncoder,
  type RHIComputePipeline,
  type RHISampler,
  type RHIDevice,
  type RHIRenderPassEncoder,
  type RHIRenderPipeline,
  type RHITexture,
  type VertexBufferLayout,
  type BindGroupLayoutDesc,
} from "../rhi/types.ts";
import { MAX_PARTICLES, PARTICLE_RENDER_SHADER, PARTICLE_SIM_SHADER } from "./shaders.ts";

const log = new Logger("Particles");

const PARTICLE_STRIDE = 64;
const SIM_PARAMS_SIZE = 64;

export interface ParticleEmitterConfig {
  emitOrigin: [number, number, number];
  emitRadius: number;
  emitSpeed: number;
  gravity: [number, number, number];
  drag: number;
  lifeMin: number;
  lifeMax: number;
  size: number;
  color: [number, number, number, number];
  emissionRate: number;
  maxActive: number;
}

export function defaultEmitter(): ParticleEmitterConfig {
  return {
    emitOrigin: [0, 1, 0],
    emitRadius: 0.4,
    emitSpeed: 2.0,
    gravity: [0, -4.5, 0],
    drag: 0.6,
    lifeMin: 0.8,
    lifeMax: 2.2,
    size: 0.18,
    color: [1, 0.85, 0.6, 1],
    emissionRate: 200,
    maxActive: 4096,
  };
}

interface CpuParticle {
  px: number; py: number; pz: number;
  vx: number; vy: number; vz: number;
  life: number; maxLife: number;
}

const INSTANCE_LAYOUT: VertexBufferLayout = {
  arrayStride: 40,
  stepMode: "instance",
  attributes: [
    { shaderLocation: 0, format: "float32x2", offset: 0 },
    { shaderLocation: 1, format: "float32x4", offset: 8 },
    { shaderLocation: 2, format: "float32x4", offset: 24 },
  ],
};

export class ParticleSystem {
  activeCount = 0;
  private device: RHIDevice | null = null;
  private config: ParticleEmitterConfig = defaultEmitter();
  private particleBuffer: RHIBuffer | null = null;
  private simParamsBuffer: RHIBuffer | null = null;
  private simPipeline: RHIComputePipeline | null = null;
  private simBindGroup: RHIBindGroup | null = null;
  private renderBindGroup: RHIBindGroup | null = null;
  private renderPipeline: RHIRenderPipeline | null = null;
  private instanceBuffer: RHIBuffer | null = null;
  private instanceData: Float32Array | null = null;
  private cpuParticles: CpuParticle[] = [];
  private emitAccumulator = 0;
  private seed = 0;
  private texture: RHITexture | null = null;
  private sampler: RHISampler | null = null;
  private whiteTexture: RHITexture | null = null;
  private globalsBuffer: RHIBuffer | null = null;

  init(device: RHIDevice, globalsBuffer: RHIBuffer, whiteTexture: RHITexture): void {
    this.device = device;
    this.globalsBuffer = globalsBuffer;
    this.whiteTexture = whiteTexture;

    if (device.backend === "webgpu") {
      this.particleBuffer = device.createBuffer({
        label: "particles",
        size: MAX_PARTICLES * PARTICLE_STRIDE,
        usage: BufferUsage.Storage | BufferUsage.CopyDst,
      });
      const initial = new Float32Array(MAX_PARTICLES * (PARTICLE_STRIDE / 4));
      for (let i = 0; i < MAX_PARTICLES; i++) {
        initial[i * 16 + 12] = 0;
        initial[i * 16 + 15] = this.config.size;
      }
      this.particleBuffer.write(initial);
      this.simParamsBuffer = device.createBuffer({
        label: "particle-sim-params",
        size: SIM_PARAMS_SIZE,
        usage: BufferUsage.Uniform | BufferUsage.CopyDst,
      });
      const simLayout: BindGroupLayoutDesc = {
        entries: [
          { binding: 0, visibility: ShaderStage.Compute, kind: "storage", name: "particles" },
          { binding: 1, visibility: ShaderStage.Compute, kind: "uniform", name: "SimParams" },
        ],
      };
      this.simPipeline = device.createComputePipeline({
        label: "particle-sim",
        compute: { module: device.createShaderModule("particle-sim", PARTICLE_SIM_SHADER.webgpu), entryPoint: "main" },
        bindGroupLayouts: [simLayout],
      });
      this.simBindGroup = device.createBindGroup(
        simLayout,
        [
          { binding: 0, resource: { buffer: this.particleBuffer } },
          { binding: 1, resource: { buffer: this.simParamsBuffer } },
        ],
      );
      const gpuRenderLayout: BindGroupLayoutDesc = {
        entries: [
          { binding: 0, visibility: ShaderStage.Vertex | ShaderStage.Fragment, kind: "uniform", name: "Globals" },
          { binding: 1, visibility: ShaderStage.Vertex | ShaderStage.Fragment, kind: "storage", name: "particles" },
          { binding: 2, visibility: ShaderStage.Fragment, kind: "texture", name: "particleTex" },
          { binding: 3, visibility: ShaderStage.Fragment, kind: "sampler", name: "texSampler" },
        ],
      };
      this.renderPipeline = device.createRenderPipeline({
        label: "particle-render",
        vertex: { module: device.createShaderModule("particle-render", PARTICLE_RENDER_SHADER.webgpu), entryPoint: "vs_main" },
        fragment: { module: device.createShaderModule("particle-render-fs", PARTICLE_RENDER_SHADER.webgpu), entryPoint: "fs_main", targets: [{ format: "rgba16float", blend: {
          color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
          alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
        } }] },
        primitive: { topology: "triangle-list", cullMode: "none" },
        depthStencil: { format: "depth32float", depthWriteEnabled: false, depthCompare: "less-equal" },
        vertexBuffers: [],
        bindGroupLayouts: [gpuRenderLayout],
      });
      this.renderBindGroup = device.createBindGroup(
        gpuRenderLayout,
        [
          { binding: 0, resource: { buffer: globalsBuffer } },
          { binding: 1, resource: { buffer: this.particleBuffer } },
          { binding: 2, resource: { texture: this.whiteTexture } },
          { binding: 3, resource: { sampler: device.createSampler({ label: "particle-sampler", maxAnisotropy: 1 }) } },
        ],
      );
      log.info("GPU compute particle system ready (WebGPU)");
    } else {
      this.instanceData = new Float32Array(MAX_PARTICLES * 6 * 10);
      this.instanceBuffer = device.createBuffer({
        label: "particle-instances",
        size: this.instanceData.byteLength,
        usage: BufferUsage.Vertex | BufferUsage.CopyDst,
      });
      const glRenderLayout: BindGroupLayoutDesc = {
        entries: [
          { binding: 0, visibility: ShaderStage.Vertex | ShaderStage.Fragment, kind: "uniform", name: "Globals" },
          { binding: 1, visibility: ShaderStage.Fragment, kind: "texture", name: "particleTex" },
          { binding: 2, visibility: ShaderStage.Fragment, kind: "sampler", name: "texSampler" },
        ],
      };
      this.renderPipeline = device.createRenderPipeline({
        label: "particle-render",
        vertex: { module: device.createShaderModule("particle-render", PARTICLE_RENDER_SHADER.webgl2), entryPoint: "vs_main" },
        fragment: { module: device.createShaderModule("particle-render-fs", PARTICLE_RENDER_SHADER.webgl2), entryPoint: "fs_main", targets: [{ format: "rgba16float", blend: {
          color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
          alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
        } }] },
        primitive: { topology: "triangle-list", cullMode: "none" },
        depthStencil: { format: "depth32float", depthWriteEnabled: false, depthCompare: "less-equal" },
        vertexBuffers: [INSTANCE_LAYOUT],
        bindGroupLayouts: [glRenderLayout],
      });
      this.renderBindGroup = device.createBindGroup(
        glRenderLayout,
        [
          { binding: 0, resource: { buffer: globalsBuffer } },
          { binding: 1, resource: { texture: whiteTexture } },
          { binding: 2, resource: { sampler: device.createSampler({ label: "particle-sampler", maxAnisotropy: 1 }) } },
        ],
      );
      log.info("CPU particle fallback ready (WebGL2)");
    }
  }

  setEmitter(config: Partial<ParticleEmitterConfig>): void {
    this.config = { ...this.config, ...config };
  }

  get emitter(): ParticleEmitterConfig {
    return this.config;
  }

  setTexture(tex: RHITexture): void {
    this.texture = tex;
  }

  private quadCorners: [number, number][] = [
    [-1, -1], [1, -1], [1, 1],
    [-1, -1], [1, 1], [-1, 1],
  ];

  update(dt: number, time: number): void {
    if (!this.device) return;
    this.seed = (this.seed + dt) % 1;
    this.emitAccumulator += this.config.emissionRate * dt;
    const spawn = Math.floor(this.emitAccumulator);
    this.emitAccumulator -= spawn;

    if (this.device.backend === "webgpu") {
      const target = Math.min(this.config.maxActive, MAX_PARTICLES);
      this.activeCount = target;
      if (!this.simParamsBuffer) return;
      const p = new Float32Array(16);
      p[0] = dt; p[1] = this.config.emitSpeed; p[2] = this.config.lifeMin; p[3] = this.config.lifeMax;
      p[4] = this.config.gravity[0]; p[5] = this.config.gravity[1]; p[6] = this.config.gravity[2]; p[7] = 0;
      p[8] = this.config.emitOrigin[0]; p[9] = this.config.emitOrigin[1]; p[10] = this.config.emitOrigin[2]; p[11] = this.config.emitRadius;
      p[12] = this.seed; p[13] = this.config.emitSpeed; p[14] = this.config.drag; p[15] = target;
      this.simParamsBuffer.write(p);
      return;
    }

    for (let i = 0; i < spawn && this.cpuParticles.length < Math.min(this.config.maxActive, MAX_PARTICLES); i++) {
      const s = Math.sin(time * 12.9898 + i * 3.1) * 43758.5453;
      const r1 = s - Math.floor(s);
      const r2 = Math.sin(time * 78.233 + i * 1.7) * 12345.678;
      const r3 = (r2 - Math.floor(r2));
      const r4 = Math.sin(time * 45.164 + i * 2.3) * 9876.54;
      const r5 = (r4 - Math.floor(r4));
      this.cpuParticles.push({
        px: this.config.emitOrigin[0] + (r1 - 0.5) * this.config.emitRadius * 2,
        py: this.config.emitOrigin[1] + (r3 - 0.5) * this.config.emitRadius * 2,
        pz: this.config.emitOrigin[2] + (r5 - 0.5) * this.config.emitRadius * 2,
        vx: (r2 - 0.5) * this.config.emitSpeed,
        vy: r4 * this.config.emitSpeed,
        vz: (r5 - 0.5) * this.config.emitSpeed,
        life: this.config.lifeMin + r1 * (this.config.lifeMax - this.config.lifeMin),
        maxLife: this.config.lifeMax,
      });
    }

    const dragFactor = Math.max(0, 1 - this.config.drag * dt);
    let alive = 0;
    for (let i = this.cpuParticles.length - 1; i >= 0; i--) {
      const part = this.cpuParticles[i];
      part.life -= dt;
      if (part.life <= 0) {
        this.cpuParticles.splice(i, 1);
        continue;
      }
      part.vx *= dragFactor; part.vy *= dragFactor; part.vz *= dragFactor;
      part.vy += this.config.gravity[1] * dt;
      part.px += part.vx * dt; part.py += part.vy * dt; part.pz += part.vz * dt;
      alive++;
    }
    this.activeCount = this.cpuParticles.length;

    if (this.instanceData && this.instanceBuffer && this.cpuParticles.length > 0) {
      let o = 0;
      for (const part of this.cpuParticles) {
        const fade = part.life / part.maxLife;
        for (const [cx, cy] of this.quadCorners) {
          const d = this.instanceData;
          d[o] = cx; d[o + 1] = cy;
          d[o + 2] = part.px; d[o + 3] = part.py; d[o + 4] = part.pz; d[o + 5] = fade;
          d[o + 6] = this.config.color[0]; d[o + 7] = this.config.color[1]; d[o + 8] = this.config.color[2]; d[o + 9] = this.config.size;
          o += 10;
        }
      }
      this.instanceBuffer.write(this.instanceData.subarray(0, o));
    }
  }

  simulate(encoderPass: RHIComputePassEncoder | null): void {
    if (!encoderPass || !this.simPipeline || !this.simBindGroup || this.activeCount === 0) return;
    encoderPass.setPipeline(this.simPipeline);
    encoderPass.setBindGroup(0, this.simBindGroup);
    encoderPass.dispatchWorkgroups(Math.ceil(this.activeCount / 64));
  }

  render(pass: RHIRenderPassEncoder): void {
    if (!this.renderPipeline || !this.renderBindGroup || this.activeCount === 0) return;
    pass.setPipeline(this.renderPipeline);
    pass.setBindGroup(0, this.renderBindGroup);
    if (this.device && this.device.backend === "webgpu") {
      pass.draw(6, this.activeCount);
    } else if (this.instanceBuffer) {
      pass.setVertexBuffer(0, this.instanceBuffer);
      pass.draw(6, this.activeCount * 6);
    }
    void this.texture;
    void this.sampler;
  }
}
