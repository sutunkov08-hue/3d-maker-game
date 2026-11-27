import {
  type RHIBuffer,
  type RHITexture,
  type RHISampler,
  type RHIShaderModule,
  type RHIRenderPipeline,
  type RHIComputePipeline,
  type RHIBindGroup,
  type RHIDevice,
  type RHIRenderPassEncoder,
  type RHIComputePassEncoder,
  type RenderPipelineDesc,
  type ComputePipelineDesc,
  type RenderPassDesc,
  type BindGroupLayoutDesc,
  type BindingResource,
  type RHIFormat,
  type RHIContextInfo,
  type RHISwapchainInfo,
  RHIError,
  BufferUsage,
  TextureUsage,
  ShaderStage,
  isFormatDepth,
} from "./types.ts";

const WGSL_FORMAT: Record<RHIFormat, GPUTextureFormat> = {
  "rgba8unorm": "rgba8unorm",
  "rgba8unorm-srgb": "rgba8unorm-srgb",
  "bgra8unorm": "bgra8unorm",
  "rgba16float": "rgba16float",
  "rgba32float": "rgba32float",
  "r32float": "r32float",
  "rg16float": "rg16float",
  "r11g11b10ufloat": "rg11b10ufloat",
  "depth24plus": "depth24plus",
  "depth32float": "depth32float",
};

const WGSL_VERTEX_FORMAT: Record<string, GPUVertexFormat> = {
  "float32x2": "float32x2",
  "float32x3": "float32x3",
  "float32x4": "float32x4",
  "unorm8x4": "unorm8x4",
  "uint16x2": "uint16x2",
  "uint32": "uint32",
};

const WGSL_BLEND_FACTOR: Record<string, GPUBlendFactor> = {
  "zero": "zero",
  "one": "one",
  "src-alpha": "src-alpha",
  "one-minus-src-alpha": "one-minus-src-alpha",
  "dst-alpha": "dst-alpha",
  "one-minus-dst-alpha": "one-minus-dst-alpha",
};

const WGSL_BLEND_OP: Record<string, GPUBlendOperation> = {
  "add": "add",
  "subtract": "subtract",
  "reverse-subtract": "reverse-subtract",
  "min": "min",
  "max": "max",
};

const WGSL_COMPARE: Record<string, GPUCompareFunction> = {
  "never": "never",
  "less": "less",
  "less-equal": "less-equal",
  "greater": "greater",
  "greater-equal": "greater-equal",
  "equal": "equal",
  "not-equal": "not-equal",
  "always": "always",
};

function usageToGPUBuffer(usage: number): GPUBufferUsage {
  let out = 0;
  if (usage & BufferUsage.Vertex) out |= GPUBufferUsage.VERTEX;
  if (usage & BufferUsage.Index) out |= GPUBufferUsage.INDEX;
  if (usage & BufferUsage.Uniform) out |= GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
  if (usage & BufferUsage.Storage) out |= GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
  if (usage & BufferUsage.CopySrc) out |= GPUBufferUsage.COPY_SRC;
  if (usage & BufferUsage.CopyDst) out |= GPUBufferUsage.COPY_DST;
  if (out === 0) out = GPUBufferUsage.COPY_DST;
  return out as unknown as GPUBufferUsage;
}

function usageToGPUTexture(usage: number): GPUTextureUsage {
  let out = 0;
  if (usage & TextureUsage.Sampled) out |= GPUTextureUsage.TEXTURE_BINDING;
  if (usage & TextureUsage.RenderAttachment) out |= GPUTextureUsage.RENDER_ATTACHMENT;
  if (usage & TextureUsage.Storage) out |= GPUTextureUsage.STORAGE_BINDING;
  if (usage & TextureUsage.CopySrc) out |= GPUTextureUsage.COPY_SRC;
  if (usage & TextureUsage.CopyDst) out |= GPUTextureUsage.COPY_DST;
  return out as unknown as GPUTextureUsage;
}

function visibilityToGPU(visibility: number): GPUShaderStage {
  let out = 0;
  if (visibility & ShaderStage.Vertex) out |= GPUShaderStage.VERTEX;
  if (visibility & ShaderStage.Fragment) out |= GPUShaderStage.FRAGMENT;
  if (visibility & ShaderStage.Compute) out |= GPUShaderStage.COMPUTE;
  return out as unknown as GPUShaderStage;
}

class WebGPUBuffer implements RHIBuffer {
  readonly kind = "buffer" as const;
  gpuBuffer: GPUBuffer;
  constructor(
    public device: GPUDevice,
    public byteLength: number,
    public usage: number,
    public label: string,
  ) {
    this.gpuBuffer = device.createBuffer({
      label,
      size: Math.max(4, byteLength),
      usage: usageToGPUBuffer(usage) as unknown as number,
    });
  }
  write(data: ArrayBufferView, offset = 0): void {
    this.device.queue.writeBuffer(this.gpuBuffer, offset, data as unknown as GPUAllowSharedBufferSource);
  }
  async read(): Promise<ArrayBuffer> {
    const size = Math.max(4, this.byteLength);
    const staging = this.device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const encoder = this.device.createCommandEncoder();
    encoder.copyBufferToBuffer(this.gpuBuffer, 0, staging, 0, size);
    this.device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const copy = staging.getMappedRange().slice(0);
    staging.unmap();
    staging.destroy();
    return copy;
  }
  destroy(): void {
    this.gpuBuffer.destroy();
  }
}

class WebGPUTexture implements RHITexture {
  readonly kind = "texture" as const;
  gpuTexture: GPUTexture;
  constructor(
    public device: GPUDevice,
    public width: number,
    public height: number,
    public depthOrArrayLayers: number,
    public format: RHIFormat,
    public usage: number,
    public mipLevelCount: number,
    public sampleCount: number,
    public label: string,
  ) {
    this.gpuTexture = device.createTexture({
      label,
      size: [width, height, depthOrArrayLayers],
      format: WGSL_FORMAT[format],
      usage: usageToGPUTexture(usage) as unknown as number,
      mipLevelCount,
      sampleCount,
      dimension: "2d",
    });
  }
  write(data: ArrayBufferView, mipLevel = 0): void {
    this.device.queue.writeTexture(
      { texture: this.gpuTexture, mipLevel },
      data as unknown as GPUAllowSharedBufferSource,
      { bytesPerRow: this.width * 4, rowsPerImage: this.height },
      [this.width, this.height, 1],
    );
  }
  generateMipmaps(): void {
    void this;
  }
  destroy(): void {
    this.gpuTexture.destroy();
  }
}

class WebGPUSampler implements RHISampler {
  readonly kind = "sampler" as const;
  gpuSampler: GPUSampler;
  constructor(device: GPUDevice, desc: Parameters<RHIDevice["createSampler"]>[0]) {
    this.gpuSampler = device.createSampler({
      label: desc.label,
      magFilter: desc.magFilter ?? "linear",
      minFilter: desc.minFilter ?? "linear",
      mipmapFilter: desc.mipmapFilter ?? "linear",
      addressModeU: desc.addressModeU ?? "repeat",
      addressModeV: desc.addressModeV ?? "repeat",
      compare: desc.compare ? WGSL_COMPARE[desc.compare] : undefined,
      maxAnisotropy: desc.maxAnisotropy ?? 1,
    });
  }
  destroy(): void {
    void this;
  }
}

class WebGPUShaderModule implements RHIShaderModule {
  readonly kind = "shader" as const;
  gpuModule: GPUShaderModule;
  constructor(device: GPUDevice, public label: string, code: string) {
    this.gpuModule = device.createShaderModule({ label, code });
  }
  destroy(): void {
    void this;
  }
}

class WebGPUBindGroup implements RHIBindGroup {
  readonly kind = "bindgroup" as const;
  gpuBindGroup: GPUBindGroup;
  constructor(group: GPUBindGroup) {
    this.gpuBindGroup = group;
  }
  destroy(): void {
    void this;
  }
}

class WebGPURenderPipeline implements RHIRenderPipeline {
  readonly kind = "render-pipeline" as const;
  readonly label = "webgpu-render-pipeline";
  gpuPipeline: GPURenderPipeline;
  layouts: GPUBindGroupLayout[];
  constructor(pipeline: GPURenderPipeline, layouts: GPUBindGroupLayout[]) {
    this.gpuPipeline = pipeline;
    this.layouts = layouts;
  }
  destroy(): void {
    void this;
  }
}

class WebGPUComputePipeline implements RHIComputePipeline {
  readonly kind = "compute-pipeline" as const;
  readonly label = "webgpu-compute-pipeline";
  gpuPipeline: GPUComputePipeline;
  layouts: GPUBindGroupLayout[];
  constructor(pipeline: GPUComputePipeline, layouts: GPUBindGroupLayout[]) {
    this.gpuPipeline = pipeline;
    this.layouts = layouts;
  }
  destroy(): void {
    void this;
  }
}

function toGPUBindGroupLayout(device: GPUDevice, desc: BindGroupLayoutDesc): GPUBindGroupLayout {
  return device.createBindGroupLayout({
    entries: desc.entries.map((e) => {
      const base: GPUBindGroupLayoutEntry = {
        binding: e.binding,
        visibility: visibilityToGPU(e.visibility) as unknown as number,
      };
      if (e.kind === "uniform") {
        base.buffer = { type: "uniform" };
      } else if (e.kind === "storage" || e.kind === "read-only-storage") {
        base.buffer = { type: e.kind === "storage" ? "storage" : "read-only-storage" };
      } else if (e.kind === "storage-texture") {
        base.storageTexture = { access: "write-only", format: "rgba16float" };
      } else if (e.kind === "sampler") {
        base.sampler = { type: "filtering" };
      } else {
        base.texture = {
          sampleType: e.sampleType === "depth" ? "depth" : e.sampleType === "unfilterable-float" ? "unfilterable-float" : "float",
          viewDimension: e.textureDim === "cube" ? "cube" : "2d",
        };
      }
      return base;
    }),
  });
}

class WebGPURenderPass implements RHIRenderPassEncoder {
  encoder: GPURenderPassEncoder;
  constructor(pass: GPURenderPassEncoder) {
    this.encoder = pass;
  }
  setPipeline(p: RHIRenderPipeline): void {
    this.encoder.setPipeline((p as WebGPURenderPipeline).gpuPipeline);
  }
  setBindGroup(index: number, group: RHIBindGroup): void {
    this.encoder.setBindGroup(index, (group as WebGPUBindGroup).gpuBindGroup);
  }
  setVertexBuffer(slot: number, buffer: RHIBuffer): void {
    this.encoder.setVertexBuffer(slot, (buffer as WebGPUBuffer).gpuBuffer);
  }
  setIndexBuffer(buffer: RHIBuffer, indexFormat: "uint16" | "uint32"): void {
    this.encoder.setIndexBuffer((buffer as WebGPUBuffer).gpuBuffer, indexFormat);
  }
  draw(vertexCount: number, instanceCount = 1, firstVertex = 0, firstInstance = 0): void {
    this.encoder.draw(vertexCount, instanceCount, firstVertex, firstInstance);
  }
  drawIndexed(indexCount: number, instanceCount = 1, firstIndex = 0, baseVertex = 0, firstInstance = 0): void {
    this.encoder.drawIndexed(indexCount, instanceCount, firstIndex, baseVertex, firstInstance);
  }
  setViewport(x: number, y: number, width: number, height: number): void {
    this.encoder.setViewport(x, y, width, height, 0, 1);
  }
  setScissorRect(x: number, y: number, width: number, height: number): void {
    this.encoder.setScissorRect(Math.floor(x), Math.floor(y), Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height)));
  }
  end(): void {
    this.encoder.end();
  }
}

class SwapchainMarkerTexture implements RHITexture {
  readonly kind = "texture" as const;
  width = 1;
  height = 1;
  depthOrArrayLayers = 1;
  mipLevelCount = 1;
  sampleCount = 1;
  constructor(readonly format: RHIFormat) {}
  readonly usage = TextureUsage.RenderAttachment as number;
  write(): void {}
  generateMipmaps(): void {}
  destroy(): void {}
}

export class WebGPURHIDevice implements RHIDevice {
  readonly backend = "webgpu" as const;
  info!: RHIContextInfo;
  swapchain!: RHISwapchainInfo;
  onDeviceLost = {
    add: (fn: (reason: string) => void) => {
      this.lostHandlers.add(fn);
      return () => this.lostHandlers.delete(fn);
    },
  };
  private lostHandlers = new Set<(reason: string) => void>();
  private commandEncoder: GPUCommandEncoder | null = null;
  private context: GPUCanvasContext;
  private gpuFormat: GPUTextureFormat;
  private swapchainMarker: SwapchainMarkerTexture;

  constructor(
    public device: GPUDevice,
    public adapter: GPUAdapter,
    public canvas: HTMLCanvasElement | OffscreenCanvas,
  ) {
    this.context = (canvas as HTMLCanvasElement).getContext("webgpu") as GPUCanvasContext;
    if (!this.context) throw new RHIError("canvas.getContext('webgpu') returned null");
    this.gpuFormat = navigator.gpu.getPreferredCanvasFormat();
    this.context.configure({ device, alphaMode: "opaque", format: this.gpuFormat });
    this.device.lost.then((info) => {
      for (const fn of this.lostHandlers) fn(info.reason || "unknown");
    });
    this.device.onuncapturederror = (event) => {
      console.error("[RHI/WebGPU] uncaptured error:", event.error.message);
    };
    this.info = {
      backend: "webgpu",
      deviceDescription: (this.adapter.info?.description as string) ?? "WebGPU adapter",
      maxTextureSize: this.device.limits.maxTextureDimension2D,
      maxStorageBuffersPerStage: this.device.limits.maxStorageBuffersPerShaderStage,
      maxColorAttachments: this.device.limits.maxColorAttachments,
      supportsCompute: true,
      supportsTimestamp: (this.device.limits as unknown as Record<string, number | undefined>).timestampQuerySetCountingGranularity !== undefined,
      supportsFloatBlend: true,
    };
    this.swapchain = {
      format: this.gpuFormat as RHIFormat,
      width: 1,
      height: 1,
    };
    this.swapchainMarker = new SwapchainMarkerTexture(this.gpuFormat as RHIFormat);
  }

  swapchainTexture(): RHITexture {
    return this.swapchainMarker;
  }

  resize(width: number, height: number): void {
    this.swapchain.width = Math.max(1, width);
    this.swapchain.height = Math.max(1, height);
    this.swapchainMarker.width = this.swapchain.width;
    this.swapchainMarker.height = this.swapchain.height;
    this.canvas.width = this.swapchain.width;
    this.canvas.height = this.swapchain.height;
    this.context.configure({ device: this.device, alphaMode: "opaque", format: this.gpuFormat });
  }

  createBuffer(desc: { label: string; size: number; usage: number; mappedData?: ArrayBufferView }): RHIBuffer {
    const buf = new WebGPUBuffer(this.device, desc.size, desc.usage, desc.label);
    if (desc.mappedData) this.device.queue.writeBuffer(buf.gpuBuffer, 0, desc.mappedData as unknown as GPUAllowSharedBufferSource);
    return buf;
  }

  createTexture(desc: {
    label: string;
    width: number;
    height: number;
    depthOrArrayLayers?: number;
    format: RHIFormat;
    usage: number;
    mipLevelCount?: number;
    sampleCount?: number;
  }): RHITexture {
    return new WebGPUTexture(
      this.device,
      desc.width,
      desc.height,
      desc.depthOrArrayLayers ?? 1,
      desc.format,
      desc.usage,
      desc.mipLevelCount ?? 1,
      desc.sampleCount ?? 1,
      desc.label,
    );
  }

  createSampler(desc: Parameters<RHIDevice["createSampler"]>[0]): RHISampler {
    return new WebGPUSampler(this.device, desc);
  }

  createShaderModule(label: string, code: string): RHIShaderModule {
    return new WebGPUShaderModule(this.device, label, code);
  }

  createRenderPipeline(desc: RenderPipelineDesc): RHIRenderPipeline {
    const layouts = desc.bindGroupLayouts.map((l) => toGPUBindGroupLayout(this.device, l));
    const pipeline = this.device.createRenderPipeline({
      label: desc.label,
      layout: this.device.createPipelineLayout({ bindGroupLayouts: layouts }),
      vertex: {
        module: (desc.vertex.module as WebGPUShaderModule).gpuModule,
        entryPoint: desc.vertex.entryPoint,
        buffers: desc.vertexBuffers.map((l) => ({
          arrayStride: l.arrayStride,
          stepMode: l.stepMode,
          attributes: l.attributes.map((a) => ({
            shaderLocation: a.shaderLocation,
            format: WGSL_VERTEX_FORMAT[a.format],
            offset: a.offset,
          })),
        })),
      },
      fragment: desc.fragment
        ? {
            module: (desc.fragment.module as WebGPUShaderModule).gpuModule,
            entryPoint: desc.fragment.entryPoint,
            targets: desc.fragment.targets.map((t) => ({
              format: WGSL_FORMAT[t.format],
              blend: t.blend
                ? {
                    color: {
                      srcFactor: WGSL_BLEND_FACTOR[t.blend.color.srcFactor],
                      dstFactor: WGSL_BLEND_FACTOR[t.blend.color.dstFactor],
                      operation: WGSL_BLEND_OP[t.blend.color.operation],
                    },
                    alpha: {
                      srcFactor: WGSL_BLEND_FACTOR[t.blend.alpha.srcFactor],
                      dstFactor: WGSL_BLEND_FACTOR[t.blend.alpha.dstFactor],
                      operation: WGSL_BLEND_OP[t.blend.alpha.operation],
                    },
                  }
                : undefined,
              writeMask: t.writeMask ?? 0xf,
            })),
          }
        : undefined,
      primitive: {
        topology: desc.primitive.topology,
        cullMode: desc.primitive.cullMode,
      },
      depthStencil: desc.depthStencil
        ? {
            format: WGSL_FORMAT[desc.depthStencil.format],
            depthWriteEnabled: desc.depthStencil.depthWriteEnabled,
            depthCompare: WGSL_COMPARE[desc.depthStencil.depthCompare],
          }
        : undefined,
      multisample: { count: desc.multisample?.count ?? 1 },
    });
    return new WebGPURenderPipeline(pipeline, layouts);
  }

  createComputePipeline(desc: ComputePipelineDesc): RHIComputePipeline {
    const layouts = desc.bindGroupLayouts.map((l) => toGPUBindGroupLayout(this.device, l));
    const pipeline = this.device.createComputePipeline({
      label: desc.label,
      layout: this.device.createPipelineLayout({ bindGroupLayouts: layouts }),
      compute: {
        module: (desc.compute.module as WebGPUShaderModule).gpuModule,
        entryPoint: desc.compute.entryPoint,
      },
    });
    return new WebGPUComputePipeline(pipeline, layouts);
  }

  createBindGroup(layout: BindGroupLayoutDesc, entries: Array<{ binding: number; resource: BindingResource }>): RHIBindGroup {
    const gpuEntries: GPUBindGroupEntry[] = entries.map((entry) => {
      const r = entry.resource;
      if ("buffer" in r) {
        return {
          binding: entry.binding,
          resource: { buffer: (r.buffer as WebGPUBuffer).gpuBuffer, offset: r.offset ?? 0, size: r.size ?? (r.buffer as WebGPUBuffer).byteLength },
        };
      }
      if ("texture" in r) {
        const t = r.texture as WebGPUTexture;
        return { binding: entry.binding, resource: t.gpuTexture.createView() };
      }
      return { binding: entry.binding, resource: (r.sampler as WebGPUSampler).gpuSampler };
    });
    const gpuLayout = toGPUBindGroupLayout(this.device, layout);
    return new WebGPUBindGroup(this.device.createBindGroup({ layout: gpuLayout, entries: gpuEntries }));
  }

  beginFrame(): void {
    this.commandEncoder = this.device.createCommandEncoder({ label: "frame" });
  }

  beginRenderPass(desc: RenderPassDesc): RHIRenderPassEncoder {
    if (!this.commandEncoder) throw new RHIError("beginRenderPass called before beginFrame");
    const colorAttachments: GPURenderPassColorAttachment[] = desc.colorAttachments.map((c) => ({
      view: c.view === this.swapchainMarker
        ? this.context.getCurrentTexture().createView()
        : (c.view as WebGPUTexture).gpuTexture.createView(),
      clearValue: c.clearValue ?? desc.clearColor ?? [0, 0, 0, 1],
      loadOp: c.loadOp,
      storeOp: c.storeOp,
    }));
    const gp = {
      label: desc.label,
      colorAttachments,
      depthStencilAttachment: desc.depthStencilAttachment
        ? {
            view: (desc.depthStencilAttachment.view as WebGPUTexture).gpuTexture.createView(),
            depthClearValue: desc.depthStencilAttachment.depthClearValue ?? 1,
            depthLoadOp: desc.depthStencilAttachment.loadOp,
            depthStoreOp: desc.depthStencilAttachment.storeOp,
          }
        : undefined,
    } as GPURenderPassDescriptor;
    return new WebGPURenderPass(this.commandEncoder.beginRenderPass(gp));
  }

  beginComputePass(label?: string): RHIComputePassEncoder | null {
    if (!this.commandEncoder) throw new RHIError("beginComputePass called before beginFrame");
    const enc = this.commandEncoder.beginComputePass({ label });
    return {
      setPipeline: (p: RHIComputePipeline) => enc.setPipeline((p as WebGPUComputePipeline).gpuPipeline),
      setBindGroup: (index: number, group: RHIBindGroup) => enc.setBindGroup(index, (group as WebGPUBindGroup).gpuBindGroup),
      dispatchWorkgroups: (x: number, y = 1, z = 1) => enc.dispatchWorkgroups(x, y, z),
      end: () => enc.end(),
    };
  }

  copyTextureToTexture(src: RHITexture, dst: RHITexture): void {
    if (!this.commandEncoder) throw new RHIError("copyTextureToTexture called before beginFrame");
    this.commandEncoder.copyTextureToTexture(
      { texture: (src as WebGPUTexture).gpuTexture },
      { texture: (dst as WebGPUTexture).gpuTexture },
      [src.width, src.height, 1],
    );
  }

  async readTexture(texture: RHITexture): Promise<Uint8Array> {
    const t = texture as WebGPUTexture;
    const bytesPerRow = Math.ceil((t.width * 4) / 256) * 256;
    const size = bytesPerRow * t.height;
    const staging = this.device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const encoder = this.device.createCommandEncoder();
    encoder.copyTextureToBuffer(
      { texture: t.gpuTexture },
      { buffer: staging, bytesPerRow, rowsPerImage: t.height },
      [t.width, t.height, 1],
    );
    this.device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const padded = new Uint8Array(staging.getMappedRange().slice(0));
    staging.unmap();
    staging.destroy();
    if (bytesPerRow === t.width * 4) return padded;
    const out = new Uint8Array(t.width * t.height * 4);
    for (let y = 0; y < t.height; y++) {
      out.set(padded.subarray(y * bytesPerRow, y * bytesPerRow + t.width * 4), y * t.width * 4);
    }
    return out;
  }

  async endFrame(): Promise<void> {
    if (!this.commandEncoder) return;
    this.device.queue.submit([this.commandEncoder.finish()]);
    this.commandEncoder = null;
    await this.device.queue.onSubmittedWorkDone();
  }

  getCanvas(): HTMLCanvasElement | OffscreenCanvas {
    return this.canvas;
  }

  destroy(): void {
    this.context.unconfigure();
  }
}

export async function createWebGPUDevice(
  canvas: HTMLCanvasElement | OffscreenCanvas,
): Promise<RHIDevice | null> {
  if (typeof navigator === "undefined" || !("gpu" in navigator) || !navigator.gpu) return null;
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) return null;
    const device = await adapter.requestDevice({ label: "3d-maker-device" });
    return new WebGPURHIDevice(device, adapter, canvas);
  } catch (err) {
    console.warn("[RHI] WebGPU init failed, will try WebGL2:", err);
    return null;
  }
}
