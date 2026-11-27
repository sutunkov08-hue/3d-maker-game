import { WebSocketServer } from "ws";

function encodeSnapshot(snapshot) {
  const entityCount = snapshot.entities.length;
  const buffer = new ArrayBuffer(13 + entityCount * 26);
  const view = new DataView(buffer);
  view.setUint8(0, 1);
  view.setUint32(1, snapshot.serverTick, true);
  view.setUint32(5, snapshot.ackTick, true);
  view.setUint32(9, entityCount, true);
  let offset = 13;
  for (const entity of snapshot.entities) {
    view.setUint32(offset, entity.id, true);
    view.setFloat32(offset + 4, entity.x, true);
    view.setFloat32(offset + 8, entity.y, true);
    view.setFloat32(offset + 12, entity.z, true);
    view.setFloat32(offset + 16, entity.yaw, true);
    const animBytes = new TextEncoder().encode(entity.anim.slice(0, 6));
    for (let i = 0; i < 6; i++) view.setUint8(offset + 20 + i, animBytes[i] ?? 0);
    offset += 26;
  }
  return buffer;
}

const PORT = Number(process.env.RELAY_PORT ?? 8080);
const TICK_RATE = Number(process.env.RELAY_TICK_RATE ?? 20);

if (process.argv.includes("--help")) {
  console.log("Usage: node tools/relay-server.mjs [--port N] [--tick-rate N]");
  process.exit(0);
}

const portArg = process.argv.indexOf("--port");
const tickArg = process.argv.indexOf("--tick-rate");
const port = portArg >= 0 ? Number(process.argv[portArg + 1]) : PORT;
const tickRate = tickArg >= 0 ? Number(process.argv[tickArg + 1]) : TICK_RATE;

const wss = new WebSocketServer({ port, host: "127.0.0.1" });

let nextPlayerId = 1;
let serverTick = 0;
const players = new Map();

wss.on("connection", (socket) => {
  const playerId = nextPlayerId++;
  players.set(playerId, {
    socket,
    x: 0,
    y: 1,
    z: 0,
    yaw: 0,
    anim: "idle",
    lastInputTick: -1,
  });

  const welcome = new DataView(new ArrayBuffer(5));
  welcome.setUint8(0, 2);
  welcome.setInt32(1, playerId, true);
  socket.send(welcome.buffer);
  console.log(`player ${playerId} connected (${players.size} total)`);

  socket.on("message", (data, isBinary) => {
    if (!isBinary || data.length < 13) return;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (view.getUint8(0) !== 3) return;
    const clientTick = view.getUint32(1, true);
    const moveX = view.getFloat32(5, true);
    const moveZ = view.getFloat32(9, true);
    const jump = view.getUint8(13) === 1;
    const yaw = view.getFloat32(14, true);
    const player = players.get(playerId);
    if (!player) return;
    player.lastInputTick = clientTick;
    player.yaw = yaw;
    const dt = 1 / tickRate;
    const speed = 5;
    player.x += moveX * speed * dt;
    player.z += moveZ * speed * dt;
    if (jump) player.y = 1.4;
    else player.y = Math.max(1, player.y - 6 * dt);
    player.anim = Math.hypot(moveX, moveZ) > 0.1 ? "run" : "idle";
  });

  socket.on("close", () => {
    players.delete(playerId);
    console.log(`player ${playerId} disconnected (${players.size} total)`);
  });

  socket.on("error", (err) => {
    console.error(`player ${playerId} socket error: ${err.message}`);
  });
});

setInterval(() => {
  serverTick++;
  const entities = [];
  for (const [id, player] of players) {
    if (player.socket.readyState !== 1) continue;
    entities.push({
      id,
      x: player.x,
      y: player.y,
      z: player.z,
      yaw: player.yaw,
      anim: player.anim,
    });
  }
  for (const [id, player] of players) {
    if (player.socket.readyState !== 1) continue;
    const ownAck = player.lastInputTick;
    player.socket.send(encodeSnapshot({ serverTick, ackTick: ownAck, entities }));
  }
}, 1000 / tickRate);

console.log(`relay server listening on ws://127.0.0.1:${port} (tick ${tickRate}Hz)`);
