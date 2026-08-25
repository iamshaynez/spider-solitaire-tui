'use strict';

// 花色索引: 0 黑桃, 1 红心, 2 方块, 3 梅花
export const SUITS = [
  { code: 'S', name: 'Spades',   glyph: '♠', color: 'spade' },
  { code: 'H', name: 'Hearts',   glyph: '♥', color: 'heart' },
  { code: 'D', name: 'Diamonds', glyph: '♦', color: 'diamond' },
  { code: 'C', name: 'Clubs',    glyph: '♣', color: 'club' },
];

// rank 值 1(A) .. 13(K)
export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

export const rankLabel = (rank) => RANKS[rank - 1];
export const suitOf = (suitIdx) => SUITS[suitIdx];

export const DIFFICULTIES = {
  1: { key: 1, suitCount: 1, label: '1 Suit  ·  Easy' },
  2: { key: 2, suitCount: 2, label: '2 Suits · Medium' },
  4: { key: 4, suitCount: 4, label: '4 Suits · Hard' },
};

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 按难度生成 104 张牌并洗匀。
 * 1 花色: 8 副黑桃; 2 花色: 黑桃+红心各 4 副; 4 花色: 四花色各 2 副。
 */
export function buildDeck(suitCount, rng) {
  const chosen =
    suitCount === 1 ? [0] : suitCount === 2 ? [0, 1] : [0, 1, 2, 3];
  const copies = 8 / chosen.length;
  const deck = [];
  for (const suit of chosen) {
    for (let rank = 1; rank <= 13; rank++) {
      for (let k = 0; k < copies; k++) {
        deck.push({ suit, rank, faceUp: false });
      }
    }
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}