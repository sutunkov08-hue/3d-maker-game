import { Logger } from "../core/log.ts";
import { AABB, M4, V3 } from "../core/math.ts";
import type { MeshData, MeshPrimitive } from "../scene/components.ts";
import type { Loader } from "./assets.ts";

const log = new Logger("GLTF");

const SUPPORTED_EXTENSIONS = new Set(["KHR_mesh_quantization"]);

interface GltfAsset {
  asset: { version: string; extensionsUsed?: string[] };
  scene?: number;
  scenes?: Array<{ nodes?: number[] }>;
  nodes?: GltfNode[];
  meshes?: GltfMesh[];
  accessors?: GltfAccessor[];
  bufferViews?: GltfBufferView[];
  buffers?: Array<{ byteLength: number; uri?: string }>;
  materials?: Array<{ name?: string; pbrMetallicRoughness?: Record<string, number | number[]> }>;
  extensionsRequired?: string[];
  extensionsUsed?: string[];
}

interface GltfNode {
  name?: string;
  mesh?: number;
  children?: number[];
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}

interface GltfMesh {
  name?: string;
  primitives: Array<{
    attributes: Record<string, number>;
    indices?: number;
    material?: number;
    mode?: number;
  }>;
}

interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: "SCALAR" | "VEC2" | "VEC3" | "VEC4" | "MAT4";
  normalized?: boolean;
  min?: number[];
  max?: number[];
}

interface GltfBufferView {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride?: number;
}

const COMPONENT_TYPE = {
  BYTE: 5120,
  UNSIGNED_BYTE: 5121,
  SHORT: 5122,
  UNSIGNED_SHORT: 5123,
  UNSIGNED_INT: 5125,
  FLOAT: 5126,
} as const;

const TYPE_COMPONENTS: Record<GltfAccessor["type"], number> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT4: 16,
};

export interface GltfResult {
  meshes: MeshData[];
  nodeTransforms: Array<{ name: string; meshIndex: number | null; matrix: Float32Array }>;
}

function decodeDataUri(uri: string): ArrayBuffer {
  const comma = uri.indexOf(",");
  const base64 = uri.slice(comma + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function parseGlb(buffer: ArrayBuffer): { json: GltfAsset; binary: ArrayBuffer | null } {
  const view = new DataView(buffer);
  const magic = view.getUint32(0, true);
  if (magic !== 0x46546c67) throw new Error("not a GLB file (bad magic)");
  const version = view.getUint32(4, true);
  if (version !== 2) throw new Error(`unsupported GLB version ${version}`);
  let offset = 12;
  let json: GltfAsset | null = null;
  let binary: ArrayBuffer | null = null;
  while (offset < buffer.byteLength) {
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    offset += 8;
    const chunk = buffer.slice(offset, offset + chunkLength);
    offset += chunkLength;
    if (chunkType === 0x4e4f534a) {
      json = JSON.parse(new TextDecoder().decode(chunk)) as GltfAsset;
    } else if (chunkType === 0x004e4942) {
      binary = chunk;
    }
  }
  if (!json) throw new Error("GLB missing JSON chunk");
  return { json, binary };
}

function accessorComponents(accessor: GltfAccessor): number {
  return TYPE_COMPONENTS[accessor.type];
}

function readAccessor(
  accessor: GltfAccessor,
  bufferViews: GltfBufferView[],
  buffers: ArrayBuffer[],
): Float32Array | Uint16Array | Uint32Array {
  if (accessor.bufferView === undefined) {
    return new Float32Array(accessor.count * accessorComponents(accessor));
  }
  const view = bufferViews[accessor.bufferView];
  const bytes = new Uint8Array(buffers[view.buffer]);
  const byteOffset = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const components = accessorComponents(accessor);
  switch (accessor.componentType) {
    case COMPONENT_TYPE.FLOAT:
      return new Float32Array(bytes.buffer.slice(byteOffset, byteOffset + accessor.count * components * 4));
    case COMPONENT_TYPE.UNSIGNED_SHORT:
      return new Uint16Array(bytes.buffer.slice(byteOffset, byteOffset + accessor.count * components * 2));
    case COMPONENT_TYPE.UNSIGNED_INT:
      return new Uint32Array(bytes.buffer.slice(byteOffset, byteOffset + accessor.count * components * 4));
    case COMPONENT_TYPE.UNSIGNED_BYTE: {
      const raw = new Uint8Array(bytes.buffer.slice(byteOffset, byteOffset + accessor.count * components));
      if (accessor.normalized) {
        const f = new Float32Array(raw.length);
        for (let i = 0; i < raw.length; i++) f[i] = raw[i] / 255;
        return f;
      }
      return new Uint32Array(raw.length).map((_, i) => raw[i]);
    }
    case COMPONENT_TYPE.SHORT: {
      const raw = new Int16Array(bytes.buffer.slice(byteOffset, byteOffset + accessor.count * components * 2));
      if (accessor.normalized) {
        const f = new Float32Array(raw.length);
        for (let i = 0; i < raw.length; i++) f[i] = Math.max(raw[i] / 32767, -1);
        return f;
      }
      return new Uint32Array(raw.length).map((_, i) => raw[i]);
    }
    case COMPONENT_TYPE.BYTE: {
      const raw = new Int8Array(bytes.buffer.slice(byteOffset, byteOffset + accessor.count * components));
      if (accessor.normalized) {
        const f = new Float32Array(raw.length);
        for (let i = 0; i < raw.length; i++) f[i] = Math.max(raw[i] / 127, -1);
        return f;
      }
      return new Uint32Array(raw.length).map((_, i) => raw[i]);
    }
    default:
      throw new Error(`unsupported accessor componentType ${accessor.componentType}`);
  }
}

function computeTangents(positions: Float32Array, normals: Float32Array, uvs: Float32Array, indices: Uint32Array): Float32Array {
  const count = positions.length / 3;
  const tangents = new Float32Array(count * 4);
  const tan1 = new Float32Array(count * 3);
  const triCount = indices.length / 3;
  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];
    const x0 = positions[i0 * 3], y0 = positions[i0 * 3 + 1], z0 = positions[i0 * 3 + 2];
    const x1 = positions[i1 * 3], y1 = positions[i1 * 3 + 1], z1 = positions[i1 * 3 + 2];
    const x2 = positions[i2 * 3], y2 = positions[i2 * 3 + 1], z2 = positions[i2 * 3 + 2];
    const u0 = uvs[i0 * 2], v0 = uvs[i0 * 2 + 1];
    const u1 = uvs[i1 * 2], v1 = uvs[i1 * 2 + 1];
    const u2 = uvs[i2 * 2], v2 = uvs[i2 * 2 + 1];
    const d1x = x1 - x0, d1y = y1 - y0, d1z = z1 - z0;
    const d2x = x2 - x0, d2y = y2 - y0, d2z = z2 - z0;
    const du1 = u1 - u0, dv1 = v1 - v0;
    const du2 = u2 - u0, dv2 = v2 - v0;
    const det = du1 * dv2 - du2 * dv1;
    if (Math.abs(det) < 1e-12) continue;
    const r = 1 / det;
    const tx = (dv2 * d1x - dv1 * d2x) * r;
    const ty = (dv2 * d1y - dv1 * d2y) * r;
    const tz = (dv2 * d1z - dv1 * d2z) * r;
    for (const i of [i0, i1, i2]) {
      tan1[i * 3] += tx;
      tan1[i * 3 + 1] += ty;
      tan1[i * 3 + 2] += tz;
    }
  }
  for (let i = 0; i < count; i++) {
    const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
    let tx = tan1[i * 3], ty = tan1[i * 3 + 1], tz = tan1[i * 3 + 2];
    const dot = nx * tx + ny * ty + nz * tz;
    tx -= nx * dot; ty -= ny * dot; tz -= nz * dot;
    const len = Math.hypot(tx, ty, tz);
    if (len > 1e-8) {
      tangents[i * 4] = tx / len;
      tangents[i * 4 + 1] = ty / len;
      tangents[i * 4 + 2] = tz / len;
    } else {
      const up = Math.abs(nz) < 0.999 ? V3.create(0, 0, 1) : V3.create(1, 0, 0);
      const cross = V3.cross(new Float32Array(3), new Float32Array([nx, ny, nz]), up);
      V3.normalize(cross, cross);
      tangents[i * 4] = cross[0];
      tangents[i * 4 + 1] = cross[1];
      tangents[i * 4 + 2] = cross[2];
    }
    tangents[i * 4 + 3] = 1;
  }
  return tangents;
}

function nodeMatrix(node: GltfNode): Float32Array {
  if (node.matrix && node.matrix.length === 16) return new Float32Array(node.matrix);
  const t = node.translation ?? [0, 0, 0];
  const r = node.rotation ?? [0, 0, 0, 1];
  const s = node.scale ?? [1, 1, 1];
  const m = M4.create();
  M4.fromRotationTranslationScale(m, new Float32Array(r), new Float32Array(t), new Float32Array(s));
  return m;
}

export class GLTFMeshLoader implements Loader<MeshData> {
  extensions = ["gltf", "glb"];

  async load(buffer: ArrayBuffer, key: string): Promise<MeshData> {
    const result = await this.loadDocument(buffer, key);
    const combined = result.meshes[0] ?? { primitives: [], name: key };
    return combined;
  }

  async loadDocument(buffer: ArrayBuffer, key: string): Promise<GltfResult> {
    const isGlb = key.toLowerCase().endsWith(".glb") || (buffer.byteLength > 12 && new DataView(buffer).getUint32(0, true) === 0x46546c67);
    let json: GltfAsset;
    let binary: ArrayBuffer | null = null;
    if (isGlb) {
      const parsed = parseGlb(buffer);
      json = parsed.json;
      binary = parsed.binary;
    } else {
      json = JSON.parse(new TextDecoder().decode(buffer)) as GltfAsset;
    }

    const required = json.extensionsRequired ?? [];
    for (const ext of required) {
      if (!SUPPORTED_EXTENSIONS.has(ext)) throw new Error(`unsupported required glTF extension: ${ext}`);
    }

    const buffers: ArrayBuffer[] = [];
    for (const buf of json.buffers ?? []) {
      if (buf.uri) {
        if (buf.uri.startsWith("data:")) buffers.push(decodeDataUri(buf.uri));
        else throw new Error(`external buffer uri not supported in single-file loading: ${buf.uri}`);
      } else if (binary) {
        buffers.push(binary);
      } else {
        throw new Error("gltf buffer without uri and no GLB binary chunk");
      }
    }
    const views = json.bufferViews ?? [];
    const accessors = json.accessors ?? [];

    const meshes: MeshData[] = [];
    for (const mesh of json.meshes ?? []) {
      const primitives: MeshPrimitive[] = [];
      for (const prim of mesh.primitives) {
        if (prim.mode !== undefined && prim.mode !== 4) {
          log.warn(`skipping primitive with mode ${prim.mode} (only triangles)`);
          continue;
        }
        const posAccessor = accessors[prim.attributes.POSITION];
        const normAccessor = accessors[prim.attributes.NORMAL];
        const uvAccessor = accessors[prim.attributes.TEXCOORD_0];
        const tanAccessor = accessors[prim.attributes.TANGENT];
        const colAccessor = accessors[prim.attributes.COLOR_0];
        const jointAccessor = accessors[prim.attributes.JOINTS_0];
        const weightAccessor = accessors[prim.attributes.WEIGHTS_0];
        if (!posAccessor) throw new Error("primitive without POSITION");
        const positions = readAccessor(posAccessor, views, buffers) as Float32Array;
        const vertexCount = posAccessor.count;
        const normals = normAccessor
          ? (readAccessor(normAccessor, views, buffers) as Float32Array)
          : this.generateNormals(positions, (readAccessor(accessors[prim.indices!], views, buffers) as Uint32Array | Uint16Array));
        const uvs = uvAccessor
          ? [readAccessor(uvAccessor, views, buffers) as Float32Array]
          : [new Float32Array(vertexCount * 2)];
        const indices = prim.indices !== undefined
          ? this.toUint32(readAccessor(accessors[prim.indices], views, buffers))
          : this.range(vertexCount);
        const boundingBox = new AABB();
        for (let i = 0; i < vertexCount; i++) {
          boundingBox.expandPoint([positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]);
        }
        primitives.push({
          positions,
          normals,
          tangents: tanAccessor ? (readAccessor(tanAccessor, views, buffers) as Float32Array) : computeTangents(positions, normals, uvs[0], indices),
          uvs,
          colors: colAccessor ? (readAccessor(colAccessor, views, buffers) as Float32Array) : null,
          joints: jointAccessor ? (readAccessor(jointAccessor, views, buffers) as Uint16Array) : null,
          weights: weightAccessor ? (readAccessor(weightAccessor, views, buffers) as Float32Array) : null,
          indices,
          materialIndex: prim.material ?? 0,
          topology: "triangle-list",
          boundingBox,
        });
      }
      meshes.push({ primitives, name: mesh.name ?? `mesh-${meshes.length}` });
    }

    const nodeTransforms: Array<{ name: string; meshIndex: number | null; matrix: Float32Array }> = [];
    const walk = (index: number, parent: Float32Array | null) => {
      const node = (json.nodes ?? [])[index];
      if (!node) return;
      const local = nodeMatrix(node);
      const world = parent ? M4.multiply(M4.create(), parent, local) : local;
      nodeTransforms.push({ name: node.name ?? `node-${index}`, meshIndex: node.mesh ?? null, matrix: world });
      for (const child of node.children ?? []) walk(child, world);
    };
    const scene = json.scenes?.[json.scene ?? 0];
    for (const root of scene?.nodes ?? []) walk(root, null);

    return { meshes, nodeTransforms };
  }

  private toUint32(data: Float32Array | Uint16Array | Uint32Array): Uint32Array {
    if (data instanceof Uint32Array) return data;
    const out = new Uint32Array(data.length);
    for (let i = 0; i < data.length; i++) out[i] = data[i];
    return out;
  }

  private range(count: number): Uint32Array {
    const out = new Uint32Array(count);
    for (let i = 0; i < count; i++) out[i] = i;
    return out;
  }

  private generateNormals(positions: Float32Array, indices: Uint32Array | Uint16Array): Float32Array {
    const normals = new Float32Array(positions.length);
    const triCount = indices.length / 3;
    for (let t = 0; t < triCount; t++) {
      const i0 = indices[t * 3];
      const i1 = indices[t * 3 + 1];
      const i2 = indices[t * 3 + 2];
      const ax = positions[i1 * 3] - positions[i0 * 3];
      const ay = positions[i1 * 3 + 1] - positions[i0 * 3 + 1];
      const az = positions[i1 * 3 + 2] - positions[i0 * 3 + 2];
      const bx = positions[i2 * 3] - positions[i0 * 3];
      const by = positions[i2 * 3 + 1] - positions[i0 * 3 + 1];
      const bz = positions[i2 * 3 + 2] - positions[i0 * 3 + 2];
      const nx = ay * bz - az * by;
      const ny = az * bx - ax * bz;
      const nz = ax * by - ay * bx;
      for (const i of [i0, i1, i2]) {
        normals[i * 3] += nx;
        normals[i * 3 + 1] += ny;
        normals[i * 3 + 2] += nz;
      }
    }
    const count = normals.length / 3;
    for (let i = 0; i < count; i++) {
      V3.normalize(new Float32Array(normals.buffer, i * 12, 3), new Float32Array(normals.buffer, i * 12, 3));
    }
    return normals;
  }
}

export function normalMatrix(out: Float32Array, m: Float32Array): Float32Array {
  const inv = M4.invert(M4.create(), m);
  if (!inv) {
    M4.identity(out);
    return out;
  }
  out[0] = inv[0]; out[1] = inv[4]; out[2] = inv[8];
  out[3] = 0;
  out[4] = inv[1]; out[5] = inv[5]; out[6] = inv[9];
  out[7] = 0;
  out[8] = inv[2]; out[9] = inv[6]; out[10] = inv[10];
  out[11] = 0;
  out[12] = 0; out[13] = 0; out[14] = 0; out[15] = 1;
  return out;
}

export function flattenMesh(data: MeshData, matrix: Float32Array): MeshData {
  const normalMatrixM = normalMatrix(M4.create(), matrix);
  const primitives = data.primitives.map((prim) => {
    const positions = new Float32Array(prim.positions.length);
    const normals = new Float32Array(prim.normals.length);
    for (let i = 0; i < positions.length; i += 3) {
      const p = V3.transformPoint(new Float32Array(3), matrix, V3.create(prim.positions[i], prim.positions[i + 1], prim.positions[i + 2]));
      positions[i] = p[0]; positions[i + 1] = p[1]; positions[i + 2] = p[2];
      const n = V3.transformDirection(new Float32Array(3), normalMatrixM, V3.create(prim.normals[i], prim.normals[i + 1], prim.normals[i + 2]));
      V3.normalize(n, n);
      normals[i] = n[0]; normals[i + 1] = n[1]; normals[i + 2] = n[2];
    }
    const bounds = new AABB();
    for (let i = 0; i < positions.length; i += 3) bounds.expandPoint([positions[i], positions[i + 1], positions[i + 2]]);
    return { ...prim, positions, normals, boundingBox: bounds };
  });
  return { primitives, name: data.name };
}
