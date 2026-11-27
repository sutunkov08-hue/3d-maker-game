export type BackendKind = "webgpu" | "webgl2";

export type RHIFormat =
  | "rgba8unorm"
  | "rgba8unorm-srgb"
  | "bgra8unorm"
  | "rgba16float"
  | "rgba32float"
  | "r32float"
  | "rg16float"
  | "r11g11b10ufloat"
  | "depth24plus"
  | "depth32float";

export const FORMAT_BYTES: Record<RHIFormat, number> = {
  "rgba8unorm": 4,
  "rgba8unorm-srgb": 4,
  "bgra8unorm": 4,
  "rgba16float": 8,
  "rgba32float": 16,
  "r32float": 4,
  "rg16float": 4,
  "r11g11b10ufloat": 4,
  "depth24plus": 4,
  "depth32float": 4,
};

export const RHI_INTEGER_FORMATS: ReadonlySet<RHIFormat> = new Set([]);

export const enum BufferUsage {
  Vertex = 1 << 0,
  Index = 1 << 1,
  Uniform = 1 << 2,
  Storage = 1 << 3,
  CopySrc = 1 << 4,
  CopyDst = 1 << 5,
  Indirect = 1 << 6,
}

export const enum TextureUsage {
  Sampled = 1 << 0,
  RenderAttachment = 1 << 1,
  Storage = 1 << 2,
  CopySrc = 1 << 3,
  CopyDst = 1 << 4,
}

export const enum ShaderStage {
  Vertex = 1 << 0,
  Fragment = 1 << 1,
  Compute = 1 << 2,
}

export type BindKind = "uniform" | "storage" | "read-only-storage" | "texture" | "sampler" | "storage-texture";

export interface BindEntryDesc {
  binding: number;
  visibility: number;
  kind: BindKind;
  name?: string;
  textureDim?: "2d" | "cube";
  sampleType?: "float" | "depth" | "unfilterable-float";
}

export interface BindGroupLayoutDesc {
  entries: BindEntryDesc[];
}

export type BindingResource =
  | { buffer: RHIBuffer; offset?: number; size?: number }
  | { texture: RHITexture }
  | { sampler: RHISampler };

export interface RHIBuffer {
  readonly kind: "buffer";
  readonly byteLength: number;
  readonly usage: number;
  write(data: ArrayBufferView, offset?: number): void;
  read(): Promise<ArrayBuffer>;
  destroy(): void;
}

export interface RHITexture {
  readonly kind: "texture";
  readonly width: number;
  readonly height: number;
  readonly depthOrArrayLayers: number;
  readonly format: RHIFormat;
  readonly usage: number;
  readonly mipLevelCount: number;
  readonly sampleCount: number;
  write(data: ArrayBufferView, mipLevel?: number): void;
  generateMipmaps(): void;
  destroy(): void;
}

export interface RHISampler {
  readonly kind: "sampler";
  destroy(): void;
}

export interface RHIShaderModule {
  readonly kind: "shader";
  readonly label: string;
  destroy(): void;
}

export interface VertexAttribute {
  shaderLocation: number;
  format: "float32x2" | "float32x3" | "float32x4" | "unorm8x4" | "uint16x2" | "uint32";
  offset: number;
}

export interface VertexBufferLayout {
  arrayStride: number;
  stepMode: "vertex" | "instance";
  attributes: VertexAttribute[];
}

export type CompareFunction = "never" | "less" | "less-equal" | "greater" | "greater-equal" | "equal" | "not-equal" | "always";
export type BlendFactor = "zero" | "one" | "src-alpha" | "one-minus-src-alpha" | "dst-alpha" | "one-minus-dst-alpha";
export type BlendOperation = "add" | "subtract" | "reverse-subtract" | "min" | "max";
export type PrimitiveTopology = "triangle-list" | "triangle-strip" | "line-list" | "point-list";
export type CullMode = "none" | "front" | "back";

export interface BlendState {
  color: { srcFactor: BlendFactor; dstFactor: BlendFactor; operation: BlendOperation };
  alpha: { srcFactor: BlendFactor; dstFactor: BlendFactor; operation: BlendOperation };
}

export interface RenderPipelineDesc {
  label: string;
  vertex: { module: RHIShaderModule; entryPoint: string };
  fragment?: { module: RHIShaderModule; entryPoint: string; targets: Array<{ format: RHIFormat; blend?: BlendState | null; writeMask?: number }> };
  primitive: { topology: PrimitiveTopology; cullMode: CullMode };
  depthStencil?: { format: RHIFormat; depthWriteEnabled: boolean; depthCompare: CompareFunction };
  vertexBuffers: VertexBufferLayout[];
  bindGroupLayouts: BindGroupLayoutDesc[];
  multisample?: { count: number };
}

export interface ComputePipelineDesc {
  label: string;
  compute: { module: RHIShaderModule; entryPoint: string };
  bindGroupLayouts: BindGroupLayoutDesc[];
}

export interface ColorAttachment {
  view: RHITexture;
  clearValue?: [number, number, number, number];
  loadOp: "clear" | "load";
  storeOp: "store" | "discard";
}

export interface DepthAttachment {
  view: RHITexture;
  depthClearValue?: number;
  loadOp: "clear" | "load";
  storeOp: "store" | "discard";
}

export interface RenderPassDesc {
  label: string;
  colorAttachments: ColorAttachment[];
  depthStencilAttachment?: DepthAttachment;
  viewport?: [number, number, number, number];
  clearColor?: [number, number, number, number];
}

export interface RHIRenderPassEncoder {
  setPipeline(pipeline: RHIRenderPipeline): void;
  setBindGroup(index: number, group: RHIBindGroup): void;
  setVertexBuffer(slot: number, buffer: RHIBuffer): void;
  setIndexBuffer(buffer: RHIBuffer, indexFormat: "uint16" | "uint32"): void;
  draw(vertexCount: number, instanceCount?: number, firstVertex?: number, firstInstance?: number): void;
  drawIndexed(indexCount: number, instanceCount?: number, firstIndex?: number, baseVertex?: number, firstInstance?: number): void;
  setViewport(x: number, y: number, width: number, height: number): void;
  setScissorRect(x: number, y: number, width: number, height: number): void;
  end(): void;
}

export interface RHIComputePassEncoder {
  setPipeline(pipeline: RHIComputePipeline): void;
  setBindGroup(index: number, group: RHIBindGroup): void;
  dispatchWorkgroups(x: number, y?: number, z?: number): void;
  end(): void;
}

export interface RHIBindGroup {
  readonly kind: "bindgroup";
  destroy(): void;
}

export interface RHIRenderPipeline {
  readonly kind: "render-pipeline";
  readonly label: string;
  destroy(): void;
}

export interface RHIComputePipeline {
  readonly kind: "compute-pipeline";
  readonly label: string;
  destroy(): void;
}

export interface RHIContextInfo {
  backend: BackendKind;
  deviceDescription: string;
  maxTextureSize: number;
  maxStorageBuffersPerStage: number;
  maxColorAttachments: number;
  supportsCompute: boolean;
  supportsTimestamp: boolean;
  supportsFloatBlend: boolean;
}

export interface RHISwapchainInfo {
  format: RHIFormat;
  width: number;
  height: number;
}

export interface RHIDevice {
  readonly backend: BackendKind;
  readonly info: RHIContextInfo;
  readonly swapchain: RHISwapchainInfo;
  onDeviceLost: { add(fn: (reason: string) => void): () => void };
  resize(width: number, height: number): void;
  createBuffer(desc: { label: string; size: number; usage: number; mappedData?: ArrayBufferView }): RHIBuffer;
  createTexture(desc: {
    label: string;
    width: number;
    height: number;
    depthOrArrayLayers?: number;
    format: RHIFormat;
    usage: number;
    mipLevelCount?: number;
    sampleCount?: number;
  }): RHITexture;
  createSampler(desc: {
    label: string;
    magFilter?: "nearest" | "linear";
    minFilter?: "nearest" | "linear";
    mipmapFilter?: "nearest" | "linear";
    addressModeU?: "clamp-to-edge" | "repeat" | "mirror-repeat";
    addressModeV?: "clamp-to-edge" | "repeat" | "mirror-repeat";
    compare?: CompareFunction;
    maxAnisotropy?: number;
  }): RHISampler;
  createShaderModule(label: string, code: string): RHIShaderModule;
  createRenderPipeline(desc: RenderPipelineDesc): RHIRenderPipeline;
  createComputePipeline(desc: ComputePipelineDesc): RHIComputePipeline;
  createBindGroup(layout: BindGroupLayoutDesc, entries: Array<{ binding: number; resource: BindingResource }>): RHIBindGroup;
  beginFrame(): void;
  beginRenderPass(desc: RenderPassDesc): RHIRenderPassEncoder;
  beginComputePass(label?: string): RHIComputePassEncoder | null;
  copyTextureToTexture(src: RHITexture, dst: RHITexture): void;
  readTexture(texture: RHITexture): Promise<Uint8Array>;
  endFrame(): Promise<void>;
  getCanvas(): HTMLCanvasElement | OffscreenCanvas;
  swapchainTexture(): RHITexture;
  destroy(): void;
}

export class RHIError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RHIError";
  }
}

export async function requestDevice(canvas: HTMLCanvasElement | OffscreenCanvas, preferBackend?: BackendKind): Promise<RHIDevice> {
  const { createWebGPUDevice } = await import("./webgpu.ts");
  const { createWebGL2Device } = await import("./webgl2.ts");
  if (preferBackend !== "webgl2") {
    const gpu = await createWebGPUDevice(canvas);
    if (gpu) return gpu;
  }
  const gl = createWebGL2Device(canvas);
  if (gl) return gl;
  throw new RHIError("Neither WebGPU nor WebGL2 is available in this browser");
}

export function isFormatDepth(format: RHIFormat): boolean {
  return format === "depth24plus" || format === "depth32float";
}
