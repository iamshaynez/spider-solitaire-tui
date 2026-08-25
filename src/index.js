#!/usr/bin/env node
'use strict';

import React from 'react';
import process from 'node:process';
import { render } from 'ink';
import SpiderApp from './ui/app.js';
import { InputTee, MOUSE_ON, MOUSE_OFF } from './ui/terminal.js';
import { loadGame } from './store/persist.js';
import { THEME_NAMES } from './ui/themes.js';

const h = React.createElement;

const HELP = `Spider Solitaire TUI — 终端蜘蛛纸牌(鼠标 + 键盘)

用法:
  spider                 打开主菜单(有存档时可继续)
  spider 1 | 2 | 4       直接开新局(1/2/4 花色难度)
  spider -c              继续上次存档

选项:
  --seed <n>             指定随机种子(可复现发牌)
  --theme dark|light|mono  界面主题
  -h, --help             显示帮助

操作:
  鼠标  点牌选中 → 点目标列放置; 支持拖拽; 右键取消; 点牌堆补发
  键盘  ←→↑↓ 光标  Enter 拾取/放置
        N 新局  U 撤销  D 补发  H 提示  A 自动收官  M 菜单  ? 帮助  Q 退出
`;

function parseArgs(argv) {
  const args = { difficulty: null, seed: undefined, cont: false, theme: 'dark', help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') args.help = true;
    else if (a === '-c' || a === '--continue') args.cont = true;
    else if (a === '--seed') args.seed = Number(argv[++i]);
    else if (a === '--theme') args.theme = argv[++i];
    else if (a === '1' || a === '2' || a === '4') args.difficulty = Number(a);
    else {
      process.stderr.write(`未知参数: ${a}\n\n`);
      args.help = true;
    }
  }
  if (!THEME_NAMES.includes(args.theme)) {
    process.stderr.write(`未知主题: ${args.theme} (可选: ${THEME_NAMES.join(' / ')})\n`);
    args.help = true;
  }
  if (args.seed !== undefined && Number.isNaN(args.seed)) {
    process.stderr.write('seed 必须是数字\n');
    args.help = true;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(HELP);
    process.exit(0);
  }

  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write(
      'spider 需要一个交互式终端 (TTY)。\n请用真实终端运行; 鼠标操作需终端支持 xterm 鼠标协议(主流终端均支持)。\n',
    );
    process.exit(1);
  }

  const tee = new InputTee(process.stdin);
  process.stdout.write(MOUSE_ON);

  const saved = loadGame();
  const hasSave = saved !== null;

  let initialScreen = 'menu';
  let startNewDifficulty = null;
  if (args.difficulty !== null) {
    initialScreen = 'game';
    startNewDifficulty = args.difficulty;
  } else if (args.cont) {
    initialScreen = hasSave ? 'game' : 'menu';
  }

  const app = h(SpiderApp, {
    tee,
    savedGame: initialScreen === 'game' && startNewDifficulty === null && hasSave ? saved.game : null,
    savedElapsed: hasSave ? saved.elapsedMs : 0,
    hasSave,
    initialScreen,
    startNewDifficulty,
    seed: args.seed,
    initialSettings: { theme: args.theme, confirmQuit: true },
  });

  const instance = render(app, {
    stdout: process.stdout,
    stdin: tee,
    alternateScreen: true,
    exitOnCtrlC: true,
  });

  const cleanup = () => {
    try {
      process.stdout.write(MOUSE_OFF);
    } catch {
      // ignore
    }
    tee.close();
  };

  process.on('exit', cleanup);
  process.on('SIGINT', () => {
    instance.unmount();
  });

  await instance.waitUntilExit();
  cleanup();
  process.exit(0);
}

main().catch((err) => {
  process.stderr.write(String((err && err.stack) || err) + '\n');
  process.exit(1);
});