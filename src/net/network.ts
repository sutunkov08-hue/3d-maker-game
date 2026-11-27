import { Logger } from "../core/log.ts";
import { V3 } from "../core/math.ts";

const log = new Logger("Net");

export interface NetworkEntityState {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  anim: string;
}

export interface Snapshot {
  serverTick: number;
  ackTick: number;
  entities: NetworkEntityState[];
}

export interface InputCommand {
  clientTick: number;
  moveX: number;
  moveZ: number;
  jump: boolean;
  yaw: number;
}

export const DEFAULT_SEND_RATE = 20;
export const SNAPSHOT_HISTORY = 64;
export const INTERP_DELAY_MS = 100;

export interface NetworkedEntity {
  id: number;
  buffer: Array<{ tick: number; x: number; y: number; z: number; yaw: number }>;
  anim: string;
}

export type NetRole = "client" | "server-relay";

export class NetworkClient {
  private socket: WebSocket | null = null;
  private snapshotBuffer: Array<{ receivedAt: number; snapshot: Snapshot }> = [];
  private entities = new Map<number, NetworkedEntity>();
  private pendingCommands: InputCommand[] = [];
  private lastServerState = new Map<number, { x: number; y: number; z: number; yaw: number }>();
  private lastAckedTick = -1;
  private nextEntityId = 1;
  private localPredictedPos = new Map<number, Float32Array>();
  private sendTimer = 0;
  private clientTick = 0;
  url = "";
  connected = false;
  localPlayerId = -1;
  onSnapshot = (snapshot: Snapshot) => {};
  onDisconnect = () => {};

  connect(url: string): Promise<void> {
    this.url = url;
    return new Promise((resolve, reject) => {
      try {
        this.socket = new WebSocket(url);
      } catch (err: unknown) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      this.socket.binaryType = "arraybuffer";
      this.socket.onopen = () => {
        this.connected = true;
        log.info(`connected to ${url}`);
        resolve();
      };
      this.socket.onerror = () => {
        this.connected = false;
        reject(new Error(`WebSocket error: ${url}`));
      };
      this.socket.onclose = () => {
        this.connected = false;
        log.warn(`disconnected from ${url}`);
        this.onDisconnect();
      };
      this.socket.onmessage = (event) => this.onMessage(event.data);
    });
  }

  disconnect(): void {
    this.socket?.close();
    this.socket = null;
    this.connected = false;
  }

  private onMessage(data: unknown): void {
    if (data instanceof ArrayBuffer) {
      const view = new DataView(data);
      const type = view.getUint8(0);
      if (type === 1) {
        const snapshot = decodeSnapshot(data);
        this.onSnapshotReceived(snapshot);
      } else if (type === 2) {
        this.localPlayerId = view.getInt32(1, true);
        log.info(`assigned local player id ${this.localPlayerId}`);
      }
      return;
    }
    try {
      const message = JSON.parse(String(data)) as { type: string; id?: number };
      if (message.type === "welcome" && typeof message.id === "number") {
        this.localPlayerId = message.id;
      }
    } catch {
      log.warn("unparseable server message");
    }
  }

  private onSnapshotReceived(snapshot: Snapshot): void {
    this.lastAckedTick = snapshot.ackTick;
    this.snapshotBuffer.push({ receivedAt: performance.now(), snapshot });
    if (this.snapshotBuffer.length > SNAPSHOT_HISTORY) this.snapshotBuffer.shift();
    for (const state of snapshot.entities) {
      let entry = this.entities.get(state.id);
      if (!entry) {
        entry = { id: state.id, buffer: [], anim: state.anim };
        this.entities.set(state.id, entry);
        this.localPredictedPos.set(state.id, V3.create(state.x, state.y, state.z));
      }
      entry.buffer.push({ tick: snapshot.serverTick, x: state.x, y: state.y, z: state.z, yaw: state.yaw });
      if (entry.buffer.length > SNAPSHOT_HISTORY) entry.buffer.shift();
      if (state.id !== this.localPlayerId) {
        this.lastServerState.set(state.id, { x: state.x, y: state.y, z: state.z, yaw: state.yaw });
        entry.anim = state.anim;
      } else {
        this.reconcile(state);
      }
    }
    this.onSnapshot(snapshot);
  }

  private reconcile(serverState: NetworkEntityState): void {
    const predicted = this.localPredictedPos.get(serverState.id);
    if (!predicted) return;
    const error = Math.hypot(predicted[0] - serverState.x, predicted[1] - serverState.y, predicted[2] - serverState.z);
    if (error > 0.5) {
      predicted[0] = serverState.x;
      predicted[1] = serverState.y;
      predicted[2] = serverState.z;
      this.pendingCommands = [];
      log.debug(`hard reconcile, error ${error.toFixed(2)}`);
    } else {
      const remaining = this.pendingCommands.length;
      let x = serverState.x;
      let z = serverState.z;
      for (const command of this.pendingCommands) {
        x += command.moveX * (1 / DEFAULT_SEND_RATE);
        z += command.moveZ * (1 / DEFAULT_SEND_RATE);
      }
      if (remaining > 0) {
        predicted[0] += (x - predicted[0]) * 0.5;
        predicted[2] += (z - predicted[2]) * 0.5;
      }
    }
  }

  sendInput(command: Omit<InputCommand, "clientTick">): void {
    this.clientTick++;
    const full: InputCommand = { ...command, clientTick: this.clientTick };
    this.pendingCommands.push(full);
    if (this.pendingCommands.length > SNAPSHOT_HISTORY) this.pendingCommands.shift();
    const predicted = this.localPredictedPos.get(this.localPlayerId);
    if (predicted) {
      predicted[0] += full.moveX * (1 / DEFAULT_SEND_RATE);
      predicted[2] += full.moveZ * (1 / DEFAULT_SEND_RATE);
    }
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    const payload = new DataView(new ArrayBuffer(25));
    payload.setUint8(0, 3);
    payload.setUint32(1, full.clientTick, true);
    payload.setFloat32(5, full.moveX, true);
    payload.setFloat32(9, full.moveZ, true);
    payload.setUint8(13, full.jump ? 1 : 0);
    payload.setFloat32(14, full.yaw, true);
    payload.setFloat32(18, full.moveX * 60, true);
    payload.setFloat32(22, full.moveZ * 60, true);
    this.socket.send(payload.buffer);
  }

  sendSnapshot(snapshot: Snapshot): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    this.socket.send(encodeSnapshot(snapshot));
  }

  update(dt: number, sendRate = DEFAULT_SEND_RATE): void {
    void dt;
    void sendRate;
    this.sendTimer += dt;
  }

  interpolatedPositions(): Map<number, { x: number; y: number; z: number; yaw: number; anim: string }> {
    const result = new Map<number, { x: number; y: number; z: number; yaw: number; anim: string }>();
    const now = performance.now();
    const targetTime = now - INTERP_DELAY_MS;
    for (const [id, entry] of this.entities) {
      if (entry.buffer.length === 0) continue;
      if (id === this.localPlayerId) {
        const predicted = this.localPredictedPos.get(id);
        if (predicted) {
          result.set(id, { x: predicted[0], y: predicted[1], z: predicted[2], yaw: entry.buffer[entry.buffer.length - 1].yaw, anim: entry.anim });
        }
        continue;
      }
      if (entry.buffer.length === 1) {
        const s = entry.buffer[0];
        result.set(id, { x: s.x, y: s.y, z: s.z, yaw: s.yaw, anim: entry.anim });
        continue;
      }
      let newer = entry.buffer.length - 1;
      while (newer > 0 && entry.buffer[newer].tick > this.lastAckedTick) newer--;
      const older = Math.max(0, newer - 1);
      const a = entry.buffer[older];
      const b = entry.buffer[newer];
      const span = b.tick - a.tick;
      const t = span > 0 ? Math.min(Math.max((this.lastAckedTick - a.tick) / span, 0), 1) : 1;
      result.set(id, {
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        z: a.z + (b.z - a.z) * t,
        yaw: a.yaw + shortestAngle(a.yaw, b.yaw) * t,
        anim: entry.anim,
      });
    }
    void targetTime;
    return result;
  }

  extrapolated(entityId: number, aheadMs: number): { x: number; y: number; z: number } | null {
    const entry = this.entities.get(entityId);
    if (!entry || entry.buffer.length < 2) return null;
    const last = entry.buffer[entry.buffer.length - 1];
    const prev = entry.buffer[entry.buffer.length - 2];
    const dtTick = (last.tick - prev.tick) / DEFAULT_SEND_RATE;
    const t = aheadMs / 1000 / Math.max(dtTick, 1 / DEFAULT_SEND_RATE);
    return {
      x: last.x + (last.x - prev.x) * Math.min(t, 3),
      y: last.y,
      z: last.z + (last.z - prev.z) * Math.min(t, 3),
    };
  }

  get ackTick(): number {
    return this.lastAckedTick;
  }
}

function shortestAngle(a: number, b: number): number {
  let diff = (b - a) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export function encodeSnapshot(snapshot: Snapshot): ArrayBuffer {
  const entityCount = snapshot.entities.length;
  const buffer = new ArrayBuffer(13 + entityCount * 26);
  const view = new DataView(buffer);
  view.setUint8(0, 1);
  view.setUint32(1, snapshot.serverTick, true);
  view.setUint32(5, snapshot.ackTick, true);
  view.setUint32(9, entityCount, true);
  let offset = 13;
  for (const entity of snapshot.entities) {
    view.setUint32(offset, entity.id, true);
    view.setFloat32(offset + 4, entity.x, true);
    view.setFloat32(offset + 8, entity.y, true);
    view.setFloat32(offset + 12, entity.z, true);
    view.setFloat32(offset + 16, entity.yaw, true);
    const animBytes = new TextEncoder().encode(entity.anim.slice(0, 6));
    for (let i = 0; i < 6; i++) view.setUint8(offset + 20 + i, animBytes[i] ?? 0);
    offset += 26;
  }
  return buffer;
}

export function decodeSnapshot(buffer: ArrayBuffer): Snapshot {
  const view = new DataView(buffer);
  const serverTick = view.getUint32(1, true);
  const ackTick = view.getUint32(5, true);
  const count = view.getUint32(9, true);
  const entities: NetworkEntityState[] = [];
  for (let i = 0; i < count; i++) {
    const offset = 13 + i * 26;
    const animBytes = new Uint8Array(buffer, offset + 20, 6);
    entities.push({
      id: view.getUint32(offset, true),
      x: view.getFloat32(offset + 4, true),
      y: view.getFloat32(offset + 8, true),
      z: view.getFloat32(offset + 12, true),
      yaw: view.getFloat32(offset + 16, true),
      anim: new TextDecoder().decode(animBytes).replace(/\0/g, ""),
    });
  }
  return { serverTick, ackTick, entities };
}

export interface InterestZone {
  center: [number, number];
  radius: number;
}

export function relevanceFilter(
  observer: [number, number],
  zones: InterestZone[],
  entities: NetworkEntityState[],
): NetworkEntityState[] {
  return entities.filter((entity) => {
    for (const zone of zones) {
      const dx = entity.x - zone.center[0];
      const dz = entity.z - zone.center[1];
      if (dx * dx + dz * dz <= zone.radius * zone.radius) return true;
    }
    void observer;
    return false;
  });
}
