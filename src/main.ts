import { Logger } from "./core/log.ts";
import { Clock, FpsCounter } from "./core/time.ts";
import { M4, Q, V3 } from "./core/math.ts";
import { requestDevice } from "./rhi/types.ts";
import { World } from "./scene/ecs.ts";
import { Camera, CharacterController, Mesh, MeshRenderer } from "./scene/components.ts";
import { Transform, setLocalPosition, setLocalRotation, updateAllTransforms } from "./scene/transform.ts";
import { Renderer, type EnvironmentState } from "./render/renderer.ts";
import { defaultEmitter } from "./render/particles.ts";
import { buildDemoScene } from "./demo/scene.ts";
import { createPhysicsWorld } from "./physics/physics.ts";
import { AudioEngine } from "./audio/audio.ts";
import { InputSystem } from "./input/input.ts";
import { UIRenderer } from "./ui/ui.ts";
import { Editor } from "./editor/editor.ts";
import { GameFramework } from "./game/framework.ts";
import { ScriptEngine } from "./script/scripting.ts";

const log = new Logger("Main");

const canvas = document.getElementById("viewport") as HTMLCanvasElement;
const uiCanvas = document.getElementById("ui-layer") as HTMLCanvasElement;

function fitCanvas(canvasEl: HTMLCanvasElement): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.floor(canvasEl.clientWidth * dpr));
  const height = Math.max(1, Math.floor(canvasEl.clientHeight * dpr));
  if (canvasEl.width !== width || canvasEl.height !== height) {
    canvasEl.width = width;
    canvasEl.height = height;
  }
}

async function bootstrap(): Promise<void> {
  fitCanvas(canvas);
  const device = await requestDevice(canvas);
  log.info(`RHI backend: ${device.backend}`);
  device.onDeviceLost.add((reason) => log.error(`GPU device lost: ${reason}`));

  const world = new World();
  const renderer = new Renderer();
  renderer.init(device, world);

  const demo = buildDemoScene(world, renderer);
  const { player, camera } = demo;

  renderer.particles.setEmitter({
    ...defaultEmitter(),
    emitOrigin: demo.emitterOrigin,
    emitRadius: 0.35,
    emitSpeed: 2.2,
    gravity: [0, 1.6, 0],
    drag: 1.2,
    lifeMin: 0.7,
    lifeMax: 1.4,
    size: 0.35,
    color: [1, 0.62, 0.18, 1],
    emissionRate: 220,
  });

  const physics = await createPhysicsWorld();
  physics.syncFromScene(world);

  const input = new InputSystem();
  input.bindDefaults();
  input.attach(canvas);

  const audio = new AudioEngine();
  try {
    await audio.init();
  } catch (err) {
    log.warn(`audio init deferred: ${err instanceof Error ? err.message : String(err)}`);
  }

  const ui = new UIRenderer(uiCanvas);
  const scripts = new ScriptEngine();
  const game = new GameFramework({ timeOfDaySpeed: 600 });

  const editor = new Editor(world, renderer, input, ui, (screenX, screenY) => {
    const cam = world.get(camera, Camera);
    const camTransform = world.get(camera, Transform);
    if (!cam || !camTransform) return null;
    const rect = canvas.getBoundingClientRect();
    const ndcX = ((screenX - rect.left) / rect.width) * 2 - 1;
    const ndcY = 1 - ((screenY - rect.top) / rect.height) * 2;
    const eye = V3.create(camTransform.worldMatrix[12], camTransform.worldMatrix[13], camTransform.worldMatrix[14]);
    const fwd = V3.transformDirection(V3.create(), camTransform.worldMatrix, V3.create(0, 0, -1));
    const right = V3.transformDirection(V3.create(), camTransform.worldMatrix, V3.create(1, 0, 0));
    const up = V3.transformDirection(V3.create(), camTransform.worldMatrix, V3.create(0, 1, 0));
    const tanHalf = Math.tan(cam.fovY / 2);
    const aspect = cam.aspect;
    const dir = V3.normalize(V3.create(), V3.add(V3.create(), fwd, V3.add(V3.create(),
      V3.scale(V3.create(), right, ndcX * tanHalf * aspect),
      V3.scale(V3.create(), up, ndcY * tanHalf))));
    const hit = physics.raycast([eye[0], eye[1], eye[2]], [dir[0], dir[1], dir[2]], 400);
    return hit?.entity ?? null;
  });

  let yaw = Math.PI;
  let pitch = 0.35;
  const clock = new Clock(1 / 60);
  const fps = new FpsCounter();
  let frame = 0;
  let running = true;

  const scratchForward = V3.create();
  const scratchRight = V3.create();
  const scratchMove = V3.create();
  const scratchCamTarget = V3.create();
  const scratchCamPos = V3.create();
  const scratchQuat = Q.create();
  const scratchCamBack = V3.create();
  const scratchView = new Float32Array(16);

  function updateThirdPersonCamera(dt: number): void {
    const look = input.mouseMovement;
    const padLook = input.axis("gamepadLookX");
    yaw -= (look[0] + padLook * 240) * 0.0032;
    pitch += (look[1] + input.axis("gamepadLookY") * 240) * 0.0032;
    pitch = Math.min(1.35, Math.max(-0.25, pitch));
    void dt;

    updateAllTransforms(world);
    const pt = world.get(player, Transform);
    if (!pt) return;
    const playerPos = V3.create(pt.worldMatrix[12], pt.worldMatrix[13], pt.worldMatrix[14]);
    const cosP = Math.cos(pitch);
    const offset = V3.create(Math.sin(yaw) * cosP * 6.5, Math.sin(pitch) * 6.5 + 1.8, Math.cos(yaw) * cosP * 6.5);
    V3.add(scratchCamPos, playerPos, offset);
    const groundMin = 0.4;
    if (scratchCamPos[1] < groundMin) scratchCamPos[1] = groundMin;
    setLocalPosition(world, camera, scratchCamPos[0], scratchCamPos[1], scratchCamPos[2]);
    V3.sub(scratchCamTarget, playerPos, scratchCamPos);
    V3.normalize(scratchCamTarget, scratchCamTarget);
    V3.scale(scratchCamBack, scratchCamTarget, -1);
    setLocalRotation(world, camera, Q.lookRotation(scratchQuat, scratchCamBack, V3.create(0, 1, 0)));
  }

  function updatePlayer(dt: number): void {
    const cc = world.get(player, CharacterController);
    const pt = world.get(player, Transform);
    if (!cc || !pt) return;
    const forwardInput = input.axis("moveForward") - input.axis("moveBackward");
    const strafeInput = input.axis("moveRight") - input.axis("moveLeft");
    updateAllTransforms(world);
    V3.transformDirection(scratchForward, pt.worldMatrix, V3.create(0, 0, 1));
    scratchForward[1] = 0;
    V3.normalize(scratchForward, scratchForward);
    V3.transformDirection(scratchRight, pt.worldMatrix, V3.create(1, 0, 0));
    scratchRight[1] = 0;
    V3.normalize(scratchRight, scratchRight);
    V3.set(scratchMove, 0, 0, 0);
    V3.add(scratchMove, scratchMove, V3.scale(V3.create(), scratchForward, forwardInput));
    V3.add(scratchMove, scratchMove, V3.scale(V3.create(), scratchRight, strafeInput));
    const moveLen = V3.length(scratchMove);
    const speed = input.isDown("sprint") ? cc.maxSpeed * 1.8 : cc.maxSpeed;
    if (moveLen > 1e-4) {
      V3.scale(scratchMove, scratchMove, speed / moveLen);
    }
    physics.moveCharacter(world, player, [scratchMove[0], scratchMove[1], scratchMove[2]], dt, input.isDown("jump"));
  }

  window.addEventListener("keydown", (e) => {
    if (e.code === "KeyP") running = !running;
  });
  window.addEventListener("resize", () => {
    fitCanvas(canvas);
    device.resize(canvas.width, canvas.height);
  });

  clock.start();

  function frameLoop(): void {
    const dt = clock.tick();
    fps.update(dt);

    editor.handleShortcuts();
    if (input.wasPressed("pause")) running = false;

    if (running) {
      game.advanceTime(dt);
      game.applyEnvironment(renderer);
      const env: EnvironmentState = renderer.environment;
      env.exposure = 1.15;
      scripts.update(world, dt, clock.fixedTimeStep);
      updatePlayer(dt);
      physics.step(dt, world);
      updateThirdPersonCamera(dt);
      audio.updateListener(world, camera);
      for (const event of physics.consumeCollisions()) {
        void event;
      }
    }

    const cam = world.get(camera, Camera);
    renderer.render(world, camera, clock.time, frame, running ? dt : 0);
    const camData = cam?.viewProjection ?? null;

    const batch = renderer.beginLines();
    editor.drawGizmos(batch);
    renderer.drawDebugAABBs(world, [0.2, 0.9, 0.35]);

    ui.clear();
    if (editor.enabled) {
      editor.buildHierarchyUI((e) => editor.select(e)).forEach((w) => ui.addWidget(w));
      editor.buildInspectorUI().forEach((w) => ui.addWidget(w));
      editor.drawStatsOverlay([
        `backend: ${device.backend}`,
        `fps: ${fps.fps.toFixed(0)} (${fps.msAvg.toFixed(1)} ms)`,
        `draw calls: ${renderer.stats.drawCalls} | tris: ${Math.round(renderer.stats.triangles)}`,
        `shadow calls: ${renderer.stats.shadowDrawCalls} | culled: ${renderer.stats.culled}`,
        `passes: ${renderer.stats.frameGraphPasses} | entities: ${world.countAlive()}`,
        `time: ${game.timeOfDay.toFixed(1)}h | weather: ${game.weather}`,
        `[F1] editor | [~] console | [WASD] move | [Space] jump | [Shift] sprint | [G/R/S] gizmo | [Ctrl+Z/Y] undo/redo`,
      ])
    }

    ui.render(camData, null);
    void M4;
    void scratchView;
    void frame;
    frame++;
    input.endFrame();
    void device.endFrame();
    requestAnimationFrame(frameLoop);
  }

  requestAnimationFrame(frameLoop);
}

bootstrap().catch((err) => {
  log.error(`bootstrap failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
  const fallback = document.getElementById("boot-error");
  if (fallback) {
    fallback.style.display = "block";
    fallback.textContent = `Не удалось запустить движок: ${err instanceof Error ? err.message : String(err)}`;
  }
});
