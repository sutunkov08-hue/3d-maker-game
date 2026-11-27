import { Logger } from "../core/log.ts";
import { M4, Q, V3 } from "../core/math.ts";
import { World, type Entity } from "../scene/ecs.ts";
import { Transform } from "../scene/transform.ts";

const log = new Logger("Animation");

export interface VectorTrack {
  times: Float32Array;
  values: Float32Array;
}

export interface QuaternionTrack {
  times: Float32Array;
  values: Float32Array;
}

export interface AnimationChannel {
  jointName: string;
  translation: VectorTrack | null;
  rotation: QuaternionTrack | null;
  scale: VectorTrack | null;
}

export interface AnimationClip {
  name: string;
  duration: number;
  channels: AnimationChannel[];
}

export interface JointPose {
  translation: Float32Array;
  rotation: Float32Array;
  scale: Float32Array;
}

export interface Pose {
  jointPoses: Map<string, JointPose>;
}

export function createPose(jointNames: string[]): Pose {
  const jointPoses = new Map<string, JointPose>();
  for (const name of jointNames) {
    jointPoses.set(name, {
      translation: V3.create(0, 0, 0),
      rotation: Q.identity(new Float32Array(4)),
      scale: V3.create(1, 1, 1),
    });
  }
  return { jointPoses };
}

function sampleVector(track: VectorTrack, time: number, out: Float32Array): void {
  const n = track.times.length;
  if (n === 0) return;
  if (time <= track.times[0]) {
    V3.copy(out, track.values.subarray(0, 3));
    return;
  }
  if (time >= track.times[n - 1]) {
    V3.copy(out, track.values.subarray((n - 1) * 3, n * 3));
    return;
  }
  let i = 1;
  while (i < n && track.times[i] < time) i++;
  const t0 = track.times[i - 1];
  const t1 = track.times[i];
  const alpha = t1 - t0 > 1e-9 ? (time - t0) / (t1 - t0) : 0;
  const a = (i - 1) * 3;
  const b = i * 3;
  out[0] = track.values[a] + (track.values[b] - track.values[a]) * alpha;
  out[1] = track.values[a + 1] + (track.values[b + 1] - track.values[a + 1]) * alpha;
  out[2] = track.values[a + 2] + (track.values[b + 2] - track.values[a + 2]) * alpha;
}

function sampleQuaternion(track: QuaternionTrack, time: number, out: Float32Array): void {
  const n = track.times.length;
  if (n === 0) return;
  if (time <= track.times[0]) {
    Q.copy(out, track.values.subarray(0, 4));
    return;
  }
  if (time >= track.times[n - 1]) {
    Q.copy(out, track.values.subarray((n - 1) * 4, n * 4));
    return;
  }
  let i = 1;
  while (i < n && track.times[i] < time) i++;
  const t0 = track.times[i - 1];
  const t1 = track.times[i];
  const alpha = t1 - t0 > 1e-9 ? (time - t0) / (t1 - t0) : 0;
  const a = (i - 1) * 4;
  const b = i * 4;
  Q.slerp(out, track.values.subarray(a, a + 4), track.values.subarray(b, b + 4), alpha);
}

export function sampleClip(clip: AnimationClip, time: number, out: Pose): void {
  const clamped = ((time % clip.duration) + clip.duration) % clip.duration;
  for (const channel of clip.channels) {
    const pose = out.jointPoses.get(channel.jointName);
    if (!pose) continue;
    if (channel.translation) sampleVector(channel.translation, clamped, pose.translation);
    if (channel.rotation) sampleQuaternion(channel.rotation, clamped, pose.rotation);
    if (channel.scale) sampleVector(channel.scale, clamped, pose.scale);
  }
}

export function blendPoses(a: Pose, b: Pose, weight: number, out: Pose): void {
  for (const [name, poseA] of a.jointPoses) {
    const poseB = b.jointPoses.get(name);
    const poseOut = out.jointPoses.get(name);
    if (!poseB || !poseOut) continue;
    V3.lerp(poseOut.translation, poseA.translation, poseB.translation, weight);
    Q.slerp(poseOut.rotation, poseA.rotation, poseB.rotation, weight);
    V3.lerp(poseOut.scale, poseA.scale, poseB.scale, weight);
  }
}

export function additiveBlend(base: Pose, additive: Pose, weight: number, out: Pose): void {
  for (const [name, poseAdd] of additive.jointPoses) {
    const poseBase = base.jointPoses.get(name);
    const poseOut = out.jointPoses.get(name);
    if (!poseBase || !poseOut) continue;
    const delta = Q.multiply(Q.create(), poseAdd.rotation, Q.invert(Q.create(), poseAdd.rotation));
    void delta;
    Q.multiply(poseOut.rotation, poseBase.rotation, Q.scaleAngle(poseOut.rotation, poseAdd.rotation, weight));
    V3.lerp(poseOut.translation, poseBase.translation, V3.add(V3.create(), poseBase.translation, V3.scale(V3.create(), poseAdd.translation, weight)), 1);
  }
}

export interface AnimationState {
  name: string;
  clip: AnimationClip;
  speed: number;
  loop: boolean;
  time: number;
  weight: number;
  targetWeight: number;
}

export interface TransitionRule {
  from: string;
  to: string;
  condition: (params: Record<string, number | boolean>) => boolean;
  blendDuration: number;
}

export class AnimatorStateMachine {
  states = new Map<string, AnimationState>();
  rules: TransitionRule[] = [];
  current: string;
  params: Record<string, number | boolean> = {};
  private blendTime = 0;
  private blendFrom: string | null = null;
  private blendDuration = 0;

  constructor(initial: string) {
    this.current = initial;
  }

  addState(name: string, clip: AnimationClip, speed = 1, loop = true): void {
    this.states.set(name, { name, clip, speed, loop, time: 0, weight: name === this.current ? 1 : 0, targetWeight: name === this.current ? 1 : 0 });
  }

  addRule(rule: TransitionRule): void {
    this.rules.push(rule);
  }

  setParam(name: string, value: number | boolean): void {
    this.params[name] = value;
  }

  private transitionTo(name: string, duration: number): void {
    if (name === this.current) return;
    this.blendFrom = this.current;
    this.current = name;
    this.blendTime = 0;
    this.blendDuration = duration;
    const target = this.states.get(name);
    const from = this.blendFrom ? this.states.get(this.blendFrom) : null;
    if (from) from.targetWeight = 0;
    if (target) target.targetWeight = 1;
  }

  update(dt: number): void {
    for (const rule of this.rules) {
      if (rule.from !== this.current) continue;
      if (rule.condition(this.params)) {
        this.transitionTo(rule.to, rule.blendDuration);
        break;
      }
    }

    if (this.blendDuration > 0 && this.blendFrom) {
      this.blendTime += dt;
      const t = Math.min(this.blendTime / this.blendDuration, 1);
      const from = this.states.get(this.blendFrom);
      const to = this.states.get(this.current);
      if (from) from.weight = 1 - t;
      if (to) to.weight = t;
      if (t >= 1) {
        this.blendFrom = null;
        this.blendDuration = 0;
      }
    } else {
      for (const state of this.states.values()) {
        state.weight = state.targetWeight;
      }
    }

    for (const state of this.states.values()) {
      if (state.weight <= 0) continue;
      state.time += dt * state.speed;
      if (state.time >= state.clip.duration) {
        state.time = state.loop ? state.time % state.clip.duration : state.clip.duration;
      }
    }
  }

  evaluate(jointNames: string[], scratchA: Pose, scratchB: Pose, out: Pose): void {
    let first = true;
    for (const state of this.states.values()) {
      if (state.weight <= 0) continue;
      sampleClip(state.clip, state.time, first ? scratchA : scratchB);
      if (first) {
        for (const [name, pose] of scratchA.jointPoses) {
          const target = out.jointPoses.get(name);
          if (!target) continue;
          V3.copy(target.translation, pose.translation);
          Q.copy(target.rotation, pose.rotation);
          V3.copy(target.scale, pose.scale);
        }
        if (state.weight < 1) {
          for (const [name, pose] of scratchB.jointPoses) {
            const target = out.jointPoses.get(name);
            if (!target) continue;
            V3.copy(target.translation, pose.translation);
            Q.copy(target.rotation, pose.rotation);
          }
          blendPoses(scratchA, scratchB, state.weight, out);
        }
        first = false;
      } else {
        blendPoses(out, scratchB, state.weight, out);
      }
    }
  }
}

export function buildJointMatrices(
  pose: Pose,
  bindPoses: Map<string, { translation: Float32Array; rotation: Float32Array; scale: Float32Array }>,
  parentOf: Map<string, string | null>,
): Map<string, Float32Array> {
  const global = new Map<string, Float32Array>();
  const ordered = topologicalJoints(parentOf);
  for (const name of ordered) {
    const poseJoint = pose.jointPoses.get(name);
    const bind = bindPoses.get(name);
    if (!poseJoint || !bind) continue;
    const local = M4.fromRotationTranslationScale(M4.create(), poseJoint.rotation, poseJoint.translation, poseJoint.scale);
    const parentName = parentOf.get(name) ?? null;
    const parentGlobal = parentName ? global.get(parentName) : null;
    global.set(name, parentGlobal ? M4.multiply(M4.create(), parentGlobal, local) : local);
  }
  return global;
}

function topologicalJoints(parentOf: Map<string, string | null>): string[] {
  const visited = new Set<string>();
  const order: string[] = [];
  const visit = (name: string): void => {
    if (visited.has(name)) return;
    const parent = parentOf.get(name) ?? null;
    if (parent) visit(parent);
    visited.add(name);
    order.push(name);
  };
  for (const name of parentOf.keys()) visit(name);
  return order;
}

export function skinningMatrices(pose: Pose, bindPoses: Map<string, { translation: Float32Array; rotation: Float32Array; scale: Float32Array }>, inverseBindMatrices: Float32Array[], jointOrder: string[], parentOf: Map<string, string | null>): Float32Array {
  const global = buildJointMatrices(pose, bindPoses, parentOf);
  const out = new Float32Array(jointOrder.length * 16);
  for (let i = 0; i < jointOrder.length; i++) {
    const gm = global.get(jointOrder[i]);
    if (!gm) continue;
    const ibm = inverseBindMatrices[i];
    if (!ibm) continue;
    M4.multiply(new Float32Array(out.buffer, i * 64, 16), gm, ibm);
  }
  return out;
}

export function twoBoneIK(
  world: World,
  entity: Entity,
  targetPoint: Float32Array,
  upperLength: number,
  lowerLength: number,
  poleAxis: Float32Array,
): boolean {
  const upper = world.get(entity, Transform);
  if (!upper) return false;
  const rootPos = V3.create(upper.worldMatrix[12], upper.worldMatrix[13], upper.worldMatrix[14]);
  const toTarget = V3.sub(V3.create(), targetPoint, rootPos);
  const distance = V3.length(toTarget);
  const clamped = Math.min(Math.max(distance, Math.abs(upperLength - lowerLength) + 1e-4), upperLength + lowerLength - 1e-4);
  if (distance < 1e-6) return false;
  V3.normalize(toTarget, toTarget);

  const cosKnee = (upperLength * upperLength + clamped * clamped - lowerLength * lowerLength) / (2 * upperLength * clamped);
  const kneeAngle = Math.acos(Math.min(Math.max(cosKnee, -1), 1));

  const bendDir = V3.cross(V3.create(), toTarget, poleAxis);
  if (V3.length(bendDir) < 1e-6) {
    V3.set(bendDir, 1, 0, 0);
  } else {
    V3.normalize(bendDir, bendDir);
  }
  const bisector = V3.add(V3.create(), toTarget, V3.scale(V3.create(), bendDir, Math.tan(kneeAngle) * 0.5));
  V3.normalize(bisector, bisector);
  const midPos = V3.add(V3.create(), rootPos, V3.scale(V3.create(), bisector, upperLength));

  const qUpper = Q.lookRotation(Q.create(), V3.sub(V3.create(), midPos, rootPos), poleAxis);
  M4.fromRotationTranslationScale(upper.localMatrix, qUpper, rootPos, V3.create(1, 1, 1));
  upper.dirty = true;
  return true;
}

export function lookAtIK(entityMatrix: Float32Array, eyePos: Float32Array, targetPos: Float32Array, up: Float32Array, weight: number): Float32Array {
  const dir = V3.sub(V3.create(), targetPos, eyePos);
  if (V3.length(dir) < 1e-6) return entityMatrix;
  V3.normalize(dir, dir);
  const q = Q.lookRotation(Q.create(), dir, up);
  Q.slerp(q, Q.fromMat4(Q.create(), entityMatrix), q, weight);
  const out = M4.fromRotationTranslationScale(M4.create(), q, eyePos, V3.create(1, 1, 1));
  out.set(entityMatrix);
  return out;
}

export function compressClip(clip: AnimationClip, tolerance = 1e-4): AnimationClip {
  const channels = clip.channels.map((channel) => ({
    jointName: channel.jointName,
    translation: channel.translation ? decimateVector(channel.translation, tolerance) : null,
    rotation: channel.rotation ? decimateQuaternion(channel.rotation, tolerance) : null,
    scale: channel.scale ? decimateVector(channel.scale, tolerance) : null,
  }));
  return { name: clip.name, duration: clip.duration, channels };
}

function decimateVector(track: VectorTrack, tolerance: number): VectorTrack {
  const keep: number[] = [];
  for (let i = 0; i < track.times.length; i++) {
    if (i === 0 || i === track.times.length - 1) {
      keep.push(i);
      continue;
    }
    const prev = keep[keep.length - 1];
    const drift = Math.max(
      Math.abs(track.values[i * 3] - track.values[prev * 3]),
      Math.abs(track.values[i * 3 + 1] - track.values[prev * 3 + 1]),
      Math.abs(track.values[i * 3 + 2] - track.values[prev * 3 + 2]),
    );
    if (drift > tolerance) keep.push(i);
  }
  const times = new Float32Array(keep.length);
  const values = new Float32Array(keep.length * 3);
  for (let k = 0; k < keep.length; k++) {
    times[k] = track.times[keep[k]];
    values.set(track.values.subarray(keep[k] * 3, keep[k] * 3 + 3), k * 3);
  }
  return { times, values };
}

function decimateQuaternion(track: QuaternionTrack, tolerance: number): QuaternionTrack {
  const keep: number[] = [];
  for (let i = 0; i < track.times.length; i++) {
    if (i === 0 || i === track.times.length - 1) {
      keep.push(i);
      continue;
    }
    const prev = keep[keep.length - 1];
    const drift = 1 - Math.abs(
      track.values[i * 4] * track.values[prev * 4] +
      track.values[i * 4 + 1] * track.values[prev * 4 + 1] +
      track.values[i * 4 + 2] * track.values[prev * 4 + 2] +
      track.values[i * 4 + 3] * track.values[prev * 4 + 3],
    );
    if (drift > tolerance) keep.push(i);
  }
  const times = new Float32Array(keep.length);
  const values = new Float32Array(keep.length * 4);
  for (let k = 0; k < keep.length; k++) {
    times[k] = track.times[keep[k]];
    values.set(track.values.subarray(keep[k] * 4, keep[k] * 4 + 4), k * 4);
  }
  return { times, values };
}

export interface AnimationControllerRuntime {
  stateMachine: AnimatorStateMachine;
  pose: Pose;
  scratchA: Pose;
  scratchB: Pose;
}

export function createRuntime(clips: AnimationClip[], initial: string, jointNames: string[]): AnimationControllerRuntime {
  const stateMachine = new AnimatorStateMachine(initial);
  for (const clip of clips) {
    stateMachine.addState(clip.name, clip);
  }
  return {
    stateMachine,
    pose: createPose(jointNames),
    scratchA: createPose(jointNames),
    scratchB: createPose(jointNames),
  };
}

export function warnMissingJoints(runtime: AnimationControllerRuntime, jointNames: string[]): void {
  for (const name of jointNames) {
    if (!runtime.pose.jointPoses.has(name)) log.warn(`joint ${name} missing from pose map`);
  }
}
