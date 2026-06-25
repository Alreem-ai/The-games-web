export const PHASES = {
  HOLDING_CELL: "HOLDING_CELL",
  THE_DEAL: "THE_DEAL",
  LOCKDOWN: "LOCKDOWN",
  DAYBREAK: "DAYBREAK",
  THE_VOTE: "THE_VOTE",
  GAME_OVER: "GAME_OVER",
};

export const ROLES = {
  SYNDICATE: "Syndicate",
  MEDIC: "Medic",
  WARDEN: "Warden",
  INMATE: "Inmate",
};

export const TEAMS = {
  SYNDICATE: "Syndicate",
  INMATES: "Inmates",
};

export const DEFAULT_SETTINGS = {
  lockdownSeconds: 45,
  daybreakSeconds: 180,
  voteSeconds: 60,
};

export function calculateReward(result) {
  let coins = 0;
  let xp = 0;

  if (result.survived) {
    coins += 30;
    xp += 100;
  }

  if (result.won) {
    coins += 70;
    xp += 200;
  }

  coins += Math.min(result.score * 2, 100);
  xp += Math.min(result.score * 5, 250);

  return { coins, xp };
}

export function publicRoom(room) {
  const aliveCount = room.players.filter((player) => player.alive).length;
  const readyPlayers = room.players.filter((player) => player.ready).length;
  const needed = Math.max(0, 5 - room.players.length);
  const canStart = room.phase === PHASES.HOLDING_CELL && room.players.length >= 5;

  return {
    roomCode: room.roomCode,
    gameKey: "quiet-hour",
    phase: room.phase,
    endsAt: room.phaseEndsAt,
    day: room.day,
    players: room.players.map((player) => ({
      userId: player.userId,
      username: player.username,
      avatar: player.avatar,
      ready: player.ready,
      alive: player.alive,
      connected: player.connected,
      isHost: player.userId === room.hostId,
    })),
    hostId: room.hostId,
    settings: room.settings,
    status: room.phase === PHASES.HOLDING_CELL ? "Lobby" : room.phase,
    canStart,
    readyPlayers,
    startBlockReason: canStart
      ? ""
      : `Need at least 5 players to start (${needed} more needed)`,
    aliveCount,
  };
}

export function buildRoom(roomCode, hostProfile) {
  return {
    roomCode,
    hostId: hostProfile.userId,
    phase: PHASES.HOLDING_CELL,
    day: 0,
    settings: { ...DEFAULT_SETTINGS },
    players: [],
    chat: [],
    syndicateChat: [],
    votes: new Map(),
    nightActions: {
      remove: new Map(),
      protect: new Map(),
      investigate: new Map(),
    },
    phaseTimer: null,
    timerInterval: null,
    phaseEndsAt: null,
    lastNightRemovedId: null,
    rewards: {},
  };
}

export function addOrReconnectPlayer(room, profile, socketId) {
  const existing = room.players.find((player) => player.userId === profile.userId);
  if (existing) {
    existing.socketId = socketId;
    existing.connected = true;
    return existing;
  }

  const player = {
    userId: profile.userId,
    username: profile.username,
    avatar: profile.avatar,
    socketId,
    ready: false,
    alive: true,
    role: null,
    connected: true,
  };
  room.players.push(player);
  return player;
}

export function assignRoles(players) {
  const shuffled = [...players].sort(() => Math.random() - 0.5);
  const syndicateCount = Math.max(1, Math.floor(players.length / 4));
  const roles = [
    ...Array.from({ length: syndicateCount }, () => ROLES.SYNDICATE),
    ROLES.MEDIC,
    ROLES.WARDEN,
  ];

  while (roles.length < players.length) {
    roles.push(ROLES.INMATE);
  }

  shuffled.forEach((player, index) => {
    player.role = roles[index];
    player.alive = true;
    player.ready = false;
  });
}

export function roleTeam(role) {
  return role === ROLES.SYNDICATE ? TEAMS.SYNDICATE : TEAMS.INMATES;
}

export function validNightAction(player, actionType) {
  if (!player?.alive) {
    return false;
  }
  if (actionType === "remove") {
    return player.role === ROLES.SYNDICATE;
  }
  if (actionType === "protect") {
    return player.role === ROLES.MEDIC;
  }
  if (actionType === "investigate") {
    return player.role === ROLES.WARDEN;
  }
  return false;
}

export function resolveNight(room) {
  const protectedIds = new Set(room.nightActions.protect.values());
  const removalVotes = tally(room.nightActions.remove);
  const removeTarget = pickHighest(removalVotes);
  const removedId = removeTarget && !protectedIds.has(removeTarget) ? removeTarget : null;

  if (removedId) {
    const removed = room.players.find((player) => player.userId === removedId);
    if (removed) {
      removed.alive = false;
    }
  }

  room.lastNightRemovedId = removedId;
  return removedId;
}

export function getInvestigationResults(room) {
  return [...room.nightActions.investigate.entries()].map(([wardenId, targetId]) => {
    const target = room.players.find((player) => player.userId === targetId);
    return {
      wardenId,
      targetId,
      suspicious: target?.role === ROLES.SYNDICATE,
    };
  });
}

export function resolveVote(room) {
  const liveVotes = new Map(
    [...room.votes.entries()].filter(([voterId, targetId]) => {
      const voter = room.players.find((player) => player.userId === voterId);
      const target = room.players.find((player) => player.userId === targetId);
      return voter?.alive && target?.alive;
    }),
  );

  const counts = tally(liveVotes);
  const top = pickHighest(counts, true);
  if (!top) {
    return { removedId: null, revealedRole: null, tie: true };
  }

  const removed = room.players.find((player) => player.userId === top);
  if (!removed) {
    return { removedId: null, revealedRole: null, tie: false };
  }

  removed.alive = false;
  return { removedId: removed.userId, revealedRole: removed.role, tie: false };
}

export function checkWinner(room) {
  const living = room.players.filter((player) => player.alive);
  const syndicate = living.filter((player) => player.role === ROLES.SYNDICATE).length;
  const inmates = living.length - syndicate;

  if (syndicate === 0) {
    return TEAMS.INMATES;
  }
  if (syndicate >= inmates) {
    return TEAMS.SYNDICATE;
  }
  return null;
}

export function resetNightActions(room) {
  room.nightActions = {
    remove: new Map(),
    protect: new Map(),
    investigate: new Map(),
  };
}

export function clearRoomTimers(room) {
  clearTimeout(room.phaseTimer);
  clearInterval(room.timerInterval);
  room.phaseTimer = null;
  room.timerInterval = null;
}

export function publicTally(votes) {
  return Object.fromEntries(tally(votes).entries());
}

function tally(map) {
  const counts = new Map();
  for (const targetId of map.values()) {
    counts.set(targetId, (counts.get(targetId) || 0) + 1);
  }
  return counts;
}

function pickHighest(counts, rejectTie = false) {
  let winner = null;
  let winnerCount = 0;
  let tied = false;

  for (const [targetId, count] of counts.entries()) {
    if (count > winnerCount) {
      winner = targetId;
      winnerCount = count;
      tied = false;
    } else if (count === winnerCount) {
      tied = true;
    }
  }

  return rejectTie && tied ? null : winner;
}
