import { evaluateBest } from './evaluator';
import { maxRaiseTo, minRaiseTo, potTotal, toCallFor, visibleBoard } from './engine';
import type { ActionKind, GameState } from './types';

const CATEGORY_STRENGTH = [0.12, 0.32, 0.46, 0.58, 0.68, 0.76, 0.84, 0.92, 0.98];

function clampRaise(value: number, min: number, max: number): number {
  const rounded = Math.round(value / 5) * 5;
  return Math.max(min, Math.min(rounded, max));
}

export function decideBotMove(s: GameState): { act: ActionKind; raiseTo?: number } {
  const me = s.players[1];
  const toCall = toCallFor(s, 1);
  const pot = potTotal(s);
  const board = visibleBoard(s);

  let strength: number;
  if (board.length === 0) {
    const [c1, c2] = me.hole;
    const hi = Math.max(c1.rank, c2.rank);
    const lo = Math.min(c1.rank, c2.rank);
    strength =
      c1.rank === c2.rank
        ? 0.5 + hi / 40
        : 0.16 + (hi + lo) / 48 + (c1.suit === c2.suit ? 0.03 : 0);
    strength = Math.min(strength, 0.82);
  } else {
    const ev = evaluateBest([...me.hole, ...board]);
    strength = CATEGORY_STRENGTH[ev.category];
  }
  strength += (Math.random() - 0.5) * 0.08;

  const maxTo = maxRaiseTo(s, 1);
  const minTo = minRaiseTo(s);
  const canRaise = maxTo > s.currentBet && maxTo >= minTo;

  if (toCall === 0) {
    if (canRaise && strength > 0.62 && Math.random() < 0.7) {
      return { act: 'raise', raiseTo: clampRaise(pot * 0.55 + s.bb, minTo, maxTo) };
    }
    if (canRaise && strength > 0.4 && Math.random() < 0.25) {
      return { act: 'raise', raiseTo: clampRaise(pot * 0.3 + s.bb, minTo, maxTo) };
    }
    return { act: 'check' };
  }

  const potOdds = toCall / (pot + toCall);
  if (strength + 0.06 < potOdds && Math.random() < 0.92) {
    return { act: 'fold' };
  }
  if (canRaise && strength > 0.7 && Math.random() < 0.45) {
    return { act: 'raise', raiseTo: clampRaise(s.currentBet * 2.4, minTo, maxTo) };
  }
  return { act: 'call' };
}
