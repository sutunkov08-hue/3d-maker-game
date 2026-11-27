# 3D Maker — браузерный 3D-движок уровня UE/Unity (по архитетуре)

Браузерный 3D-движок на **TypeScript (strict, ES2022, ESM)** с рендером **WebGPU** и автоматическим fallback на **WebGL2** через слой абстракции RHI. Без серверной части, всё работает в браузере.

## 1. Архитектура

```
┌────────────────────────────────────────────────────────────────────┐
│                          Tools / Editor                            │
│   gizmo (translate/rotate/scale), hierarchy, inspector, undo/redo, │
│   play-in-editor (snapshot/restore), dev-console (cvars)           │
├──────────────┬───────────────┬──────────────┬──────────────────────┤
│  Game        │  Scripting    │  AI / Nav    │  Networking          │
│  framework   │  lifecycle +  │  NavGrid A*, │  WebSocket snapshot  │
│  (game mode, │  coroutines + │  behavior    │  replication,        │
│  saves,      │  delegates    │  trees,      │  prediction +        │
│  quests,     │               │  perception  │  reconciliation      │
│  day/night)  │               │              │                      │
├──────────────┴───────────────┴──────────────┴──────────────────────┤
│ Scene (ECS archetype storage)   Animation   Audio   Input   UI     │
│ transform hierarchy   state      blend/IK   HRTF   actions  world- │
│ serialization + migrations      machines          + binds   space  │
├────────────────────────────────────────────────────────────────────┤
│  Assets                    Physics (Rapier WASM)     Particles     │
│  IndexedDB cache, OPFS,    fixed 60 Hz, character    GPU compute   │
│  refcount, hot-reload,     controller, raycast,      + CPU path    │
│  GLTF/GLB parser           collision events                        │
├────────────────────────────────────────────────────────────────────┤
│  Renderer: frame graph, frustum culling + octree, CSM shadows,     │
│  PBR forward, sky, bloom, tonemap, FXAA, line batching             │
├────────────────────────────────────────────────────────────────────┤
│  RHI: единый интерфейс над WebGPU и WebGL2                         │
│  buffers, textures, samplers, PSO, bind groups, passes,            │
│  device-lost callbacks, swapchain + resize                         │
├────────────────────────────────────────────────────────────────────┤
│  Core: math (V3/M4/Q/AABB/Frustum, Perlin+Simplex, origin rebasing)│
│  events/delegates, logger, clock, memory allocators                │
└────────────────────────────────────────────────────────────────────┘
```

Модули: `src/core`, `src/rhi`, `src/render`, `src/scene`, `src/assets`, `src/physics`, `src/animation`, `src/audio`, `src/input`, `src/ui`, `src/script`, `src/ai`, `src/net`, `src/game`, `src/editor`, `src/demo`.

## 2. Пайплайн кадра

```
CPU                                            GPU
─────────────────────────────────────────────────────────────────────
Clock.tick (variable dt)                  1. Shadow pass ×4 cascades
├─ input.endFrame → actions               (depth32float, ortho per cascade)
├─ scripts.update / fixedUpdate           2. Compute pass: particle sim
├─ updatePlayer → physics.moveCharacter      (WGSL storage buffers;
├─ physics.step (fixed 1/60 accumulator)     CPU-симуляция на WebGL2)
│   └─ Rapier WASM step + events          3. Main pass (HDR rgba16float)
├─ GameFramework.advanceTime                 ├─ sky (fullscreen triangle)
│   └─ applyEnvironment(renderer)            ├─ opaque PBR (frustum-culled,
├─ particles.update (emit/retire)            │   sorted front-to-back)
└─ renderer.render                           ├─ transparent (back-to-front,
    ├─ buildDrawList + octree/frustum        │   alpha blend)
    ├─ updateGlobals (sun, cascades,         ├─ particles (billboards)
    │   lights, fog, exposure)               ├─ debug lines
    ├─ renderShadowCascades ×4               └─ water/foliage/terrain
    ├─ compute: particle simulate                (material kinds в uvFlags)
    └─ main / bright / blur×2 /          4. Bright-pass → bloom
       composite → swapchain             5. Separable blur ×2 (down/вверх)
                                         6. Composite: ACES tonemap +
                                            bloom + vignette + grain + FXAA
                                         7. Swapchain present
```

Шейдеры: WGSL для WebGPU + параллельный GLSL ES 3.0 для WebGL2 (`src/render/shaders.ts`). PBR Cook-Torrance, каскадные тени (4 каскада, PCF через comparison sampler), procedural terrain splatting, Gerstner-вода, foliage wind в вершинном шейдере.

## 3. Запуск

```bash
npm install
npm run dev        # http://localhost:5173 (WebGPU в Chrome/Edge 113+; иначе WebGL2)
npm run build      # production-сборка в dist/ (typecheck + vite build)
npm run preview    # предпросмотр production-сборки
npm run test       # vitest: математика, ECS, frame graph, примитивы
npm run typecheck  # tsc --noEmit (strict)
npm run server     # локальный WS-relay для сетевой репликации (127.0.0.1:8080)
```

Требуется браузер с WebGPU (Chrome/Edge 113+) — иначе автоматический fallback на WebGL2. Для Rapier WASM dev-сервер отдаёт COOP/COEP-заголовки (настроено в `vite.config.ts`).

## 4. Управление и редактор

- **WASD / стрелки** — движение, **Space** — прыжок, **Shift** — бег; мышь — камера (Pointer Lock по клику), геймпад поддерживается.
- **F1** — вкл/выкл редактор (hierarchy + inspector), **G/R/S** — режимы gizmo translate/rotate/scale, **Ctrl+Z / Ctrl+Y** — undo/redo, клик по объекту — выбор (raycast через физику).
- **~ (Backquote)** — dev-консоль: `help`, `cvars`, `set <name> <value>`, `stat`, `echo`, `clear`.
- Cvars: `r.ShadowSize`, `r.Bloom`, `r.Exposure`, `r.FogDensity`, `r.FXAA`, `t.MaxFPS`, `ed.GizmoSnap`.
- **P** — пауза симуляции (рендер продолжается).

## 5. Демо-сцена

Террейн на fbm-шуме (Perlin, 96×96 сегментов, trimesh-коллайдер), вода (Gerstner, blend), 48 деревьев с ветром, 14 динамических ящиков и 5 металлических шаров (Rapier), платформа, third-person персонаж (KinematicCharacterController: autostep, snap-to-ground, slope limit), огненный эмиттер частиц (GPU compute на WebGPU / CPU на WebGL2), 3 точечных источника + солнце с CSM, день/ночь с погодой, HDR-пайплайн с bloom и ACES.

## 6. Честные отличия от UE/Unity (документировано, не имитация)

Реализовано полностью: archetype-ECS, RHI с двумя бэкендами, frame graph, CSM, PBR, частицы на compute, физика Rapier, анимации (blend/state machine/IK/сжатие), HRTF-аудио с реверберацией, ввод с action mapping, immediate-mode UI с локализацией и world-space, скрипты с корутинами, A* + behavior trees + восприятие, сетевая репликация с предсказанием, редактор с undo/redo и play-in-editor, IndexedDB/OPFS кеш, GLTF/GLB-загрузчик.

Отложено (следующие итерации, в порядке приоритета):

1. **TAA** — сейчас только FXAA (история кадров для TAA требует velocity buffer; каркас previousWorldMatrix уже есть в Transform).
2. **Deferred / clustered forward+** — сейчас единый forward-путь с 64 точечными светами в UBO; cluster-вычисление требует compute-прохода и 3D-текстуры кластеров.
3. **SSR, volumetric fog, god rays, SSGI/lightmaps** — нужны depth/color чтения в compute и raymarching-шейдеры; PBR-шейдер уже читает depth для soft particles.
4. **Terrain quadtree LOD и splatting до 8 слоёв** — сейчас единый меш с процедурным сплаттингом в шейдере.
5. **Water SSR/foam, planar reflections** — вода сейчас аналитическая (Gerstner + absorption по глубине).
6. **Вehicles, ragdoll, cloth, Voronoi-разрушаемость** — физический фундамент (impulses, CCD, сенсоры) готов; нужны высокоуровневые констрейнты поверх Rapier joints.
7. **Morph targets / retargeting** — skeletal-путь (joints/weights) в пайплайне есть; морфы требуют дополнительного атрибута и шейдерной ветки.
8. **OffscreenCanvas worker-режим** — RHI не завязан на `document`, но загрузка ассетов и физика пока в основном потоке (IndexedDB/OPFS и Rapier готовы к переносу в Worker).
9. **WebTransport, EVSM, area lights (LTC), node-based шейдер-граф, GLTF-анимации в редакторе** — каркас расширяем без ломки API.
10. **Gizmo-пикинг по осям** — ось сейчас определяется приблизительно (drag двигает по всем осям), точный луч→ось-математика следующий шаг.

## 7. Структура кода

```
src/
  core/      математика, пулы, события, логирование, время, origin rebasing
  rhi/       types.ts (абстракция), webgpu.ts, webgl2.ts
  render/    renderer, framegraph, octree, shaders (WGSL+GLSL), particles, primitives
  scene/     ecs (archetypes), transform, components, serialization (v2 + миграции)
  assets/    assets manager, storage (IndexedDB+OPFS), gltf parser
  physics/   Rapier: bodies, colliders, character controller, raycast, events
  animation/ треки, blend, state machine, IK, сжатие
  audio/     шины, реверберация, HRTF 3D, кроссфейд, стриминг
  input/     клавиатура/мышь/тач/геймпад, action mapping
  ui/        immediate-mode canvas UI, HTML overlay, локализация
  script/    жизненный цикл, корутины, делегаты
  ai/        NavGrid A*, behavior trees, perception
  net/       snapshot-репликация, предсказание, интерполяция
  game/      game mode, saves (версии+миграции), квесты, диалоги, день/ночь
  editor/    gizmo, undo/redo, play-in-editor, dev-консоль
  demo/      сборка демо-сцены
  main.ts    bootstrap и игровой цикл
tools/relay-server.mjs   локальный WS-relay для сетевого демо
tests/       vitest: math, ecs+transform, framegraph+примитивы
```
