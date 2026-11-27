import { Logger } from "../core/log.ts";
import { FORMAT_BYTES, type RHIDevice, type RHITexture, type RHIFormat, TextureUsage } from "../rhi/types.ts";

const log = new Logger("FrameGraph");

export interface FGResource {
  name: string;
  format: RHIFormat;
  width: number;
  height: number;
  usage: TextureUsage;
  handle: RHITexture | null;
  producer: string | null;
  lastConsumer: string | null;
  alive: boolean;
}

export interface FGPass {
  name: string;
  reads: string[];
  writes: string[];
  execute: () => void;
}

export class FrameGraph {
  private resources = new Map<string, FGResource>();
  private passes: FGPass[] = [];
  private executedOrder: string[] = [];
  private device: RHIDevice | null = null;

  attach(device: RHIDevice): void {
    this.device = device;
  }

  createTexture(
    name: string,
    format: RHIFormat,
    width: number,
    height: number,
    usage: TextureUsage = TextureUsage.Sampled | TextureUsage.RenderAttachment,
  ): string {
    const key = `${name}@${format}@${width}x${height}`;
    const existing = this.resources.get(key);
    if (existing) return key;
    this.resources.set(key, {
      name: key,
      format,
      width,
      height,
      usage,
      handle: null,
      producer: null,
      lastConsumer: null,
      alive: true,
    });
    return key;
  }

  addPass(name: string, reads: string[], writes: string[], execute: () => void): void {
    this.passes.push({ name, reads, writes, execute });
    for (const r of reads) {
      const res = this.resources.get(r);
      if (res) res.lastConsumer = name;
    }
    for (const w of writes) {
      const res = this.resources.get(w);
      if (res) {
        if (res.producer && res.producer !== name) {
          log.warn(`Resource '${w}' written by '${res.producer}' and now '${name}'`);
        }
        res.producer = name;
      }
    }
  }

  private compile(): FGPass[] {
    const order: FGPass[] = [];
    const remaining = [...this.passes];
    const done = new Set<string>();
    let guard = 0;
    while (remaining.length > 0 && guard++ < 1000) {
      let progressed = false;
      for (let i = 0; i < remaining.length; i++) {
        const pass = remaining[i];
        const ready = pass.reads.every((r) => {
          const res = this.resources.get(r);
          return !res || !res.producer || done.has(res.producer) || res.producer === pass.name;
        });
        if (ready) {
          order.push(pass);
          done.add(pass.name);
          remaining.splice(i, 1);
          progressed = true;
          break;
        }
      }
      if (!progressed) {
        log.warn("Frame graph has a dependency cycle; executing remaining passes in declaration order");
        order.push(...remaining);
        break;
      }
    }
    return order;
  }

  private acquire(res: FGResource): void {
    if (res.handle) return;
    if (!this.device) return;
    res.handle = this.device.createTexture({
      label: res.name,
      width: res.width,
      height: res.height,
      format: res.format,
      usage: res.usage | TextureUsage.CopySrc,
    });
  }

  private canAlias(a: FGResource, b: FGResource): boolean {
    if (!a.lastConsumer || !b.producer) return false;
    const order = this.executedOrder;
    const ai = order.indexOf(a.lastConsumer);
    const bi = order.indexOf(b.producer);
    return ai >= 0 && bi > ai;
  }

  execute(): void {
    const order = this.compile();
    this.executedOrder = order.map((p) => p.name);
    for (const res of this.resources.values()) res.alive = false;

    const lifetime: Array<{ res: FGResource; first: number; last: number }> = [];
    for (const res of this.resources.values()) {
      if (!res.producer && !res.lastConsumer) continue;
      const first = res.producer ? this.executedOrder.indexOf(res.producer) : 0;
      const last = res.lastConsumer ? this.executedOrder.indexOf(res.lastConsumer) : 0;
      lifetime.push({ res, first, last });
    }

    for (const pass of order) {
      for (const name of [...pass.reads, ...pass.writes]) {
        const res = this.resources.get(name);
        if (res && !res.handle) this.acquire(res);
      }
      pass.execute();
    }

    for (const res of this.resources.values()) {
      const used = lifetime.find((l) => l.res === res);
      const referenced = pass_uses(order, res.name);
      if (!referenced && res.handle) {
        res.handle.destroy();
        res.handle = null;
      }
      void used;
    }
  }

  get(name: string): RHITexture | null {
    return this.resources.get(name)?.handle ?? null;
  }

  releaseTransient(): void {
    for (const res of this.resources.values()) {
      if (res.handle) {
        res.handle.destroy();
        res.handle = null;
      }
    }
  }

  begin(): void {
    this.passes = [];
    this.releaseTransient();
  }

  stats(): { passes: number; textures: number; vramEstimate: number } {
    let vram = 0;
    for (const res of this.resources.values()) {
      if (res.handle) vram += res.width * res.height * FORMAT_BYTES[res.format];
    }
    return { passes: this.passes.length, textures: this.resources.size, vramEstimate: vram };
  }
}

function pass_uses(passes: FGPass[], name: string): boolean {
  return passes.some((p) => p.reads.includes(name) || p.writes.includes(name));
}
