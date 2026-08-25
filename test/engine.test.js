'use strict';

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SpiderGame,
  COLS,
  SEQUENCES,
  START_SCORE,
  COMPLETE_BONUS,
} from '../src/game/engine.js';
import { buildDeck, mulberry32 } from '../src/game/cards.js';

const C = (suit, rank, faceUp = true) => ({ suit, rank, faceUp });

test('初始发牌: 10 列 54 张 + 牌堆 50 张, 各列仅顶牌翻开', () => {
  const g = new SpiderGame({ suitCount: 4, seed: 42 });
  let total = 0;
  for (const col of g.columns) total += col.length;
  assert.equal(total, 54);
  assert.equal(g.stock.length, 50);
  assert.equal(g.dealsLeft, 5);
  assert.equal(g.score, START_SCORE);
  assert.equal(g.moves, 0);
  assert.equal(g.won, false);
  g.columns.forEach((col, i) => {
    assert.equal(col.length, i < 4 ? 6 : 5);
    assert.equal(col[col.length - 1].faceUp, true);
    for (let k = 0; k < col.length - 1; k++) assert.equal(col[k].faceUp, false);
  });
});

test('牌组构成: 1/2/4 花色各自数量正确且共 104 张', () => {
  const counts = (deck) => {
    const m = new Map();
    for (const c of deck) m.set(c.suit, (m.get(c.suit) || 0) + 1);
    return m;
  };
  let r = mulberry32(1);
  assert.equal(counts(buildDeck(1, r)).get(0), 8 * 13);
  r = mulberry32(1);
  const m2 = counts(buildDeck(2, r));
  assert.equal(m2.get(0), 4 * 13);
  assert.equal(m2.get(1), 4 * 13);
  assert.equal(m2.size, 2);
  r = mulberry32(1);
  const m4 = counts(buildDeck(4, r));
  assert.equal(m4.size, 4);
  for (let s = 0; s < 4; s++) assert.equal(m4.get(s), 2 * 13);
});

test('tryMove: 只有同花色连续递减可整组移动, 落点须大 1 点', () => {
  const g = new SpiderGame({ suitCount: 4, seed: 7 });
  g.columns = Array.from({ length: COLS }, () => []);
  g.columns[0] = [C(0, 9), C(0, 8), C(0, 7)];
  g.columns[1] = [C(0, 10)];
  g.stock = [];
  g.dealsLeft = 0;

  // 7 不能放到 10 上
  assert.equal(g.tryMove(0, 2, 1).ok, false);
  // 把 col1 换成 8 → 可以
  g.columns[1] = [C(0, 8)];
  const res = g.tryMove(0, 2, 1);
  assert.equal(res.ok, true);
  assert.deepEqual(g.columns[1].map((c) => c.rank), [8, 7]);
  assert.equal(g.score, START_SCORE - 1);
  assert.equal(g.moves, 1);

  // 移走 7 后, 源列新顶牌(背面 8)自动翻开
  g.columns[0] = [C(0, 9), C(0, 8, false), C(0, 7)];
  g.columns[1] = [C(0, 8)];
  assert.equal(g.tryMove(0, 2, 1).ok, true);
  assert.equal(g.columns[0][1].faceUp, true);

  // 异花色递减不能整组移动
  g.columns[0] = [C(1, 10), C(1, 9), C(0, 8)];
  g.columns[1] = [C(0, 9)];
  assert.equal(g.canPickFrom(0, 1), false); // 从 9 起: 9→8 异花色
  assert.equal(g.tryMove(0, 1, 1).ok, false);
  assert.equal(g.tryMove(0, 2, 1).ok, true); // 单张 8 可以
});

test('完整 K..A 同花色序列自动收入; 每满一组 +100; 收满 8 组获胜', () => {
  const g = new SpiderGame({ suitCount: 1, seed: 1 });
  g.columns = Array.from({ length: COLS }, () => []);
  g.stock = [];
  // col0 = K..2 (12 张), col1 = [A]; 移动 A 到 col0 触发收组与计分
  for (let r = 13; r >= 2; r--) g.columns[0].push(C(0, r));
  g.columns[1] = [C(0, 1)];
  const res = g.tryMove(1, 0, 0);
  assert.equal(res.ok, true);
  assert.equal(res.completed, 1);
  assert.equal(g.foundations, 1);
  assert.equal(g.score, START_SCORE - 1 + COMPLETE_BONUS);
  assert.equal(g.won, false);
  assert.deepEqual(g.completedSuits, [0]);
  // 再凑 7 组
  for (let k = 0; k < 7; k++) {
    for (let r = 13; r >= 1; r--) g.columns[k + 1].push(C(0, r));
    assert.equal(g.collectSequences(k + 1), 1);
  }
  assert.equal(g.foundations, SEQUENCES);
  assert.equal(g.won, true);
});

test('tryDeal: 空列时禁止补发; 成功时每列 +1 张且全部翻开', () => {
  const g = new SpiderGame({ suitCount: 2, seed: 11 });
  // 制造空列
  g.columns[9] = [];
  const afterEmpty = g.columns.map((c) => c.length);
  assert.equal(g.tryDeal().ok, false);
  assert.equal(g.columns.map((c) => c.length).join(','), afterEmpty.join(','));

  g.columns[9] = [C(0, 5)];
  const before = g.columns.map((c) => c.length);
  assert.equal(g.tryDeal().ok, true);
  g.columns.forEach((col, i) => {
    assert.equal(col.length, before[i] + 1);
    assert.equal(col[col.length - 1].faceUp, true);
  });
  assert.equal(g.stock.length, 40);
  assert.equal(g.dealsLeft, 4);
  assert.equal(g.moves, 1);
});

test('undo 恢复移动前状态(含翻牌/收组/补发)', () => {
  const g = new SpiderGame({ suitCount: 1, seed: 99 });
  const snapBefore = JSON.stringify(g.serialize());
  const m = g.hint();
  if (m && !m.deal) {
    g.tryMove(m.from, m.idx, m.to);
    assert.ok(g.history.length > 0);
    assert.equal(g.undo(), true);
    assert.equal(JSON.stringify(g.serialize()), snapBefore);
  }
  // 补发也能撤销
  if (g.stock.length > 0 && !g.columns.some((c) => c.length === 0)) {
    const s2 = JSON.stringify(g.serialize());
    g.tryDeal();
    assert.equal(g.undo(), true);
    assert.equal(JSON.stringify(g.serialize()), s2);
  }
});

test('serialize / deserialize 往返一致', () => {
  const g = new SpiderGame({ suitCount: 2, seed: 1234 });
  const m = g.hint();
  if (m && !m.deal) g.tryMove(m.from, m.idx, m.to);
  g.tryDeal();
  const s = g.serialize();
  const g2 = SpiderGame.deserialize(s);
  assert.equal(g2.suitCount, 2);
  assert.equal(g2.seed, s.seed);
  assert.deepEqual(g2.serialize(), s);
  assert.equal(g2.history.length, g.history.length);
});

test('autoFinish: 全部翻开且牌堆为空时可自动收满获胜', () => {
  const g = new SpiderGame({ suitCount: 1, seed: 5 });
  // 构造确定性局面: 8 列各 [K..2](2 在顶), 两列各叠 4 个 A
  g.columns = Array.from({ length: COLS }, () => []);
  for (let k = 0; k < 8; k++) {
    for (let r = 13; r >= 2; r--) g.columns[k].push(C(0, r));
  }
  for (let k = 0; k < 4; k++) g.columns[8].push(C(0, 1));
  for (let k = 0; k < 4; k++) g.columns[9].push(C(0, 1));
  g.stock = [];
  g.dealsLeft = 0;
  g.foundations = 0;
  g.completedSuits = [];
  g.won = false;
  assert.equal(g.canAutoFinish(), true);
  const steps = g.autoFinish();
  assert.ok(steps.length > 0);
  assert.equal(g.won, true);
  assert.equal(g.foundations, 8);
  assert.equal(g.cardsInPlay(), 0);
});

test('hint: 优先同花色合并; 无走子但可补发时提示补发', () => {
  const g = new SpiderGame({ suitCount: 2, seed: 3 });
  g.columns = Array.from({ length: COLS }, () => []);
  g.stock = [];
  g.dealsLeft = 0;
  // col0: 底 9♠ 顶 Q♥; col1: J♠+Q♠; col2: K♥
  g.columns[0] = [C(0, 9), C(1, 12)];
  g.columns[1] = [C(0, 11), C(0, 12)];
  g.columns[2] = [C(1, 13)];
  const hint = g.hint();
  // 最优: Q♥(col0 顶) → K♥(col2): 同花色合并 +50
  assert.ok(hint);
  assert.equal(hint.from, 0);
  assert.equal(hint.to, 2);
  assert.equal(hint.idx, 1);

  // 无走子、无牌堆 → 无提示 (10 个孤 K, 无空列)
  const g2 = new SpiderGame({ suitCount: 2, seed: 3 });
  g2.columns = Array.from({ length: COLS }, () => []);
  for (let i = 0; i < COLS; i++) g2.columns[i].push(C(0, 13));
  g2.stock = [];
  g2.dealsLeft = 0;
  assert.equal(g2.legalMoves().length, 0);
  assert.equal(g2.hint(), null);

  // 无走子但可补发 → 提示补发
  const g3 = new SpiderGame({ suitCount: 2, seed: 3 });
  g3.columns = Array.from({ length: COLS }, () => []);
  for (let i = 0; i < COLS; i++) g3.columns[i].push(C(0, 13));
  g3.stock = [C(1, 12)];
  g3.dealsLeft = 1;
  assert.equal(g3.hint().deal, true);
});

test('noMovesAvailable: 牌堆空且无合法走子时为 true; 可补发时为 false', () => {
  const g = new SpiderGame({ suitCount: 2, seed: 3 });
  g.columns = Array.from({ length: COLS }, () => []);
  for (let i = 0; i < COLS; i++) g.columns[i].push(C(0, 13)); // 10 个孤 K, 无空列
  g.stock = [];
  g.dealsLeft = 0;
  assert.equal(g.noMovesAvailable(), true);
  g.stock = [C(1, 5)];
  assert.equal(g.noMovesAvailable(), false); // 可补发
});

test('同一 seed 的发牌可复现', () => {
  const a = new SpiderGame({ suitCount: 4, seed: 777 });
  const b = new SpiderGame({ suitCount: 4, seed: 777 });
  assert.deepEqual(a.serialize(), b.serialize());
  a.newGame();
  assert.notDeepEqual(a.serialize(), b.serialize());
});