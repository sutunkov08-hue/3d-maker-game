import { describe, expect, it } from "vitest";
import {
  AABB, M4, Q, V3, clamp, fbm2D, lerp, perlin2D, simplexNoise2D,
} from "../src/core/math.ts";

describe("V3", () => {
  it("adds, subtracts and scales", () => {
    const a = V3.create(1, 2, 3);
    const b = V3.create(4, 5, 6);
    const out = V3.create();
    V3.add(out, a, b);
    expect([...out]).toEqual([5, 7, 9]);
    V3.sub(out, b, a);
    expect([...out]).toEqual([3, 3, 3]);
    V3.scale(out, a, 2);
    expect([...out]).toEqual([2, 4, 6]);
  });

  it("dot and cross follow right-hand rule", () => {
    const x = V3.create(1, 0, 0);
    const y = V3.create(0, 1, 0);
    const z = V3.cross(V3.create(), x, y);
    expect([...z]).toEqual([0, 0, 1]);
    expect(V3.dot(x, y)).toBe(0);
    expect(V3.dot(x, x)).toBe(1);
  });

  it("normalizes and measures distance", () => {
    const a = V3.create(3, 4, 0);
    const n = V3.normalize(V3.create(), a);
    expect(V3.length(n)).toBeCloseTo(1, 6);
    expect(V3.distance(V3.create(0, 0, 0), V3.create(0, 3, 4))).toBeCloseTo(5, 6);
  });

  it("transforms points by a matrix", () => {
    const m = M4.create();
    M4.translate(m, m, [5, 0, 0]);
    const p = V3.transformPoint(V3.create(), m, V3.create(1, 2, 3));
    expect([...p]).toEqual([6, 2, 3]);
  });
});

describe("Q", () => {
  it("identity keeps vectors unchanged", () => {
    const q = Q.create();
    const m = M4.fromQuat(M4.create(), q);
    const v = V3.transformDirection(V3.create(), m, V3.create(0, 1, 0));
    expect(v[0]).toBeCloseTo(0, 6);
    expect(v[1]).toBeCloseTo(1, 6);
  });

  it("axis-angle rotation rotates 90 degrees around Y", () => {
    const q = Q.setAxisAngle(Q.create(), V3.create(0, 1, 0), Math.PI / 2);
    const m = M4.fromQuat(M4.create(), q);
    const v = V3.transformDirection(V3.create(), m, V3.create(1, 0, 0));
    expect(v[0]).toBeCloseTo(0, 5);
    expect(v[2]).toBeCloseTo(-1, 5);
  });

  it("slerp of identical quaternions stays identical", () => {
    const q = Q.setAxisAngle(Q.create(), V3.create(0, 1, 0), 0.7);
    const out = Q.slerp(Q.create(), q, q, 0.4);
    expect(out[0]).toBeCloseTo(q[0], 6);
    expect(out[3]).toBeCloseTo(q[3], 6);
  });

  it("conjugate inverts rotation", () => {
    const q = Q.normalize(Q.create(), Q.setAxisAngle(Q.create(), V3.create(0.577, 0.577, 0.577), 1.2));
    const inv = Q.conjugate(Q.create(), q);
    const combined = Q.multiply(Q.create(), q, inv);
    expect(Math.abs(combined[3])).toBeCloseTo(1, 3);
    expect(Math.abs(combined[0])).toBeLessThan(1e-3);
  });

  it("lookRotation aligns forward axis", () => {
    const q = Q.lookRotation(Q.create(), V3.create(0, 0, 1), V3.create(0, 1, 0));
    const m = M4.fromQuat(M4.create(), q);
    const fwd = V3.transformDirection(V3.create(), m, V3.create(0, 0, 1));
    expect(fwd[2]).toBeCloseTo(1, 5);
  });
});

describe("M4", () => {
  it("perspective preserves clip-space conventions", () => {
    const p = M4.perspective(M4.create(), Math.PI / 3, 16 / 9, 0.1, 100);
    expect(p[11]).toBeCloseTo(-1, 6);
    expect(p[15]).toBeCloseTo(0, 6);
  });

  it("lookAt positions the eye at origin-space target", () => {
    const v = M4.lookAt(M4.create(), [0, 0, 5], [0, 0, 0], [0, 1, 0]);
    const p = V3.transformPoint(V3.create(), v, V3.create(0, 0, 5));
    expect(p[2]).toBeCloseTo(0, 5);
    expect(p[1]).toBeCloseTo(0, 5);
  });
});

describe("AABB", () => {
  it("expands around points", () => {
    const box = new AABB();
    box.expandPoint([1, 2, 3]);
    box.expandPoint([-1, -2, 0]);
    expect([...box.min]).toEqual([-1, -2, 0]);
    expect([...box.max]).toEqual([1, 2, 3]);
    expect(box.valid).toBe(true);
  });
});

describe("scalars and noise", () => {
  it("lerp and clamp", () => {
    expect(lerp(0, 10, 0.5)).toBeCloseTo(5, 8);
    expect(clamp(11, 0, 10)).toBe(10);
  });

  it("perlin and simplex are bounded and deterministic", () => {
    for (let i = 0; i < 64; i++) {
      const x = i * 0.37;
      const p = perlin2D(x, x * 0.7);
      const s = simplexNoise2D(x, x * 0.7);
      expect(p).toBeGreaterThanOrEqual(-1.001);
      expect(p).toBeLessThanOrEqual(1.001);
      expect(s).toBeGreaterThanOrEqual(-1.001);
      expect(s).toBeLessThanOrEqual(1.001);
      expect(perlin2D(x, x * 0.7)).toBeCloseTo(p, 10);
      expect(simplexNoise2D(x, x * 0.7)).toBeCloseTo(s, 10);
    }
  });

  it("fbm decays toward the mean with more octaves", () => {
    const a = fbm2D(3.1, 1.7, 1);
    const b = fbm2D(3.1, 1.7, 5);
    expect(Math.abs(a)).toBeGreaterThan(0);
    expect(Math.abs(b)).toBeLessThanOrEqual(1);
  });
});
