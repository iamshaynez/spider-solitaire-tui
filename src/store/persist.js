'use strict';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SpiderGame } from '../game/engine.js';

export function dataDir() {
  return (
    process.env.SPIDER_TUI_DIR || path.join(os.homedir(), '.config', 'spider-tui')
  );
}

function ensureDir() {
  const d = dataDir();
  fs.mkdirSync(d, { recursive: true });
  return d;
}

const savePath = () => path.join(dataDir(), 'save.json');
const statsPath = () => path.join(dataDir(), 'stats.json');

/** 保存当前对局(静默失败) */
export function saveGame(game, { elapsedMs = 0 } = {}) {
  try {
    if (game.won) return clearSave();
    ensureDir();
    const payload = {
      v: 1,
      savedAt: new Date().toISOString(),
      difficulty: game.suitCount,
      elapsedMs,
      game: game.serialize(),
    };
    fs.writeFileSync(savePath(), JSON.stringify(payload, null, 2));
  } catch {
    // 忽略持久化错误
  }
}

/** 读取存档; 无存档或损坏时返回 null */
export function loadGame() {
  try {
    if (!fs.existsSync(savePath())) return null;
    const payload = JSON.parse(fs.readFileSync(savePath(), 'utf8'));
    if (!payload || !payload.game) return null;
    const game = SpiderGame.deserialize(payload.game);
    return { game, elapsedMs: payload.elapsedMs || 0 };
  } catch {
    return null;
  }
}

export function clearSave() {
  try {
    fs.rmSync(savePath(), { force: true });
  } catch {
    // 忽略
  }
}

// ---------- 统计 ----------

function emptyEntry() {
  return { played: 0, won: 0, bestScore: null, bestTimeMs: null };
}

function defaultStats() {
  return {
    v: 1,
    games: { '1': emptyEntry(), '2': emptyEntry(), '4': emptyEntry() },
  };
}

export function loadStats() {
  try {
    if (!fs.existsSync(statsPath())) return defaultStats();
    const s = JSON.parse(fs.readFileSync(statsPath(), 'utf8'));
    const base = defaultStats();
    for (const k of Object.keys(base.games)) {
      if (s.games && s.games[k]) base.games[k] = { ...base.games[k], ...s.games[k] };
    }
    return base;
  } catch {
    return defaultStats();
  }
}

function writeStats(s) {
  try {
    ensureDir();
    fs.writeFileSync(statsPath(), JSON.stringify(s, null, 2));
  } catch {
    // 忽略
  }
}

/** 记录一次新开局 */
export function noteNewGame(difficulty) {
  const s = loadStats();
  s.games[String(difficulty)] = { ...emptyEntry(), ...(s.games[String(difficulty)] || {}) };
  s.games[String(difficulty)].played += 1;
  writeStats(s);
}

/** 记录一次胜利(分数与用时) */
export function noteWin(difficulty, { score, timeMs }) {
  const s = loadStats();
  const e = (s.games[String(difficulty)] = {
    ...emptyEntry(),
    ...(s.games[String(difficulty)] || {}),
  });
  e.won += 1;
  if (e.bestScore === null || score > e.bestScore) e.bestScore = score;
  if (e.bestTimeMs === null || timeMs < e.bestTimeMs) e.bestTimeMs = timeMs;
  writeStats(s);
}
