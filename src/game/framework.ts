import { Logger } from "../core/log.ts";
import { EventBus } from "../core/events.ts";
import { V3 } from "../core/math.ts";
import { World, type Entity } from "../scene/ecs.ts";
import { Transform } from "../scene/transform.ts";
import { defaultEnvironment, type Renderer } from "../render/renderer.ts";

const log = new Logger("Game");

export interface GameModeConfig {
  name: string;
  maxPlayers: number;
  respawnDelay: number;
  timeOfDaySpeed: number;
  weather: WeatherKind;
}

export type WeatherKind = "clear" | "cloudy" | "rain" | "fog" | "storm";

export interface PlayerStateData {
  playerId: number;
  name: string;
  score: number;
  health: number;
  maxHealth: number;
  team: number;
}

export interface PawnInput {
  moveX: number;
  moveZ: number;
  yaw: number;
  jump: boolean;
  sprint: boolean;
  interact: boolean;
}

export interface Controller {
  entityId: Entity | null;
  playerId: number;
  possess(pawn: Entity, world: World): void;
  unpossess(): void;
  sampleInput(): PawnInput;
}

export class PlayerController implements Controller {
  entityId: Entity | null = null;
  playerId: number;
  name: string;
  state: PlayerStateData;
  private input: PawnInput = { moveX: 0, moveZ: 0, yaw: 0, jump: false, sprint: false, interact: false };

  constructor(playerId: number, name: string) {
    this.playerId = playerId;
    this.name = name;
    this.state = { playerId, name, score: 0, health: 100, maxHealth: 100, team: 0 };
  }

  possess(pawn: Entity, world: World): void {
    this.entityId = pawn;
    if (!world.has(pawn, Transform)) world.add(pawn, Transform);
    log.info(`${this.name} possesses pawn ${pawn}`);
  }

  unpossess(): void {
    this.entityId = null;
  }

  setInput(input: PawnInput): void {
    this.input = input;
  }

  sampleInput(): PawnInput {
    return this.input;
  }
}

export class AIDroneController implements Controller {
  entityId: Entity | null = null;
  private waypointIndex = 0;
  waypoints: Array<[number, number, number]> = [];

  constructor(public readonly playerId: number, public readonly name: string) {}

  possess(pawn: Entity, world: World): void {
    this.entityId = pawn;
    if (!world.has(pawn, Transform)) world.add(pawn, Transform);
  }

  unpossess(): void {
    this.entityId = null;
  }

  sampleInput(): PawnInput {
    if (this.waypoints.length === 0 || this.entityId === null) {
      return { moveX: 0, moveZ: 0, yaw: 0, jump: false, sprint: false, interact: false };
    }
    const target = this.waypoints[this.waypointIndex];
    return { moveX: target[0], moveZ: target[2], yaw: 0, jump: false, sprint: false, interact: false };
  }

  advanceWaypoint(): void {
    if (this.waypoints.length === 0) return;
    this.waypointIndex = (this.waypointIndex + 1) % this.waypoints.length;
  }
}

export interface SaveGame {
  version: number;
  savedAt: number;
  playerName: string;
  score: number;
  health: number;
  position: [number, number, number];
  timeOfDay: number;
  weather: WeatherKind;
  questStates: Record<string, string>;
  achievements: string[];
}

const SAVE_VERSION = 2;
const SAVE_KEY = "maker-savegames";

export const SAVE_MIGRATIONS: Record<number, (data: Record<string, unknown>) => Record<string, unknown>> = {
  1: (data) => ({
    ...data,
    timeOfDay: 12,
    weather: "clear",
    questStates: {},
    achievements: [],
  }),
};

export function migrateSave(data: Record<string, unknown>): SaveGame {
  let version = typeof data.version === "number" ? data.version : 1;
  let current = data;
  while (version < SAVE_VERSION) {
    const migrate = SAVE_MIGRATIONS[version];
    if (!migrate) break;
    current = migrate(current);
    version++;
    current.version = version;
  }
  return current as unknown as SaveGame;
}

export class SaveSystem {
  async save(game: Omit<SaveGame, "version" | "savedAt">, slot = "auto"): Promise<void> {
    const payload: SaveGame = { ...game, version: SAVE_VERSION, savedAt: Date.now() };
    const all = await this.list();
    all[slot] = payload;
    localStorage.setItem(SAVE_KEY, JSON.stringify(all));
    log.info(`save game written to slot ${slot} (v${SAVE_VERSION})`);
  }

  async load(slot = "auto"): Promise<SaveGame | null> {
    const all = await this.list();
    const data = all[slot];
    if (!data) return null;
    return migrateSave(data as unknown as Record<string, unknown>) as SaveGame;
  }

  async list(): Promise<Record<string, SaveGame>> {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      return raw ? (JSON.parse(raw) as Record<string, SaveGame>) : {};
    } catch {
      return {};
    }
  }

  async delete(slot: string): Promise<void> {
    const all = await this.list();
    delete all[slot];
    localStorage.setItem(SAVE_KEY, JSON.stringify(all));
  }
}

export interface DialogueNode {
  id: string;
  speaker: string;
  text: string;
  choices: Array<{ text: string; next: string | null; condition?: string }>;
}

export interface QuestDefinition {
  id: string;
  title: string;
  description: string;
  objectives: Array<{ id: string; description: string; required: number }>;
  rewards: { score: number };
}

export interface AchievementDefinition {
  id: string;
  title: string;
  description: string;
  secret: boolean;
}

export interface TelemetryEvent {
  name: string;
  timestamp: number;
  payload: Record<string, number | string | boolean>;
}

export class GameFramework {
  events = new EventBus<{
    questCompleted: QuestDefinition;
    achievementUnlocked: AchievementDefinition;
    dialogueNode: DialogueNode;
    weatherChanged: WeatherKind;
  }>();
  gameMode: GameModeConfig;
  controllers = new Map<number, Controller>();
  playerPawns = new Map<number, Entity>();
  quests = new Map<string, QuestDefinition>();
  questStates = new Map<string, { objectives: Map<string, number>; completed: boolean }>();
  achievements = new Map<string, AchievementDefinition>();
  unlockedAchievements = new Set<string>();
  dialogueTrees = new Map<string, DialogueNode[]>();
  activeDialogue: { tree: string; node: string } | null = null;
  telemetry: TelemetryEvent[] = [];
  saveSystem = new SaveSystem();
  timeOfDay = 12;
  weather: WeatherKind = "clear";

  constructor(config?: Partial<GameModeConfig>) {
    this.gameMode = {
      name: "DefaultGame",
      maxPlayers: 8,
      respawnDelay: 3,
      timeOfDaySpeed: 3600,
      weather: "clear",
      ...config,
    };
  }

  loadDefinitions(json: {
    quests?: QuestDefinition[];
    achievements?: AchievementDefinition[];
    dialogues?: Record<string, DialogueNode[]>;
  }): void {
    for (const quest of json.quests ?? []) {
      this.quests.set(quest.id, quest);
      this.questStates.set(quest.id, { objectives: new Map(), completed: false });
    }
    for (const achievement of json.achievements ?? []) {
      this.achievements.set(achievement.id, achievement);
    }
    for (const [name, nodes] of Object.entries(json.dialogues ?? {})) {
      this.dialogueTrees.set(name, nodes);
    }
    log.info(`game definitions loaded: ${this.quests.size} quests, ${this.achievements.size} achievements, ${this.dialogueTrees.size} dialogue trees`);
  }

  addController(controller: Controller): void {
    this.controllers.set(controller.playerId, controller);
  }

  possess(playerId: number, pawn: Entity, world: World): void {
    const controller = this.controllers.get(playerId);
    if (!controller) return;
    controller.possess(pawn, world);
    this.playerPawns.set(playerId, pawn);
  }

  progressQuest(questId: string, objectiveId: string, amount = 1): void {
    const quest = this.quests.get(questId);
    const state = this.questStates.get(questId);
    if (!quest || !state || state.completed) return;
    const objective = quest.objectives.find((o) => o.id === objectiveId);
    if (!objective) return;
    const current = (state.objectives.get(objectiveId) ?? 0) + amount;
    state.objectives.set(objectiveId, Math.min(current, objective.required));
    if (quest.objectives.every((o) => (state.objectives.get(o.id) ?? 0) >= o.required)) {
      state.completed = true;
      this.events.emit("questCompleted", quest);
      this.telemetry.push({ name: "quest_completed", timestamp: Date.now(), payload: { questId } });
    }
  }

  unlockAchievement(id: string): void {
    if (this.unlockedAchievements.has(id)) return;
    const achievement = this.achievements.get(id);
    if (!achievement) return;
    this.unlockedAchievements.add(id);
    this.events.emit("achievementUnlocked", achievement);
    this.telemetry.push({ name: "achievement", timestamp: Date.now(), payload: { id } });
  }

  startDialogue(treeName: string, startNode: string): void {
    if (!this.dialogueTrees.has(treeName)) return;
    this.activeDialogue = { tree: treeName, node: startNode };
    const node = this.dialogueNodes(treeName).find((n) => n.id === startNode);
    if (node) this.events.emit("dialogueNode", node);
  }

  chooseDialogueOption(index: number): void {
    if (!this.activeDialogue) return;
    const nodes = this.dialogueNodes(this.activeDialogue.tree);
    const node = nodes.find((n) => n.id === this.activeDialogue!.node);
    const choice = node?.choices[index];
    if (!choice) return;
    if (choice.next) {
      this.activeDialogue.node = choice.next;
      const next = nodes.find((n) => n.id === choice.next);
      if (next) this.events.emit("dialogueNode", next);
    } else {
      this.activeDialogue = null;
    }
  }

  private dialogueNodes(tree: string): DialogueNode[] {
    return this.dialogueTrees.get(tree) ?? [];
  }

  advanceTime(dt: number): void {
    this.timeOfDay = (this.timeOfDay + (24 / this.gameMode.timeOfDaySpeed) * dt) % 24;
  }

  setWeather(weather: WeatherKind): void {
    if (this.weather === weather) return;
    this.weather = weather;
    this.events.emit("weatherChanged", weather);
  }

  applyEnvironment(renderer: Renderer): void {
    const env = renderer.environment ?? defaultEnvironment();
    const angle = ((this.timeOfDay - 6) / 24) * Math.PI * 2;
    const sunHeight = Math.sin(angle);
    env.sunDirection = V3.normalize(V3.create(Math.cos(angle) * 0.6, -sunHeight, Math.sin(angle) * 0.25), V3.create(Math.cos(angle) * 0.6, -sunHeight, Math.sin(angle) * 0.25));
    env.sunIntensity = Math.max(0, sunHeight) * 3.5 + 0.05;
    const daylight = Math.max(0, sunHeight);
    env.sunColor = [1, 0.85 + daylight * 0.12, 0.7 + daylight * 0.25];
    env.ambientSky = [0.25 + daylight * 0.3, 0.3 + daylight * 0.35, 0.45 + daylight * 0.4];
    env.ambientIntensity = 0.35 + daylight * 0.6;
    env.fogDensity = this.weather === "fog" ? 0.02 : this.weather === "rain" || this.weather === "storm" ? 0.006 : 0.0015;
    if (this.weather === "storm") {
      env.sunIntensity *= 0.4;
      env.ambientIntensity *= 0.6;
    }
  }

  async saveGame(playerController: PlayerController, world: World, slot = "auto"): Promise<void> {
    if (playerController.entityId === null) return;
    const transform = world.get(playerController.entityId, Transform);
    const position: [number, number, number] = transform
      ? [transform.position[0], transform.position[1], transform.position[2]]
      : [0, 0, 0];
    const questStates: Record<string, string> = {};
    for (const [id, state] of this.questStates) {
      questStates[id] = state.completed ? "completed" : "active";
    }
    await this.saveSystem.save({
      playerName: playerController.name,
      score: playerController.state.score,
      health: playerController.state.health,
      position,
      timeOfDay: this.timeOfDay,
      weather: this.weather,
      questStates,
      achievements: [...this.unlockedAchievements],
    }, slot);
  }

  async loadGame(playerController: PlayerController, world: World, pawn: Entity, slot = "auto"): Promise<boolean> {
    const save = await this.saveSystem.load(slot);
    if (!save) return false;
    playerController.state.score = save.score;
    playerController.state.health = save.health;
    this.timeOfDay = save.timeOfDay;
    this.weather = save.weather;
    for (const [questId, questState] of Object.entries(save.questStates)) {
      const state = this.questStates.get(questId);
      if (state) state.completed = questState === "completed";
    }
    for (const id of save.achievements) this.unlockedAchievements.add(id);
    const transform = world.get(pawn, Transform);
    if (transform) {
      transform.position[0] = save.position[0];
      transform.position[1] = save.position[1];
      transform.position[2] = save.position[2];
      transform.dirty = true;
    }
    log.info(`game loaded from slot ${slot} (v${save.version})`);
    return true;
  }
}
