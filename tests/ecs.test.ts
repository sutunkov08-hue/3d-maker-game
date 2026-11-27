import { beforeEach, describe, expect, it } from "vitest";
import { World, defineComponent, type ComponentType } from "../src/scene/ecs.ts";
import { Transform, setLocalPosition, setLocalScale, updateAllTransforms } from "../src/scene/transform.ts";

interface PositionData {
  x: number;
  y: number;
}
interface VelocityData {
  vx: number;
}
interface TagData {
  flag: boolean;
}

const Position: ComponentType<PositionData> = defineComponent("Position", () => ({ x: 0, y: 0 }));
const Velocity: ComponentType<VelocityData> = defineComponent("Velocity", () => ({ vx: 1 }));
const Tag: ComponentType<TagData> = defineComponent("Tag", () => ({ flag: true }));

describe("World / ECS", () => {
  let world: World;

  beforeEach(() => {
    world = new World();
  });

  it("creates named entities", () => {
    const e = world.createEntity("Player");
    expect(world.isAlive(e)).toBe(true);
    expect(world.name(e)).toBe("Player");
    expect(world.countAlive()).toBe(1);
  });

  it("adds components and reads typed data", () => {
    const e = world.createEntity();
    world.add(e, Position);
    const p = world.get(e, Position);
    expect(p).toBeDefined();
    p!.x = 42;
    expect(world.get(e, Position)!.x).toBe(42);
    expect(world.has(e, Position)).toBe(true);
    expect(world.has(e, Velocity)).toBe(false);
  });

  it("queries require all components (archetype storage)", () => {
    const a = world.createEntity("a");
    world.add(a, Position);
    world.add(a, Velocity);
    const b = world.createEntity("b");
    world.add(b, Position);
    const c = world.createEntity("c");
    world.add(c, Velocity);

    const query = world.query(Position, Velocity);
    const matches = [...world.iterate(query)].map(([e]) => e);
    expect(matches).toContain(a);
    expect(matches).not.toContain(b);
    expect(matches).not.toContain(c);
  });

  it("moves entities between archetypes on component add", () => {
    const e = world.createEntity();
    world.add(e, Position);
    expect(world.archetypeCount()).toBeGreaterThanOrEqual(1);
    world.add(e, Velocity);
    expect(world.has(e, Position)).toBe(true);
    expect(world.has(e, Velocity)).toBe(true);
    const p = world.get(e, Position)!;
    p.x = 7;
    expect(world.get(e, Position)!.x).toBe(7);
  });

  it("destroy removes the entity from all queries", () => {
    const e = world.createEntity();
    world.add(e, Position);
    world.add(e, Velocity);
    world.destroyEntity(e);
    expect(world.isAlive(e)).toBe(false);
    expect(world.countAlive()).toBe(0);
    const query = world.query(Position, Velocity);
    expect([...world.iterate(query)]).toHaveLength(0);
  });

  it("reuses component storage rows without leaking state", () => {
    const e1 = world.createEntity();
    world.add(e1, Position);
    world.get(e1, Position)!.x = 99;
    world.destroyEntity(e1);
    const e2 = world.createEntity();
    world.add(e2, Position);
    expect(world.get(e2, Position)!.x).toBe(0);
  });

  it("supports parent-child hierarchy and childEntities", () => {
    const parent = world.createEntity("parent");
    const child = world.createEntity("child", parent);
    expect(world.parent(child)).toBe(parent);
    const children = [...world.childEntities(parent)];
    expect(children).toContain(child);
  });
});

describe("Transform hierarchy", () => {
  let world: World;

  beforeEach(() => {
    world = new World();
  });

  it("propagates world matrices to children", () => {
    const parent = world.createEntity("parent");
    world.add(parent, Transform);
    const child = world.createEntity("child", parent);
    world.add(child, Transform);

    setLocalPosition(world, parent, 10, 0, 0);
    setLocalPosition(world, child, 0, 5, 0);
    setLocalScale(world, child, new Float32Array([2, 2, 2]));
    updateAllTransforms(world);

    const ct = world.get(child, Transform)!;
    const pt = world.get(parent, Transform)!;
    expect(pt.worldMatrix[12]).toBeCloseTo(10, 5);
    expect(ct.worldMatrix[12]).toBeCloseTo(10, 5);
    expect(ct.worldMatrix[13]).toBeCloseTo(5, 5);
    expect(ct.worldMatrix[0]).toBeCloseTo(2, 5);
  });

  it("marks subtree dirty on parent move", () => {
    const parent = world.createEntity("parent");
    world.add(parent, Transform);
    const child = world.createEntity("child", parent);
    world.add(child, Transform);
    setLocalPosition(world, parent, 1, 1, 1);
    const ct = world.get(child, Transform)!;
    expect(ct.dirty).toBe(true);
  });
});
