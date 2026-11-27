export type Vec2 = { x: number; y: number };
export type Vec4 = { x: number; y: number; z: number; w: number };

export const V3 = {
  create(x = 0, y = 0, z = 0): Float32Array {
    return new Float32Array([x, y, z]);
  },
  set(out: Float32Array, x: number, y: number, z: number): Float32Array {
    out[0] = x; out[1] = y; out[2] = z;
    return out;
  },
  copy(out: Float32Array, a: ArrayLike<number>): Float32Array {
    out[0] = a[0]; out[1] = a[1]; out[2] = a[2];
    return out;
  },
  add(out: Float32Array, a: ArrayLike<number>, b: ArrayLike<number>): Float32Array {
    out[0] = a[0] + b[0]; out[1] = a[1] + b[1]; out[2] = a[2] + b[2];
    return out;
  },
  sub(out: Float32Array, a: ArrayLike<number>, b: ArrayLike<number>): Float32Array {
    out[0] = a[0] - b[0]; out[1] = a[1] - b[1]; out[2] = a[2] - b[2];
    return out;
  },
  scale(out: Float32Array, a: ArrayLike<number>, s: number): Float32Array {
    out[0] = a[0] * s; out[1] = a[1] * s; out[2] = a[2] * s;
    return out;
  },
  dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  },
  cross(out: Float32Array, a: ArrayLike<number>, b: ArrayLike<number>): Float32Array {
    const ax = a[0], ay = a[1], az = a[2];
    const bx = b[0], by = b[1], bz = b[2];
    out[0] = ay * bz - az * by;
    out[1] = az * bx - ax * bz;
    out[2] = ax * by - ay * bx;
    return out;
  },
  length(a: ArrayLike<number>): number {
    return Math.hypot(a[0], a[1], a[2]);
  },
  distance(a: ArrayLike<number>, b: ArrayLike<number>): number {
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  },
  normalize(out: Float32Array, a: ArrayLike<number>): Float32Array {
    const l = Math.hypot(a[0], a[1], a[2]);
    if (l > 1e-12) {
      out[0] = a[0] / l; out[1] = a[1] / l; out[2] = a[2] / l;
    } else {
      out[0] = 0; out[1] = 0; out[2] = 0;
    }
    return out;
  },
  lerp(out: Float32Array, a: ArrayLike<number>, b: ArrayLike<number>, t: number): Float32Array {
    out[0] = a[0] + (b[0] - a[0]) * t;
    out[1] = a[1] + (b[1] - a[1]) * t;
    out[2] = a[2] + (b[2] - a[2]) * t;
    return out;
  },
  transformPoint(out: Float32Array, m: Float32Array, a: ArrayLike<number>): Float32Array {
    const x = a[0], y = a[1], z = a[2];
    out[0] = m[0] * x + m[4] * y + m[8] * z + m[12];
    out[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    out[2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    return out;
  },
  transformDirection(out: Float32Array, m: Float32Array, a: ArrayLike<number>): Float32Array {
    const x = a[0], y = a[1], z = a[2];
    out[0] = m[0] * x + m[4] * y + m[8] * z;
    out[1] = m[1] * x + m[5] * y + m[9] * z;
    out[2] = m[2] * x + m[6] * y + m[10] * z;
    return out;
  },
  transformMat4(out: Float32Array, m: Float32Array, a: ArrayLike<number>): Float32Array {
    const x = a[0], y = a[1], z = a[2], w = a.length > 3 ? a[3] : 1;
    out[0] = m[0] * x + m[4] * y + m[8] * z + m[12] * w;
    out[1] = m[1] * x + m[5] * y + m[9] * z + m[13] * w;
    out[2] = m[2] * x + m[6] * y + m[10] * z + m[14] * w;
    if (out.length > 3) out[3] = m[3] * x + m[7] * y + m[11] * z + m[15] * w;
    return out;
  },
  min(out: Float32Array, a: ArrayLike<number>, b: ArrayLike<number>): Float32Array {
    out[0] = Math.min(a[0], b[0]); out[1] = Math.min(a[1], b[1]); out[2] = Math.min(a[2], b[2]);
    return out;
  },
  max(out: Float32Array, a: ArrayLike<number>, b: ArrayLike<number>): Float32Array {
    out[0] = Math.max(a[0], b[0]); out[1] = Math.max(a[1], b[1]); out[2] = Math.max(a[2], b[2]);
    return out;
  },
};

export const V2 = {
  create(x = 0, y = 0): Vec2 { return { x, y }; },
  distance(ax: number, ay: number, bx: number, by: number): number {
    return Math.hypot(ax - bx, ay - by);
  },
};

export const V4 = {
  create(x = 0, y = 0, z = 0, w = 0): Vec4 { return { x, y, z, w }; },
};

export const M4 = {
  create(): Float32Array {
    const m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
  },
  identity(out: Float32Array): Float32Array {
    out.fill(0);
    out[0] = out[5] = out[10] = out[15] = 1;
    return out;
  },
  copy(out: Float32Array, a: Float32Array): Float32Array {
    out.set(a);
    return out;
  },
  translate(out: Float32Array, a: Float32Array, v: ArrayLike<number>): Float32Array {
    if (out !== a) out.set(a);
    out[12] = a[0] * v[0] + a[4] * v[1] + a[8] * v[2] + a[12];
    out[13] = a[1] * v[0] + a[5] * v[1] + a[9] * v[2] + a[13];
    out[14] = a[2] * v[0] + a[6] * v[1] + a[10] * v[2] + a[14];
    out[15] = a[3] * v[0] + a[7] * v[1] + a[11] * v[2] + a[15];
    return out;
  },
  fromQuat(out: Float32Array, q: Float32Array): Float32Array {
    const x = q[0];
    const y = q[1];
    const z = q[2];
    const w = q[3];
    const x2 = x + x;
    const y2 = y + y;
    const z2 = z + z;
    const xx = x * x2;
    const xy = x * y2;
    const xz = x * z2;
    const yy = y * y2;
    const yz = y * z2;
    const zz = z * z2;
    const wx = w * x2;
    const wy = w * y2;
    const wz = w * z2;
    out[0] = 1 - (yy + zz);
    out[1] = xy + wz;
    out[2] = xz - wy;
    out[3] = 0;
    out[4] = xy - wz;
    out[5] = 1 - (xx + zz);
    out[6] = yz + wx;
    out[7] = 0;
    out[8] = xz + wy;
    out[9] = yz - wx;
    out[10] = 1 - (xx + yy);
    out[11] = 0;
    out[12] = 0;
    out[13] = 0;
    out[14] = 0;
    out[15] = 1;
    return out;
  },
  multiply(out: Float32Array, a: Float32Array, b: Float32Array): Float32Array {
    const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
    const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
    const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
    const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
    for (let i = 0; i < 4; i++) {
      const b0 = b[i * 4], b1 = b[i * 4 + 1], b2 = b[i * 4 + 2], b3 = b[i * 4 + 3];
      out[i * 4] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
      out[i * 4 + 1] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
      out[i * 4 + 2] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
      out[i * 4 + 3] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;
    }
    return out;
  },
  perspective(out: Float32Array, fovy: number, aspect: number, near: number, far: number): Float32Array {
    const f = 1 / Math.tan(fovy / 2);
    out.fill(0);
    out[0] = f / aspect;
    out[5] = f;
    out[11] = -1;
    out[10] = far / (near - far);
    out[14] = (far * near) / (near - far);
    return out;
  },
  ortho(out: Float32Array, left: number, right: number, bottom: number, top: number, near: number, far: number): Float32Array {
    out.fill(0);
    out[0] = 2 / (right - left);
    out[5] = 2 / (top - bottom);
    out[10] = 1 / (near - far);
    out[12] = (left + right) / (left - right);
    out[13] = (top + bottom) / (bottom - top);
    out[14] = near / (near - far);
    out[15] = 1;
    return out;
  },
  lookAt(out: Float32Array, eye: ArrayLike<number>, center: ArrayLike<number>, up: ArrayLike<number>): Float32Array {
    const z = new Float32Array(3);
    V3.sub(z, eye, center);
    V3.normalize(z, z);
    const x = new Float32Array(3);
    V3.cross(x, up, z);
    V3.normalize(x, x);
    const y = new Float32Array(3);
    V3.cross(y, z, x);
    out[0] = x[0]; out[1] = y[0]; out[2] = z[0]; out[3] = 0;
    out[4] = x[1]; out[5] = y[1]; out[6] = z[1]; out[7] = 0;
    out[8] = x[2]; out[9] = y[2]; out[10] = z[2]; out[11] = 0;
    out[12] = -V3.dot(x, eye);
    out[13] = -V3.dot(y, eye);
    out[14] = -V3.dot(z, eye);
    out[15] = 1;
    return out;
  },
  fromRotationTranslationScale(
    out: Float32Array,
    q: Float32Array,
    t: ArrayLike<number>,
    s: ArrayLike<number>,
  ): Float32Array {
    const x = q[0], y = q[1], z = q[2], w = q[3];
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2;
    const yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;
    const sx = s[0], sy = s[1], sz = s[2];
    out[0] = (1 - (yy + zz)) * sx;
    out[1] = (xy + wz) * sx;
    out[2] = (xz - wy) * sx;
    out[3] = 0;
    out[4] = (xy - wz) * sy;
    out[5] = (1 - (xx + zz)) * sy;
    out[6] = (yz + wx) * sy;
    out[7] = 0;
    out[8] = (xz + wy) * sz;
    out[9] = (yz - wx) * sz;
    out[10] = (1 - (xx + yy)) * sz;
    out[11] = 0;
    out[12] = t[0];
    out[13] = t[1];
    out[14] = t[2];
    out[15] = 1;
    return out;
  },
  invert(out: Float32Array, a: Float32Array): Float32Array {
    const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
    const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
    const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
    const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
    const b00 = a00 * a11 - a01 * a10;
    const b01 = a00 * a12 - a02 * a10;
    const b02 = a00 * a13 - a03 * a10;
    const b03 = a01 * a12 - a02 * a11;
    const b04 = a01 * a13 - a03 * a11;
    const b05 = a02 * a13 - a03 * a12;
    const b06 = a20 * a31 - a21 * a30;
    const b07 = a20 * a32 - a22 * a30;
    const b08 = a20 * a33 - a23 * a30;
    const b09 = a21 * a32 - a22 * a31;
    const b10 = a21 * a33 - a23 * a31;
    const b11 = a22 * a33 - a23 * a32;
    let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
    if (!det) {
      M4.identity(out);
      return out;
    }
    det = 1 / det;
    out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
    out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
    out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
    out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
    out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
    out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
    out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
    out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
    out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
    out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
    out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
    out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
    out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
    out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
    out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
    out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
    return out;
  },
  transpose(out: Float32Array, a: Float32Array): Float32Array {
    if (out === a) {
      const a01 = a[1], a02 = a[2], a03 = a[3], a12 = a[6], a13 = a[7], a23 = a[11];
      out[1] = a[4]; out[2] = a[8]; out[3] = a[12];
      out[4] = a01; out[6] = a[9]; out[7] = a[13];
      out[8] = a02; out[9] = a12; out[11] = a[14];
      out[12] = a03; out[13] = a[13]; out[14] = a23;
      out[13] = a13;
      return out;
    }
    out[0] = a[0]; out[1] = a[4]; out[2] = a[8]; out[3] = a[12];
    out[4] = a[1]; out[5] = a[5]; out[6] = a[9]; out[7] = a[13];
    out[8] = a[2]; out[9] = a[6]; out[10] = a[10]; out[11] = a[14];
    out[12] = a[3]; out[13] = a[7]; out[14] = a[11]; out[15] = a[15];
    return out;
  },
  getTranslation(out: Float32Array, m: Float32Array): Float32Array {
    out[0] = m[12]; out[1] = m[13]; out[2] = m[14];
    return out;
  },
  getScaling(out: Float32Array, m: Float32Array): Float32Array {
    const sx = Math.hypot(m[0], m[1], m[2]);
    const sy = Math.hypot(m[4], m[5], m[6]);
    const sz = Math.hypot(m[8], m[9], m[10]);
    out[0] = sx; out[1] = sy; out[2] = sz;
    return out;
  },
};

export const Q = {
  create(x = 0, y = 0, z = 0, w = 1): Float32Array {
    return new Float32Array([x, y, z, w]);
  },
  copy(out: Float32Array, a: ArrayLike<number>): Float32Array {
    out[0] = a[0]; out[1] = a[1]; out[2] = a[2]; out[3] = a[3];
    return out;
  },
  invert(out: Float32Array, a: Float32Array): Float32Array {
    const dot = a[0] * a[0] + a[1] * a[1] + a[2] * a[2] + a[3] * a[3];
    if (dot < 1e-12) return Q.identity(out);
    const inv = 1 / dot;
    out[0] = -a[0] * inv;
    out[1] = -a[1] * inv;
    out[2] = -a[2] * inv;
    out[3] = a[3] * inv;
    return out;
  },
  lookRotation(out: Float32Array, forward: Float32Array, up: Float32Array): Float32Array {
    const f = V3.normalize(V3.create(), forward);
    const right = V3.cross(V3.create(), up, f);
    if (V3.length(right) < 1e-6) {
      V3.set(right, 1, 0, 0);
    } else {
      V3.normalize(right, right);
    }
    const realUp = V3.cross(V3.create(), f, right);
    const m = M4.create();
    m[0] = right[0]; m[1] = right[1]; m[2] = right[2];
    m[4] = realUp[0]; m[5] = realUp[1]; m[6] = realUp[2];
    m[8] = f[0]; m[9] = f[1]; m[10] = f[2];
    return Q.fromMat4(out, m);
  },
  fromMat4(out: Float32Array, m: Float32Array): Float32Array {
    const trace = m[0] + m[5] + m[10];
    if (trace > 0) {
      const s = Math.sqrt(trace + 1) * 2;
      out[3] = 0.25 * s;
      out[0] = (m[6] - m[9]) / s;
      out[1] = (m[8] - m[2]) / s;
      out[2] = (m[1] - m[4]) / s;
    } else if (m[0] > m[5] && m[0] > m[10]) {
      const s = Math.sqrt(1 + m[0] - m[5] - m[10]) * 2;
      out[3] = (m[6] - m[9]) / s;
      out[0] = 0.25 * s;
      out[1] = (m[4] + m[1]) / s;
      out[2] = (m[8] + m[2]) / s;
    } else if (m[5] > m[10]) {
      const s = Math.sqrt(1 + m[5] - m[0] - m[10]) * 2;
      out[3] = (m[8] - m[2]) / s;
      out[0] = (m[4] + m[1]) / s;
      out[1] = 0.25 * s;
      out[2] = (m[9] + m[6]) / s;
    } else {
      const s = Math.sqrt(1 + m[10] - m[0] - m[5]) * 2;
      out[3] = (m[1] - m[4]) / s;
      out[0] = (m[8] + m[2]) / s;
      out[1] = (m[9] + m[6]) / s;
      out[2] = 0.25 * s;
    }
    return Q.normalize(out, out);
  },
  scaleAngle(out: Float32Array, q: Float32Array, weight: number): Float32Array {
    const angle = 2 * Math.acos(Math.min(1, Math.max(-1, q[3])));
    const axis = V3.create(q[0], q[1], q[2]);
    const axisLen = V3.length(axis);
    if (axisLen < 1e-9 || angle < 1e-9) return Q.identity(out);
    V3.scale(axis, axis, 1 / axisLen);
    return Q.setAxisAngle(out, axis, angle * weight);
  },
  identity(out: Float32Array): Float32Array {
    out[0] = 0; out[1] = 0; out[2] = 0; out[3] = 1;
    return out;
  },
  setAxisAngle(out: Float32Array, axis: ArrayLike<number>, rad: number): Float32Array {
    const s = Math.sin(rad / 2);
    out[0] = axis[0] * s;
    out[1] = axis[1] * s;
    out[2] = axis[2] * s;
    out[3] = Math.cos(rad / 2);
    return out;
  },
  fromEuler(out: Float32Array, x: number, y: number, z: number): Float32Array {
    const cx = Math.cos(x / 2), sx = Math.sin(x / 2);
    const cy = Math.cos(y / 2), sy = Math.sin(y / 2);
    const cz = Math.cos(z / 2), sz = Math.sin(z / 2);
    out[0] = sx * cy * cz + cx * sy * sz;
    out[1] = cx * sy * cz - sx * cy * sz;
    out[2] = cx * cy * sz + sx * sy * cz;
    out[3] = cx * cy * cz - sx * sy * sz;
    return out;
  },
  multiply(out: Float32Array, a: Float32Array, b: Float32Array): Float32Array {
    const ax = a[0], ay = a[1], az = a[2], aw = a[3];
    const bx = b[0], by = b[1], bz = b[2], bw = b[3];
    out[0] = ax * bw + aw * bx + ay * bz - az * by;
    out[1] = ay * bw + aw * by + az * bx - ax * bz;
    out[2] = az * bw + aw * bz + ax * by - ay * bx;
    out[3] = aw * bw - ax * bx - ay * by - az * bz;
    return out;
  },
  slerp(out: Float32Array, a: Float32Array, b: Float32Array, t: number): Float32Array {
    let bx = b[0], by = b[1], bz = b[2], bw = b[3];
    let cos = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
    if (cos < 0) {
      cos = -cos;
      bx = -bx; by = -by; bz = -bz; bw = -bw;
    }
    let s0: number, s1: number;
    if (cos > 0.9995) {
      s0 = 1 - t;
      s1 = t;
    } else {
      const omega = Math.acos(cos);
      const so = Math.sin(omega);
      s0 = Math.sin((1 - t) * omega) / so;
      s1 = Math.sin(t * omega) / so;
    }
    out[0] = a[0] * s0 + bx * s1;
    out[1] = a[1] * s0 + by * s1;
    out[2] = a[2] * s0 + bz * s1;
    out[3] = a[3] * s0 + bw * s1;
    return out;
  },
  normalize(out: Float32Array, a: Float32Array): Float32Array {
    const l = Math.hypot(a[0], a[1], a[2], a[3]) || 1;
    out[0] = a[0] / l; out[1] = a[1] / l; out[2] = a[2] / l; out[3] = a[3] / l;
    return out;
  },
  conjugate(out: Float32Array, a: Float32Array): Float32Array {
    out[0] = -a[0]; out[1] = -a[1]; out[2] = -a[2]; out[3] = a[3];
    return out;
  },
  rotateTowards(out: Float32Array, a: Float32Array, b: Float32Array, maxRad: number): Float32Array {
    const cos = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    const angle = Math.acos(Math.min(1, Math.abs(cos)));
    if (angle < 1e-6) {
      out.set(b);
      return out;
    }
    const t = Math.min(1, maxRad / angle);
    return Q.slerp(out, a, b, cos < 0 ? -t : t);
  },
};

export class AABB {
  min = new Float32Array(3).fill(Number.POSITIVE_INFINITY);
  max = new Float32Array(3).fill(Number.NEGATIVE_INFINITY);

  reset(): this {
    this.min.fill(Number.POSITIVE_INFINITY);
    this.max.fill(Number.NEGATIVE_INFINITY);
    return this;
  }
  get valid(): boolean {
    return this.min[0] <= this.max[0] && this.min[1] <= this.max[1] && this.min[2] <= this.max[2];
  }
  get center(): Float32Array {
    const c = new Float32Array(3);
    V3.add(c, this.min, this.max);
    V3.scale(c, c, 0.5);
    return c;
  }
  get extents(): Float32Array {
    const e = new Float32Array(3);
    V3.sub(e, this.max, this.min);
    V3.scale(e, e, 0.5);
    return e;
  }
  expandPoint(p: ArrayLike<number>): this {
    V3.min(this.min, this.min, p);
    V3.max(this.max, this.max, p);
    return this;
  }
  expandBox(b: AABB): this {
    if (!b.valid) return this;
    this.expandPoint(b.min);
    this.expandPoint(b.max);
    return this;
  }
  expandTransformed(b: AABB, m: Float32Array): this {
    if (!b.valid) return this;
    const c = b.center;
    const e = b.extents;
    const p = new Float32Array(3);
    for (let i = 0; i < 8; i++) {
      p[0] = c[0] + (i & 1 ? e[0] : -e[0]);
      p[1] = c[1] + (i & 2 ? e[1] : -e[1]);
      p[2] = c[2] + (i & 4 ? e[2] : -e[2]);
      V3.transformPoint(p, m, p);
      this.expandPoint(p);
    }
    return this;
  }
  intersectsSphere(c: ArrayLike<number>, r: number): boolean {
    let d = 0;
    for (let i = 0; i < 3; i++) {
      const v = Math.max(this.min[i] - c[i], 0, c[i] - this.max[i]);
      d += v * v;
    }
    return d <= r * r;
  }
  intersectsFrustum(f: Frustum): boolean {
    return f.intersectsAABB(this);
  }
  raycast(origin: ArrayLike<number>, dir: ArrayLike<number>, maxDist = Number.POSITIVE_INFINITY): number | null {
    let tmin = 0;
    let tmax = maxDist;
    for (let i = 0; i < 3; i++) {
      const d = dir[i];
      if (Math.abs(d) < 1e-9) {
        if (origin[i] < this.min[i] || origin[i] > this.max[i]) return null;
      } else {
        let t1 = (this.min[i] - origin[i]) / d;
        let t2 = (this.max[i] - origin[i]) / d;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        tmin = Math.max(tmin, t1);
        tmax = Math.min(tmax, t2);
        if (tmin > tmax) return null;
      }
    }
    return tmin;
  }
  clone(): AABB {
    const b = new AABB();
    b.min.set(this.min);
    b.max.set(this.max);
    return b;
  }
}

export class Plane {
  constructor(public normal = new Float32Array([0, 1, 0]), public d = 0) {}

  setFromPoints(a: ArrayLike<number>, b: ArrayLike<number>, c: ArrayLike<number>): this {
    const ab = new Float32Array(3);
    const ac = new Float32Array(3);
    V3.sub(ab, b, a);
    V3.sub(ac, c, a);
    V3.cross(this.normal, ab, ac);
    V3.normalize(this.normal, this.normal);
    this.d = -V3.dot(this.normal, a);
    return this;
  }
  distanceToPoint(p: ArrayLike<number>): number {
    return V3.dot(this.normal, p) + this.d;
  }
}

export class Frustum {
  planes: Plane[] = Array.from({ length: 6 }, () => new Plane());

  setFromViewProjection(vp: Float32Array): this {
    const rows: number[][] = [];
    for (let r = 0; r < 4; r++) {
      rows.push([vp[r], vp[r + 4], vp[r + 8], vp[r + 12]]);
    }
    const combos: Array<[number, number, number]> = [
      [0, 3, 1], [3, 0, -1], [1, 3, 1], [3, 1, -1], [2, 3, 1], [3, 2, -1],
    ];
    for (let i = 0; i < 6; i++) {
      const [a, b, sign] = combos[i];
      const A = rows[a], B = rows[b];
      const s = sign as 1 | -1;
      const x = s * (A[0] + B[0]);
      const y = s * (A[1] + B[1]);
      const z = s * (A[2] + B[2]);
      const w = s * (A[3] + B[3]);
      const len = Math.hypot(x, y, z) || 1;
      const pl = this.planes[i];
      pl.normal[0] = x / len;
      pl.normal[1] = y / len;
      pl.normal[2] = z / len;
      pl.d = w / len;
    }
    return this;
  }

  intersectsAABB(b: AABB): boolean {
    if (!b.valid) return false;
    for (const pl of this.planes) {
      const n = pl.normal;
      const px = n[0] >= 0 ? b.max[0] : b.min[0];
      const py = n[1] >= 0 ? b.max[1] : b.min[1];
      const pz = n[2] >= 0 ? b.max[2] : b.min[2];
      if (n[0] * px + n[1] * py + n[2] * pz + pl.d < 0) return false;
    }
    return true;
  }

  intersectsSphere(c: ArrayLike<number>, r: number): boolean {
    for (const pl of this.planes) {
      if (V3.dot(pl.normal, c) + pl.d < -r) return false;
    }
    return true;
  }
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}
export function saturate(v: number): number {
  return clamp(v, 0, 1);
}
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = saturate((x - edge0) / (edge1 - edge0 || 1e-9));
  return t * t * (3 - 2 * t);
}
export function damp(current: number, target: number, lambda: number, dt: number): number {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}
export function degToRad(d: number): number {
  return (d * Math.PI) / 180;
}
export function radToDeg(r: number): number {
  return (r * 180) / Math.PI;
}

export abstract class Curve {
  abstract sample(t: number): number;
}

export class LinearCurve extends Curve {
  constructor(public points: Array<[number, number]> = [[0, 0], [1, 1]]) {
    super();
    points.sort((a, b) => a[0] - b[0]);
  }
  sample(t: number): number {
    const pts = this.points;
    if (pts.length === 0) return 0;
    if (t <= pts[0][0]) return pts[0][1];
    if (t >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
    for (let i = 1; i < pts.length; i++) {
      if (t <= pts[i][0]) {
        const [t0, v0] = pts[i - 1];
        const [t1, v1] = pts[i];
        return lerp(v0, v1, (t - t0) / (t1 - t0 || 1e-9));
      }
    }
    return pts[pts.length - 1][1];
  }
}

export class BezierCurve extends Curve {
  constructor(public p0 = 0, public p1 = 0, public p2 = 1, public p3 = 1) {
    super();
  }
  sample(t: number): number {
    const u = 1 - t;
    return u * u * u * this.p0 + 3 * u * u * t * this.p1 + 3 * u * t * t * this.p2 + t * t * t * this.p3;
  }
}

export class Noise2D {
  private perm = new Uint8Array(512);
  constructor(seed = 1337) {
    let s = seed >>> 0;
    const rand = () => {
      s ^= s << 13; s >>>= 0;
      s ^= s >> 17;
      s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = p[i];
      p[i] = p[j];
      p[j] = tmp;
    }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
  }
  private static grad(hash: number, x: number, y: number): number {
    switch (hash & 7) {
      case 0: return x + y;
      case 1: return x - y;
      case 2: return -x + y;
      case 3: return -x - y;
      case 4: return x;
      case 5: return -x;
      case 6: return y;
      default: return -y;
    }
  }
  perlin(x: number, y: number): number {
    const X = Math.floor(x) & 255;
    const Y = Math.floor(y) & 255;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const u = smoothstep(0, 1, xf);
    const v = smoothstep(0, 1, yf);
    const p = this.perm;
    const aa = p[p[X] + Y];
    const ab = p[p[X] + Y + 1];
    const ba = p[p[X + 1] + Y];
    const bb = p[p[X + 1] + Y + 1];
    const x1 = lerp(Noise2D.grad(aa, xf, yf), Noise2D.grad(ba, xf - 1, yf), u);
    const x2 = lerp(Noise2D.grad(ab, xf, yf - 1), Noise2D.grad(bb, xf - 1, yf - 1), u);
    return lerp(x1, x2, v);
  }
  fbm(x: number, y: number, octaves = 5, lacunarity = 2, gain = 0.5): number {
    let amp = 0.5;
    let freq = 1;
    let sum = 0;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * this.perlin(x * freq, y * freq);
      norm += amp;
      amp *= gain;
      freq *= lacunarity;
    }
    return sum / (norm || 1);
  }
}

export class OriginRebase {
  origin = new Float64Array(3);
  threshold: number;

  constructor(threshold = 8192) {
    this.threshold = threshold;
  }

  add(delta: ArrayLike<number>): void {
    for (let i = 0; i < 3; i++) this.origin[i] += delta[i];
  }

  worldToRender(world: ArrayLike<number>, out: Float32Array): Float32Array {
    out[0] = world[0] - this.origin[0];
    out[1] = world[1] - this.origin[1];
    out[2] = world[2] - this.origin[2];
    return out;
  }

  needsRebase(renderPos: ArrayLike<number>): boolean {
    return Math.abs(renderPos[0]) > this.threshold ||
      Math.abs(renderPos[1]) > this.threshold ||
      Math.abs(renderPos[2]) > this.threshold;
  }
}

const PERM_TABLE_SIZE = 512;
const PERM = new Uint8Array(PERM_TABLE_SIZE);
{
  const base = new Uint8Array(256);
  for (let i = 0; i < 256; i++) base[i] = i;
  let seed = 0x2f6e2b1;
  const rand = (): number => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = base[i];
    base[i] = base[j];
    base[j] = tmp;
  }
  for (let i = 0; i < PERM_TABLE_SIZE; i++) PERM[i] = base[i & 255];
}

const GRAD3 = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
  [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
  [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
] as const;

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;

export function simplexNoise2D(xin: number, yin: number): number {
  const s = (xin + yin) * F2;
  const i = Math.floor(xin + s);
  const j = Math.floor(yin + s);
  const t = (i + j) * G2;
  const x0 = xin - (i - t);
  const y0 = yin - (j - t);
  const i1 = x0 > y0 ? 1 : 0;
  const j1 = x0 > y0 ? 0 : 1;
  const x1 = x0 - i1 + G2;
  const y1 = y0 - j1 + G2;
  const x2 = x0 - 1 + 2 * G2;
  const y2 = y0 - 1 + 2 * G2;
  const ii = i & 255;
  const jj = j & 255;
  let n = 0;
  const corner = (gi: number, x: number, y: number, contrib: number): number => {
    if (contrib <= 0) return 0;
    const g = GRAD3[PERM[ii + PERM[jj + gi]] % 12];
    return contrib * contrib * contrib * contrib * (g[0] * x + g[1] * y);
  };
  n += corner(0, x0, y0, 0.5 - x0 * x0 - y0 * y0);
  n += corner(i1, x1, y1, 0.5 - x1 * x1 - y1 * y1);
  n += corner(1, x2, y2, 0.5 - x2 * x2 - y2 * y2);
  return 70 * n;
}

export function perlin2D(x: number, y: number): number {
  const xi = Math.floor(x) & 255;
  const yi = Math.floor(y) & 255;
  const xf = x - Math.floor(x);
  const yf = y - Math.floor(y);
  const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
  const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
  const grad = (hash: number, px: number, py: number): number => {
    const g = GRAD3[hash % 12];
    return g[0] * px + g[1] * py;
  };
  const aa = PERM[PERM[xi] + yi];
  const ab = PERM[PERM[xi] + yi + 1];
  const ba = PERM[PERM[xi + 1] + yi];
  const bb = PERM[PERM[xi + 1] + yi + 1];
  const x1 = lerp(grad(aa, xf, yf), grad(ba, xf - 1, yf), u);
  const x2 = lerp(grad(ab, xf, yf - 1), grad(bb, xf - 1, yf - 1), u);
  return lerp(x1, x2, v);
}

export function fbm2D(x: number, y: number, octaves = 4, lacunarity = 2, gain = 0.5): number {
  let amplitude = 0.5;
  let frequency = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amplitude * perlin2D(x * frequency, y * frequency);
    norm += amplitude;
    amplitude *= gain;
    frequency *= lacunarity;
  }
  return sum / norm;
}
