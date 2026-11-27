import { AABB, fbm2D } from "../core/math.ts";
import type { MeshPrimitive, MeshData, MeshPrimitiveTopology } from "../scene/components.ts";

class PrimitiveBuilder {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  indices: number[] = [];

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): number {
    const index = this.positions.length / 3;
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.uvs.push(u, v);
    return index;
  }

  triangle(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.indices.push(a, b, c, a, c, d);
  }

  finish(materialIndex = 0): MeshPrimitive {
    const vertexCount = this.positions.length / 3;
    const positions = new Float32Array(this.positions);
    const normals = new Float32Array(this.normals);
    const uvs = new Float32Array(this.uvs);
    const indices = new Uint32Array(this.indices);
    if (this.indices.length === 0 && vertexCount > 0) {
      for (let i = 0; i < vertexCount; i++) indices[i] = i;
    }
    computeFaceNormals(positions, indices, normals);
    const tangents = computeTangents(positions, uvs, indices);
    const box = new AABB();
    for (let i = 0; i < positions.length; i += 3) {
      box.expandPoint([positions[i], positions[i + 1], positions[i + 2]]);
    }
    return {
      positions,
      normals,
      tangents,
      uvs: [uvs],
      colors: null,
      joints: null,
      weights: null,
      indices,
      materialIndex,
      topology: "triangle-list" as MeshPrimitiveTopology,
      boundingBox: box,
    };
  }
}

function computeFaceNormals(positions: Float32Array, indices: Uint32Array, out: Float32Array): void {
  const acc = new Float32Array(out.length);
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] * 3;
    const ib = indices[i + 1] * 3;
    const ic = indices[i + 2] * 3;
    const e1x = positions[ib] - positions[ia];
    const e1y = positions[ib + 1] - positions[ia + 1];
    const e1z = positions[ib + 2] - positions[ia + 2];
    const e2x = positions[ic] - positions[ia];
    const e2y = positions[ic + 1] - positions[ia + 1];
    const e2z = positions[ic + 2] - positions[ia + 2];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    acc[ia] += nx; acc[ia + 1] += ny; acc[ia + 2] += nz;
    acc[ib] += nx; acc[ib + 1] += ny; acc[ib + 2] += nz;
    acc[ic] += nx; acc[ic + 1] += ny; acc[ic + 2] += nz;
  }
  for (let i = 0; i < out.length; i += 3) {
    const len = Math.hypot(acc[i], acc[i + 1], acc[i + 2]);
    if (len > 1e-9) {
      out[i] = acc[i] / len;
      out[i + 1] = acc[i + 1] / len;
      out[i + 2] = acc[i + 2] / len;
    } else {
      out[i] = 0;
      out[i + 1] = 1;
      out[i + 2] = 0;
    }
  }
}

function computeTangents(positions: Float32Array, uvs: Float32Array, indices: Uint32Array): Float32Array {
  const tangents = new Float32Array((positions.length / 3) * 4);
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i];
    const ib = indices[i + 1];
    const ic = indices[i + 2];
    const e1x = positions[ib * 3] - positions[ia * 3];
    const e1y = positions[ib * 3 + 1] - positions[ia * 3 + 1];
    const e1z = positions[ib * 3 + 2] - positions[ia * 3 + 2];
    const e2x = positions[ic * 3] - positions[ia * 3];
    const e2y = positions[ic * 3 + 1] - positions[ia * 3 + 1];
    const e2z = positions[ic * 3 + 2] - positions[ia * 3 + 2];
    const du1 = uvs[ib * 2] - uvs[ia * 2];
    const dv1 = uvs[ib * 2 + 1] - uvs[ia * 2 + 1];
    const du2 = uvs[ic * 2] - uvs[ia * 2];
    const dv2 = uvs[ic * 2 + 1] - uvs[ia * 2 + 1];
    const det = du1 * dv2 - du2 * dv1;
    if (Math.abs(det) < 1e-9) continue;
    const r = 1 / det;
    const tx = (dv2 * e1x - dv1 * e2x) * r;
    const ty = (dv2 * e1y - dv1 * e2y) * r;
    const tz = (dv2 * e1z - dv1 * e2z) * r;
    for (const idx of [ia, ib, ic]) {
      tangents[idx * 4] += tx;
      tangents[idx * 4 + 1] += ty;
      tangents[idx * 4 + 2] += tz;
      tangents[idx * 4 + 3] = 1;
    }
  }
  for (let i = 0; i < tangents.length; i += 4) {
    const len = Math.hypot(tangents[i], tangents[i + 1], tangents[i + 2]);
    if (len > 1e-9) {
      tangents[i] /= len;
      tangents[i + 1] /= len;
      tangents[i + 2] /= len;
    } else {
      tangents[i] = 1;
      tangents[i + 1] = 0;
      tangents[i + 2] = 0;
      tangents[i + 3] = 1;
    }
  }
  return tangents;
}

export function createCube(size = 1, materialIndex = 0): MeshData {
  const b = new PrimitiveBuilder();
  const h = size / 2;
  const faceDefs = [
    { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
    { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
    { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
    { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
    { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
    { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
  ];
  for (const face of faceDefs) {
    const base = b.positions.length / 3;
    for (let corner = 0; corner < 4; corner++) {
      const su = corner === 0 || corner === 3 ? -1 : 1;
      const sv = corner < 2 ? -1 : 1;
      const x = face.n[0] * h + face.u[0] * h * su + face.v[0] * h * sv;
      const y = face.n[1] * h + face.u[1] * h * su + face.v[1] * h * sv;
      const z = face.n[2] * h + face.u[2] * h * su + face.v[2] * h * sv;
      b.vertex(x, y, z, face.n[0], face.n[1], face.n[2], su * 0.5 + 0.5, sv * 0.5 + 0.5);
    }
    b.quad(base, base + 1, base + 2, base + 3);
  }
  return { name: "cube", primitives: [b.finish(materialIndex)] };
}

export function createSphere(radius = 0.5, segments = 24, rings = 16, materialIndex = 0): MeshData {
  const b = new PrimitiveBuilder();
  for (let ring = 0; ring <= rings; ring++) {
    const phi = (ring / rings) * Math.PI;
    const y = Math.cos(phi) * radius;
    const r = Math.sin(phi) * radius;
    for (let seg = 0; seg <= segments; seg++) {
      const theta = (seg / segments) * Math.PI * 2;
      const x = Math.cos(theta) * r;
      const z = Math.sin(theta) * r;
      const nx = Math.sin(phi) * Math.cos(theta);
      const ny = Math.cos(phi);
      const nz = Math.sin(phi) * Math.sin(theta);
      b.vertex(x, y, z, nx, ny, nz, seg / segments, ring / rings);
    }
  }
  const row = segments + 1;
  for (let ring = 0; ring < rings; ring++) {
    for (let seg = 0; seg < segments; seg++) {
      const a = ring * row + seg;
      b.quad(a, a + row, a + row + 1, a + 1);
    }
  }
  return { name: "sphere", primitives: [b.finish(materialIndex)] };
}

export function createPlane(size = 1, subdivisions = 1, materialIndex = 0): MeshData {
  const b = new PrimitiveBuilder();
  const half = size / 2;
  const row = subdivisions + 1;
  for (let z = 0; z <= subdivisions; z++) {
    for (let x = 0; x <= subdivisions; x++) {
      const px = -half + (x / subdivisions) * size;
      const pz = -half + (z / subdivisions) * size;
      b.vertex(px, 0, pz, 0, 1, 0, x / subdivisions, z / subdivisions);
    }
  }
  for (let z = 0; z < subdivisions; z++) {
    for (let x = 0; x < subdivisions; x++) {
      const a = z * row + x;
      b.quad(a, a + row, a + row + 1, a + 1);
    }
  }
  return { name: "plane", primitives: [b.finish(materialIndex)] };
}

export function createCapsule(radius = 0.35, height = 1.4, segments = 16, materialIndex = 0): MeshData {
  const b = new PrimitiveBuilder();
  const half = height / 2;
  const rings = segments;
  const capRings = Math.max(2, Math.floor(segments / 2));
  const ringsTop = capRings + 1;
  const ringsBottom = capRings + 1;
  const totalRings = ringsTop + ringsBottom + 1;
  const row = segments + 1;
  for (let ring = 0; ring < totalRings; ring++) {
    let y: number;
    let py: number;
    let ny = 0;
    if (ring < ringsTop) {
      const phi = (1 - ring / capRings) * (Math.PI / 2);
      y = half + Math.sin(phi) * radius;
      py = Math.cos(phi) * radius;
      ny = Math.cos(phi);
    } else if (ring === ringsTop) {
      y = half;
      py = radius;
    } else if (ring === ringsTop + 1) {
      y = -half;
      py = radius;
    } else {
      const t = (ring - ringsTop - 1) / capRings;
      const phi = t * (Math.PI / 2);
      y = -half - Math.sin(phi) * radius;
      py = Math.cos(phi) * radius;
      ny = -Math.cos(phi);
    }
    for (let seg = 0; seg <= segments; seg++) {
      const theta = (seg / segments) * Math.PI * 2;
      const x = Math.cos(theta) * py;
      const z = Math.sin(theta) * py;
      b.vertex(x, y, z, Math.cos(theta) * Math.max(ny, 1e-6), ny === 0 ? 0 : Math.sin(phiSafe(ny)), Math.sin(theta) * Math.max(ny, 1e-6), seg / segments, ring / (totalRings - 1));
    }
  }
  for (let ring = 0; ring < totalRings - 1; ring++) {
    for (let seg = 0; seg < segments; seg++) {
      const a = ring * row + seg;
      b.quad(a, a + row, a + row + 1, a + 1);
    }
  }
  computeFaceNormals(new Float32Array(b.positions), new Uint32Array(b.indices), new Float32Array(b.normals));
  return { name: "capsule", primitives: [b.finish(materialIndex)] };
}

function phiSafe(ny: number): number {
  return Math.acos(Math.min(1, Math.max(-1, ny)));
}

export interface TerrainOptions {
  size: number;
  resolution: number;
  heightScale?: number;
  heightAt?: (x: number, z: number) => number;
}

export function terrainHeight(x: number, z: number, heightScale = 4): number {
  return fbm2D(x * 0.02, z * 0.02, 5, 2.1, 0.5) * heightScale + fbm2D(x * 0.1, z * 0.1, 2) * heightScale * 0.15;
}

export function createTerrain(options: TerrainOptions): MeshData {
  const { size, resolution } = options;
  const heightScale = options.heightScale ?? 4;
  const heightAt = options.heightAt ?? ((x: number, z: number) => terrainHeight(x, z, heightScale));
  const b = new PrimitiveBuilder();
  const row = resolution + 1;
  for (let zi = 0; zi <= resolution; zi++) {
    for (let xi = 0; xi <= resolution; xi++) {
      const x = -size / 2 + (xi / resolution) * size;
      const z = -size / 2 + (zi / resolution) * size;
      b.vertex(x, heightAt(x, z), z, 0, 1, 0, xi / resolution * 16, zi / resolution * 16);
    }
  }
  for (let z = 0; z < resolution; z++) {
    for (let x = 0; x < resolution; x++) {
      const a = z * row + x;
      b.quad(a, a + row, a + row + 1, a + 1);
    }
  }
  return { name: "terrain", primitives: [b.finish(0)] };
}

export function createWaterPlane(size = 60, segments = 48): MeshData {
  const b = new PrimitiveBuilder();
  const row = segments + 1;
  for (let zi = 0; zi <= segments; zi++) {
    for (let xi = 0; xi <= segments; xi++) {
      const x = -size / 2 + (xi / segments) * size;
      const z = -size / 2 + (zi / segments) * size;
      b.vertex(x, 0, z, 0, 1, 0, xi / segments * 8, zi / segments * 8);
    }
  }
  for (let z = 0; z < segments; z++) {
    for (let x = 0; x < segments; x++) {
      const a = z * row + x;
      b.quad(a, a + row, a + row + 1, a + 1);
    }
  }
  return { name: "water", primitives: [b.finish(0)] };
}

export function createTree(trunkHeight = 3, trunkRadius = 0.25, foliageRadius = 1.8, foliageLevels = 3): MeshData {
  const trunk = new PrimitiveBuilder();
  const seg = 8;
  const row = seg + 1;
  for (let ring = 0; ring <= 1; ring++) {
    const y = ring * trunkHeight;
    for (let s = 0; s <= seg; s++) {
      const theta = (s / seg) * Math.PI * 2;
      trunk.vertex(Math.cos(theta) * trunkRadius, y, Math.sin(theta) * trunkRadius, Math.cos(theta), 0, Math.sin(theta), s / seg, ring);
    }
  }
  for (let s = 0; s < seg; s++) {
    const a = s;
    trunk.quad(a, a + row, a + row + 1, a + 1);
  }
  const capTop = trunk.vertex(0, trunkHeight + 0.15, 0, 0, 1, 0, 0.5, 0.5);
  for (let s = 0; s < seg; s++) trunk.triangle(s + row, s + row + 1, capTop);

  const foliage = new PrimitiveBuilder();
  for (let level = 0; level < foliageLevels; level++) {
    const t = level / Math.max(1, foliageLevels - 1);
    const cy = trunkHeight * (0.55 + t * 0.55);
    const r = foliageRadius * (1 - t * 0.55);
    const base = foliage.positions.length / 3;
    for (let ring = 0; ring <= 2; ring++) {
      const phi = (ring / 2) * Math.PI;
      const ry = Math.cos(phi) * r * 0.8;
      const rr = Math.sin(phi) * r;
      for (let s = 0; s <= seg; s++) {
        const theta = (s / seg) * Math.PI * 2;
        foliage.vertex(
          Math.cos(theta) * rr,
          cy + ry + (ring === 2 ? r * 0.9 : 0),
          Math.sin(theta) * rr,
          Math.cos(theta) * Math.sin(phi),
          Math.cos(phi),
          Math.sin(theta) * Math.sin(phi),
          s / seg,
          ring / 2,
        );
      }
    }
    for (let ring = 0; ring < 2; ring++) {
      for (let s = 0; s < seg; s++) {
        const a = base + ring * row + s;
        foliage.quad(a, a + row, a + row + 1, a + 1);
      }
    }
  }
  return { name: "tree", primitives: [trunk.finish(0), foliage.finish(1)] };
}
