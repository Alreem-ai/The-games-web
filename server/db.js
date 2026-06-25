import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, "../data");
fs.mkdirSync(dataDir, { recursive: true });

export const db = new DatabaseSync(path.join(dataDir, "games-web.sqlite"));
db.exec("PRAGMA journal_mode = WAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    user_id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    avatar TEXT NOT NULL,
    coins INTEGER NOT NULL DEFAULT 0,
    xp INTEGER NOT NULL DEFAULT 0,
    level INTEGER NOT NULL DEFAULT 1,
    games_played INTEGER NOT NULL DEFAULT 0,
    wins INTEGER NOT NULL DEFAULT 0,
    achievements TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS match_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_code TEXT NOT NULL,
    game_key TEXT NOT NULL,
    user_id TEXT NOT NULL,
    username TEXT NOT NULL,
    role TEXT NOT NULL,
    winning_team TEXT NOT NULL,
    coins_awarded INTEGER NOT NULL,
    xp_awarded INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
`);

ensureUserColumns();
resetExistingUsers();

const getUserByUsername = db.prepare("SELECT * FROM users WHERE username = ?");
const getUserById = db.prepare("SELECT * FROM users WHERE user_id = ?");
const listHistoryByUser = db.prepare(`
  SELECT room_code, game_key, username, role, winning_team, coins_awarded, xp_awarded, created_at
  FROM match_history
  WHERE user_id = ?
  ORDER BY id DESC
  LIMIT 12
`);
const insertUser = db.prepare(`
  INSERT INTO users (user_id, username, avatar, coins, xp, level, games_played, wins, achievements, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const updateUserProgress = db.prepare(`
  UPDATE users
  SET coins = ?, xp = ?, level = ?, games_played = ?, wins = ?, achievements = ?
  WHERE user_id = ?
`);
const insertMatch = db.prepare(`
  INSERT INTO match_history
    (room_code, game_key, user_id, username, role, winning_team, coins_awarded, xp_awarded, created_at)
  VALUES
    (?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

function ensureUserColumns() {
  const existing = db.prepare("PRAGMA table_info(users)").all();
  const columns = new Set(existing.map((column) => column.name));
  const addColumn = (name, definition) => {
    if (!columns.has(name)) {
      db.exec(`ALTER TABLE users ADD COLUMN ${name} ${definition}`);
    }
  };

  addColumn("coins", "INTEGER NOT NULL DEFAULT 0");
  addColumn("xp", "INTEGER NOT NULL DEFAULT 0");
  addColumn("level", "INTEGER NOT NULL DEFAULT 1");
  addColumn("games_played", "INTEGER NOT NULL DEFAULT 0");
  addColumn("wins", "INTEGER NOT NULL DEFAULT 0");
  addColumn("achievements", "TEXT NOT NULL DEFAULT '[]'");
}

function resetExistingUsers() {
  db.exec(`
    UPDATE users
    SET coins = 0,
        xp = 0,
        level = 1,
        games_played = COALESCE(games_played, 0),
        wins = COALESCE(wins, 0),
        achievements = COALESCE(achievements, '[]')
  `);
}

function avatarFor(username) {
  const colors = ["#DC2626", "#F2C014", "#2E9BD6", "#6E6E6E", "#313131"];
  const charTotal = [...username].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return colors[charTotal % colors.length];
}

function parseAchievements(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function computeLevel(xp) {
  return Math.floor(Number(xp || 0) / 500) + 1;
}

function computeAchievements(user) {
  const badges = [];
  if ((user.games_played || 0) >= 1) badges.push("First Match");
  if ((user.wins || 0) >= 1) badges.push("First Win");
  if ((user.games_played || 0) >= 5) badges.push("Five Games");
  if ((user.wins || 0) >= 3) badges.push("Triple Threat");
  if ((user.xp || 0) >= 1000) badges.push("XP Hunter");
  return badges;
}

export function normalizeUsername(username) {
  return String(username || "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 20);
}

export function getOrCreateUser(username) {
  const clean = normalizeUsername(username);
  if (!clean) {
    throw new Error("Username is required.");
  }

  const existing = getUserByUsername.get(clean);
  if (existing) {
    return existing;
  }

  const user = {
    user_id: randomUUID(),
    username: clean,
    avatar: avatarFor(clean),
    coins: 0,
    xp: 0,
    level: 1,
    games_played: 0,
    wins: 0,
    achievements: "[]",
    created_at: new Date().toISOString(),
  };

  insertUser.run(
    user.user_id,
    user.username,
    user.avatar,
    user.coins,
    user.xp,
    user.level,
    user.games_played,
    user.wins,
    user.achievements,
    user.created_at,
  );

  return user;
}

export function getUserProfile(userId) {
  return getUserById.get(userId) || null;
}

export function listUserHistory(userId) {
  return listHistoryByUser.all(userId);
}

export function publicProfile(user) {
  if (!user) {
    return null;
  }

  return {
    userId: user.user_id,
    username: user.username,
    avatar: user.avatar,
    coins: Number(user.coins || 0),
    xp: Number(user.xp || 0),
    level: Number(user.level || computeLevel(user.xp)),
    gamesPlayed: Number(user.games_played || 0),
    wins: Number(user.wins || 0),
    achievements: parseAchievements(user.achievements),
    createdAt: user.created_at,
  };
}

export function awardGameResult({ userId, coins, xp, won }) {
  const user = getUserById.get(userId);
  if (!user) {
    return null;
  }

  const nextCoins = Number(user.coins || 0) + coins;
  const nextXp = Number(user.xp || 0) + xp;
  const nextGamesPlayed = Number(user.games_played || 0) + 1;
  const nextWins = Number(user.wins || 0) + (won ? 1 : 0);
  const nextAchievements = JSON.stringify(computeAchievements({
    ...user,
    coins: nextCoins,
    xp: nextXp,
    games_played: nextGamesPlayed,
    wins: nextWins,
  }));
  const nextLevel = computeLevel(nextXp);

  updateUserProgress.run(
    nextCoins,
    nextXp,
    nextLevel,
    nextGamesPlayed,
    nextWins,
    nextAchievements,
    userId,
  );

  return getUserById.get(userId);
}

export function recordMatch(entry) {
  insertMatch.run(
    entry.roomCode,
    "quiet-hour",
    entry.userId,
    entry.username,
    entry.role,
    entry.winningTeam,
    entry.coins,
    entry.xp,
    new Date().toISOString(),
  );
}
