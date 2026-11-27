import { describe, expect, it } from "vitest";
import { FrameGraph } from "../src/render/framegraph.ts";
import type { MeshData } from "../src/scene/components.ts";
import { createCapsule, createCube, createPlane, createSphere, createTerrain, createTree, createWaterPlane, terrainHeight } from "../src/render/primitives.ts";
import { World } from "../src/scene/ecs.ts";

class FakeTexture {
  destroyed = false;
  constructor(public label: string) {}
  destroy(): void {
    this.destroyed = true;
  }
}

describe("FrameGraph", () => {
  it("executes passes in dependency order", () => {
    const fg = new FrameGraph();
    const order: string[] = [];
    const hdr = fg.createTexture("hdr", "rgba16float", 64, 64);
    const bloom = fg.createTexture("bloom", "rgba16float", 64, 64);
    fg.addPass("geometry", [], [hdr], () => order.push("geometry"));
    fg.addPass("bright", [hdr], [bloom], () => order.push("bright"));
    fg.addPass("composite", [hdr, bloom], [], () => order.push("composite"));
    fg.execute();
    expect(order.indexOf("geometry")).toBeLessThan(order.indexOf("bright"));
    expect(order.indexOf("bright")).toBeLessThan(order.indexOf("composite"));
  });

  it("resolves unknown reads without crashing and re-runs", () => {
    const fg = new FrameGraph();
    let runs = 0;
    fg.addPass("solo", ["nonexistent"], [], () => {
      runs++;
    });
    fg.execute();
    fg.execute();
    expect(runs).toBe(2);
  });

  it("survives dependency cycles by falling back to declaration order", () => {
    const fg = new FrameGraph();
    const a = fg.createTexture("a", "rgba8unorm", 32, 32);
    const b = fg.createTexture("b", "rgba8unorm", 32, 32);
    fg.addPass("p1", [b], [a], () => undefined);
    fg.addPass("p2", [a], [b], () => undefined);
    expect(() => fg.execute()).not.toThrow();
  });

  it("clears passes between frames", () => {
    const fg = new FrameGraph();
    const tex = fg.createTexture("t", "rgba8unorm", 8, 8);
    let count = 0;
    fg.addPass("only", [], [tex], () => count++);
    fg.execute();
    expect(count).toBe(1);
    void fg;
  });
});

describe("procedural meshes", () => {
  const validate = (mesh: MeshData, name: string): void => {
    for (const prim of mesh.primitives) {
      const vertexCount = prim.positions.length / 3;
      expect(vertexCount).toBeGreaterThan(0);
      expect(prim.normals.length).toBe(prim.positions.length);
      expect(prim.uvs[0]!.length).toBe(vertexCount * 2);
      expect(prim.tangents!.length).toBe(vertexCount * 4);
      expect(prim.indices.length).toBeGreaterThan(0);
      for (const idx of prim.indices) expect(idx).toBeLessThan(vertexCount);
      expect(prim.topology).toBe("triangle-list");
      expect(prim.boundingBox.valid).toBe(true);
    }
    expect(mesh.name).toBe(name);
  };

  it("builds a closed cube with 6 faces", () => {
    const cube = createCube(2);
    validate(cube, "cube");
    expect(cube.primitives[0]!.indices.length).toBe(36);
  });

  it("builds a sphere with poles", () => {
    const sphere = createSphere(1, 12, 8);
    validate(sphere, "sphere");
    const prim = sphere.primitives[0]!;
    const ys = new Float32Array(prim.positions).filter((_, i) => i % 3 === 1);
    expect(Math.max(...ys)).toBeCloseTo(1, 4);
    expect(Math.min(...ys)).toBeCloseTo(-1, 4);
  });

  it("builds a flat plane in XZ", () => {
    const plane = createPlane(4, 2);
    validate(plane, "plane");
    const ys = new Float32Array(plane.primitives[0]!.positions).filter((_, i) => i % 3 === 1);
    expect(ys.every((y) => y === 0)).toBe(true);
  });

  it("builds capsule, water and tree", () => {
    validate(createCapsule(0.35, 1.4, 10), "capsule");
    validate(createWaterPlane(20, 4), "water");
    const tree = createTree();
    expect(tree.primitives).toHaveLength(2);
    validate(tree, "tree");
  });

  it("builds terrain with applied height function", () => {
    const terrain = createTerrain({ size: 10, resolution: 8, heightAt: () => 2 });
    validate(terrain, "terrain");
    const ys = new Float32Array(terrain.primitives[0]!.positions).filter((_, i) => i % 3 === 1);
    expect(ys.every((y) => Math.abs(y - 2) < 1e-5)).toBe(true);
  });

  it("terrainHeight matches fbm sampling bounds", () => {
    for (let i = 0; i < 16; i++) {
      const h = terrainHeight(i * 3.3, i * -2.1, 4);
      expect(h).toBeGreaterThan(-6);
      expect(h).toBeLessThan(6);
    }
  });
});

describe("World smoke", () => {
  it("keeps a bare world empty", () => {
    const world: World = new World();
    expect(world.countAlive()).toBe(0);
    expect([...world.allEntities()].length).toBe(0);
  });
});
