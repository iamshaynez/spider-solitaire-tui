'use strict';

import { Readable } from 'node:stream';

/**
 * 输入「分流」流: Ink 从它正常读键, 同时原始字节会广播给注册的 sink(用于鼠标协议解析)。
 *
 * Ink 7 没有鼠标事件 API, 但允许注入自定义 stdin(只要求 isTTY/setRawMode/ref/unref/setEncoding)。
 * 本类把这些方法委托给真实 TTY, 并让 Ink 照常以 'readable' + read() 消费数据。
 */
export class InputTee extends Readable {
  constructor(source) {
    super();
    this._source = source;
    this._sinks = new Set();
    this._onData = (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      for (const sink of this._sinks) {
        try {
          sink(buf);
        } catch {
          // 忽略订阅者错误
        }
      }
      if (!this.push(buf) && !this._source.isPaused()) this._source.pause();
    };
    source.on('data', this._onData);
  }

  _read() {
    if (this._source.isPaused()) this._source.resume();
  }

  get isTTY() {
    return true;
  }

  setRawMode(on) {
    if (typeof this._source.setRawMode === 'function') this._source.setRawMode(on);
  }

  ref() {
    if (this._source.ref) this._source.ref();
    return this;
  }

  unref() {
    if (this._source.unref) this._source.unref();
    return this;
  }

  get rows() {
    return this._source.rows;
  }

  get columns() {
    return this._source.columns;
  }

  addSink(fn) {
    this._sinks.add(fn);
    return fn;
  }

  removeSink(fn) {
    this._sinks.delete(fn);
  }

  close() {
    this._source.off('data', this._onData);
    this._sinks.clear();
  }
}

/**
 * xterm SGR 鼠标协议解析器。
 * 状态机逐字节扫描, 只认领 `ESC[<b;x;yM/m` 序列, 其余字节忽略(由 Ink 自行处理键盘)。
 * 可处理跨 chunk 的不完整序列。
 */
export function createMouseParser() {
  let state = 0; // 0=normal 1=saw-ESC 2=in-CSI
  let csi = '';

  return function parse(bytes, emit) {
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if (state === 0) {
        if (b === 0x1b) state = 1;
      } else if (state === 1) {
        if (b === 0x5b) {
          state = 2;
          csi = '';
        } else {
          state = b === 0x1b ? 1 : 0;
        }
      } else {
        if (b >= 0x40 && b <= 0x7e) {
          // CSI 终止符: 判断是否是 SGR 鼠标序列
          if (csi.startsWith('<')) {
            const m = /^<(\d+);(\d+);(\d+)$/.exec(csi);
            if (m) {
              emit(toMouseEvent(Number(m[1]), Number(m[2]), Number(m[3]), b === 0x6d));
            }
          }
          state = 0;
          csi = '';
        } else if (b === 0x1b) {
          // 不完整的 CSI 被新的 ESC 打断
          state = 1;
          csi = '';
        } else {
          csi += String.fromCharCode(b);
          if (csi.length > 32) {
            state = 0;
            csi = '';
          }
        }
      }
    }
  };
}

const BUTTONS = ['left', 'middle', 'right'];

function toMouseEvent(code, x1, y1, release) {
  const shift = (code & 4) !== 0;
  const alt = (code & 8) !== 0;
  const ctrl = (code & 16) !== 0;
  let type;
  let button;
  if (code >= 64) {
    type = code % 2 === 0 ? 'wheel-up' : 'wheel-down';
    button = 'wheel';
  } else if (code >= 32) {
    type = 'drag';
    button = BUTTONS[code % 32] || 'unknown';
  } else {
    type = release ? 'release' : 'press';
    button = BUTTONS[code] || 'unknown';
  }
  return { type, button, x: x1 - 1, y: y1 - 1, shift, alt, ctrl };
}

/** 开启/关闭终端鼠标报告(1002=按键+拖拽, 1006=SGR 扩展坐标) */
export const MOUSE_ON = '\u001b[?1002h\u001b[?1006h';
export const MOUSE_OFF = '\u001b[?1002l\u001b[?1006l';