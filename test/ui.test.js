'use strict';

import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SPIDER_TUI_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'spider-test-'));

import { createMouseParser, InputTee, MOUSE_ON, MOUSE_OFF } from '../src/ui/terminal.js';
import { computeLayout, hitTest } from '../src/ui/board.js';
import { SpiderGame, COLS } from '../src/game/engine.js';

// ---------- 鼠标协议解析 ----------

test('鼠标解析: press/release/drag/wheel 与 0 基坐标', () => {
  const events = [];
  const parse = createMouseParser();
  parse(Buffer.from('\x1b[<0;5;3M'), (e) => events.push(e));
  parse(Buffer.from('\x1b[<0;5;3m'), (e) => events.push(e));
  parse(Buffer.from('\x1b[<32;7;4M'), (e) => events.push(e));
  parse(Buffer.from('\x1b[<2;1;1M'), (e) => events.push(e));
  parse(Buffer.from('\x1b[<64;1;1M'), (e) => events.push(e));
  parse(Buffer.from('\x1b[<65;1;1M'), (e) => events.push(e));
  assert.equal(events.length, 6);
  assert.deepEqual(events[0], { type: 'press', button: 'left', x: 4, y: 2, shift: false, alt: false, ctrl: false });
  assert.equal(events[1].type, 'release');
  assert.equal(events[2].type, 'drag');
  assert.equal(events[3].button, 'right');
  assert.equal(events[4].type, 'wheel-up');
  assert.equal(events[5].type, 'wheel-down');
});

test('鼠标解析: 跨 chunk 拆分的序列仍完整, 键盘噪音被忽略', () => {
  const events = [];
  const parse = createMouseParser();
  parse(Buffer.from('\x1b['), (e) => events.push(e));
  parse(Buffer.from('<0;5;'), (e) => events.push(e));
  parse(Buffer.from('3M'), (e) => events.push(e));
  assert.equal(events.length, 1);
  assert.equal(events[0].x, 4);
  // 键盘: 上箭头 + 普通字符 → 不产生事件, 也不破坏后续鼠标序列
  parse(Buffer.from('\x1b[A a \x1b[B'), (e) => events.push(e));
  assert.equal(events.length, 1);
  parse(Buffer.from('\x1b[<2;9;9M'), (e) => events.push(e));
  assert.equal(events.length, 2);
  assert.equal(events[1].button, 'right');
  // 超长垃圾 CSI 不会导致内存泄漏式累积
  parse(Buffer.from('\x1b[' + 'x'.repeat(100)), (e) => events.push(e));
  parse(Buffer.from('\x1b[<0;1;1M'), (e) => events.push(e));
  assert.equal(events.length, 3);
});

// ---------- InputTee ----------

function fakeSource() {
  const src = new PassThrough();
  src.isTTY = true;
  src.setRawMode = () => {};
  src.rows = 24;
  src.columns = 80;
  return src;
}

test('InputTee: Ink 风格消费者与鼠标 sink 都能拿到同一份字节', () => {
  const src = fakeSource();
  const tee = new InputTee(src);
  const sinkBytes = [];
  tee.addSink((b) => sinkBytes.push(Buffer.from(b)));
  // Ink 风格: 'readable' + read()
  const inkBytes = [];
  tee.setEncoding('utf8');
  tee.on('readable', () => {
    let d;
    while ((d = tee.read()) !== null) inkBytes.push(d);
  });
  const payload = Buffer.from('\x1b[<0;5;3M hello');
  src.write(payload);
  return new Promise((resolve) => {
    setTimeout(() => {
      assert.equal(Buffer.concat(sinkBytes).toString(), payload.toString());
      assert.equal(inkBytes.join(''), payload.toString());
      assert.equal(tee.isTTY, true);
      resolve();
    }, 30);
  });
});

// ---------- 布局与命中 ----------

test('computeLayout: 密度自适应与截断', () => {
  const cols10 = Array.from({ length: COLS }, (_, i) =>
    Array.from({ length: i < 4 ? 6 : 5 }, () => ({ suit: 0, rank: 1, faceUp: i % 1 === 0 })),
  );
  const l = computeLayout({ width: 80, height: 24, columns: cols10 });
  assert.equal(l.density, 'normal');
  assert.equal(l.boardH, 6 - 1 + 5); // 10
  assert.equal(l.baseTop, 12);
  assert.equal(l.leftPad, Math.floor((80 - 78) / 2));

  // 很小的终端 → 极简密度
  const l2 = computeLayout({ width: 80, height: 12, columns: cols10 });
  assert.equal(l2.density, 'minimal');
  assert.ok(l2.boardH <= 12 - 9 + 1);

  // 超高列 → 截断
  const tall = cols10.map((c) => c.slice());
  tall[0] = Array.from({ length: 30 }, () => ({ suit: 0, rank: 1, faceUp: true }));
  const l3 = computeLayout({ width: 80, height: 24, columns: tall });
  assert.equal(l3.truncated, true);
  assert.equal(l3.boardH, 24 - 9); // avail
});

test('hitTest: 列内牌/空列/牌堆/底牌槽', () => {
  const g = new SpiderGame({ suitCount: 1, seed: 1 });
  const layout = computeLayout({ width: 80, height: 40, columns: g.columns });
  const lengths = g.columns.map((c) => c.length);
  const pitch = layout.pitch;
  const xOf = (c, off = 2) => layout.leftPad + c * pitch + off;

  // 第 0 列 n=6: peek 占 r=0..4, 顶牌盒占 r=5..9 → y=7 (r=5) 命中顶牌 idx=5
  let hit = hitTest(layout, xOf(0), 7, lengths);
  assert.equal(hit.kind, 'card');
  assert.equal(hit.col, 0);
  assert.equal(hit.idx, 5);
  // peek: y=3 → idx=1
  hit = hitTest(layout, xOf(0), 3, lengths);
  assert.equal(hit.idx, 1);
  // 间隙
  hit = hitTest(layout, layout.leftPad + 0 * pitch + 7, 6, lengths);
  assert.equal(hit.kind, 'none');
  // 空列
  const g2 = new SpiderGame({ suitCount: 1, seed: 1 });
  g2.columns[3] = [];
  const layout2 = computeLayout({ width: 80, height: 40, columns: g2.columns });
  const len2 = g2.columns.map((c) => c.length);
  hit = hitTest(layout2, layout2.leftPad + 3 * layout2.pitch + 2, 2, len2);
  assert.equal(hit.kind, 'empty');
  assert.equal(hit.col, 3);
  // 牌堆
  hit = hitTest(layout, layout.leftPad + 3, layout.baseTop + 1, lengths);
  assert.equal(hit.kind, 'stock');
  // 底牌槽
  hit = hitTest(layout, layout.leftPad + 12 + 0 * 8 + 3, layout.baseTop + 1, lengths);
  assert.equal(hit.kind, 'foundation');
  assert.equal(hit.slot, 0);
});

// ---------- 完整应用渲染(真实 render + 假 TTY + 真实鼠标字节) ----------

import React from 'react';
import { render } from 'ink';
import SpiderApp from '../src/ui/app.js';
import { THEMES } from '../src/ui/themes.js';

const h = React.createElement;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fakeTTY() {
  const p = new PassThrough();
  p.isTTY = true;
  p.setRawMode = () => {};
  p.ref = () => {};
  p.unref = () => {};
  p.rows = 24;
  p.columns = 80;
  return p;
}

test('应用冒烟: 主菜单渲染 + 鼠标点击开始 2 花色新局 + 棋盘渲染', async () => {
  const src = fakeTTY();
  const tee = new InputTee(src);
  const out = fakeTTY();
  const outData = [];
  out.on('data', (d) => outData.push(d.toString('utf8')));

  const inst = render(
    h(SpiderApp, { tee, initialScreen: 'menu', initialSettings: { theme: 'dark', confirmQuit: false } }),
    { stdout: out, stdin: tee, interactive: true },
  );

  await sleep(80);
  let frame = outData.join('');
  assert.ok(frame.includes('New Game · 2 Suits (Medium)'), '菜单应包含选项');

  // 主菜单: padTop + 标题5行 + 空1行 = 选项起点
  // contentH = 5 + 1 + 8 + 2 = 16 → padTop = (24-16)/2 = 4 → 选项从 y=10 开始
  // hasSave=false → 第一个选项 new1 在 y=10, new2 在 y=11
  const X = 40;
  src.write('\x1b[<0;' + X + ';12M'); // press  y=11
  await sleep(30);
  src.write('\x1b[<0;' + X + ';12m'); // release
  await sleep(120);
  frame = outData.join('');
  assert.ok(frame.includes('Score'), '进入对局后表头应有 Score');
  assert.ok(frame.includes('Deck 50'), '初始牌堆 50 张');

  inst.unmount();
  src.unref();
  out.unref();
  tee.close();
  await sleep(30);
});

test('应用冒烟: 对局内鼠标点击选牌(状态栏提示)与撤销', async () => {
  const src = fakeTTY();
  const tee = new InputTee(src);
  const out = fakeTTY();
  const outData = [];
  out.on('data', (d) => outData.push(d.toString('utf8')));

  const inst = render(
    h(SpiderApp, {
      tee,
      initialScreen: 'game',
      startNewDifficulty: 1,
      initialSettings: { theme: 'dark', confirmQuit: false },
    }),
    { stdout: out, stdin: tee, interactive: true },
  );
  await sleep(120);
  let frame = outData.join('');
  assert.ok(frame.includes('SPIDER'));

  // 点击第 0 列顶牌: 棋盘顶 y=2, 6 张列的顶牌行从 y=2+5=7 起(5 行盒) → 点 y=7
  const X = 2; // leftPad=1 + 0*8 + 1
  src.write('\x1b[<0;' + X + ';8M'); // 0 基 y=7 → 顶牌盒第一行
  await sleep(30);
  src.write('\x1b[<0;' + X + ';8m');
  await sleep(120);
  frame = outData.join('');
  assert.ok(frame.includes('已选中'), '选中后状态栏应提示');

  // 撤销(键盘 u)
  src.write('u');
  await sleep(120);
  frame = outData.join('');
  assert.ok(frame.includes('已撤销') || frame.includes('没有可撤销'), '撤销反馈');

  inst.unmount();
  src.unref();
  out.unref();
  tee.close();
  await sleep(30);
});

test('主题表完整', () => {
  for (const name of ['dark', 'light', 'mono']) {
    const t = THEMES[name];
    for (const k of ['text', 'dim', 'accent', 'ok', 'err', 'cardFaceBg', 'cardBackBg', 'selectedBg']) {
      assert.ok(t[k], `${name}.${k}`);
    }
    assert.ok(t.suit && t.suit[0] && t.suit[3]);
  }
  assert.equal(typeof MOUSE_ON, 'string');
  assert.equal(typeof MOUSE_OFF, 'string');
});

test('应用冒烟: 菜单鼠标点击统计屏, Esc 返回, 再点击设置屏', async () => {
  const src = fakeTTY();
  const tee = new InputTee(src);
  const out = fakeTTY();
  const outData = [];
  out.on('data', (d) => outData.push(d.toString('utf8')));

  const inst = render(
    h(SpiderApp, { tee, initialScreen: 'menu', initialSettings: { theme: 'dark', confirmQuit: false } }),
    { stdout: out, stdin: tee, interactive: true },
  );
  try {
    await sleep(80);

    // hasSave=false → 7 个选项从 0 基行 10 起: new1@10 new2@11 new4@12 stats@13 settings@14
    // SGR 坐标为 1 基, 解析器 -1 转 0 基 → 要写 显示行+1
    const X = 40;
    src.write('\x1b[<0;' + X + ';14M'); // press stats(显示行 13)
    await sleep(30);
    src.write('\x1b[<0;' + X + ';14m');
    await sleep(120);
    let frame = outData.join('');
    assert.ok(frame.includes('BestScore'), '统计屏表头');

    src.write('\x1b'); // Esc 返回主菜单
    await sleep(120);
    frame = outData.join('');
    assert.ok(frame.includes('New Game · 1 Suit'), 'Esc 后回到主菜单');

    src.write('\x1b[<0;' + X + ';15M'); // press settings(显示行 14)
    await sleep(30);
    src.write('\x1b[<0;' + X + ';15m');
    await sleep(120);
    frame = outData.join('');
    assert.ok(frame.includes('Settings · 设置'), '设置屏标题');
  } finally {
    inst.unmount();
    src.unref();
    out.unref();
    tee.close();
    await sleep(30);
  }
});

test('应用冒烟: 手动构造可收官局面, a 自动收官 → 胜利屏', async () => {
  const src = fakeTTY();
  const tee = new InputTee(src);
  const out = fakeTTY();
  const outData = [];
  out.on('data', (d) => outData.push(d.toString('utf8')));

  // 1 花色: 8 列 K..2(顶 2) + 2 列 A×4, 牌堆空, 全翻开
  const g = new SpiderGame({ suitCount: 1, seed: 7 });
  for (let c = 0; c < 8; c++) {
    g.columns[c] = [13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2].map((rank) => ({
      suit: 0,
      rank,
      faceUp: true,
    }));
  }
  g.columns[8] = [1, 1, 1, 1].map((rank) => ({ suit: 0, rank, faceUp: true }));
  g.columns[9] = [1, 1, 1, 1].map((rank) => ({ suit: 0, rank, faceUp: true }));
  g.stock = [];
  g.dealsLeft = 0;
  g.history = [];

  const inst = render(
    h(SpiderApp, { tee, initialScreen: 'game', savedGame: g, initialSettings: { theme: 'dark', confirmQuit: false } }),
    { stdout: out, stdin: tee, interactive: true },
  );
  try {
    await sleep(150);
    let frame = outData.join('');
    assert.ok(frame.includes('Deck 0'), '牌堆为空');

    // a = 自动收官: 8 次移动 + 8 次收集, 90ms/步
    src.write('a');
    await sleep(2500);
    frame = outData.join('');
    assert.ok(frame.includes('You Win'), '胜利屏');
    assert.ok(frame.includes('Play Again'), '胜利屏选项');
  } finally {
    inst.unmount();
    src.unref();
    out.unref();
    tee.close();
    await sleep(30);
  }
});