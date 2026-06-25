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
    coins INTEGER NOT NULL DEFAULT 250,
    xp INTEGER NOT NULL DEFAULT 0,
    level INTEGER NOT NULL DEFAULT 1,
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

const getUser = db.prepare("SELECT * FROM users WHERE username = ?");
const getUserById = db.prepare("SELECT * FROM users WHERE user_id = ?");
const insertUser = db.prepare(`
  INSERT INTO users (user_id, username, avatar, coins, xp, level, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`);
const updateRewards = db.prepare(`
  UPDATE users
  SET coins = coins + ?, xp = xp + ?, level = ?
  WHERE user_id = ?
`);
const insertMatch = db.prepare(`
  INSERT INTO match_history
    (room_code, game_key, user_id, username, role, winning_team, coins_awarded, xp_awarded, created_at)
  VALUES
    (?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

function avatarFor(username) {
  const colors = ["#DC2626", "#F2C014", "#2E9BD6", "#6E6E6E", "#313131"];
  const charTotal = [...username].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return colors[charTotal % colors.length];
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

  const existing = getUser.get(clean);
  if (existing) {
    return existing;
  }

  const user = {
    user_id: randomUUID(),
    username: clean,
    avatar: avatarFor(clean),
    coins: 250,
    xp: 0,
    level: 1,
    created_at: new Date().toISOString(),
  };
  insertUser.run(
    user.user_id,
    user.username,
    user.avatar,
    user.coins,
    user.xp,
    user.level,
    user.created_at,
  );
  return user;
}

export function publicProfile(user) {
  return {
    userId: user.user_id,
    username: user.username,
    avatar: user.avatar,
    coins: user.coins,
    xp: user.xp,
    level: user.level,
  };
}

export function awardUser({ userId, coins, xp }) {
  const row = getUserById.get(userId);
  if (!row) {
    return null;
  }

  const nextXp = row.xp + xp;
  const nextLevel = Math.max(1, Math.floor(nextXp / 100) + 1);
  updateRewards.run(coins, xp, nextLevel, userId);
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
