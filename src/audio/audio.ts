import { Logger } from "../core/log.ts";
import { M4, V3 } from "../core/math.ts";
import { World, type Entity } from "../scene/ecs.ts";
import { AudioSource } from "../scene/components.ts";
import { Transform } from "../scene/transform.ts";

const log = new Logger("Audio");

export interface AudioBusDescriptor {
  name: string;
  volume: number;
  reverbSend: number;
}

export class AudioBus {
  readonly input: GainNode;
  readonly output: GainNode;
  private sendGain: GainNode;

  constructor(ctx: AudioContext, reverbInput: AudioNode, descriptor: AudioBusDescriptor) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.sendGain = ctx.createGain();
    this.sendGain.gain.value = descriptor.reverbSend;
    this.output.gain.value = descriptor.volume;
    this.input.connect(this.output);
    this.input.connect(this.sendGain);
    this.sendGain.connect(reverbInput);
  }

  setVolume(v: number): void {
    this.output.gain.setTargetAtTime(Math.max(0, v), this.output.context.currentTime, 0.05);
  }
}

export interface SoundHandle {
  stop(): void;
  setLoop(loop: boolean): void;
  readonly playing: boolean;
}

interface LoadedBuffer {
  buffer: AudioBuffer;
}

export class AudioEngine {
  ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private reverbInput: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private reverbWet: GainNode | null = null;
  private buses = new Map<string, AudioBus>();
  private buffers = new Map<string, AudioBuffer>();
  private activeSources = new Set<AudioBufferSourceNode>();
  private musicCurrent: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
  private streamCache = new Map<string, Promise<LoadedBuffer>>();
  ready = false;

  async init(impulseResponse?: ArrayBuffer): Promise<void> {
    if (this.ready) return;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) {
      log.warn("Web Audio API unavailable");
      return;
    }
    this.ctx = new Ctor({ latencyHint: "interactive" });
    this.master = this.ctx.createGain();
    this.master.gain.value = 1;
    this.master.connect(this.ctx.destination);

    this.reverbInput = this.ctx.createGain();
    this.convolver = this.ctx.createConvolver();
    this.convolver.buffer = impulseResponse ? this.decodeImpulse(impulseResponse) : this.defaultImpulse(2.2);
    this.reverbWet = this.ctx.createGain();
    this.reverbWet.gain.value = 0.7;
    this.reverbInput.connect(this.convolver);
    this.convolver.connect(this.reverbWet);
    this.reverbWet.connect(this.master);

    this.createBus("sfx", 1, 0.2);
    this.createBus("music", 0.8, 0.35);
    this.createBus("voice", 1, 0.1);

    if (this.ctx.listener.forwardX === undefined) {
      log.warn("legacy AudioListener (positionX API missing), using fallback setters");
    }
    this.ready = true;
    log.info("AudioEngine initialized (HRTF panning, 3 buses + convolution reverb)");
  }

  resume(): Promise<void> {
    return this.ctx ? this.ctx.resume() : Promise.resolve();
  }

  private decodeImpulse(data: ArrayBuffer): AudioBuffer | null {
    const ctx = this.ctx;
    if (!ctx) return null;
    try {
      const view = new DataView(data);
      if (view.getUint32(0, true) !== 0x46464952) return null;
      const channels = view.getUint16(22, true);
      const sampleRate = view.getUint32(24, true);
      const frames = (data.byteLength - 44) / (2 * channels);
      const buffer = ctx.createBuffer(channels, frames, sampleRate);
      const pcm = new DataView(data, 44);
      for (let c = 0; c < channels; c++) {
        const channelData = buffer.getChannelData(c);
        for (let i = 0; i < frames; i++) {
          channelData[i] = pcm.getInt16((i * channels + c) * 2, true) / 32768;
        }
      }
      return buffer;
    } catch {
      return null;
    }
  }

  private defaultImpulse(duration: number): AudioBuffer {
    const ctx = this.ctx!;
    const sampleRate = ctx.sampleRate;
    const frames = Math.floor(sampleRate * duration);
    const buffer = ctx.createBuffer(2, frames, sampleRate);
    for (let c = 0; c < 2; c++) {
      const data = buffer.getChannelData(c);
      for (let i = 0; i < frames; i++) {
        const t = i / frames;
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 3) * (1 - t * 0.2);
      }
    }
    return buffer;
  }

  createBus(name: string, volume: number, reverbSend: number): AudioBus {
    if (!this.ctx || !this.reverbInput) throw new Error("AudioEngine not initialized");
    const bus = new AudioBus(this.ctx, this.reverbInput, { name, volume, reverbSend });
    bus.output.connect(this.master!);
    this.buses.set(name, bus);
    return bus;
  }

  bus(name: string): AudioBus | null {
    return this.buses.get(name) ?? null;
  }

  async loadSound(key: string, data: ArrayBuffer): Promise<AudioBuffer> {
    if (!this.ctx) throw new Error("AudioEngine not initialized");
    const cached = this.buffers.get(key);
    if (cached) return cached;
    const decoded = await this.ctx.decodeAudioData(data);
    this.buffers.set(key, decoded);
    return decoded;
  }

  async streamSound(key: string, fetcher: () => Promise<ArrayBuffer>): Promise<AudioBuffer> {
    let entry = this.streamCache.get(key);
    if (!entry) {
      entry = fetcher().then((data) => this.loadSound(key, data)).then((buffer) => ({ buffer }));
      this.streamCache.set(key, entry);
    }
    return (await entry).buffer;
  }

  play(key: string, busName = "sfx", volume = 1, loop = false, rate = 1): SoundHandle | null {
    const engine = this;
    if (!this.ctx) return null;
    const buffer = this.buffers.get(key);
    const bus = this.buses.get(busName) ?? this.master;
    if (!buffer || !bus) return null;

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    source.playbackRate.value = rate;
    const gain = this.ctx.createGain();
    gain.gain.value = volume;
    source.connect(gain);
    gain.connect(bus instanceof AudioBus ? bus.input : bus);
    source.start();
    this.activeSources.add(source);
    source.onended = () => this.activeSources.delete(source);
    return {
      stop: () => {
        try {
          source.stop();
        } catch {
          /* already stopped */
        }
      },
      setLoop: (l: boolean) => {
        source.loop = l;
      },
      get playing() {
        return engine.activeSources.has(source);
      },
    };
  }

  play3D(key: string, position: [number, number, number], busName = "sfx", volume = 1, loop = false, refDistance = 4, maxDistance = 80): SoundHandle | null {
    const engine = this;
    if (!this.ctx) return null;
    const buffer = this.buffers.get(key);
    const bus = this.buses.get(busName) ?? this.master;
    if (!buffer || !bus) return null;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    const panner = this.ctx.createPanner();
    panner.panningModel = "HRTF";
    panner.distanceModel = "inverse";
    panner.refDistance = refDistance;
    panner.maxDistance = maxDistance;
    panner.rolloffFactor = 1.2;
    panner.positionX.value = position[0];
    panner.positionY.value = position[1];
    panner.positionZ.value = position[2];
    const gain = this.ctx.createGain();
    gain.gain.value = volume;
    source.connect(gain);
    gain.connect(panner);
    panner.connect(bus instanceof AudioBus ? bus.input : bus);
    source.start();
    this.activeSources.add(source);
    source.onended = () => this.activeSources.delete(source);
    return {
      stop: () => {
        try {
          source.stop();
        } catch {
          /* already stopped */
        }
      },
      setLoop: (l: boolean) => {
        source.loop = l;
      },
      get playing() {
        return engine.activeSources.has(source);
      },
    };
  }

  async playMusic(key: string, crossfade = 1.5, loop = true): Promise<void> {
    if (!this.ctx) return;
    const buffer = this.buffers.get(key);
    const bus = this.buses.get("music");
    if (!buffer || !bus) return;
    const now = this.ctx.currentTime;
    if (this.musicCurrent) {
      const prev = this.musicCurrent;
      prev.gain.gain.setTargetAtTime(0, now, crossfade / 3);
      setTimeout(() => {
        try {
          prev.source.stop();
        } catch {
          /* already stopped */
        }
      }, crossfade * 1000 + 100);
      this.musicCurrent = null;
    }
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    source.connect(gain);
    gain.connect(bus.input);
    source.start();
    gain.gain.setTargetAtTime(1, now, crossfade / 3);
    this.musicCurrent = { source, gain };
  }

  setMasterVolume(v: number): void {
    this.master?.gain.setTargetAtTime(Math.max(0, v), this.ctx?.currentTime ?? 0, 0.05);
  }

  setReverbWet(wet: number): void {
    this.reverbWet?.gain.setTargetAtTime(Math.max(0, wet), this.ctx?.currentTime ?? 0, 0.1);
  }

  updateListener(world: World, listenerEntity: Entity): void {
    if (!this.ctx) return;
    const transform = world.get(listenerEntity, Transform);
    if (!transform) return;
    const listener = this.ctx.listener;
    const pos = transform.worldMatrix.subarray(12, 15);
    const invView = M4.invert(M4.create(), transform.worldMatrix);
    const fwd = V3.transformDirection(V3.create(), invView, [0, 0, -1]);
    const up = V3.transformDirection(V3.create(), invView, [0, 1, 0]);
    if (listener.positionX) {
      const now = this.ctx.currentTime;
      listener.positionX.setTargetAtTime(pos[0], now, 0.02);
      listener.positionY.setTargetAtTime(pos[1], now, 0.02);
      listener.positionZ.setTargetAtTime(pos[2], now, 0.02);
      listener.forwardX.setTargetAtTime(fwd[0], now, 0.02);
      listener.forwardY.setTargetAtTime(fwd[1], now, 0.02);
      listener.forwardZ.setTargetAtTime(fwd[2], now, 0.02);
      listener.upX.setTargetAtTime(up[0], now, 0.02);
      listener.upY.setTargetAtTime(up[1], now, 0.02);
      listener.upZ.setTargetAtTime(up[2], now, 0.02);
    } else {
      (listener as unknown as { setPosition(x: number, y: number, z: number): void }).setPosition(pos[0], pos[1], pos[2]);
      (listener as unknown as { setOrientation(x: number, y: number, z: number, ux: number, uy: number, uz: number): void }).setOrientation(fwd[0], fwd[1], fwd[2], up[0], up[1], up[2]);
    }
  }

  updateSources(world: World): void {
    if (!this.ctx) return;
    const query = world.query(Transform, AudioSource);
    for (const [e, row] of world.iterate(query)) {
      const src = world.getComponent(e, AudioSource, row);
      const transform = world.getComponent(e, Transform, row);
      if (!src.autoPlay || !transform) continue;
      const node = this.activeNodes.get(e);
      const px = transform.worldMatrix[12];
      const py = transform.worldMatrix[13];
      const pz = transform.worldMatrix[14];
      if (node) {
        node.positionX.setTargetAtTime(px, this.ctx.currentTime, 0.05);
        node.positionY.setTargetAtTime(py, this.ctx.currentTime, 0.05);
        node.positionZ.setTargetAtTime(pz, this.ctx.currentTime, 0.05);
      } else if (this.buffers.has(src.clip)) {
        const bus = this.buses.get("sfx") ?? this.master;
        if (!bus) continue;
        const source = this.ctx.createBufferSource();
        source.buffer = this.buffers.get(src.clip)!;
        source.loop = src.loop;
        const panner = this.ctx.createPanner();
        panner.panningModel = "HRTF";
        panner.refDistance = 4;
        panner.rolloffFactor = src.rolloff;
        panner.positionX.value = px;
        panner.positionY.value = py;
        panner.positionZ.value = pz;
        const gain = this.ctx.createGain();
        gain.gain.value = src.volume;
        source.connect(gain);
        gain.connect(panner);
        panner.connect(bus instanceof AudioBus ? bus.input : bus);
        source.start();
        this.activeSources.add(source);
        source.onended = () => this.activeSources.delete(source);
        this.activeNodes.set(e, panner);
      }
    }
  }

  private activeNodes = new Map<Entity, PannerNode>();

  stopAll(): void {
    for (const source of this.activeSources) {
      try {
        source.stop();
      } catch {
        /* already stopped */
      }
    }
    this.activeSources.clear();
  }
}
