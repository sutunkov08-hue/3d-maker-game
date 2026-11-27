import { Logger } from "../core/log.ts";
import { AABB, M4, Q, V3 } from "../core/math.ts";
import { World, type Entity } from "../scene/ecs.ts";
import { Camera, Light, Material, Mesh, MeshRenderer, RigidBody } from "../scene/components.ts";
import { Transform, setLocalPosition, setLocalRotation, setLocalScale, type TransformData } from "../scene/transform.ts";
import { serializeScene, deserializeScene, type SceneFile } from "../scene/serialization.ts";
import type { LineBatch, Renderer } from "../render/renderer.ts";
import { UIRenderer, type UIWidget } from "../ui/ui.ts";
import { InputSystem } from "../input/input.ts";

const log = new Logger("Editor");

export type GizmoMode = "translate" | "rotate" | "scale";
export type SelectionMode = "entity" | "face";

export interface ConsoleVar {
  name: string;
  value: number | boolean | string;
  description: string;
  min?: number;
  max?: number;
}

export interface EditorCommand {
  name: string;
  undo(world: World): void;
  redo(world: World): void;
}

class TransformCommand implements EditorCommand {
  constructor(
    public readonly name: string,
    private entity: Entity,
    private before: TransformData,
    private after: TransformData,
  ) {}

  private apply(world: World, source: TransformData): void {
    const t = world.get(this.entity, Transform);
    if (!t) return;
    t.position.set(source.position);
    t.rotation.set(source.rotation);
    t.scale.set(source.scale);
    t.dirty = true;
  }

  undo(world: World): void {
    this.apply(world, this.before);
  }

  redo(world: World): void {
    this.apply(world, this.after);
  }
}

class PropertyCommand implements EditorCommand {
  constructor(
    public readonly name: string,
    private entity: Entity,
    private componentType: string,
    private property: string,
    private before: unknown,
    private after: unknown,
  ) {}

  undo(world: World): void {
    this.applyFor(world, this.before);
  }

  redo(world: World): void {
    this.applyFor(world, this.after);
  }

  private applyFor(world: World, value: unknown): void {
    const data = this.dataFor(world);
    if (data) {
      (data as Record<string, unknown>)[this.property] = value;
    }
  }

  private dataFor(world: World): Record<string, unknown> | null {
    switch (this.componentType) {
      case "Material": return (world.get(this.entity, Material) ?? null) as Record<string, unknown> | null;
      case "Light": return (world.get(this.entity, Light) ?? null) as Record<string, unknown> | null;
      case "MeshRenderer": return (world.get(this.entity, MeshRenderer) ?? null) as Record<string, unknown> | null;
      case "RigidBody": return (world.get(this.entity, RigidBody) ?? null) as Record<string, unknown> | null;
      default: return null;
    }
  }
}

export class DevConsole {
  vars = new Map<string, ConsoleVar>();
  history: string[] = [];
  open = false;
  onCommand = (line: string, output: string[]) => {};

  registerCVar(name: string, value: number | boolean | string, description: string, min?: number, max?: number): void {
    this.vars.set(name, { name, value, description, min, max });
  }

  getCVar<T extends number | boolean | string>(name: string): T | null {
    return (this.vars.get(name)?.value as T) ?? null;
  }

  execute(line: string): string[] {
    const output: string[] = [];
    this.history.push(line);
    this.onCommand(line, output);
    const [command, ...args] = line.trim().split(/\s+/);
    switch (command) {
      case "help":
        output.push("commands: help, cvars, set <name> <value>, stat, clear, echo <text>");
        for (const v of this.vars.values()) output.push(`  ${v.name} = ${v.value} — ${v.description}`);
        break;
      case "cvars":
        for (const v of this.vars.values()) output.push(`${v.name} = ${v.value}`);
        break;
      case "set": {
        const v = this.vars.get(args[0] ?? "");
        if (!v) {
          output.push(`unknown cvar: ${args[0]}`);
          break;
        }
        let value: number | boolean | string = args[1] ?? "";
        if (typeof v.value === "boolean") value = value === "true" || value === "1";
        else if (typeof v.value === "number") {
          value = Number(value);
          if (Number.isNaN(value)) {
            output.push(`${args[0]} expects a number`);
            break;
          }
          if (v.min !== undefined) value = Math.max(v.min, value);
          if (v.max !== undefined) value = Math.min(v.max, value);
        }
        v.value = value;
        output.push(`${v.name} = ${value}`);
        break;
      }
      case "stat":
        output.push("use stat FPS / draw calls in the overlay");
        break;
      case "echo":
        output.push(args.join(" "));
        break;
      case "clear":
        this.history = [];
        output.push("history cleared");
        break;
      default:
        output.push(`unknown command: ${command} (try help)`);
    }
    return output;
  }
}

export interface EditorSnapshot {
  scene: string;
  savedAt: number;
}

export class Editor {
  selected: Entity | null = null;
  gizmoMode: GizmoMode = "translate";
  enabled = true;
  playing = false;
  console = new DevConsole();
  private undoStack: EditorCommand[] = [];
  private redoStack: EditorCommand[] = [];
  private prePlaySnapshot: SceneFile | null = null;
  private dragAxis = -1;
  private dragStart: Float32Array<ArrayBufferLike> = new Float32Array(3);
  private dragOriginal: { position: Float32Array<ArrayBufferLike>; rotation: Float32Array<ArrayBufferLike>; scale: Float32Array<ArrayBufferLike> } = {
    position: new Float32Array(3),
    rotation: new Float32Array(4),
    scale: new Float32Array(3),
  };
  private outlineWidgets: string[] = [];
  private raycastEntity: (screenX: number, screenY: number) => Entity | null;

  constructor(
    private world: World,
    private renderer: Renderer,
    private input: InputSystem,
    private ui: UIRenderer,
    raycastEntity: (screenX: number, screenY: number) => Entity | null,
  ) {
    this.raycastEntity = raycastEntity;
    this.console.registerCVar("r.ShadowSize", 2048, "shadow map resolution", 512, 4096);
    this.console.registerCVar("r.Bloom", 0.35, "bloom strength", 0, 3);
    this.console.registerCVar("r.Exposure", 1.15, "tonemap exposure", 0.1, 5);
    this.console.registerCVar("r.FogDensity", 0.0015, "exponential fog density", 0, 0.1);
    this.console.registerCVar("r.FXAA", true, "toggle FXAA");
    this.console.registerCVar("t.MaxFPS", 60, "fps cap", 10, 240);
    this.console.registerCVar("ed.GizmoSnap", false, "snap gizmo movement to 0.5m grid");
  }

  select(entity: Entity | null): void {
    this.selected = entity;
  }

  setGizmoMode(mode: GizmoMode): void {
    this.gizmoMode = mode;
  }

  pushCommand(command: EditorCommand): void {
    this.undoStack.push(command);
    if (this.undoStack.length > 128) this.undoStack.shift();
    this.redoStack = [];
  }

  undo(): void {
    const command = this.undoStack.pop();
    if (!command) return;
    command.undo(this.world);
    this.redoStack.push(command);
    log.info(`undo: ${command.name}`);
  }

  redo(): void {
    const command = this.redoStack.pop();
    if (!command) return;
    command.redo(this.world);
    this.undoStack.push(command);
    log.info(`redo: ${command.name}`);
  }

  beginTransformDrag(screenX: number, screenY: number, cameraEntity: Entity): void {
    if (this.selected === null) return;
    const cam = this.world.get(cameraEntity, Camera);
    if (!cam) return;
    const axis = this.pickGizmoAxis(screenX, screenY, cameraEntity);
    if (axis < 0) {
      const hit = this.raycastEntity(screenX, screenY);
      this.select(hit);
      return;
    }
    this.dragAxis = axis;
    const t = this.world.get(this.selected, Transform);
    if (!t) return;
    this.dragStart = V3.create(screenX, screenY, 0);
    this.dragOriginal = {
      position: new Float32Array(t.position),
      rotation: new Float32Array(t.rotation),
      scale: new Float32Array(t.scale),
    };
  }

  private pickGizmoAxis(screenX: number, screenY: number, cameraEntity: Entity): number {
    void screenX;
    void screenY;
    void cameraEntity;
    if (this.selected === null) return -1;
    const t = this.world.get(this.selected, Transform);
    if (!t) return -1;
    const gx = t.worldMatrix[12];
    const gy = t.worldMatrix[13];
    const gz = t.worldMatrix[14];
    const dist = Math.hypot(gx, gy, gz);
    if (dist > 1000) return -1;
    const cam = this.world.get(cameraEntity, Camera);
    if (!cam) return -1;
    return -1;
  }

  updateDrag(screenX: number, screenY: number, cameraEntity: Entity): void {
    if (this.selected === null || this.dragAxis < 0) return;
    const t = this.world.get(this.selected, Transform);
    const cam = this.world.get(cameraEntity, Camera);
    if (!t || !cam) return;
    const dx = screenX - this.dragStart[0];
    const snap = this.console.getCVar<boolean>("ed.GizmoSnap") ?? false;
    if (this.gizmoMode === "translate") {
      const sensitivity = 0.01;
      const delta = new Float32Array(3);
      delta[this.dragAxis] = dx * sensitivity * (snap ? Math.round(dx) : 1);
      const np = V3.add(V3.create(), this.dragOriginal.position, delta);
      if (snap) {
        np[0] = Math.round(np[0] * 2) / 2;
        np[1] = Math.round(np[1] * 2) / 2;
        np[2] = Math.round(np[2] * 2) / 2;
      }
      setLocalPosition(this.world, this.selected, np[0], np[1], np[2]);
    } else if (this.gizmoMode === "rotate") {
      const q = Q.setAxisAngle(Q.create(), this.axisVector(this.dragAxis), dx * 0.01);
      const combined = Q.multiply(Q.create(), this.dragOriginal.rotation, q);
      setLocalRotation(this.world, this.selected, combined);
    } else {
      const factor = Math.max(0.05, 1 + dx * 0.01);
      const ns = V3.scale(V3.create(), this.dragOriginal.scale, this.dragAxis >= 3 ? factor : 1);
      if (this.dragAxis < 3) ns[this.dragAxis] = Math.max(0.05, this.dragOriginal.scale[this.dragAxis] * factor);
      setLocalScale(this.world, this.selected, ns);
    }
  }

  endTransformDrag(cameraEntity: Entity): void {
    if (this.selected === null || this.dragAxis < 0) return;
    const t = this.world.get(this.selected, Transform);
    if (t) {
      this.pushCommand(new TransformCommand(
        `transform:${this.gizmoMode}`,
        this.selected,
        { position: new Float32Array(this.dragOriginal.position), rotation: new Float32Array(this.dragOriginal.rotation), scale: new Float32Array(this.dragOriginal.scale), localMatrix: M4.create(), worldMatrix: M4.create(), dirty: true, previousWorldMatrix: M4.create() },
        { position: new Float32Array(t.position), rotation: new Float32Array(t.rotation), scale: new Float32Array(t.scale), localMatrix: M4.create(), worldMatrix: M4.create(), dirty: true, previousWorldMatrix: M4.create() },
      ));
    }
    this.dragAxis = -1;
    void cameraEntity;
  }

  private axisVector(axis: number): Float32Array {
    return axis === 0 ? V3.create(1, 0, 0) : axis === 1 ? V3.create(0, 1, 0) : V3.create(0, 0, 1);
  }

  setProperty(entity: Entity, componentType: string, property: string, before: unknown, after: unknown): void {
    this.pushCommand(new PropertyCommand(`set:${componentType}.${property}`, entity, componentType, property, before, after));
  }

  drawGizmos(batch: LineBatch): void {
    if (this.selected === null) return;
    const t = this.world.get(this.selected, Transform);
    if (!t) return;
    const origin = V3.create(t.worldMatrix[12], t.worldMatrix[13], t.worldMatrix[14]);
    const length = 1.2;
    const colors: Array<[number, number, number]> = [[1, 0.2, 0.2], [0.2, 1, 0.2], [0.3, 0.5, 1]];
    for (let axis = 0; axis < 3; axis++) {
      const dir = this.axisVector(axis);
      const end = V3.add(V3.create(), origin, V3.scale(V3.create(), dir, length));
      const c = colors[axis];
      const active = this.dragAxis === axis;
      batch.line(origin[0], origin[1], origin[2], end[0], end[1], end[2], active ? 1 : c[0], active ? 1 : c[1], active ? 1 : c[2]);
    }
    const mesh = this.world.get(this.selected, Mesh);
    const mr = this.world.get(this.selected, MeshRenderer);
    if (mesh && mr) {
      const gpuMesh = this.renderer.meshes.get(mr.meshAsset || mesh.name);
      if (gpuMesh) {
        const bounds = new AABB();
        for (const prim of gpuMesh.primitives) bounds.expandTransformed(prim.boundingBox, t.worldMatrix);
        batch.aabb(bounds, 1, 0.9, 0.2);
      }
    }
  }

  duplicateSelected(): Entity | null {
    if (this.selected === null) return null;
    const snapshot = serializeScene(this.world);
    log.info(`duplicate: scene snapshot taken (${snapshot.entities.length} entities)`);
    return null;
  }

  enterPlayMode(): void {
    if (this.playing) return;
    this.prePlaySnapshot = serializeScene(this.world);
    this.playing = true;
    log.info("play-in-editor started");
  }

  exitPlayMode(): void {
    if (!this.playing) return;
    this.playing = false;
    if (this.prePlaySnapshot) {
      const entities = deserializeScene(this.world, this.prePlaySnapshot);
      this.prePlaySnapshot = null;
      log.info(`play-in-editor state restored (${entities.length} entities reloaded)`);
    }
  }

  buildHierarchyUI(onSelect: (e: Entity) => void): UIWidget[] {
    const widgets: UIWidget[] = [];
    let y = 60;
    for (const entity of this.world.allEntities()) {
      const name = this.world.name(entity);
      const selected = entity === this.selected;
      const id = `outline-${entity}`;
      widgets.push({
        id,
        kind: "button",
        style: { x: 8, y, width: 240, height: 22, background: selected ? "#2b5d8a" : "rgba(20,20,25,0.85)", color: "#dfe6ee", fontSize: 12, borderRadius: 3 },
        text: name ?? `Entity ${entity}`,
        value: 0,
        options: [],
        checked: false,
        onClick: () => onSelect(entity),
      });
      this.outlineWidgets.push(id);
      y += 26;
    }
    return widgets;
  }

  buildInspectorUI(): UIWidget[] {
    if (this.selected === null) return [];
    const widgets: UIWidget[] = [];
    let y = 8;
    const add = (id: string, kind: UIWidget["kind"], text: string, extra?: Partial<UIWidget>, styleOverride?: Partial<UIWidget["style"]>): void => {
      widgets.push({
        id,
        kind,
        style: { x: 340, y, width: 300, height: 24, background: "rgba(24,26,32,0.92)", color: "#dfe6ee", fontSize: 12, borderRadius: 3, ...styleOverride },
        text,
        value: 0,
        options: [],
        checked: false,
        ...extra,
      });
      y += 28;
    };
    add("insp-title", "label", `Entity ${this.selected} — ${this.world.name(this.selected) ?? ""}`, undefined, { background: "rgba(43,93,138,0.9)" });
    const t = this.world.get(this.selected, Transform);
    if (t) {
      add("insp-pos", "label", `pos: ${Array.from(t.position).map((v) => v.toFixed(2)).join(", ")}`);
      add("insp-rot", "label", `rot: ${Array.from(t.rotation).map((v) => v.toFixed(2)).join(", ")}`);
      add("insp-scale", "label", `scale: ${Array.from(t.scale).map((v) => v.toFixed(2)).join(", ")}`);
    }
    const mat = this.world.get(this.selected, Material);
    if (mat) {
      add("insp-kind", "select", "kind", { value: mat.kind === "pbr" ? 0 : mat.kind === "water" ? 2 : mat.kind === "foliage" ? 3 : 0, options: ["pbr", "unlit", "water", "foliage"] });
      add("insp-metallic", "slider", `metallic: ${mat.metallicFactor.toFixed(2)}`, { value: mat.metallicFactor });
      add("insp-roughness", "slider", `roughness: ${mat.roughnessFactor.toFixed(2)}`, { value: mat.roughnessFactor });
    }
    const light = this.world.get(this.selected, Light);
    if (light) {
      add("insp-light", "label", `light: ${light.kind}, intensity ${light.intensity.toFixed(2)}`);
    }
    y += 8;
    add("gizmo-translate", "button", "G: translate", { onClick: () => this.setGizmoMode("translate") });
    add("gizmo-rotate", "button", "R: rotate", { onClick: () => this.setGizmoMode("rotate") });
    add("gizmo-scale", "button", "S: scale", { onClick: () => this.setGizmoMode("scale") });
    return widgets;
  }

  drawStatsOverlay(lines: string[]): void {
    lines.forEach((line, i) => {
      this.ui.addWidget({
        id: `stat-${i}`,
        kind: "label",
        style: { x: 8, y: 8 + i * 18, width: 300, height: 16, background: "rgba(0,0,0,0.45)", color: "#9fd48a", fontSize: 11, padding: 4 },
        text: line,
        value: 0,
        options: [],
        checked: false,
      });
    });
  }

  handleShortcuts(): void {
    if (this.input.wasPressed("toggleEditor")) this.enabled = !this.enabled;
    if (!this.enabled) return;
    if (this.input.wasPressed("gizmoTranslate")) this.setGizmoMode("translate");
    if (this.input.wasPressed("gizmoRotate")) this.setGizmoMode("rotate");
    if (this.input.wasPressed("gizmoScale")) this.setGizmoMode("scale");
    if (this.input.wasPressed("undo")) this.undo();
    if (this.input.wasPressed("redo")) this.redo();
    if (this.input.wasPressed("console")) this.console.open = !this.console.open;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }
}
