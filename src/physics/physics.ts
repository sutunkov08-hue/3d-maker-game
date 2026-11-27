import RAPIER from "@dimforge/rapier3d-compat";
import { Logger } from "../core/log.ts";
import { V3 } from "../core/math.ts";
import { World, type Entity } from "../scene/ecs.ts";
import {
  CharacterController,
  Collider,
  RigidBody,
  type ColliderShape,
} from "../scene/components.ts";
import { Transform, updateAllTransforms } from "../scene/transform.ts";

const log = new Logger("Physics");

export type CollisionEvent = {
  a: Entity;
  b: Entity;
  position: [number, number, number];
  impulse: number;
};

export interface RaycastHit {
  entity: Entity | null;
  point: [number, number, number];
  normal: [number, number, number];
  distance: number;
}

const FIXED_DT = 1 / 60;
const MAX_SUBSTEPS = 5;

function setEntityPosition(world: World, entity: Entity, x: number, y: number, z: number): void {
  const t = world.get(entity, Transform);
  if (!t) return;
  t.position[0] = x;
  t.position[1] = y;
  t.position[2] = z;
  t.dirty = true;
}

export class PhysicsWorld {
  rapier: typeof RAPIER | null = null;
  private world: RAPIER.World | null = null;
  private entityByHandle = new Map<number, Entity>();
  private handleByEntity = new Map<Entity, number>();
  private controllers = new Map<Entity, RAPIER.KinematicCharacterController>();
  private controllerBodies = new Map<Entity, RAPIER.RigidBody>();
  private pendingEvents: CollisionEvent[] = [];
  private accumulator = 0;
  private lastAlpha = 0;
  private eventQueue: RAPIER.EventQueue | null = null;
  ready = false;

  async init(): Promise<void> {
    if (this.ready) return;
    await RAPIER.init();
    this.rapier = RAPIER;
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = FIXED_DT;
    this.eventQueue = new RAPIER.EventQueue(true);
    this.ready = true;
    log.info(`Rapier ${RAPIER.version()} initialized (WASM)`);
  }

  private get physics(): RAPIER.World {
    if (!this.world) throw new Error("PhysicsWorld not initialized; call init() first");
    return this.world;
  }

  get gravity(): [number, number, number] {
    const g = this.physics.gravity;
    return [g.x, g.y, g.z];
  }

  setGravity(g: [number, number, number]): void {
    this.physics.gravity = { x: g[0], y: g[1], z: g[2] };
  }

  private shapeToColliderDesc(shape: ColliderShape): RAPIER.ColliderDesc {
    switch (shape.type) {
      case "box":
        return RAPIER.ColliderDesc.cuboid(shape.halfExtent[0], shape.halfExtent[1], shape.halfExtent[2]);
      case "sphere":
        return RAPIER.ColliderDesc.ball(shape.radius);
      case "capsule":
        return RAPIER.ColliderDesc.capsule(shape.halfHeight, shape.radius);
      case "cylinder":
        return RAPIER.ColliderDesc.cylinder(shape.halfHeight, shape.radius);
      case "hull": {
        const vertices = new Float32Array(shape.points);
        return RAPIER.ColliderDesc.convexHull(vertices) ?? RAPIER.ColliderDesc.ball(0.5);
      }
      case "trimesh":
        return RAPIER.ColliderDesc.trimesh(new Float32Array(shape.positions), new Uint32Array(shape.indices));
    }
  }

  registerBody(world: World, entity: Entity): void {
    if (!this.ready || !this.rapier) return;
    if (this.handleByEntity.has(entity)) return;
    const rb = world.get(entity, RigidBody);
    const col = world.get(entity, Collider);
    const transform = world.get(entity, Transform);
    if (!transform) return;

    const pos = V3.create(transform.worldMatrix[12], transform.worldMatrix[13], transform.worldMatrix[14]);
    const bodyDesc =
      rb?.bodyType === "static"
        ? RAPIER.RigidBodyDesc.fixed()
        : rb?.bodyType === "kinematic"
          ? RAPIER.RigidBodyDesc.kinematicPositionBased()
          : RAPIER.RigidBodyDesc.dynamic();
    bodyDesc.setTranslation(pos[0], pos[1], pos[2]);
    if (rb) {
      bodyDesc.setLinearDamping(rb.linearDamping);
      bodyDesc.setAngularDamping(rb.angularDamping);
      bodyDesc.setGravityScale(rb.gravityScale);
      bodyDesc.setCcdEnabled(rb.ccd);
      bodyDesc.setAdditionalMass(rb.mass);
    }
    const body = this.physics.createRigidBody(bodyDesc);
    if (rb && rb.bodyType === "dynamic") {
      body.setEnabledRotations(true, true, true, true);
    }

    if (col) {
      const colliderDesc = this.shapeToColliderDesc(col.shape);
      colliderDesc.setFriction(col.friction);
      colliderDesc.setRestitution(col.restitution);
      colliderDesc.setSensor(rb?.isSensor ?? false);
      colliderDesc.setTranslation(col.offset[0], col.offset[1], col.offset[2]);
      this.physics.createCollider(colliderDesc, body);
    }

    const handle = body.handle;
    if (rb) rb.handle = handle;
    if (col) col.handle = handle;
    this.entityByHandle.set(handle, entity);
    this.handleByEntity.set(entity, handle);
  }

  registerCharacter(world: World, entity: Entity): void {
    if (!this.ready || !this.rapier) return;
    if (this.controllers.has(entity)) return;
    const cc = world.get(entity, CharacterController);
    const transform = world.get(entity, Transform);
    if (!cc || !transform) return;

    const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
      transform.worldMatrix[12],
      transform.worldMatrix[13],
      transform.worldMatrix[14],
    );
    const body = this.physics.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.capsule(cc.halfHeight, cc.radius);
    const collider = this.physics.createCollider(colliderDesc, body);
    const controller = this.physics.createCharacterController(0.02);
    controller.enableAutostep(cc.stepOffset, cc.stepOffset * 0.4, true);
    controller.enableSnapToGround(0.4);
    controller.setApplyImpulsesToDynamicBodies(true);
    controller.setCharacterMass(80);
    const slopeRadians = cc.slopeLimit;
    controller.setMaxSlopeClimbAngle(slopeRadians);
    controller.setMinSlopeSlideAngle(Math.max(slopeRadians - 0.15, 0.2));
    this.controllers.set(entity, controller);
    this.controllerBodies.set(entity, body);
    cc.handle = collider.handle;
    cc.verticalVelocity = 0;
  }

  unregister(entity: Entity): void {
    const handle = this.handleByEntity.get(entity);
    if (handle !== undefined) {
      const body = this.physics.getRigidBody(handle);
      if (body) this.physics.removeRigidBody(body);
      this.entityByHandle.delete(handle);
      this.handleByEntity.delete(entity);
    }
    const controller = this.controllers.get(entity);
    if (controller) {
      const body = this.controllerBodies.get(entity);
      if (body) this.physics.removeRigidBody(body);
      this.controllers.delete(entity);
      this.controllerBodies.delete(entity);
    }
  }

  applyImpulse(entity: Entity, impulse: [number, number, number]): boolean {
    const handle = this.handleByEntity.get(entity);
    if (handle === undefined) return false;
    const body = this.physics.getRigidBody(handle);
    if (!body) return false;
    body.applyImpulse({ x: impulse[0], y: impulse[1], z: impulse[2] }, true);
    return true;
  }

  setLinearVelocity(entity: Entity, velocity: [number, number, number]): boolean {
    const handle = this.handleByEntity.get(entity);
    if (handle === undefined) return false;
    const body = this.physics.getRigidBody(handle);
    if (!body) return false;
    body.setLinvel({ x: velocity[0], y: velocity[1], z: velocity[2] }, true);
    return true;
  }

  raycast(origin: [number, number, number], dir: [number, number, number], maxToi: number, exclude?: Entity): RaycastHit | null {
    if (!this.ready) return null;
    const ray = new RAPIER.Ray({ x: origin[0], y: origin[1], z: origin[2] }, { x: dir[0], y: dir[1], z: dir[2] });
    const excluded = exclude !== undefined ? this.handleByEntity.get(exclude) : undefined;
    const excludedBody = excluded !== undefined ? this.physics.getRigidBody(excluded) : undefined;
    const hit = this.physics.castRayAndGetNormal(ray, maxToi, true, undefined, undefined, undefined, excludedBody);
    if (!hit) return null;
    const colliderHandle = hit.collider.handle;
    const entity = this.entityByHandle.get(colliderHandle) ?? null;
    return {
      entity,
      point: [origin[0] + dir[0] * hit.timeOfImpact, origin[1] + dir[1] * hit.timeOfImpact, origin[2] + dir[2] * hit.timeOfImpact],
      normal: [hit.normal.x, hit.normal.y, hit.normal.z],
      distance: hit.timeOfImpact,
    };
  }

  moveCharacter(
    world: World,
    entity: Entity,
    desiredMove: [number, number, number],
    dt: number,
    allowJump: boolean,
  ): void {
    const controller = this.controllers.get(entity);
    const body = this.controllerBodies.get(entity);
    const cc = world.get(entity, CharacterController);
    if (!controller || !body || !cc) return;

    const current = body.translation();
    const isGrounded = controller.computedGrounded();
    if (isGrounded) {
      if (allowJump) {
        cc.verticalVelocity = Math.sqrt(2 * cc.gravity * cc.jumpHeight);
      }
    }
    cc.verticalVelocity -= cc.gravity * dt;
    const movement = { x: desiredMove[0], y: desiredMove[1] + cc.verticalVelocity * dt, z: desiredMove[2] };
    controller.computeColliderMovement(body.collider(0), movement);
    const corrected = controller.computedMovement();
    const newPos = { x: current.x + corrected.x, y: current.y + corrected.y, z: current.z + corrected.z };
    body.setNextKinematicTranslation(newPos);
    cc.grounded = controller.computedGrounded();
    if (controller.computedGrounded() && cc.verticalVelocity < 0) cc.verticalVelocity = 0;
    cc.velocity = new Float32Array([corrected.x / dt, corrected.y / dt, corrected.z / dt]);
  }

  step(dt: number, world: World): void {
    if (!this.ready) return;
    const eventQueue = this.eventQueue;
    if (!eventQueue) return;
    this.accumulator += Math.min(dt, 0.25);
    let substeps = 0;
    while (this.accumulator >= FIXED_DT && substeps < MAX_SUBSTEPS) {
      this.stepOnce(world);
      this.accumulator -= FIXED_DT;
      substeps++;
    }
    if (substeps === MAX_SUBSTEPS) this.accumulator = 0;
    this.lastAlpha = this.accumulator / FIXED_DT;
  }

  private stepOnce(world: World): void {
    const physics = this.physics;
    const eventQueue = this.eventQueue;
    if (!eventQueue) return;
    for (const [entity, handle] of this.handleByEntity) {
      const rb = world.get(entity, RigidBody);
      if (!rb) continue;
      const body = physics.getRigidBody(handle);
      if (!body) continue;
      if (rb.bodyType === "kinematic") {
        const transform = world.get(entity, Transform);
        if (transform) {
          body.setNextKinematicTranslation({ x: transform.worldMatrix[12], y: transform.worldMatrix[13], z: transform.worldMatrix[14] });
        }
      }
    }
    physics.step(eventQueue);

    eventQueue.drainCollisionEvents((h1, h2, started) => {
      const a = this.entityByHandle.get(h1);
      const b = this.entityByHandle.get(h2);
      if (!a || !b) return;
      if (!started) return;
      const t = this.contactPoint(a, b);
      this.pendingEvents.push({ a, b, position: t, impulse: 0 });
    });

    for (const [entity, handle] of this.handleByEntity) {
      const body = physics.getRigidBody(handle);
      if (!body || !body.isDynamic()) continue;
      const transform = world.get(entity, Transform);
      const rb = world.get(entity, RigidBody);
      if (!transform) continue;
      const t = body.translation();
      setEntityPosition(world, entity, t.x, t.y, t.z);
      const rot = body.rotation();
      transform.rotation[0] = rot.x;
      transform.rotation[1] = rot.y;
      transform.rotation[2] = rot.z;
      transform.rotation[3] = rot.w;
      void rb;
    }
    for (const [entity, body] of this.controllerBodies) {
      const transform = world.get(entity, Transform);
      if (!transform) continue;
      const t = body.translation();
      setEntityPosition(world, entity, t.x, t.y, t.z);
    }
  }

  private contactPoint(a: Entity, b: Entity): [number, number, number] {
    const ha = this.handleByEntity.get(a);
    const hb = this.handleByEntity.get(b);
    if (ha === undefined || hb === undefined) return [0, 0, 0];
    const bodyA = this.physics.getRigidBody(ha);
    const bodyB = this.physics.getRigidBody(hb);
    if (!bodyA || !bodyB) return [0, 0, 0];
    const ta = bodyA.translation();
    const tb = bodyB.translation();
    return [(ta.x + tb.x) / 2, (ta.y + tb.y) / 2, (ta.z + tb.z) / 2];
  }

  consumeCollisions(): CollisionEvent[] {
    const events = this.pendingEvents;
    this.pendingEvents = [];
    return events;
  }

  get interpolationAlpha(): number {
    return this.lastAlpha;
  }

  syncFromScene(world: World): void {
    updateAllTransforms(world);
    const query = world.query(Transform, RigidBody);
    for (const [e, row] of world.iterate(query)) {
      const rb = world.getComponent(e, RigidBody, row);
      if (rb.handle === -1) this.registerBody(world, e);
    }
    const charQuery = world.query(Transform, CharacterController);
    for (const [e, row] of world.iterate(charQuery)) {
      const cc = world.getComponent(e, CharacterController, row);
      if (cc.handle === -1) this.registerCharacter(world, e);
    }
  }
}

export async function createPhysicsWorld(): Promise<PhysicsWorld> {
  const pw = new PhysicsWorld();
  await pw.init();
  return pw;
}

export function gravityVector(): [number, number, number] {
  return [0, -9.81, 0];
}

export { setLocalPosition } from "../scene/transform.ts";
