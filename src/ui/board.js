'use strict';

import React from 'react';
import { Box, Text } from 'ink';
import { COLS } from '../game/engine.js';
import { cardLabel } from './themes.js';

const h = React.createElement;

export const CARD_W = 6;
const PITCH_WIDE = 8;
const PITCH_NARROW = 7;

const DASH4 = '────';
const TOP = '┌' + DASH4 + '┐';
const BOT = '└' + DASH4 + '┘';
const MID_BLANK = '│    │';
const PEEK_BACK = '│▒▒▒▒│';
const PEEK_FACE = (label) => '│' + label.padEnd(4) + '│';

// ---------- 几何 ----------

/**
 * 屏幕布局(行索引, 0 起):
 *   0      标题栏
 *   1      空行
 *   2..    棋盘(10 列顶端对齐), 高 boardH 行
 *   baseTop..  牌堆 + 底牌区(4 行)
 *   状态行, 帮助行
 *
 * 密度自适应: 正常(顶牌 5 行) → 紧凑(3 行) → 极简(1 行)。
 */
export function computeLayout({ width, height, columns }) {
  const safeW = width >= 40 ? width : 80;
  const safeH = height >= 10 ? height : 24;
  const pitch = safeW >= 79 ? PITCH_WIDE : PITCH_NARROW;
  const contentW = CARD_W * COLS + (pitch - CARD_W) * (COLS - 1);
  const leftPad = Math.max(0, Math.floor((safeW - contentW) / 2));

  const maxN = Math.max(0, ...columns.map((c) => c.length));
  const avail = Math.max(3, safeH - 2 - 4 - 2 - 1); // 表头2 + 底部区4 + 状态/帮助2 + 余量1
  const densities = [
    { name: 'normal', topH: 5 },
    { name: 'compact', topH: 3 },
    { name: 'minimal', topH: 1 },
  ];
  let density = densities[2];
  for (const d of densities) {
    if (maxN - 1 + d.topH <= avail) {
      density = d;
      break;
    }
  }
  const naturalH = maxN - 1 + density.topH;
  const boardH = Math.min(naturalH, avail);
  return {
    width: safeW,
    height: safeH,
    pitch,
    leftPad,
    boardTop: 2,
    topH: density.topH,
    density: density.name,
    boardH,
    truncated: naturalH > boardH,
    baseTop: 2 + boardH,
    statusRow: 6 + boardH,
    helpRow: 7 + boardH,
    totalRows: 8 + boardH,
  };
}

/** 鼠标坐标 → 棋盘元素 */
export function hitTest(layout, x, y, colLengths) {
  const { leftPad, pitch, boardTop, topH, boardH, baseTop } = layout;
  const relX = x - leftPad;
  if (relX < 0 || relX >= pitch * COLS) return { kind: 'none' };
  const c = Math.floor(relX / pitch);
  const r = y - boardTop;
  const n = colLengths[c];
  if (r >= 0 && r < boardH) {
    if (relX - c * pitch > CARD_W - 1) return { kind: 'none' }; // 列间隙(仅棋盘区)
    if (n === 0) {
      return r < topH ? { kind: 'empty', col: c } : { kind: 'none' };
    }
    if (r < n - 1) return { kind: 'card', col: c, idx: r };
    if (r < n - 1 + topH) return { kind: 'card', col: c, idx: n - 1 };
    return { kind: 'none' };
  }
  if (y >= baseTop && y < baseTop + 4) {
    if (relX >= 0 && relX < 10) return { kind: 'stock' };
    const fx = relX - 12; // 牌堆宽 10 + 间隙 2
    if (fx >= 0) {
      const slot = Math.floor(fx / 8); // 槽宽 7 + 间隙 1
      if (slot < 8 && fx - slot * 8 <= 6) return { kind: 'foundation', slot };
    }
  }
  return { kind: 'none' };
}

// ---------- 卡面绘制 ----------

function rowEl(line, { key, bg, border, content, bold, dim }) {
  const common = { key, backgroundColor: bg, dimColor: dim || undefined };
  if (line[0] === '│' && line[line.length - 1] === '│') {
    return h(
      Text,
      common,
      h(Text, { key: 'l', color: border }, line[0]),
      h(Text, { key: 'c', color: content, bold: bold || undefined }, line.slice(1, -1)),
      h(Text, { key: 'r', color: border }, line[line.length - 1]),
    );
  }
  if (line[0] === '┌' || line[0] === '└') {
    return h(
      Text,
      common,
      h(Text, { key: 'l', color: border }, line[0]),
      h(Text, { key: 'm', color: border }, line.slice(1, -1)),
      h(Text, { key: 'r', color: border }, line[line.length - 1]),
    );
  }
  return h(Text, { ...common, color: content, bold: bold || undefined }, line);
}

/** 单列渲染 → 行 JSX 数组(长度 = 该列视觉高度) */
export function renderColumn(game, c, layout, theme, ui) {
  const col = game.columns[c];
  const n = col.length;
  const topH = layout.topH;
  const t = theme;

  const flash = ui.flash && ui.flash.col === c ? ui.flash.kind : null;
  const sel = ui.selected && ui.selected.col === c ? ui.selected : null;
  const hint = ui.hint && ui.hint.from === c ? ui.hint : null;

  const inRun = (i) => {
    let v = false;
    if (sel && i >= sel.idx) v = true;
    if (hint && i >= hint.idx) v = true;
    return v;
  };

  const styleFor = (card, run) => {
    if (flash === 'err') return { bg: t.flashErrBg, content: 'white', border: t.flashErrBg };
    if (flash === 'ok') return { bg: t.flashOkBg, content: 'white', border: t.flashOkBg };
    if (sel && run)
      return { bg: t.selectedBg, content: t.selectedFg, border: t.selectedFg, bold: true };
    if (hint && run)
      return {
        bg: t.accent,
        content: t.name === 'light' ? 'white' : 'black',
        border: t.accent,
        bold: true,
      };
    if (card.faceUp)
      return {
        bg: t.cardFaceBg,
        content: t.suit[card.suit],
        border: t.cardFaceBorder,
        bold: t.mono ? card.rank === 1 : false,
      };
    return { bg: t.cardBackBg, content: t.cardBackFg, border: t.cardBackBorder };
  };

  if (n === 0) {
    const bg = flash
      ? flash === 'ok'
        ? t.flashOkBg
        : t.flashErrBg
      : undefined;
    const border = flash ? (flash === 'ok' ? t.flashOkBg : t.flashErrBg) : t.emptyBorder;
    const lines =
      topH === 5
        ? [TOP, MID_BLANK, '│····│', MID_BLANK, BOT]
        : topH === 3
          ? [TOP, '│····│', BOT]
          : [' ···· '];
    return lines.map((line, i) =>
      rowEl(line, { key: 'e' + i, bg, border, content: t.emptyFill, dim: !flash }),
    );
  }

  const lines = [];
  for (let i = 0; i < n - 1; i++) {
    const st = styleFor(col[i], inRun(i));
    lines.push(rowEl(col[i].faceUp ? PEEK_FACE(cardLabel(col[i])) : PEEK_BACK, { key: 'p' + i, ...st }));
  }
  const top = col[n - 1];
  const stTop = styleFor(top, true);
  const label = cardLabel(top);
  if (!top.faceUp) {
    const backLines =
      topH === 5
        ? [TOP, PEEK_BACK, PEEK_BACK, PEEK_BACK, BOT]
        : topH === 3
          ? [TOP, PEEK_BACK, BOT]
          : [' ▒▒▒▒ '];
    backLines.forEach((line, j) => lines.push(rowEl(line, { key: 't' + j, ...stTop })));
  } else {
    const faceLines =
      topH === 5
        ? [TOP, PEEK_FACE(label), MID_BLANK, PEEK_FACE(label), BOT]
        : topH === 3
          ? [TOP, PEEK_FACE(label), BOT]
          : [' ' + label.padEnd(4) + ' '];
    faceLines.forEach((line, j) => lines.push(rowEl(line, { key: 't' + j, ...stTop })));
  }

  // 超高列截断: 保留最近(最上)的 peek + 顶牌, 顶部用省略行提示
  if (lines.length > layout.boardH) {
    const keep = Math.max(0, layout.boardH - topH);
    const kept = lines.slice(lines.length - topH - keep);
    const marker = rowEl('│····│', { key: 'm', bg: t.cardFaceBg, border: t.cardFaceBorder, content: t.dim, dim: true });
    return [marker, ...kept.map((el, i) => React.cloneElement(el, { key: 'k' + i }))];
  }
  return lines;
}

// ---------- 底部区: 牌堆 + 底牌 ----------

const SUIT_GLYPHS = ['♠', '♥', '♦', '♣'];

export function renderBaseRow(game, layout, theme, ui) {
  const t = theme;
  const elements = [h(Box, { key: 'pad', width: layout.leftPad })];

  // 牌堆(宽 10, 4 行)
  const stockFlash = ui.flash && ui.flash.stock ? ui.flash.kind : null;
  const stockBg = stockFlash
    ? stockFlash === 'ok'
      ? t.flashOkBg
      : t.flashErrBg
    : t.stockBg;
  const stockBorder = stockFlash ? stockBg : t.stockBorder;
  const total = game.stock.length;
  const sTop = '┌' + '─'.repeat(8) + '┐';
  const sBot = '└' + '─'.repeat(8) + '┘';
  const l1 = total > 0 ? '▓▓ ' + String(total).padStart(2) + ' ▓▓' : '          ';
  const l2 = total > 0 ? ' deals:' + String(game.dealsLeft) : '  empty  ';
  elements.push(
    h(
      Box,
      { key: 'stock', flexDirection: 'column', width: 10 },
      rowEl(sTop, { key: 0, bg: stockBg, border: stockBorder, content: t.stockFg }),
      rowEl('│' + l1 + '│', { key: 1, bg: stockBg, border: stockBorder, content: t.stockFg, bold: true }),
      rowEl('│' + l2 + '│', { key: 2, bg: stockBg, border: stockBorder, content: t.stockFg }),
      rowEl(sBot, { key: 3, bg: stockBg, border: stockBorder, content: t.stockFg }),
    ),
  );

  elements.push(h(Box, { key: 'bgap', width: 2 }));

  // 8 个底牌槽(宽 7, 间隙 1, 4 行)
  for (let k = 0; k < 8; k++) {
    const done = k < game.foundations;
    const fTop = '┌' + '─'.repeat(5) + '┐';
    const fBot = '└' + '─'.repeat(5) + '┘';
    const border = done ? t.foundationBorder : t.dim;
    const content = done ? t.suit[game.completedSuits[k]] : t.dim;
    const bg = done ? t.cardFaceBg : undefined;
    const mid1 = done ? '  ' + SUIT_GLYPHS[game.completedSuits[k]] + '  ' : ' ··· ';
    const mid2 = done ? ' K-A ' : '     ';
    if (k > 0) elements.push(h(Box, { key: 'sgap' + k, width: 1 }));
    elements.push(
      h(
        Box,
        { key: 'slot' + k, flexDirection: 'column', width: 7 },
        rowEl(fTop, { key: 0, bg, border, content: t.dim, dim: !done }),
        rowEl('│' + mid1 + '│', { key: 1, bg, border, content, dim: !done, bold: done }),
        rowEl('│' + mid2 + '│', { key: 2, bg, border, content: t.dim, dim: !done }),
        rowEl(fBot, { key: 3, bg, border, content: t.dim, dim: !done }),
      ),
    );
  }
  return h(Box, { key: 'base', flexDirection: 'row' }, elements);
}

// ---------- 整块棋盘 ----------

export function renderBoard(game, layout, theme, ui) {
  const { pitch, leftPad } = layout;
  const elements = [h(Box, { key: 'pad', width: leftPad })];
  for (let c = 0; c < COLS; c++) {
    const lines = renderColumn(game, c, layout, theme, ui);
    elements.push(h(Box, { key: 'col' + c, flexDirection: 'column', width: CARD_W }, lines));
    if (c < COLS - 1) elements.push(h(Box, { key: 'gap' + c, width: pitch - CARD_W }));
  }
  return h(Box, { key: 'board', flexDirection: 'row' }, elements);
}