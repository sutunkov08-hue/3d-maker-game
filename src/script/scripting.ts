import { Logger } from "../core/log.ts";
import { Delegate } from "../core/events.ts";
import { World, type Entity } from "../scene/ecs.ts";
import { ScriptComponent, type ScriptComponentData } from "../scene/components.ts";
import { Transform } from "../scene/transform.ts";

const log = new Logger("Scripting");

export interface ScriptContext {
  world: World;
  entity: Entity;
  deltaTime: number;
  fixedDeltaTime: number;
  time: number;
  frame: number;
}

export interface EngineScript {
  awake?(ctx: ScriptContext): void;
  start?(ctx: ScriptContext): void;
  update?(ctx: ScriptContext): void;
  fixedUpdate?(ctx: ScriptContext): void;
  lateUpdate?(ctx: ScriptContext): void;
  onDestroy?(ctx: ScriptContext): void;
}

export type ScriptFactory = () => EngineScript;

interface ScriptInstance {
  factory: ScriptFactory;
  instance: EngineScript | null;
  started: boolean;
  destroyed: boolean;
  coroutines: Coroutine[];
}

export interface Coroutine {
  id: number;
  iterator: Generator<number, void, number>;
  waitUntil: number;
  finished: boolean;
}

export class ScriptEngine {
  scripts = new Map<Entity, ScriptInstance[]>();
  onScriptError = new Delegate<{ entity: Entity; script: string; error: Error }>();
  private nextCoroutineId = 1;
  private time = 0;
  private frame = 0;

  registerScript(world: World, entity: Entity, factory: ScriptFactory, name = "script"): void {
    let list = this.scripts.get(entity);
    if (!list) {
      list = [];
      this.scripts.set(entity, list);
    }
    if (!world.has(entity, ScriptComponent)) world.add(entity, ScriptComponent);
    list.push({ factory, instance: null, started: false, destroyed: false, coroutines: [] });
  }

  removeScripts(entity: Entity): void {
    const list = this.scripts.get(entity);
    if (!list) return;
    for (const instance of list) {
      if (instance.instance && !instance.destroyed) {
        try {
          instance.instance.onDestroy?.({ world: null as unknown as World, entity, deltaTime: 0, fixedDeltaTime: 0, time: this.time, frame: this.frame });
        } catch (err: unknown) {
          log.warn(`onDestroy failed: ${String(err)}`);
        }
        instance.destroyed = true;
      }
      for (const co of instance.coroutines) co.finished = true;
    }
    this.scripts.delete(entity);
  }

  hasScripts(entity: Entity): boolean {
    return this.scripts.has(entity);
  }

  coroutine(entity: Entity, gen: Generator<number, void, number>): number {
    const list = this.scripts.get(entity);
    if (!list) return -1;
    const co: Coroutine = { id: this.nextCoroutineId++, iterator: gen, waitUntil: 0, finished: false };
    list[0]?.coroutines.push(co);
    return co.id;
  }

  wait(seconds: number): Generator<number, void, number> {
    return (function* timedWait() {
      yield seconds;
    })();
  }

  private stepCoroutines(instance: ScriptInstance, dt: number): void {
    for (const co of instance.coroutines) {
      if (co.finished) continue;
      if (co.waitUntil > 0) {
        co.waitUntil -= dt;
        if (co.waitUntil > 0) continue;
      }
      const result: IteratorResult<number, void> = co.iterator.next(dt);
      if (result.done) {
        co.finished = true;
        continue;
      }
      const waited = typeof result.value === "number" ? result.value : 0;
      if (waited > 0) co.waitUntil = waited;
    }
    instance.coroutines = instance.coroutines.filter((co) => !co.finished);
  }

  update(world: World, deltaTime: number, fixedDeltaTime: number): void {
    this.time += deltaTime;
    this.frame++;
    const ctx: ScriptContext = { world, entity: 0, deltaTime, fixedDeltaTime, time: this.time, frame: this.frame };

    for (const [entity, list] of this.scripts) {
      if (!world.isAlive(entity)) continue;
      for (const instance of list) {
        if (instance.destroyed) continue;
        if (!instance.instance) {
          try {
            instance.instance = instance.factory();
            instance.instance.awake?.({ ...ctx, entity });
          } catch (err: unknown) {
            const error = err instanceof Error ? err : new Error(String(err));
            log.error(`awake failed on entity ${entity}: ${error.message}`);
            this.onScriptError.broadcast({ entity, script: "script", error });
            instance.destroyed = true;
            continue;
          }
        }
        if (!instance.started) {
          instance.started = true;
          try {
            instance.instance!.start?.({ ...ctx, entity });
          } catch (err: unknown) {
            log.warn(`start failed on entity ${entity}: ${String(err)}`);
          }
        }
        try {
          instance.instance!.update?.({ ...ctx, entity });
        } catch (err: unknown) {
          log.warn(`update failed on entity ${entity}: ${String(err)}`);
        }
        this.stepCoroutines(instance, deltaTime);
      }
    }
  }

  fixedUpdate(world: World, fixedDeltaTime: number): void {
    const ctx: ScriptContext = { world, entity: 0, deltaTime: fixedDeltaTime, fixedDeltaTime, time: this.time, frame: this.frame };
    for (const [entity, list] of this.scripts) {
      if (!world.isAlive(entity)) continue;
      for (const instance of list) {
        if (instance.destroyed || !instance.instance) continue;
        try {
          instance.instance.fixedUpdate?.({ ...ctx, entity });
        } catch (err: unknown) {
          log.warn(`fixedUpdate failed on entity ${entity}: ${String(err)}`);
        }
      }
    }
  }

  lateUpdate(world: World, deltaTime: number): void {
    const ctx: ScriptContext = { world, entity: 0, deltaTime, fixedDeltaTime: 0, time: this.time, frame: this.frame };
    for (const [entity, list] of this.scripts) {
      if (!world.isAlive(entity)) continue;
      for (const instance of list) {
        if (instance.destroyed || !instance.instance) continue;
        try {
          instance.instance.lateUpdate?.({ ...ctx, entity });
        } catch (err: unknown) {
          log.warn(`lateUpdate failed on entity ${entity}: ${String(err)}`);
        }
      }
    }
    void world;
    void Transform;
  }
}
