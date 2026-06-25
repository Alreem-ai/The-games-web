import express from "express";
import http from "node:http";
import { randomUUID } from "node:crypto";
import { Server } from "socket.io";
import {
  awardUser,
  getOrCreateUser,
  publicProfile,
  recordMatch,
} from "./db.js";
import {
  PHASES,
  ROLES,
  TEAMS,
  addOrReconnectPlayer,
  assignRoles,
  buildRoom,
  checkWinner,
  getInvestigationResults,
  publicRoom,
  publicTally,
  resetNightActions,
  resolveNight,
  resolveVote,
  roleTeam,
  validNightAction,
} from "./game.js";

const PORT = process.env.PORT || 3001;
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: ["http://127.0.0.1:5173", "http://localhost:5173"],
    methods: ["GET", "POST"],
  },
});

const rooms = new Map();
const socketState = new Map();

app.use(express.json());

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, rooms: rooms.size });
});

app.post("/api/auth/guest", (req, res) => {
  try {
    const user = getOrCreateUser(req.body?.username);
    res.json(publicProfile(user));
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

io.on("connection", (socket) => {
  socket.on("room:create", ({ username }, ack) => {
    try {
      const profile = publicProfile(getOrCreateUser(username));
      const roomCode = uniqueRoomCode();
      const room = buildRoom(roomCode, profile);
      rooms.set(roomCode, room);
      joinSocketRoom(socket, room, profile);
      ack?.({ roomCode, userId: profile.userId, profile });
      broadcastRoom(room);
    } catch (error) {
      ack?.({ error: error.message });
    }
  });

  socket.on("room:join", ({ roomCode, username }, ack) => {
    try {
      const code = cleanRoomCode(roomCode);
      const room = rooms.get(code);
      if (!room) {
        ack?.({ error: "Room not found." });
        return;
      }
      if (room.players.length >= 10 && !room.players.some((player) => player.username === username)) {
        ack?.({ error: "This room is full." });
        return;
      }

      const profile = publicProfile(getOrCreateUser(username));
      joinSocketRoom(socket, room, profile);
      ack?.({ roomCode: code, userId: profile.userId, profile });
      broadcastRoom(room);
    } catch (error) {
      ack?.({ error: error.message });
    }
  });

  socket.on("room:ready", ({ ready }) => {
    const { room, player } = getContext(socket);
    if (!room || !player || room.phase !== PHASES.HOLDING_CELL) {
      return;
    }
    player.ready = Boolean(ready);
    broadcastRoom(room);
  });

  socket.on("room:leave", () => leaveRoom(socket));

  socket.on("game:start", () => {
    const { room, player } = getContext(socket);
    if (!room || !player || player.userId !== room.hostId) {
      socket.emit("error:message", "Only the host can start the game.");
      return;
    }
    if (room.players.length < 5) {
      socket.emit("error:message", publicRoom(room).startBlockReason);
      broadcastRoom(room);
      return;
    }
    startGame(room);
  });

  socket.on("night:action", ({ actionType, targetId }) => {
    const { room, player } = getContext(socket);
    if (!room || room.phase !== PHASES.LOCKDOWN || !validNightAction(player, actionType)) {
      socket.emit("error:message", "That action is not allowed right now.");
      return;
    }
    const target = room.players.find((candidate) => candidate.userId === targetId && candidate.alive);
    if (!target) {
      socket.emit("error:message", "Pick a living player.");
      return;
    }
    room.nightActions[actionType].set(player.userId, target.userId);
    socket.emit("action:confirmed", { actionType, targetId: target.userId });
  });

  socket.on("chat:day", ({ text }) => {
    const { room, player } = getContext(socket);
    if (!room || room.phase !== PHASES.DAYBREAK || !player?.alive) {
      return;
    }
    emitChat(room, "chat:day", player, text);
  });

  socket.on("chat:syndicate", ({ text }) => {
    const { room, player } = getContext(socket);
    if (!room || room.phase !== PHASES.LOCKDOWN || player?.role !== ROLES.SYNDICATE || !player.alive) {
      return;
    }
    emitSyndicate(room, "chat:syndicate", chatPayload(player, text));
  });

  socket.on("vote:cast", ({ targetId }) => {
    const { room, player } = getContext(socket);
    if (!room || room.phase !== PHASES.THE_VOTE || !player?.alive) {
      return;
    }
    const target = room.players.find((candidate) => candidate.userId === targetId && candidate.alive);
    if (!target) {
      socket.emit("error:message", "Vote for a living player.");
      return;
    }
    room.votes.set(player.userId, target.userId);
    io.to(room.roomCode).emit("vote:update", { tally: publicTally(room.votes) });
  });

  socket.on("disconnect", () => {
    const { room, player } = getContext(socket);
    if (room && player) {
      player.connected = false;
      broadcastRoom(room);
    }
    socketState.delete(socket.id);
  });
});

function joinSocketRoom(socket, room, profile) {
  socket.join(room.roomCode);
  const player = addOrReconnectPlayer(room, profile, socket.id);
  socketState.set(socket.id, { roomCode: room.roomCode, userId: player.userId });
}

function leaveRoom(socket) {
  const { room, player } = getContext(socket);
  if (!room || !player) {
    return;
  }
  player.connected = false;
  player.ready = false;
  socket.leave(room.roomCode);
  socketState.delete(socket.id);

  const connectedPlayers = room.players.filter((candidate) => candidate.connected);
  if (!connectedPlayers.length) {
    clearTimeout(room.phaseTimer);
    rooms.delete(room.roomCode);
    return;
  }

  if (player.userId === room.hostId) {
    room.hostId = connectedPlayers[0].userId;
  }
  broadcastRoom(room);
}

function startGame(room) {
  assignRoles(room.players);
  room.phase = PHASES.THE_DEAL;
  room.day = 0;
  room.votes = new Map();
  resetNightActions(room);
  broadcastRoom(room);

  for (const player of room.players) {
    io.to(player.socketId).emit("role:assigned", {
      role: player.role,
      team: roleTeam(player.role),
    });
  }

  setPhase(room, PHASES.THE_DEAL, 8, () => beginLockdown(room));
}

function beginLockdown(room) {
  room.day += 1;
  room.votes = new Map();
  resetNightActions(room);
  setPhase(room, PHASES.LOCKDOWN, room.settings.lockdownSeconds, () => {
    const removedId = resolveNight(room);
    const investigations = getInvestigationResults(room);
    io.to(room.roomCode).emit("night:resolved", { removedId });

    for (const result of investigations) {
      const warden = room.players.find((player) => player.userId === result.wardenId);
      if (warden?.socketId) {
        io.to(warden.socketId).emit("investigate:result", result);
      }
    }

    const winner = checkWinner(room);
    if (winner) {
      finishGame(room, winner);
      return;
    }
    beginDaybreak(room);
  });
}

function beginDaybreak(room) {
  setPhase(room, PHASES.DAYBREAK, room.settings.daybreakSeconds, () => beginVote(room));
}

function beginVote(room) {
  room.votes = new Map();
  io.to(room.roomCode).emit("vote:update", { tally: {} });
  setPhase(room, PHASES.THE_VOTE, room.settings.voteSeconds, () => {
    const result = resolveVote(room);
    io.to(room.roomCode).emit("vote:result", result);
    const winner = checkWinner(room);
    if (winner) {
      finishGame(room, winner);
      return;
    }
    beginLockdown(room);
  });
}

function finishGame(room, winningTeam) {
  clearTimeout(room.phaseTimer);
  room.phase = PHASES.GAME_OVER;
  room.phaseEndsAt = null;
  const allRoles = room.players.map((player) => ({
    userId: player.userId,
    username: player.username,
    role: player.role,
    alive: player.alive,
  }));

  const rewards = {};
  for (const player of room.players) {
    const won = roleTeam(player.role) === winningTeam;
    const coins = won ? 80 : 35;
    const xp = won ? 65 : 30;
    const updated = awardUser({ userId: player.userId, coins, xp });
    rewards[player.userId] = { coins, xp, won };
    recordMatch({
      roomCode: room.roomCode,
      userId: player.userId,
      username: player.username,
      role: player.role,
      winningTeam,
      coins,
      xp,
    });
    if (updated && player.socketId) {
      io.to(player.socketId).emit("profile:update", publicProfile(updated));
    }
  }

  io.to(room.roomCode).emit("game:over", { winningTeam, allRoles, rewards });
  broadcastRoom(room);
}

function setPhase(room, phase, seconds, onEnd) {
  clearTimeout(room.phaseTimer);
  room.phase = phase;
  room.phaseEndsAt = Date.now() + seconds * 1000;
  broadcastRoom(room);
  io.to(room.roomCode).emit("phase:change", { phase, endsAt: room.phaseEndsAt });
  room.phaseTimer = setTimeout(onEnd, seconds * 1000);
}

function broadcastRoom(room) {
  io.to(room.roomCode).emit("room:update", publicRoom(room));
}

function emitChat(room, event, player, text) {
  io.to(room.roomCode).emit(event, chatPayload(player, text));
}

function emitSyndicate(room, event, payload) {
  for (const player of room.players) {
    if (player.role === ROLES.SYNDICATE && player.socketId) {
      io.to(player.socketId).emit(event, payload);
    }
  }
}

function chatPayload(player, text) {
  return {
    id: randomUUID(),
    userId: player.userId,
    username: player.username,
    text: String(text || "").trim().slice(0, 220),
    createdAt: Date.now(),
  };
}

function getContext(socket) {
  const state = socketState.get(socket.id);
  const room = state ? rooms.get(state.roomCode) : null;
  const player = room?.players.find((candidate) => candidate.userId === state.userId) || null;
  return { room, player };
}

function uniqueRoomCode() {
  let code = cleanRoomCode(Math.random().toString(36).slice(2, 8));
  while (rooms.has(code)) {
    code = cleanRoomCode(Math.random().toString(36).slice(2, 8));
  }
  return code;
}

function cleanRoomCode(roomCode) {
  return String(roomCode || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
}

server.listen(PORT, () => {
  console.log(`Games Web server listening on http://127.0.0.1:${PORT}`);
});
