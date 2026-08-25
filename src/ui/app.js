'use strict';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Text, useApp, useInput, useWindowSize } from 'ink';
import { SpiderGame, SEQUENCES } from '../game/engine.js';
import { THEMES, cardLabel } from './themes.js';
import { computeLayout, hitTest, renderBoard, renderBaseRow } from './board.js';
import {
  loadGame,
  saveGame,
  clearSave,
  loadStats,
  noteNewGame,
  noteWin,
} from '../store/persist.js';
import { createMouseParser } from './terminal.js';
import {
  MenuScreen,
  HelpScreen,
  SettingsScreen,
  StatsScreen,
  WinScreen,
  NoMovesScreen,
  ConfirmScreen,
  fmtTime,
} from './screens.js';

const h = React.createElement;

const ERR_TEXT = {
  'not-run': '只能整组移动「同花色连续递减」的牌',
  'bad-drop': '落点必须比底牌大 1 点, 或为空列',
  'empty-column': '有空列, 不能补发(先把空列填满)',
  'no-stock': '牌堆已经发完了',
  'same-column': '',
  won: '对局已结束',
};

const DIFF_LABEL = { 1: '1 Suit · Easy', 2: '2 Suits · Medium', 4: '4 Suits · Hard' };
const DIFF_SHORT = { 1: '1·Easy', 2: '2·Med', 4: '4·Hard' };

const WIDE_RE = /[\u2e80-\u9fff\u3000-\u303f\uff00-\uffef]/;
/** 终端显示宽度(CJK 全角按 2 列计) */
const dispWidth = (s) => {
  let w = 0;
  for (const ch of s) w += WIDE_RE.test(ch) ? 2 : 1;
  return w;
};

export default function SpiderApp(props) {
  const {
    tee = null,
    savedGame = null,
    savedElapsed = 0,
    initialScreen = 'menu',
    seed = null,
    initialSettings = null,
    hasSave: hasSaveProp = false,
    startNewDifficulty = null,
  } = props;
  const { exit } = useApp();
  const { width, height } = useWindowSize();
  const size = { width: width > 0 ? width : 80, height: height > 0 ? height : 24 };

  // ---------- 游戏实例 ----------
  const gameRef = useRef(null);
  if (gameRef.current === null) {
    gameRef.current = savedGame
      ? savedGame
      : new SpiderGame({ suitCount: 1, seed: seed === undefined ? undefined : seed });
  }
  const startedRef = useRef(!!savedGame);
  const animatingRef = useRef(false);
  const autoTimerRef = useRef(null);

  // ---------- 状态 ----------
  const [screen, _setScreen] = useState(initialScreen);
  const screenRef = useRef(screen);
  const setScreen = useCallback((s) => {
    screenRef.current = s;
    _setScreen(s);
  }, []);

  const [, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);

  const [settings, setSettings] = useState(
    initialSettings || { theme: 'dark', confirmQuit: true },
  );
  const theme = THEMES[settings.theme] || THEMES.dark;

  const [selected, _setSelected] = useState(null);
  const selRef = useRef(null);
  const setSelected = useCallback((v) => {
    selRef.current = v;
    _setSelected(v);
  }, []);

  const [hint, setHint] = useState(null);
  const [flash, setFlash] = useState(null);
  const [msg, setMsg] = useState(null);
  const [cursor, setCursor] = useState({ col: 0, card: 0 });
  const [hasSave, setHasSave] = useState(hasSaveProp);

  const [elapsedMs, _setElapsedMs] = useState(savedElapsed);
  const elapsedRef = useRef(savedElapsed);
  const setElapsed = useCallback((v) => {
    elapsedRef.current = v;
    _setElapsedMs(v);
  }, []);

  const mouseRef = useRef(null); // 覆盖层屏幕在这里注册鼠标处理器
  const pressRef = useRef(null); // 鼠标按下时的上下文
  const overlayReturnRef = useRef('menu');

  // ---------- 派生 ----------
  const layout = computeLayout({
    width: size.width,
    height: size.height,
    columns: gameRef.current.columns,
  });
  const ui = { selected, hint, flash };

  // ---------- 持久化 ----------
  const persistNow = useCallback(() => {
    if (!startedRef.current) return;
    saveGame(gameRef.current, { elapsedMs: elapsedRef.current });
    setHasSave(true);
  }, []);

  useEffect(() => {
    return () => {
      if (autoTimerRef.current) clearTimeout(autoTimerRef.current);
      if (startedRef.current && !gameRef.current.won) {
        saveGame(gameRef.current, { elapsedMs: elapsedRef.current });
      }
    };
  }, []);

  // CLI 直接指定难度开局
  useEffect(() => {
    if (startNewDifficulty !== null && !startedRef.current) {
      startNew(startNewDifficulty);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- 计时器 ----------
  useEffect(() => {
    if (screen !== 'game' || gameRef.current.won) return;
    let last = Date.now();
    const id = setInterval(() => {
      const now = Date.now();
      setElapsed(elapsedRef.current + (now - last));
      last = now;
    }, 1000);
    return () => clearInterval(id);
  }, [screen]);

  // ---------- 鼠标事件入口 ----------
  const gameMouseRef = useRef(null);
  useEffect(() => {
    gameMouseRef.current = gameMouse;
  });
  useEffect(() => {
    if (!tee) return;
    const parser = createMouseParser();
    const sink = (bytes) => {
      parser(bytes, (evt) => {
        if (screenRef.current === 'game' && gameMouseRef.current) {
          gameMouseRef.current(evt);
        } else if (mouseRef.current) {
          mouseRef.current(evt);
        }
      });
    };
    tee.addSink(sink);
    return () => tee.removeSink(sink);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tee]);

  // ---------- 对局动作 ----------
  const onWin = useCallback(() => {
    const gg = gameRef.current;
    noteWin(gg.suitCount, { score: gg.score, timeMs: elapsedRef.current });
    clearSave();
    setHasSave(false);
    setSelected(null);
    setHint(null);
    setFlash(null);
    bump();
    setScreen('win');
  }, [bump, setScreen, setSelected]);

  const startNew = useCallback(
    (difficulty) => {
      gameRef.current = new SpiderGame({
        suitCount: difficulty,
        seed: seed === undefined ? undefined : seed,
      });
      noteNewGame(difficulty);
      startedRef.current = true;
      animatingRef.current = false;
      setElapsed(0);
      setSelected(null);
      setHint(null);
      setFlash(null);
      setMsg(null);
      setCursor({ col: 0, card: 0 });
      bump();
      setScreen('game');
      persistNow();
      if (gameRef.current.noMovesAvailable() && !gameRef.current.canAutoFinish()) {
        setTimeout(() => {
          if (!gameRef.current.won) setScreen('nomoves');
        }, 600);
      }
    },
    [seed, bump, persistNow, setScreen, setSelected, setElapsed],
  );

  const continueSaved = useCallback(() => {
    const saved = loadGame();
    if (!saved) {
      startNew(1);
      return;
    }
    gameRef.current = saved.game;
    startedRef.current = true;
    setElapsed(saved.elapsedMs);
    setSelected(null);
    setHint(null);
    setFlash(null);
    setMsg({ text: '已读取消档', kind: 'info' });
    setCursor({ col: 0, card: 0 });
    bump();
    setScreen('game');
    if (gameRef.current.noMovesAvailable() && !gameRef.current.canAutoFinish()) {
      setTimeout(() => {
        if (!gameRef.current.won) setScreen('nomoves');
      }, 600);
    }
  }, [bump, setScreen, setSelected, setElapsed]);

  const doQuit = useCallback(() => {
    if (startedRef.current && !gameRef.current.won) {
      saveGame(gameRef.current, { elapsedMs: elapsedRef.current });
    }
    exit();
  }, [exit]);

  const doMove = useCallback(
    (from, idx, to) => {
      const gg = gameRef.current;
      if (animatingRef.current) return;
      const res = gg.tryMove(from, idx, to);
      setSelected(null);
      setHint(null);
      bump();
      if (res.ok) {
        if (res.completed > 0) {
          setFlash({ col: to, kind: 'ok' });
          setTimeout(() => setFlash(null), 700);
          setMsg({
            text: `完成一组! +${res.completed * 100} (已收 ${gg.foundations}/${SEQUENCES})`,
            kind: 'ok',
          });
          if (gg.won) {
            onWin();
            return;
          }
        } else {
          setMsg(null);
        }
      } else {
        setFlash({ col: to, kind: 'err' });
        setTimeout(() => setFlash(null), 600);
        if (ERR_TEXT[res.reason]) {
          setMsg({ text: ERR_TEXT[res.reason], kind: 'err' });
        }
      }
      persistNow();
      if (!gg.won && gg.noMovesAvailable() && !gg.canAutoFinish()) {
        setTimeout(() => {
          if (!gameRef.current.won) setScreen('nomoves');
        }, 800);
      }
    },
    [bump, onWin, persistNow, setScreen, setSelected],
  );

  const doDeal = useCallback(() => {
    const gg = gameRef.current;
    if (animatingRef.current || gg.won) return;
    const res = gg.tryDeal();
    setSelected(null);
    setHint(null);
    bump();
    if (res.ok) {
      if (res.completed > 0) {
        setFlash({ stock: true, kind: 'ok' });
        setTimeout(() => setFlash(null), 700);
        setMsg({ text: `补发! 完成一组 +${res.completed * 100}`, kind: 'ok' });
      } else {
        setFlash({ stock: true, kind: 'ok' });
        setTimeout(() => setFlash(null), 450);
        setMsg(null);
      }
      if (gg.won) {
        onWin();
        return;
      }
    } else {
      setFlash({ stock: true, kind: 'err' });
      setTimeout(() => setFlash(null), 600);
      setMsg({ text: ERR_TEXT[res.reason] || '不能补发', kind: 'err' });
    }
    persistNow();
    if (!gg.won && gg.noMovesAvailable() && !gg.canAutoFinish()) {
      setTimeout(() => {
        if (!gameRef.current.won) setScreen('nomoves');
      }, 800);
    }
  }, [bump, onWin, persistNow, setScreen, setSelected]);

  const doUndo = useCallback(() => {
    const gg = gameRef.current;
    if (animatingRef.current) return;
    if (!gg.canUndo) {
      setMsg({ text: '没有可撤销的操作', kind: 'err' });
      return;
    }
    gg.undo();
    setSelected(null);
    setHint(null);
    setFlash(null);
    setMsg({ text: '已撤销一步', kind: 'info' });
    bump();
    persistNow();
    if (screenRef.current === 'nomoves') setScreen('game');
  }, [bump, persistNow, setScreen, setSelected]);

  const doHint = useCallback(() => {
    const gg = gameRef.current;
    if (gg.won || animatingRef.current) return;
    const r = gg.hint();
    if (!r) {
      setMsg({ text: '没有可用的提示 — 试试撤销或开新局', kind: 'warn' });
      return;
    }
    if (r.deal) {
      setFlash({ stock: true, kind: 'ok' });
      setTimeout(() => setFlash(null), 1800);
      setMsg({ text: '提示: 补发(D)', kind: 'info' });
      return;
    }
    setHint(r);
    setTimeout(() => setHint(null), 1800);
    const card = gg.columns[r.from][r.idx];
    const cnt = gg.columns[r.from].length - r.idx;
    setMsg({
      text: `提示: 把 ${cardLabel(card)} 等 ${cnt} 张(第${r.from + 1}列) → 第${r.to + 1}列`,
      kind: 'info',
    });
  }, []);

  const doAuto = useCallback(() => {
    const gg = gameRef.current;
    if (gg.won || animatingRef.current) return;
    if (!gg.canAutoFinish()) {
      setMsg({ text: '还不能自动收官(需要牌堆发完且全部翻开)', kind: 'warn' });
      return;
    }
    const snap = gg.snapshot();
    const steps = gg.autoFinish();
    if (!gg.won) {
      gg.restore(snap);
      setMsg({ text: '自动收官失败, 请手动操作', kind: 'warn' });
      return;
    }
    gg.restore(snap);
    animatingRef.current = true;
    setScreen('game');
    setMsg({ text: '自动收官中…', kind: 'info' });
    let i = 0;
    const tick = () => {
      if (i >= steps.length) {
        animatingRef.current = false;
        bump();
        onWin();
        return;
      }
      const s = steps[i++];
      if (s.type === 'move') gameRef.current.tryMove(s.from, s.idx, s.to);
      else gameRef.current.collectSequences(s.col);
      bump();
      autoTimerRef.current = setTimeout(tick, 90);
    };
    tick();
  }, [bump, onWin, setScreen]);

  // ---------- 鼠标(对局内) ----------
  const gameMouse = useCallback(
    (evt) => {
      const gg = gameRef.current;
      if (gg.won || animatingRef.current) return;
      if (evt.button === 'right') {
        if (evt.type === 'press') {
          pressRef.current = null;
          setSelected(null);
          setMsg(null);
          bump();
        }
        return;
      }
      if (evt.button !== 'left') return;

      const lay = computeLayout({
        width: size.width,
        height: size.height,
        columns: gg.columns,
      });
      const lengths = gg.columns.map((c) => c.length);

      if (evt.type === 'press') {
        const hit = hitTest(lay, evt.x, evt.y, lengths);
        if (hit.kind === 'stock') {
          pressRef.current = { action: 'deal' };
          return;
        }
        if (hit.kind === 'foundation') {
          pressRef.current = { action: 'none' };
          return;
        }
        if (hit.kind === 'empty') {
          if (selRef.current) pressRef.current = { action: 'drop', toCol: hit.col };
          else {
            pressRef.current = { action: 'none' };
            setMsg({ text: '空列: 先选中要移动的牌', kind: 'info' });
          }
          return;
        }
        if (hit.kind === 'card') {
          const sel = selRef.current;
          const n = lengths[hit.col];
          if (sel && hit.col === sel.col) {
            pressRef.current = { action: 'toggle', col: hit.col, idx: hit.idx };
            return;
          }
          if (sel) {
            pressRef.current = { action: 'drop', toCol: hit.col };
            return;
          }
          // 未选中: 拾取
          let idx = null;
          if (hit.idx === n - 1) {
            const picks = gg.pickableIndices(hit.col);
            idx = picks.length > 0 ? picks[0] : null; // 顶牌 → 最大可移组
          } else if (gg.canPickFrom(hit.col, hit.idx)) {
            idx = hit.idx; // 点中 peek → 从该牌起整组
          }
          if (idx === null) {
            setFlash({ col: hit.col, kind: 'err' });
            setTimeout(() => setFlash(null), 500);
            setMsg({ text: '这张牌不能移动(需要同花色连续递减)', kind: 'err' });
            return;
          }
          setSelected({ col: hit.col, idx });
          pressRef.current = { action: 'toggle', col: hit.col, idx };
          const cnt = n - idx;
          setMsg({
            text: `已选中 ${cnt} 张 — 点击目标列放置, 右键取消`,
            kind: 'info',
          });
          bump();
          return;
        }
        pressRef.current = { action: 'none' };
        return;
      }

      if (evt.type === 'release') {
        const p = pressRef.current;
        pressRef.current = null;
        if (!p) return;
        const hit2 = hitTest(lay, evt.x, evt.y, lengths);
        if (p.action === 'deal') {
          doDeal();
          return;
        }
        if (p.action === 'none') return;
        if (p.action === 'toggle') {
          // 简单点击(press 与 release 同格): 保持/切换选中
          const sameCell =
            hit2.kind === 'card' && hit2.col === p.col && hit2.idx === p.idx;
          if (sameCell) {
            const sel = selRef.current;
            if (sel && sel.col === p.col && p.idx >= sel.idx) {
              setSelected(null); // 点在已选中牌组内 → 取消
              setMsg(null);
            }
            // 否则保持选中(重选不同起点时, press 阶段已 setSelected)
          } else if (hit2.kind === 'card' && hit2.col !== p.col) {
            // 拖拽: 松手在另一列 → 尝试移动
            const sel = selRef.current;
            if (sel) {
              const res = gg.tryMove(sel.col, sel.idx, hit2.col);
              setSelected(null);
              setHint(null);
              bump();
              if (res.ok) {
                if (res.completed > 0) {
                  setFlash({ col: hit2.col, kind: 'ok' });
                  setTimeout(() => setFlash(null), 700);
                  setMsg({
                    text: `完成一组! (已收 ${gg.foundations}/${SEQUENCES})`,
                    kind: 'ok',
                  });
                  if (gg.won) {
                    onWin();
                    return;
                  }
                } else setMsg(null);
                persistNow();
              } else {
                setFlash({ col: hit2.col, kind: 'err' });
                setTimeout(() => setFlash(null), 600);
                setMsg({ text: (ERR_TEXT[res.reason] || '') + ' — 已取消选中', kind: 'err' });
                persistNow();
              }
            }
          }
          return;
        }
        if (p.action === 'drop') {
          const sel = selRef.current;
          if (!sel) return;
          if (hit2.kind === 'card' && hit2.col === sel.col) {
            setSelected(null);
            setMsg(null);
            return;
          }
          if (hit2.kind === 'card' || hit2.kind === 'empty') {
            doMove(sel.col, sel.idx, hit2.col);
          } else {
            setSelected(null);
          }
        }
      }
    },
    [size.width, size.height, bump, doDeal, doMove, onWin, persistNow, setMsg, setSelected, setHint, setFlash],
  );

  // ---------- 键盘(对局内) ----------
  const moveCursor = useCallback((dc, dr) => {
    const gg = gameRef.current;
    setCursor((cur) => {
      let col = Math.min(9, Math.max(0, cur.col + dc));
      let card = cur.card;
      if (dc !== 0) {
        const n = gg.columns[col].length;
        card = n === 0 ? 0 : Math.min(card, n - 1);
      } else {
        const n = gg.columns[col].length;
        if (n === 0) card = 0;
        else card = Math.min(n - 1, Math.max(0, card + dr));
      }
      return { col, card };
    });
  }, []);

  const doEnter = useCallback(() => {
    const gg = gameRef.current;
    if (animatingRef.current) return;
    const c = cursor.col;
    const colArr = gg.columns[c];
    const n = colArr.length;
    const sel = selRef.current;

    if (n === 0) {
      if (sel) doMove(sel.col, sel.idx, c);
      else setMsg({ text: '空列', kind: 'info' });
      return;
    }
    const card = cursor.card;
    if (sel && sel.col !== c) {
      doMove(sel.col, sel.idx, c);
      return;
    }
    if (sel && sel.col === c) {
      setSelected(null);
      setMsg(null);
      return;
    }
    const target = colArr[card];
    if (!target.faceUp) {
      setMsg({ text: '这是背面朝下的牌, 不能移动', kind: 'err' });
      return;
    }
    if (card === n - 1) {
      const picks = gg.pickableIndices(c);
      const idx = picks.length > 0 ? picks[0] : null;
      if (idx === null) {
        setMsg({ text: '这张牌不能移动', kind: 'err' });
        return;
      }
      setSelected({ col: c, idx });
      setMsg({ text: `已选中 ${n - idx} 张 — Enter 放置, Esc 取消`, kind: 'info' });
    } else if (gg.canPickFrom(c, card)) {
      setSelected({ col: c, idx: card });
      setMsg({ text: `已选中 ${n - card} 张 — Enter 放置, Esc 取消`, kind: 'info' });
    } else {
      setMsg({ text: '只能整组移动同花色连续递减的牌', kind: 'err' });
    }
  }, [cursor, doMove, setSelected]);

  useInput(
    (input, key) => {
      if (animatingRef.current) return;
      if (key.escape) {
        setSelected(null);
        setMsg(null);
        return;
      }
      if (key.leftArrow) return moveCursor(-1, 0);
      if (key.rightArrow) return moveCursor(1, 0);
      if (key.upArrow) return moveCursor(0, -1);
      if (key.downArrow) return moveCursor(0, 1);
      if (key.return) return doEnter();
      if (input === 'u') return doUndo();
      if (input === 'd') return doDeal();
      if (input === 'h') return doHint();
      if (input === 'a') return doAuto();
      if (input === 'n') return setScreen('confirm-new');
      if (input === 'm') {
        persistNow();
        setScreen('menu');
        return;
      }
      if (input === '?') {
        overlayReturnRef.current = 'game';
        setScreen('help');
        return;
      }
      if (input === 'q') {
        if (settings.confirmQuit) setScreen('confirm-quit');
        else doQuit();
      }
    },
    { isActive: screen === 'game' },
  );

  // ---------- 渲染 ----------

  const renderHeader = () => {
    const gg = gameRef.current;
    const seg = (text, color, bold) => h(Text, { color, bold: bold || undefined }, text);
    const text =
      ' ' +
      'SPIDER' +
      '  [' + DIFF_SHORT[gg.suitCount] + ']' +
      '  Score ' + gg.score +
      '  Moves ' + gg.moves +
      '  Time ' + fmtTime(elapsedMs) +
      '  Suits ' + gg.foundations + '/8' +
      '  Deck ' + gg.stock.length +
      ' ';
    return h(
      Text,
      null,
      ' '.repeat(layout.leftPad),
      seg('SPIDER', theme.title, true),
      seg('  [' + DIFF_SHORT[gg.suitCount] + ']', theme.dim),
      seg('  Score ' + gg.score, theme.text, true),
      seg('  Moves ' + gg.moves, theme.text),
      seg('  Time ' + fmtTime(elapsedMs), theme.text),
      seg('  Suits ' + gg.foundations + '/8', gg.foundations === 8 ? theme.ok : theme.text, true),
      seg('  Deck ' + gg.stock.length + ' ', theme.dim),
    );
  };

  const renderStatus = () => {
    const gg = gameRef.current;
    let text = '';
    let color = theme.dim;
    if (msg) {
      text = ' ' + msg.text + ' ';
      color =
        msg.kind === 'ok'
          ? theme.ok
          : msg.kind === 'err'
            ? theme.err
            : msg.kind === 'warn'
              ? theme.warn
              : theme.accent;
    } else if (selRef.current) {
      text = ` 已选中(第${selRef.current.col + 1}列) — 点击目标列放置 / Esc 取消 `;
      color = theme.accent;
    } else if (gg.canAutoFinish()) {
      text = ' 全部翻开且牌堆已空 — 按 A 自动收官 ';
      color = theme.ok;
    } else if (gg.stock.length > 0) {
      text = ' 点击牌堆或按 D 补发 ';
      color = theme.dim;
    }
    const maxW = size.width;
    let line = ' '.repeat(layout.leftPad) + text + ' ';
    while (dispWidth(line) > maxW) line = line.slice(0, -2);
    return h(Text, { color }, line + ' '.repeat(Math.max(0, maxW - dispWidth(line))));
  };

  const renderHelpBar = () => {
    const keys = ' N新局 U撤销 D补发 H提示 A收官 M菜单 Q退出';
    const mouseFull = ' | 鼠标:点击选择→点击放置 · 拖拽 · 右键取消';
    const mouseShort = ' | 鼠标:选→放 · 拖拽 · 右键取消';
    let extra = '';
    if (dispWidth(keys + mouseFull) <= size.width) extra = mouseFull;
    else if (dispWidth(keys + mouseShort) <= size.width) extra = mouseShort;
    return h(Text, { color: theme.dim }, ' '.repeat(layout.leftPad) + keys + extra);
  };

  const renderGame = () =>
    h(
      Box,
      { flexDirection: 'column', width: '100%', height: '100%' },
      renderHeader(),
      h(Box, { height: 1 }),
      renderBoard(gameRef.current, layout, theme, ui),
      renderBaseRow(gameRef.current, layout, theme, ui),
      renderStatus(),
      renderHelpBar(),
    );

  const mouse = mouseRef;

  let overlay = null;
  if (screen === 'menu') {
    overlay = h(MenuScreen, {
      termW: size.width,
      termH: size.height,
      theme,
      mouseRef: mouse,
      hasSave,
      onAction: (id) => {
        if (id === 'continue') continueSaved();
        else if (id === 'new1') startNew(1);
        else if (id === 'new2') startNew(2);
        else if (id === 'new4') startNew(4);
        else if (id === 'stats') setScreen('stats');
        else if (id === 'settings') setScreen('settings');
        else if (id === 'help') {
          overlayReturnRef.current = 'menu';
          setScreen('help');
        } else if (id === 'quit') doQuit();
      },
    });
  } else if (screen === 'stats') {
    overlay = h(StatsScreen, {
      termW: size.width,
      termH: size.height,
      theme,
      mouseRef: mouse,
      stats: loadStats(),
      onBack: () => setScreen('menu'),
    });
  } else if (screen === 'settings') {
    overlay = h(SettingsScreen, {
      termW: size.width,
      termH: size.height,
      theme,
      mouseRef: mouse,
      settings,
      onChange: (patch) => setSettings((s) => ({ ...s, ...patch })),
      onBack: () => setScreen('menu'),
    });
  } else if (screen === 'help') {
    overlay = h(HelpScreen, {
      termW: size.width,
      termH: size.height,
      theme,
      mouseRef: mouse,
      onBack: () => setScreen(overlayReturnRef.current === 'game' ? 'game' : 'menu'),
    });
  } else if (screen === 'win') {
    const gg = gameRef.current;
    overlay = h(WinScreen, {
      termW: size.width,
      termH: size.height,
      theme,
      mouseRef: mouse,
      difficulty: gg.suitCount,
      elapsedMs,
      moves: gg.moves,
      score: gg.score,
      onAction: (id) => {
        if (id === 'again') startNew(gg.suitCount);
        else if (id === 'menu') setScreen('menu');
        else if (id === 'quit') doQuit();
      },
    });
  } else if (screen === 'nomoves') {
    const gg = gameRef.current;
    overlay = h(NoMovesScreen, {
      termW: size.width,
      termH: size.height,
      theme,
      mouseRef: mouse,
      canAuto: gg.canAutoFinish(),
      canUndo: gg.canUndo,
      onAction: (id) => {
        if (id === 'auto') doAuto();
        else if (id === 'undo') doUndo();
        else if (id === 'new') startNew(gg.suitCount);
        else if (id === 'menu') {
          persistNow();
          setScreen('menu');
        }
      },
    });
  } else if (screen === 'confirm-new') {
    overlay = h(ConfirmScreen, {
      termW: size.width,
      termH: size.height,
      theme,
      mouseRef: mouse,
      question: '开始新游戏? 当前进度将被覆盖',
      onYes: () => startNew(gameRef.current.suitCount),
      onNo: () => setScreen('game'),
    });
  } else if (screen === 'confirm-quit') {
    overlay = h(ConfirmScreen, {
      termW: size.width,
      termH: size.height,
      theme,
      mouseRef: mouse,
      question: '退出游戏? 进度将自动保存',
      onYes: doQuit,
      onNo: () => setScreen('game'),
    });
  }

  return h(Box, { width: '100%', height: '100%' }, overlay || renderGame());
}