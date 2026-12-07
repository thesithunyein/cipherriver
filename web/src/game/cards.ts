import type { Card, Suit } from './types';

export const SUIT_CHARS = ['\u2660', '\u2665', '\u2666', '\u2663'] as const;

export function rankLabel(rank: number): string {
  if (rank === 14) return 'A';
  if (rank === 13) return 'K';
  if (rank === 12) return 'Q';
  if (rank === 11) return 'J';
  return String(rank);
}

export function cardLabel(card: Card): string {
  return `${rankLabel(card.rank)}${SUIT_CHARS[card.suit]}`;
}

export function isRed(card: Card): boolean {
  return card.suit === 1 || card.suit === 2;
}

export function makeDeck(): Card[] {
  const deck: Card[] = [];
  for (let s = 0; s < 4; s++) {
    for (let r = 2; r <= 14; r++) {
      deck.push({ id: s * 13 + (r - 2), rank: r, suit: s as Suit });
    }
  }
  return deck;
}

function randInt(n: number): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] % n;
}

export function shuffled(): Card[] {
  const deck = makeDeck();
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return '0x' + Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

// Deterministic pseudo-handle used only for the spectator visual in demo mode.
export function cipherHandle(card: Card, seed: number): string {
  let h = (2166136261 ^ Math.imul(card.id + 1, 2654435761) ^ Math.imul(seed + 1, 40503)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 2246822519) >>> 0;
  const hex = h.toString(16).padStart(8, '0');
  let h2 = Math.imul(h ^ (h >>> 15), 668265261) >>> 0;
  h2 = (h2 ^ (h2 >>> 13)) >>> 0;
  return `0x${hex.slice(0, 4)}\u2026${h2.toString(16).padStart(8, '0').slice(0, 6)}`;
}
