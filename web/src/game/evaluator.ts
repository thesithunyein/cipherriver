import type { Card } from './types';

export const CATEGORY_NAMES = [
  'High card',
  'Pair',
  'Two pair',
  'Three of a kind',
  'Straight',
  'Flush',
  'Full house',
  'Four of a kind',
  'Straight flush',
] as const;

export interface HandScore {
  score: number;
  category: number;
  name: string;
}

function score5(cards: Card[]): HandScore {
  const ranks = cards.map((c) => c.rank).sort((a, b) => b - a);
  const counts = new Map<number, number>();
  for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const flush = cards.every((c) => c.suit === cards[0].suit);

  let straightHigh = 0;
  const uniq = [...new Set(ranks)];
  if (uniq.length === 5) {
    if (uniq[0] - uniq[4] === 4) straightHigh = uniq[0];
    else if (uniq[0] === 14 && uniq[1] === 5 && uniq[4] === 2) straightHigh = 5;
  }

  const pack = (order: number[]) => order.reduce((acc, r) => acc * 15 + r, 0);

  let category: number;
  let order: number[];
  if (straightHigh && flush) {
    category = 8;
    order = [straightHigh];
  } else if (groups[0][1] === 4) {
    category = 7;
    order = [groups[0][0], groups[1][0]];
  } else if (groups[0][1] === 3 && groups[1][1] === 2) {
    category = 6;
    order = [groups[0][0], groups[1][0]];
  } else if (flush) {
    category = 5;
    order = ranks;
  } else if (straightHigh) {
    category = 4;
    order = [straightHigh];
  } else if (groups[0][1] === 3) {
    category = 3;
    order = [groups[0][0], groups[1][0], groups[2][0]];
  } else if (groups[0][1] === 2 && groups[1][1] === 2) {
    category = 2;
    order = [groups[0][0], groups[1][0], groups[2][0]];
  } else if (groups[0][1] === 2) {
    category = 1;
    order = groups.map((g) => g[0]);
  } else {
    category = 0;
    order = ranks;
  }

  const score = category * 15 ** 5 + pack(order);
  return { score, category, name: CATEGORY_NAMES[category] };
}

export function evaluateBest(cards: Card[]): HandScore {
  const combos: number[][] = [];
  const n = cards.length;
  for (let a = 0; a < n - 4; a++)
    for (let b = a + 1; b < n - 3; b++)
      for (let c = b + 1; c < n - 2; c++)
        for (let d = c + 1; d < n - 1; d++)
          for (let e = d + 1; e < n; e++) combos.push([a, b, c, d, e]);

  let best: HandScore = { score: -1, category: 0, name: 'High card' };
  for (const combo of combos) {
    const hand = score5(combo.map((i) => cards[i]));
    if (hand.score > best.score) best = hand;
  }
  return best;
}
