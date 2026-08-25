'use strict';

import React, { useEffect, useMemo, useState } from 'react';
import { Box, Text, useInput, useApp } from 'ink';
import { THEMES, THEME_NAMES } from './themes.js';
import { DIFFICULTIES } from '../game/cards.js';

const h = React.createElement;

export function fmtTime(ms) {
  const s = Math.floor(ms / 1000);
  const hms = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const mm = String(m).padStart(2, '0');
  const sss = String(ss).padStart(2, '0');
  return hms > 0 ? `${hms}:${mm}:${sss}` : `${mm}:${sss}`;
}

/**
 * 通用全屏界面骨架: 垂直居中 + 可选外框。
 * mouseRef: 可变引用, 屏幕在其中注册鼠标处理器。
 */
function Screen({ children, termW, termH, title }) {
  return h(
    Box,
    { flexDirection: 'column', width: termW, height: termH, alignItems: 'center' },
    children,
  );
}

/** 可点击/可键盘选择的选项列表 */
export function Options({
  items,
  termH,
  termW,
  mouseRef,
  topPad,
  titleH,
  extraTop = 0,
  onPick,
  onBack,
  theme,
}) {
  const [idx, setIdx] = useState(0);
  const count = items.length;

  useInput(
    (input, key) => {
      if (key.upArrow) setIdx((i) => (i - 1 + count) % count);
      else if (key.downArrow) setIdx((i) => (i + 1) % count);
      else if (key.return) onPick(items[idx]);
      else if (key.escape) onBack();
      else if (input && items[idx].id && input === items[idx].id.toLowerCase().slice(0, 1))
        onPick(items[idx]);
    },
    { isActive: true },
  );

  useEffect(() => {
    if (!mouseRef) return;
    mouseRef.current = (evt) => {
      if (evt.button === 'right' && evt.type === 'press') {
        onBack();
        return;
      }
      if (evt.button !== 'left' || evt.type !== 'release') return;
      const y = evt.y - topPad - titleH - 1 - extraTop;
      if (y >= 0 && y < count) onPick(items[y]);
    };
    return () => {
      mouseRef.current = null;
    };
  }, [idx, count]);

  const t = theme;
  return h(
    Box,
    { flexDirection: 'column', alignItems: 'center' },
    items.map((it, i) =>
      h(
        Text,
        { key: it.id, color: i === idx ? t.accent : t.text, bold: i === idx },
        `  ${i === idx ? '▸' : ' '} ${it.label}`,
      ),
    ),
  );
}

function titleBlock(theme, lines, termW) {
  return h(
    Box,
    { flexDirection: 'column', alignItems: 'center' },
    lines.map((ln, i) =>
      h(Text, { key: i, color: i === 0 ? theme.title : theme.dim, bold: i === 0 }, ln),
    ),
  );
}

const SPIDER_ART = [
  ' _   _  ___  ___ _   _ _  ___ _   _ ',
  '| | | |/ __|/ __| | | | |/ __| | | |',
  '| |_| | (__| (__| |_| | | (__| |_| |',
  ' \\___/ \\___|\\___|\\___/|_|\\___|\\___/',
];

// ---------- 主菜单 ----------

export function MenuScreen({ termW, termH, theme, mouseRef, hasSave, onAction }) {
  const items = useMemo(
    () => [
      ...(hasSave ? [{ id: 'continue', label: 'Continue' }] : []),
      { id: 'new1', label: 'New Game · 1 Suit (Easy)' },
      { id: 'new2', label: 'New Game · 2 Suits (Medium)' },
      { id: 'new4', label: 'New Game · 4 Suits (Hard)' },
      { id: 'stats', label: 'Statistics' },
      { id: 'settings', label: 'Settings' },
      { id: 'help', label: 'Help' },
      { id: 'quit', label: 'Quit' },
    ],
    [hasSave],
  );

  const titleH = SPIDER_ART.length + 1;
  const contentH = titleH + 1 + items.length + 2;
  const padTop = Math.max(0, Math.floor((termH - contentH) / 2));

  return h(
    Screen,
    { termW, termH },
    h(Box, { height: padTop }),
    titleBlock(theme, [...SPIDER_ART, 'Spider Solitaire · TUI'], termW),
    h(Box, { height: 1 }),
    h(Options, {
      items,
      termH,
      termW,
      mouseRef,
      topPad: padTop,
      titleH,
      onPick: (it) => onAction(it.id),
      onBack: () => onAction('quit'),
      theme,
    }),
    h(Box, { height: 1 }),
    h(Text, { color: theme.dim }, ' ↑↓ select   Enter confirm   click with mouse   Q quit '),
  );
}

// ---------- 帮助 ----------

const HELP_LINES = [
  '【规则】',
  '· 双副牌共 104 张, 摆在 10 列上, 目标: 收满 8 组同花色 K→A',
  '· 只有「同花色连续递减」的牌组可整体移动',
  '· 落点: 比底牌大 1 点(任意花色), 或空列',
  '· 列顶牌自动翻开; 牌堆发完前可点它补发 10 张(每列一张)',
  '· 存在空列时不能补发; 计分: 开局 500, 每步 -1, 每完成一组 +100',
  '',
  '【鼠标】',
  '· 点击牌: 选中可移动牌组 → 再点目标列放置; 也可直接拖拽',
  '· 右键: 取消选中    点击牌堆: 补发',
  '',
  '【键盘】',
  '· ←→↑↓ 移动光标, Enter 拾取/放置, Esc 取消',
  '· N 新局  U 撤销  D 补发  H 提示  A 自动收官  M 菜单  Q 退出',
];

export function HelpScreen({ termW, termH, theme, mouseRef, onBack }) {
  useInput((_input, key) => {
    if (key.escape) onBack();
  }, { isActive: true });
  useEffect(() => {
    if (!mouseRef) return;
    mouseRef.current = (evt) => {
      if (evt.type === 'release' || (evt.type === 'press' && evt.button === 'right')) onBack();
    };
    return () => {
      mouseRef.current = null;
    };
  }, []);
  const lines = [...HELP_LINES, '', ' Esc / 点击任意处 返回 '];
  const padTop = Math.max(0, Math.floor((termH - lines.length - 2) / 2));
  return h(
    Screen,
    { termW, termH },
    h(Box, { height: padTop }),
    titleBlock(theme, ['Help · 帮助'], termW),
    h(Box, { height: 1 }),
    h(
      Box,
      { flexDirection: 'column', width: Math.min(termW - 4, 76) },
      lines.map((ln, i) =>
        h(Text, { key: i, color: ln.startsWith('【') ? theme.accent : theme.text }, ln),
      ),
    ),
  );
}

// ---------- 设置 ----------

export function SettingsScreen({
  termW,
  termH,
  theme,
  mouseRef,
  settings,
  onChange,
  onBack,
}) {
  const t = THEMES[settings.theme] || THEMES.dark;
  const themeIdx = THEME_NAMES.indexOf(settings.theme);

  useInput(
    (input, key) => {
      if (key.escape) onBack();
      else if (input === 't' || key.leftArrow)
        onChange({ theme: THEME_NAMES[(themeIdx + THEME_NAMES.length - 1) % THEME_NAMES.length] });
      else if (key.rightArrow)
        onChange({ theme: THEME_NAMES[(themeIdx + 1) % THEME_NAMES.length] });
      else if (input === 'c') onChange({ confirmQuit: !settings.confirmQuit });
    },
    { isActive: true },
  );

  useEffect(() => {
    if (!mouseRef) return;
    const padTop = Math.max(0, Math.floor((termH - 10) / 2));
    mouseRef.current = (evt) => {
      if (evt.type !== 'release' && !(evt.type === 'press' && evt.button === 'right')) return;
      const y = evt.y - padTop;
      // 主题名三个词的坐标
      if (y === 3) {
        for (let k = 0; k < 3; k++) {
          const x0 = 8 + k * 9;
          if (evt.x >= x0 && evt.x < x0 + 9) {
            onChange({ theme: THEME_NAMES[k] });
            return;
          }
        }
      } else if (y === 4) {
        onChange({ confirmQuit: !settings.confirmQuit });
      } else {
        onBack();
      }
    };
    return () => {
      mouseRef.current = null;
    };
  }, [settings, themeIdx]);

  const padTop = Math.max(0, Math.floor((termH - 10) / 2));
  const name = (n) => THEMES[n].label;
  return h(
    Screen,
    { termW, termH },
    h(Box, { height: padTop }),
    titleBlock(t, ['Settings · 设置'], termW),
    h(Box, { height: 1 }),
    h(
      Box,
      { flexDirection: 'column' },
      h(
        Text,
        null,
        '  主题 Theme:  ',
        ...THEME_NAMES.map((n, k) =>
          h(Text, { key: n, color: n === settings.theme ? t.accent : t.dim, bold: n === settings.theme }, pad3(name(n))),
        ),
      ),
      h(
        Text,
        null,
        '  退出确认 Confirm quit:  ',
        h(Text, { color: t.accent }, settings.confirmQuit ? 'Yes' : 'No '),
        '   (C 切换)',
      ),
      h(Box, { height: 1 }),
      h(Text, { color: t.dim }, '  ←/→ 或点击切换主题    Esc 返回'),
    ),
  );
}

function pad3(s) {
  return s.padEnd(8);
}

// ---------- 统计 ----------

const DIFF_ROWS = [
  { key: 1, label: '1 Suit  · Easy' },
  { key: 2, label: '2 Suits · Medium' },
  { key: 4, label: '4 Suits · Hard' },
];

export function StatsScreen({ termW, termH, theme, mouseRef, stats, onBack }) {
  const t = theme;
  useInput((_input, key) => {
    if (key.escape) onBack();
  }, { isActive: true });
  useEffect(() => {
    if (!mouseRef) return;
    mouseRef.current = (evt) => {
      if (evt.type === 'release' || (evt.type === 'press' && evt.button === 'right')) onBack();
    };
    return () => {
      mouseRef.current = null;
    };
  }, []);

  const hdr = ['Difficulty'.padEnd(16), 'Played'.padStart(6), 'Won'.padStart(4), 'Win%'.padStart(6), 'BestScore'.padStart(11), 'BestTime'.padStart(10)];
  const lines = [hdr.join('')];
  for (const d of DIFF_ROWS) {
    const e = stats.games[String(d.key)];
    const wr = e.played > 0 ? `${Math.round((e.won / e.played) * 100)}%` : ' -';
    lines.push(
      [
        d.label.padEnd(16),
        String(e.played).padStart(6),
        String(e.won).padStart(4),
        wr.padStart(6),
        (e.bestScore === null ? '-' : String(e.bestScore)).padStart(11),
        (e.bestTimeMs === null ? '-' : fmtTime(e.bestTimeMs)).padStart(10),
      ].join(''),
    );
  }
  lines.push('', ' Esc / 点击任意处 返回 ');

  const padTop = Math.max(0, Math.floor((termH - lines.length - 3) / 2));
  return h(
    Screen,
    { termW, termH },
    h(Box, { height: padTop }),
    titleBlock(t, ['Statistics · 统计'], termW),
    h(Box, { height: 1 }),
    h(
      Box,
      { flexDirection: 'column' },
      h(Text, { color: t.dim }, ' ' + hdr.join('')),
      ...lines.slice(1).map((ln, i) =>
        h(Text, { key: i, color: ln.startsWith(' ') ? t.dim : t.text }, ln),
      ),
    ),
  );
}

// ---------- 胜利 ----------

export function WinScreen({
  termW,
  termH,
  theme,
  mouseRef,
  difficulty,
  elapsedMs,
  moves,
  score,
  onAction,
}) {
  const t = theme;
  const items = [
    { id: 'again', label: 'Play Again' },
    { id: 'menu', label: 'Main Menu' },
    { id: 'quit', label: 'Quit' },
  ];
  const titleH = 5;
  const contentH = titleH + 4 + items.length + 2;
  const padTop = Math.max(0, Math.floor((termH - contentH) / 2));

  return h(
    Screen,
    { termW, termH },
    h(Box, { height: padTop }),
    titleBlock(
      t,
      ['★ ★ ★', ' You Win! ', ' 胜利! ', ` ${DIFFICULTIES[difficulty].label} `, ''],
      termW,
    ),
    h(
      Text,
      { color: t.text },
      `  Time ${fmtTime(elapsedMs)}   Moves ${moves}   Score ${score}`,
    ),
    h(Box, { height: 1 }),
    h(Options, {
      items,
      termH,
      termW,
      mouseRef,
      topPad: padTop,
      titleH,
      extraTop: 2,
      onPick: (it) => onAction(it.id),
      onBack: () => onAction('menu'),
      theme: t,
    }),
    h(Box, { height: 1 }),
    h(Text, { color: t.dim }, ' ↑↓ select   Enter confirm '),
  );
}

// ---------- 无解 ----------

export function NoMovesScreen({
  termW,
  termH,
  theme,
  mouseRef,
  canAuto,
  canUndo,
  onAction,
}) {
  const t = theme;
  const items = [
    ...(canAuto ? [{ id: 'auto', label: 'Auto-Finish (auto complete)' }] : []),
    ...(canUndo ? [{ id: 'undo', label: 'Undo 1 move' }] : []),
    { id: 'new', label: 'New Game' },
    { id: 'menu', label: 'Main Menu' },
  ];
  const titleH = 3;
  const contentH = titleH + 1 + items.length + 2;
  const padTop = Math.max(0, Math.floor((termH - contentH) / 2));

  return h(
    Screen,
    { termW, termH },
    h(Box, { height: padTop }),
    titleBlock(t, [' Stuck ', ' No moves available ', ' The deck is used up and no legal moves remain '], termW),
    h(Box, { height: 1 }),
    h(Options, {
      items,
      termH,
      termW,
      mouseRef,
      topPad: padTop,
      titleH,
      onPick: (it) => onAction(it.id),
      onBack: () => onAction('menu'),
      theme: t,
    }),
  );
}

// ---------- 确认框 ----------

export function ConfirmScreen({ termW, termH, theme, mouseRef, question, onYes, onNo }) {
  const t = theme;
  const [idx, setIdx] = useState(0);
  useInput(
    (input, key) => {
      if (key.return) (idx === 0 ? onYes : onNo)();
      else if (key.escape) onNo();
      else if (input === 'y') onYes();
      else if (input === 'n') onNo();
    },
    { isActive: true },
  );
  useEffect(() => {
    if (!mouseRef) return;
    const padTop = Math.max(0, Math.floor((termH - 6) / 2));
    mouseRef.current = (evt) => {
      if (evt.type !== 'release') return;
      if (evt.y >= padTop + 3 && evt.y <= padTop + 4) {
        if (evt.x < termW / 2) onYes();
        else onNo();
      }
    };
    return () => {
      mouseRef.current = null;
    };
  }, []);
  const padTop = Math.max(0, Math.floor((termH - 6) / 2));
  return h(
    Screen,
    { termW, termH },
    h(Box, { height: padTop }),
    h(Text, { color: t.text, bold: true }, `  ${question}  `),
    h(Box, { height: 1 }),
    h(
      Text,
      null,
      '  ',
      h(Text, { color: idx === 0 ? t.accent : t.dim, bold: idx === 0 }, '[Y] Yes '),
      h(Text, { color: idx === 1 ? t.accent : t.dim, bold: idx === 1 }, '[N] No '),
    ),
    h(Box, { height: 1 }),
    h(Text, { color: t.dim }, '  Y/N or Enter/Esc  '),
  );
}