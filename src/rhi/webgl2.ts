import {
  type RHIComputePassEncoder,
  type RHIBuffer,
  type RHITexture,
  type RHISampler,
  type RHIShaderModule,
  type RHIRenderPipeline,
  type RHIComputePipeline,
  type RHIBindGroup,
  type RHIDevice,
  type RHIRenderPassEncoder,
  type RenderPipelineDesc,
  type RenderPassDesc,
  type BindGroupLayoutDesc,
  type BindingResource,
  type RHIFormat,
  type RHIContextInfo,
  type RHISwapchainInfo,
  type VertexBufferLayout,
  BufferUsage,
  TextureUsage,
  RHIError,
  isFormatDepth,
} from "./types.ts";

const GL_FORMAT: Record<RHIFormat, { internal: number; gl: number; type: number }> = {
  "rgba8unorm": { internal: 0x8058, gl: 0x1908, type: 0x1401 },
  "rgba8unorm-srgb": { internal: 0x8c43, gl: 0x1908, type: 0x1401 },
  "bgra8unorm": { internal: 0x8058, gl: 0x80e1, type: 0x1401 },
  "rgba16float": { internal: 0x881a, gl: 0x1908, type: 0x140b },
  "rgba32float": { internal: 0x8814, gl: 0x1908, type: 0x1406 },
  "r32float": { internal: 0x8152, gl: 0x1903, type: 0x1406 },
  "rg16float": { internal: 0x822f, gl: 0x8227, type: 0x140b },
  "r11g11b10ufloat": { internal: 0x8c3a, gl: 0x1908, type: 0x1406 },
  "depth24plus": { internal: 0x81f7, gl: 0x1902, type: 0x1405 },
  "depth32float": { internal: 0x8cac, gl: 0x1902, type: 0x1406 },
};

const GL_VERTEX_FORMAT: Record<string, { size: number; type: number; normalized: boolean }> = {
  "float32x2": { size: 2, type: 0x1406, normalized: false },
  "float32x3": { size: 3, type: 0x1406, normalized: false },
  "float32x4": { size: 4, type: 0x1406, normalized: false },
  "unorm8x4": { size: 4, type: 0x1401, normalized: true },
  "uint16x2": { size: 2, type: 0x1403, normalized: false },
  "uint32": { size: 1, type: 0x1405, normalized: false },
};

const GL_BLEND_FACTOR: Record<string, number> = {
  "zero": 0,
  "one": 1,
  "src-alpha": 0x0302,
  "one-minus-src-alpha": 0x0303,
  "dst-alpha": 0x0304,
  "one-minus-dst-alpha": 0x0305,
};

const GL_BLEND_OP: Record<string, number> = {
  "add": 0x8006,
  "subtract": 0x800a,
  "reverse-subtract": 0x800b,
  "min": 0x8007,
  "max": 0x8008,
};

const GL_COMPARE: Record<string, number> = {
  "never": 0x0200,
  "less": 0x0201,
  "less-equal": 0x0203,
  "greater": 0x0204,
  "greater-equal": 0x0206,
  "equal": 0x0202,
  "not-equal": 0x0205,
  "always": 0x0207,
};

class GLBuffer implements RHIBuffer {
  readonly kind = "buffer" as const;
  glBuffer: WebGLBuffer;
  glIndexType = 0;
  data: Uint8Array | null = null;
  constructor(
    public gl: WebGL2RenderingContext,
    public byteLength: number,
    public usage: number,
    public label: string,
  ) {
    this.glBuffer = gl.createBuffer()!;
    const target = usage & BufferUsage.Index ? gl.ELEMENT_ARRAY_BUFFER : gl.ARRAY_BUFFER;
    gl.bindBuffer(target, this.glBuffer);
    gl.bufferData(target, Math.max(4, byteLength), (usage & (BufferUsage.Vertex | BufferUsage.Index)) ? gl.STATIC_DRAW : gl.DYNAMIC_DRAW);
  }
  write(data: ArrayBufferView, offset = 0): void {
    const gl = this.gl;
    const target = this.usage & BufferUsage.Index ? gl.ELEMENT_ARRAY_BUFFER : gl.ARRAY_BUFFER;
    gl.bindBuffer(target, this.glBuffer);
    gl.bufferSubData(target, offset, data);
    if (this.usage & BufferUsage.Uniform) {
      this.data = new Uint8Array((data.buffer as ArrayBuffer).slice(data.byteOffset, data.byteOffset + data.byteLength));
    }
  }
  async read(): Promise<ArrayBuffer> {
    return this.data ? this.data.slice().buffer : new ArrayBuffer(Math.max(4, this.byteLength));
  }
  destroy(): void {
    this.gl.deleteBuffer(this.glBuffer);
  }
}

class GLTexture implements RHITexture {
  readonly kind = "texture" as const;
  glTexture: WebGLTexture;
  fbo: WebGLFramebuffer | null = null;
  isCanvas = false;
  depthCompareBound = false;
  constructor(
    public gl: WebGL2RenderingContext,
    public width: number,
    public height: number,
    public depthOrArrayLayers: number,
    public format: RHIFormat,
    public usage: number,
    public mipLevelCount: number,
    public sampleCount: number,
    public label: string,
  ) {
    this.glTexture = gl.createTexture()!;
    const fmt = GL_FORMAT[format];
    gl.bindTexture(gl.TEXTURE_2D, this.glTexture);
    const isByte = fmt.type === 0x1401;
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      fmt.internal,
      width,
      height,
      0,
      fmt.gl,
      fmt.type,
      isByte && !(usage & TextureUsage.RenderAttachment) ? new Uint8Array(width * height * 4) : null,
    );
    if (isFormatDepth(format)) {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipLevelCount > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  }
  write(data: ArrayBufferView, mipLevel = 0): void {
    const gl = this.gl;
    const fmt = GL_FORMAT[this.format];
    gl.bindTexture(gl.TEXTURE_2D, this.glTexture);
    gl.texImage2D(gl.TEXTURE_2D, mipLevel, fmt.internal, this.width, this.height, 0, fmt.gl, fmt.type, data);
    this.mipLevelCount = Math.max(1, this.mipLevelCount);
  }
  generateMipmaps(): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.glTexture);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  ensureFbo(): WebGLFramebuffer {
    if (!this.fbo) {
      const gl = this.gl;
      this.fbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      if (isFormatDepth(this.format)) {
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.glTexture, 0);
      } else {
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.glTexture, 0);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    return this.fbo;
  }
  destroy(): void {
    if (this.fbo) this.gl.deleteFramebuffer(this.fbo);
    this.gl.deleteTexture(this.glTexture);
  }
}

class GLSampler implements RHISampler {
  readonly kind = "sampler" as const;
  glSampler: WebGLSampler;
  constructor(public gl: WebGL2RenderingContext, desc: Parameters<RHIDevice["createSampler"]>[0]) {
    this.glSampler = gl.createSampler()!;
    gl.samplerParameteri(this.glSampler, gl.TEXTURE_MAG_FILTER, desc.magFilter === "nearest" ? gl.NEAREST : gl.LINEAR);
    gl.samplerParameteri(this.glSampler, gl.TEXTURE_MIN_FILTER, desc.minFilter === "nearest" ? gl.NEAREST : gl.LINEAR);
    const wrap = desc.addressModeU === "clamp-to-edge" ? gl.CLAMP_TO_EDGE : gl.REPEAT;
    gl.samplerParameteri(this.glSampler, gl.TEXTURE_WRAP_S, wrap);
    gl.samplerParameteri(this.glSampler, gl.TEXTURE_WRAP_T, desc.addressModeV === "clamp-to-edge" ? gl.CLAMP_TO_EDGE : gl.REPEAT);
    if (desc.compare) {
      gl.samplerParameteri(this.glSampler, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
      gl.samplerParameteri(this.glSampler, gl.TEXTURE_COMPARE_FUNC, GL_COMPARE[desc.compare]);
    }
  }
  destroy(): void {
    this.gl.deleteSampler(this.glSampler);
  }
}

class GLShaderModule implements RHIShaderModule {
  readonly kind = "shader" as const;
  compiled: { program: WebGLProgram } | null = null;
  constructor(
    public gl: WebGL2RenderingContext,
    public label: string,
    public code: string,
  ) {}
  destroy(): void {
    if (this.compiled) {
      this.gl.deleteProgram(this.compiled.program);
    }
  }
}

class GLBindGroup implements RHIBindGroup {
  readonly kind = "bindgroup" as const;
  constructor(
    public layout: BindGroupLayoutDesc,
    public entries: Array<{ binding: number; resource: BindingResource }>,
  ) {}
  destroy(): void {
    void this;
  }
}

class GLRenderPipeline implements RHIRenderPipeline {
  readonly kind = "render-pipeline" as const;
  readonly label: string;
  program: WebGLProgram;
  uniformBlocks = new Map<string, number>();
  samplers = new Map<string, WebGLUniformLocation>();
  vao: WebGLVertexArrayObject;
  constructor(
    public gl: WebGL2RenderingContext,
    public desc: RenderPipelineDesc,
    program: WebGLProgram,
  ) {
    this.label = desc.label;
    this.program = program;
    const gl2 = gl;
    this.vao = gl2.createVertexArray()!;
    gl2.bindVertexArray(this.vao);
    for (const layout of desc.vertexBuffers) {
      for (const attr of layout.attributes) {
        gl2.enableVertexAttribArray(attr.shaderLocation);
      }
    }
    gl2.bindVertexArray(null);
    const blockCount = gl.getProgramParameter(program, gl.ACTIVE_UNIFORM_BLOCKS) as number;
    for (let i = 0; i < blockCount; i++) {
      const name = gl.getActiveUniformBlockName(program, i)!;
      this.uniformBlocks.set(name, i);
    }
    const uniformCount = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < uniformCount; i++) {
      const info = gl.getActiveUniform(program, i);
      if (!info) continue;
      const loc = gl.getUniformLocation(program, info.name);
      if (loc && (info.type === gl.SAMPLER_2D || info.type === gl.SAMPLER_CUBE || info.type === gl.SAMPLER_2D_SHADOW)) {
        this.samplers.set(info.name.replace(/\[0\]$/, ""), loc);
      }
    }
  }
  destroy(): void {
    this.gl.deleteVertexArray(this.vao);
    this.gl.deleteProgram(this.program);
  }
}

interface GLPassState {
  colorTargets: GLTexture[];
  clearColor: [number, number, number, number];
  depthTarget: GLTexture | null;
  clearDepth: number;
  boundPipelines: boolean;
}

export class WebGL2RHIDevice implements RHIDevice {
  readonly backend = "webgl2" as const;
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  info!: RHIContextInfo;
  swapchain!: RHISwapchainInfo;
  onDeviceLost = {
    add: (fn: (reason: string) => void) => {
      this.lostHandlers.add(fn);
      return () => this.lostHandlers.delete(fn);
    },
  };
  private lostHandlers = new Set<(reason: string) => void>();
  private gl: WebGL2RenderingContext;
  private currentPass: GLPassState | null = null;
  private currentPipeline: GLRenderPipeline | null = null;
  private bindGroups = new Map<number, GLBindGroup>();
  private textureUnits = 0;
  private viewport: [number, number, number, number] = [0, 0, 1, 1];
  private maxTextureUnits = 8;
  private canvasTarget: GLTexture | null = null;
  private lastIndexBuffer: GLBuffer | null = null;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    this.canvas = canvas;
    const gl = (canvas as HTMLCanvasElement).getContext("webgl2", {
      antialias: false,
      alpha: false,
      powerPreference: "high-performance",
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new RHIError("canvas.getContext('webgl2') returned null");
    this.gl = gl;
    canvas.addEventListener?.("webglcontextlost", ((e: Event) => {
      e.preventDefault();
      for (const fn of this.lostHandlers) fn("context-lost");
    }) as EventListener);
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = dbg ? (gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) as string) : "WebGL2";
    this.info = {
      backend: "webgl2",
      deviceDescription: renderer,
      maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
      maxStorageBuffersPerStage: 0,
      maxColorAttachments: 1,
      supportsCompute: false,
      supportsTimestamp: false,
      supportsFloatBlend: !!gl.getExtension("EXT_float_blend"),
    };
    gl.getExtension("EXT_color_buffer_float");
    gl.getExtension("EXT_color_buffer_half_float");
    this.swapchain = { format: "rgba8unorm", width: 1, height: 1 };
    this.maxTextureUnits = gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS) as number;
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
  }

  swapchainTexture(): RHITexture {
    if (!this.canvasTarget) {
      const t = new GLTexture(this.gl, this.swapchain.width, this.swapchain.height, 1, "rgba8unorm", TextureUsage.RenderAttachment, 1, 1, "canvas");
      t.isCanvas = true;
      this.canvasTarget = t;
    }
    this.canvasTarget.width = this.swapchain.width;
    this.canvasTarget.height = this.swapchain.height;
    return this.canvasTarget;
  }

  resize(width: number, height: number): void {
    this.swapchain.width = Math.max(1, width);
    this.swapchain.height = Math.max(1, height);
    this.canvas.width = this.swapchain.width;
    this.canvas.height = this.swapchain.height;
  }

  createBuffer(desc: { label: string; size: number; usage: number; mappedData?: ArrayBufferView }): RHIBuffer {
    const buf = new GLBuffer(this.gl, desc.size, desc.usage, desc.label);
    if (desc.mappedData) buf.write(desc.mappedData);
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
    if (desc.depthOrArrayLayers && desc.depthOrArrayLayers > 1) {
      throw new RHIError("WebGL2 RHI backend does not support texture arrays; cube maps must use dedicated paths");
    }
    return new GLTexture(
      this.gl,
      desc.width,
      desc.height,
      1,
      desc.format,
      desc.usage,
      desc.mipLevelCount ?? 1,
      1,
      desc.label,
    );
  }

  createSampler(desc: Parameters<RHIDevice["createSampler"]>[0]): RHISampler {
    return new GLSampler(this.gl, desc);
  }

  createShaderModule(label: string, code: string): RHIShaderModule {
    return new GLShaderModule(this.gl, label, code);
  }

  private compileProgram(vertexSrc: string, fragmentSrc: string): WebGLProgram {
    const gl = this.gl;
    const header = "#version 300 es\nprecision highp float;\nprecision highp int;\n";
    const compile = (type: number, src: string): WebGLShader => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, header + src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(shader);
        throw new RHIError(`WebGL2 shader compile error: ${log}\n${src.slice(0, 400)}`);
      }
      return shader;
    };
    const v = compile(gl.VERTEX_SHADER, vertexSrc);
    const f = compile(gl.FRAGMENT_SHADER, fragmentSrc);
    const program = gl.createProgram()!;
    gl.attachShader(program, v);
    gl.attachShader(program, f);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program);
      throw new RHIError(`WebGL2 program link error: ${log}`);
    }
    return program;
  }

  private splitShaderSource(code: string): { vertex: string; fragment: string } {
    const vStart = code.indexOf("// @vertex");
    const fStart = code.indexOf("// @fragment");
    if (vStart >= 0 && fStart >= 0) {
      return {
        vertex: code.slice(vStart + 10, fStart).trim(),
        fragment: code.slice(fStart + 12).trim(),
      };
    }
    if (code.includes("#ifdef VERT")) {
      return {
        vertex: "#define VERT 1\n" + code,
        fragment: code,
      };
    }
    return {
      vertex: code,
      fragment: "precision highp float;\nlayout(location = 0) out vec4 o_color;\nvoid main() { o_color = vec4(1.0); }\n",
    };
  }

  createRenderPipeline(desc: RenderPipelineDesc): RHIRenderPipeline {
    const module = desc.vertex.module as GLShaderModule;
    if (!module.compiled) {
      const { vertex, fragment } = this.splitShaderSource(module.code);
      module.compiled = { program: this.compileProgram(vertex, fragment) };
    }
    return new GLRenderPipeline(this.gl, desc, module.compiled.program);
  }

  beginComputePass(_label?: string): RHIComputePassEncoder | null {
    return null;
  }

  createComputePipeline(_desc: Parameters<RHIDevice["createComputePipeline"]>[0]): RHIComputePipeline {
    throw new RHIError("WebGL2 does not support compute pipelines; use CPU fallback paths");
  }

  createBindGroup(layout: BindGroupLayoutDesc, entries: Array<{ binding: number; resource: BindingResource }>): RHIBindGroup {
    return new GLBindGroup(layout, entries);
  }

  beginFrame(): void {
    void this;
  }

  beginRenderPass(desc: RenderPassDesc): RHIRenderPassEncoder {
    const gl = this.gl;
    const colorTargets = desc.colorAttachments.map((c) => c.view as GLTexture);
    const depthTarget = desc.depthStencilAttachment ? (desc.depthStencilAttachment.view as GLTexture) : null;

    if (colorTargets.length === 1 && colorTargets[0].isCanvas) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    } else {
      const first = colorTargets[0];
      gl.bindFramebuffer(gl.FRAMEBUFFER, first.ensureFbo());
    }

    this.currentPass = {
      colorTargets,
      clearColor: desc.clearColor ?? [0, 0, 0, 1],
      depthTarget,
      clearDepth: desc.depthStencilAttachment?.depthClearValue ?? 1,
      boundPipelines: false,
    };
    const vp = desc.viewport ?? [0, 0, this.swapchain.width, this.swapchain.height];
    this.viewport = vp as [number, number, number, number];
    gl.viewport(vp[0], vp[1], vp[2], vp[3]);
    if (desc.colorAttachments[0]?.loadOp === "clear") {
      const c = desc.clearColor ?? [0, 0, 0, 1];
      gl.clearColor(c[0], c[1], c[2], c[3]);
      let mask = gl.COLOR_BUFFER_BIT;
      if (depthTarget && desc.depthStencilAttachment?.loadOp === "clear") {
        gl.clearDepth(desc.depthStencilAttachment.depthClearValue ?? 1);
        mask |= gl.DEPTH_BUFFER_BIT;
      }
      gl.clear(mask);
    }
    this.bindGroups.clear();
    return {
      setPipeline: (p: RHIRenderPipeline) => {
        const pl = p as GLRenderPipeline;
        this.currentPipeline = pl;
        gl.useProgram(pl.program);
        gl.bindVertexArray(pl.vao);
        const prim = pl.desc.primitive;
        if (prim.cullMode === "none") gl.disable(gl.CULL_FACE);
        else {
          gl.enable(gl.CULL_FACE);
          gl.cullFace(prim.cullMode === "front" ? gl.FRONT : gl.BACK);
        }
        const ds = pl.desc.depthStencil;
        if (ds) {
          gl.enable(gl.DEPTH_TEST);
          gl.depthMask(ds.depthWriteEnabled);
        } else {
          gl.disable(gl.DEPTH_TEST);
        }
        const target = pl.desc.fragment?.targets[0];
        if (target?.blend) {
          gl.enable(gl.BLEND);
          gl.blendFuncSeparate(
            GL_BLEND_FACTOR[target.blend.color.srcFactor],
            GL_BLEND_FACTOR[target.blend.color.dstFactor],
            GL_BLEND_FACTOR[target.blend.alpha.srcFactor],
            GL_BLEND_FACTOR[target.blend.alpha.dstFactor],
          );
        } else {
          gl.disable(gl.BLEND);
        }
      },
      setBindGroup: (index: number, group: RHIBindGroup) => {
        this.bindGroups.set(index, group as GLBindGroup);
      },
      setVertexBuffer: (slot: number, buffer: RHIBuffer) => {
        const pl = this.currentPipeline;
        if (!pl) return;
        const layout = pl.desc.vertexBuffers[slot];
        const b = buffer as GLBuffer;
        gl.bindBuffer(gl.ARRAY_BUFFER, b.glBuffer);
        for (const attr of layout.attributes) {
          const f = GL_VERTEX_FORMAT[attr.format];
          gl.vertexAttribPointer(attr.shaderLocation, f.size, f.type, f.normalized, layout.arrayStride, attr.offset);
          gl.enableVertexAttribArray(attr.shaderLocation);
        }
      },
      setIndexBuffer: (buffer: RHIBuffer, indexFormat: "uint16" | "uint32") => {
        const b = buffer as GLBuffer;
        b.glIndexType = indexFormat === "uint16" ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
        this.lastIndexBuffer = b;
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.glBuffer);
      },
      draw: (vertexCount: number, instanceCount = 1, firstVertex = 0) => {
        this.flushBindGroups();
        if (instanceCount > 1) {
          gl.drawArraysInstanced(gl.TRIANGLES, firstVertex, vertexCount, instanceCount);
        } else {
          gl.drawArrays(gl.TRIANGLES, firstVertex, vertexCount);
        }
      },
      drawIndexed: (indexCount: number, instanceCount = 1) => {
        this.flushBindGroups();
        const type = this.lastIndexBuffer?.glIndexType || gl.UNSIGNED_SHORT;
        if (instanceCount > 1) {
          gl.drawElementsInstanced(gl.TRIANGLES, indexCount, type, 0, instanceCount);
        } else {
          gl.drawElements(gl.TRIANGLES, indexCount, type, 0);
        }
      },
      setViewport: (x: number, y: number, width: number, height: number) => {
        this.viewport = [x, y, width, height];
        gl.viewport(x, y, width, height);
      },
      setScissorRect: (x: number, y: number, width: number, height: number) => {
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(x, y, width, height);
      },
      end: () => {
        this.flushBindGroups();
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.disable(gl.SCISSOR_TEST);
        this.currentPass = null;
        this.currentPipeline = null;
        this.bindGroups.clear();
      },
    };
  }

  private flushBindGroups(): void {
    const gl = this.gl;
    const pl = this.currentPipeline;
    if (!pl) return;
    let unit = 0;
    for (const [groupIdx, group] of [...this.bindGroups.entries()].sort((a, b) => a[0] - b[0])) {
      for (const entry of group.entries) {
        const r = entry.resource;
        if ("buffer" in r) {
          const name = group.layout.entries.find((e) => e.binding === entry.binding)?.name;
          if (!name) continue;
          const blockIndex = pl.uniformBlocks.get(name);
          if (blockIndex !== undefined) {
            gl.uniformBlockBinding(pl.program, blockIndex, entry.binding);
            gl.bindBufferBase(gl.UNIFORM_BUFFER, entry.binding, (r.buffer as GLBuffer).glBuffer);
          }
        } else if ("texture" in r) {
          const name = group.layout.entries.find((e) => e.binding === entry.binding)?.name;
          if (!name) continue;
          const loc = pl.samplers.get(name);
          if (loc && unit < this.maxTextureUnits) {
            const t = r.texture as GLTexture;
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, t.glTexture);
            gl.uniform1i(loc, unit);
            unit++;
          }
        }
      }
    }
    this.bindGroups.clear();
  }

  copyTextureToTexture(src: RHITexture, dst: RHITexture): void {
    const gl = this.gl;
    const s = src as GLTexture;
    const d = dst as GLTexture;
    const sFbo = s.ensureFbo();
    const dFbo = d.ensureFbo();
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, sFbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dFbo);
    gl.blitFramebuffer(0, 0, s.width, s.height, 0, 0, d.width, d.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
  }

  async readTexture(texture: RHITexture): Promise<Uint8Array> {
    const gl = this.gl;
    const t = texture as GLTexture;
    const fmt = GL_FORMAT[t.format];
    const out = new Uint8Array(t.width * t.height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.ensureFbo());
    gl.readPixels(0, 0, t.width, t.height, gl.RGBA, gl.UNSIGNED_BYTE, out);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    void fmt;
    return out;
  }

  async endFrame(): Promise<void> {
    void this;
  }

  getCanvas(): HTMLCanvasElement | OffscreenCanvas {
    return (this.gl.canvas as HTMLCanvasElement) as HTMLCanvasElement | OffscreenCanvas;
  }

  destroy(): void {
    const lose = this.gl.getExtension("WEBGL_lose_context");
    lose?.loseContext();
  }
}

export function createWebGL2Device(canvas: HTMLCanvasElement | OffscreenCanvas): RHIDevice | null {
  try {
    return new WebGL2RHIDevice(canvas);
  } catch (err) {
    console.warn("[RHI] WebGL2 init failed:", err);
    return null;
  }
}
