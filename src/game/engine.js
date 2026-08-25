'use strict';

import { buildDeck, mulberry32 } from './cards.js';

export const COLS = 10;
export const SEQUENCES = 8;
export const START_SCORE = 500;
export const COMPLETE_BONUS = 100;
const HISTORY_LIMIT = 300;

/**
 * 蜘蛛纸牌核心引擎(纯逻辑, 无 UI 依赖)。
 *
 * 规则:
 * - 双副牌 104 张, 10 列, 前 4 列各 6 张、后 6 列各 5 张, 仅各列顶牌翻开;
 * - 只有「同花色连续递减」的牌组可以整体移动, 落点只需大 1 点(任意花色)或空列;
 * - 凑齐 K..A 同花色 13 张自动收入底牌区; 收满 8 组获胜;
 * - 牌堆每次补发 10 张(每列一张, 翻开), 存在空列时不可补发;
 * - 计分: 开局 500, 每步 -1, 每收满一组 +100。
 */
export class SpiderGame {
  constructor({ suitCount = 1, seed } = {}) {
    this.suitCount = [1, 2, 4].includes(suitCount) ? suitCount : 1;
    this.seed =
      seed !== undefined ? seed >>> 0 : (Date.now() ^ (Math.random() * 0xffffffff)) >>> 0;
    this.rng = mulberry32(this.seed);
    this.reset();
  }

  reset() {
    const deck = buildDeck(this.suitCount, this.rng);
    this.columns = Array.from({ length: COLS }, () => []);
    let i = 0;
    for (let c = 0; c < COLS; c++) {
      const n = c < 4 ? 6 : 5;
      for (let k = 0; k < n; k++) {
        const card = deck[i++];
        card.faceUp = k === n - 1;
        this.columns[c].push(card);
      }
    }
    this.stock = deck.slice(i); // 50 张, 5 次补发
    this.dealsLeft = 5;
    this.foundations = 0;
    this.completedSuits = [];
    this.score = START_SCORE;
    this.moves = 0;
    this.won = false;
    this.history = [];
    this.lastEvent = 'new';
  }

  /** 开新局: 从当前 RNG 派生新种子, 保证连续开局不重复 */
  newGame() {
    this.seed = (this.rng() * 0xffffffff) >>> 0;
    this.rng = mulberry32(this.seed);
    this.reset();
  }

  // ---------- 快照 / 撤销 ----------

  snapshot() {
    const pack = (col) => col.map((c) => [c.suit, c.rank, c.faceUp ? 1 : 0]);
    return {
      columns: this.columns.map(pack),
      stock: pack(this.stock),
      dealsLeft: this.dealsLeft,
      foundations: this.foundations,
      completedSuits: this.completedSuits.slice(),
      score: this.score,
      moves: this.moves,
      won: this.won,
    };
  }

  restore(snap) {
    const unpack = (list) => list.map(([suit, rank, f]) => ({ suit, rank, faceUp: !!f }));
    this.columns = snap.columns.map(unpack);
    this.stock = unpack(snap.stock);
    this.dealsLeft = snap.dealsLeft;
    this.foundations = snap.foundations;
    this.completedSuits = snap.completedSuits.slice();
    this.score = snap.score;
    this.moves = snap.moves;
    this.won = snap.won;
  }

  pushHistory() {
    this.history.push(this.snapshot());
    if (this.history.length > HISTORY_LIMIT) this.history.shift();
  }

  get canUndo() {
    return this.history.length > 0 && !this.won;
  }

  undo() {
    const snap = this.history.pop();
    if (!snap || this.won) return false;
    this.restore(snap);
    this.lastEvent = 'undo';
    return true;
  }

  // ---------- 走子合法性 ----------

  /** idx 起的牌能否作为整组拿起(同花色连续递减, 顶牌须翻开) */
  canPickFrom(col, idx) {
    const colArr = this.columns[col];
    if (idx < 0 || idx >= colArr.length) return false;
    if (!colArr[idx].faceUp) return false;
    for (let i = idx; i < colArr.length - 1; i++) {
      if (colArr[i].suit !== colArr[i + 1].suit) return false;
      if (colArr[i].rank !== colArr[i + 1].rank + 1) return false;
    }
    return true;
  }

  /** 该列可拿起的所有起点下标(用于键盘/鼠标拾取) */
  pickableIndices(col) {
    const colArr = this.columns[col];
    const out = [];
    for (let i = 0; i < colArr.length; i++) {
      if (this.canPickFrom(col, i)) out.push(i);
    }
    return out;
  }

  canDropRun(col, idx, toCol) {
    if (toCol === col) return false;
    const dest = this.columns[toCol];
    if (dest.length === 0) return true;
    const top = dest[dest.length - 1];
    const bottom = this.columns[col][idx];
    return top.rank === bottom.rank + 1;
  }

  isLegal(col, idx, toCol) {
    return this.canPickFrom(col, idx) && this.canDropRun(col, idx, toCol);
  }

  // ---------- 走子 ----------

  tryMove(col, idx, toCol) {
    if (this.won) return { ok: false, reason: 'won' };
    if (col === toCol) return { ok: false, reason: 'same-column' };
    if (!this.canPickFrom(col, idx)) return { ok: false, reason: 'not-run' };
    if (!this.canDropRun(col, idx, toCol)) return { ok: false, reason: 'bad-drop' };

    this.pushHistory();
    const moved = this.columns[col].splice(idx);
    this.columns[toCol].push(...moved);
    this.moves += 1;
    this.score -= 1;
    this.lastEvent = 'move';

    const src = this.columns[col];
    if (src.length > 0 && !src[src.length - 1].faceUp) {
      src[src.length - 1].faceUp = true;
      this.lastEvent = 'flip';
    }

    const completed = this.collectSequences(toCol);
    if (completed > 0) {
      this.score += completed * COMPLETE_BONUS;
      this.lastEvent = this.won ? 'win' : 'complete';
    }
    return { ok: true, completed };
  }

  /** 收走 col 顶端的完整 K..A 同花色序列, 返回收走组数 */
  collectSequences(col) {
    const colArr = this.columns[col];
    let found = 0;
    for (;;) {
      if (colArr.length < 13) break;
      const start = colArr.length - 13;
      const suit = colArr[start].suit;
      let good = true;
      for (let i = 0; i < 13; i++) {
        const c = colArr[start + i];
        if (c.suit !== suit || c.rank !== 13 - i) {
          good = false;
          break;
        }
      }
      if (!good) break;
      colArr.splice(start, 13);
      this.completedSuits.push(suit);
      this.foundations += 1;
      found += 1;
      if (colArr.length > 0 && !colArr[colArr.length - 1].faceUp) {
        colArr[colArr.length - 1].faceUp = true;
      }
      if (this.foundations === SEQUENCES) this.won = true;
    }
    return found;
  }

  // ---------- 补发 ----------

  canDeal() {
    return (
      !this.won &&
      this.stock.length > 0 &&
      !this.columns.some((c) => c.length === 0)
    );
  }

  tryDeal() {
    if (this.won) return { ok: false, reason: 'won' };
    if (this.stock.length === 0) return { ok: false, reason: 'no-stock' };
    if (this.columns.some((c) => c.length === 0)) {
      return { ok: false, reason: 'empty-column' };
    }
    this.pushHistory();
    for (let c = 0; c < COLS; c++) {
      const card = this.stock.pop();
      card.faceUp = true;
      this.columns[c].push(card);
    }
    this.dealsLeft -= 1;
    this.moves += 1;
    this.lastEvent = 'deal';

    let completed = 0;
    for (let c = 0; c < COLS; c++) completed += this.collectSequences(c);
    if (completed > 0) {
      this.score += completed * COMPLETE_BONUS;
      this.lastEvent = this.won ? 'win' : 'complete';
    }
    return { ok: true, completed };
  }

  // ---------- 局面判断 ----------

  cardsInPlay() {
    return this.columns.reduce((n, col) => n + col.length, 0);
  }

  allFaceUp() {
    return this.columns.every((col) => col.every((c) => c.faceUp));
  }

  /** 牌堆已发完且场上全部翻开 → 可以自动收官 */
  canAutoFinish() {
    return !this.won && this.stock.length === 0 && this.allFaceUp() && this.cardsInPlay() > 0;
  }

  legalMoves() {
    const out = [];
    for (let c = 0; c < COLS; c++) {
      const n = this.columns[c].length;
      for (let i = 0; i < n; i++) {
        if (!this.canPickFrom(c, i)) continue;
        for (let t = 0; t < COLS; t++) {
          if (t === c || !this.canDropRun(c, i, t)) continue;
          out.push({ from: c, idx: i, to: t });
        }
      }
    }
    return out;
  }

  /** 无解判定: 不能补发且无任何合法走子 */
  noMovesAvailable() {
    if (this.won) return false;
    if (this.canDeal()) return false;
    return this.legalMoves().length === 0;
  }

  /** 提示: 启发式挑选一步「最好的」走子; 无走子但可补发时提示补发 */
  hint() {
    if (this.won) return null;
    const moves = this.legalMoves();
    if (moves.length === 0) {
      return this.canDeal() ? { deal: true } : null;
    }
    let best = null;
    let bestScore = -Infinity;
    for (const m of moves) {
      const s = this.scoreMove(m);
      if (s > bestScore) {
        bestScore = s;
        best = m;
      }
    }
    return best;
  }

  scoreMove(m) {
    const col = this.columns[m.from];
    const dest = this.columns[m.to];
    const bottom = col[m.idx];
    const top = dest.length > 0 ? dest[dest.length - 1] : null;
    let s = 0;
    if (top !== null && top.suit === bottom.suit) s += 50; // 同花色合并是核心进展
    const willFlip = m.idx > 0 && col[m.idx - 1] !== undefined && !col[m.idx - 1].faceUp;
    if (willFlip) s += 40; // 能翻出新牌
    const breaksRun =
      m.idx > 0 &&
      col[m.idx - 1] !== undefined &&
      col[m.idx - 1].faceUp &&
      col[m.idx - 1].suit === bottom.suit &&
      col[m.idx - 1].rank === bottom.rank + 1;
    if (breaksRun) s -= 45; // 拆散已有同花色连组
    if (m.idx === 0 && top === null) {
      // 整列搬到空列: 一般无益, K 开头更糟
      s -= 20;
      if (bottom.rank === 13) s -= 30;
      if (willFlip) s += 10; // 除非能翻牌
    }
    return s;
  }

  /**
   * 自动收官: 全部翻开且牌堆为空时, 反复「收集序列 + 同花色合并」直至胜利。
   * 返回逐步操作列表(供 UI 动画回放)。
   */
  autoFinish() {
    const steps = [];
    if (!this.canAutoFinish()) return steps;
    for (let guard = 0; guard < 600 && !this.won; guard++) {
      let didCollect = false;
      for (let c = 0; c < COLS; c++) {
        const n = this.collectSequences(c);
        if (n > 0) {
          didCollect = true;
          steps.push({ type: 'collect', col: c });
        }
      }
      if (this.won) break;
      if (didCollect) continue;

      let moved = false;
      outer: for (let c = 0; c < COLS; c++) {
        const colArr = this.columns[c];
        for (let i = 0; i < colArr.length; i++) {
          if (!this.canPickFrom(c, i)) continue;
          const bottom = colArr[i];
          for (let t = 0; t < COLS; t++) {
            if (t === c) continue;
            const dest = this.columns[t];
            if (dest.length === 0) continue;
            const top = dest[dest.length - 1];
            if (top.rank !== bottom.rank + 1) continue;
            if (top.suit !== bottom.suit) continue;
            this.tryMove(c, i, t);
            steps.push({ type: 'move', from: c, idx: i, to: t });
            moved = true;
            break outer;
          }
        }
      }
      if (!moved) break; // 贪心失败(理论极罕见), 交给 UI 处理
    }
    return steps;
  }

  // ---------- 持久化 ----------

  serialize() {
    const pack = (col) => col.map((c) => [c.suit, c.rank, c.faceUp ? 1 : 0]);
    return {
      v: 1,
      suitCount: this.suitCount,
      seed: this.seed,
      columns: this.columns.map(pack),
      stock: pack(this.stock),
      dealsLeft: this.dealsLeft,
      foundations: this.foundations,
      completedSuits: this.completedSuits.slice(),
      score: this.score,
      moves: this.moves,
      won: this.won,
      history: this.history,
    };
  }

  static deserialize(obj) {
    const g = new SpiderGame({ suitCount: obj.suitCount, seed: obj.seed });
    g.restore({
      columns: obj.columns,
      stock: obj.stock,
      dealsLeft: obj.dealsLeft,
      foundations: obj.foundations,
      completedSuits: obj.completedSuits,
      score: obj.score,
      moves: obj.moves,
      won: obj.won,
    });
    g.rng = mulberry32(obj.seed);
    g.history = Array.isArray(obj.history) ? obj.history.map((s) => ({ ...s })) : [];
    g.lastEvent = 'load';
    return g;
  }
}
