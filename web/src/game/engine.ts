import { cardLabel, randomHex, shuffled } from './cards';
import { evaluateBest } from './evaluator';
import { decideBotMove } from './ai';
import type { ActionKind, Card, GameState, HandResult, LogEntry, Phase, PlayerState } from './types';

export const SB = 5;
export const BB = 10;
export const START_STACK = 500;

export type UIAction =
  | { type: 'START' }
  | { type: 'NEXT' }
  | { type: 'ACT'; act: ActionKind; raiseTo?: number }
  | { type: 'BOT' };

export function reducer(state: GameState | null, action: UIAction): GameState | null {
  switch (action.type) {
    case 'START':
    case 'NEXT':
      return startHand(state ?? initialState());
    case 'ACT':
      if (!state || state.phase === 'settled' || state.turn !== 0) return state;
      return playerAct(state, 0, action.act, action.raiseTo);
    case 'BOT': {
      if (!state || state.phase === 'settled' || state.turn !== 1) return state;
      const move = decideBotMove(state);
      return playerAct(state, 1, move.act, move.raiseTo);
    }
    default:
      return state;
  }
}

function blankPlayer(name: string, isBot: boolean): PlayerState {
  return {
    name,
    isBot,
    stack: START_STACK,
    committed: 0,
    contributed: 0,
    hole: [],
    folded: false,
    acted: false,
  };
}

export function initialState(): GameState {
  return {
    phase: 'preflop',
    players: [blankPlayer('You', false), blankPlayer('RiverBot', true)],
    board: [],
    deck: [],
    currentBet: 0,
    minRaise: BB,
    turn: 0,
    button: 0,
    handNo: 0,
    result: null,
    log: [],
    logSeq: 0,
    sb: SB,
    bb: BB,
    deckOrderId: '0x00000000',
  };
}

export function potTotal(s: GameState): number {
  return s.players[0].contributed + s.players[1].contributed;
}

export function toCallFor(s: GameState, i: 0 | 1): number {
  return Math.max(0, s.currentBet - s.players[i].committed);
}

export function maxRaiseTo(s: GameState, i: 0 | 1): number {
  return s.players[i].committed + s.players[i].stack;
}

export function minRaiseTo(s: GameState): number {
  return s.currentBet + s.minRaise;
}

export function visibleBoard(s: GameState): Card[] {
  const n =
    s.phase === 'preflop' ? 0 : s.phase === 'flop' ? 3 : s.phase === 'turn' ? 4 : 5;
  return s.board.slice(0, Math.min(n, s.board.length));
}

export function log(s: GameState, who: LogEntry['who'], text: string): void {
  s.log.push({ id: ++s.logSeq, who, text });
  if (s.log.length > 80) s.log.splice(0, s.log.length - 80);
}

export function startHand(state: GameState): GameState {
  const s = structuredClone(state);
  s.handNo += 1;
  s.phase = 'preflop';
  s.result = null;
  s.currentBet = 0;
  s.minRaise = s.bb;
  s.button = s.handNo % 2 === 1 ? 0 : 1;
  s.deck = shuffled();
  s.players[0].hole = [s.deck[0], s.deck[2]];
  s.players[1].hole = [s.deck[1], s.deck[3]];
  s.board = s.deck.slice(4, 9);
  s.deckOrderId = randomHex(8);

  for (const p of s.players) {
    p.committed = 0;
    p.contributed = 0;
    p.folded = false;
    p.acted = false;
    if (p.stack < 2 * s.bb) p.stack = START_STACK;
  }

  const sbIdx = s.button as 0 | 1;
  const bbIdx = (1 - s.button) as 0 | 1;
  const sbPost = Math.min(s.sb, s.players[sbIdx].stack);
  const bbPost = Math.min(s.bb, s.players[bbIdx].stack);

  const sbPlayer = s.players[sbIdx];
  sbPlayer.stack -= sbPost;
  sbPlayer.committed = sbPost;
  sbPlayer.contributed = sbPost;

  const bbPlayer = s.players[bbIdx];
  bbPlayer.stack -= bbPost;
  bbPlayer.committed = bbPost;
  bbPlayer.contributed = bbPost;

  s.currentBet = Math.max(sbPost, bbPost);
  s.turn = sbIdx;

  log(
    s,
    'table',
    `Hand #${s.handNo} \u2014 ${sbPlayer.name} posts ${sbPost}, ${bbPlayer.name} posts ${bbPost}.`,
  );
  return s;
}

export function playerAct(
  state: GameState,
  idx: 0 | 1,
  act: ActionKind,
  raiseTo?: number,
): GameState {
  const s = structuredClone(state);
  const me = s.players[idx];
  const other = s.players[(1 - idx) as 0 | 1];
  const who = idx === 0 ? 'you' : 'bot';
  const toCall = toCallFor(s, idx);

  if (act === 'fold') {
    me.folded = true;
    me.acted = true;
    log(s, who, `${me.name} folds.`);
    settle(s, (1 - idx) as 0 | 1, 'fold');
    return s;
  }

  if (act === 'check' && toCall === 0) {
    me.acted = true;
    log(s, who, `${me.name} checks.`);
    return proceed(s, idx);
  }

  if (act === 'check' || act === 'call') {
    const pay = Math.min(toCall, me.stack);
    me.stack -= pay;
    me.committed += pay;
    me.contributed += pay;
    me.acted = true;
    log(
      s,
      who,
      pay >= toCall && pay > 0
        ? `${me.name} calls ${pay}.`
        : pay === 0
          ? `${me.name} checks.`
          : `${me.name} calls all-in for ${pay}.`,
    );
    return proceed(s, idx);
  }

  // raise / allin
  const maxTo = me.committed + me.stack;
  const minTo = Math.min(minRaiseTo(s), maxTo);
  let target = act === 'allin' ? maxTo : Math.max(raiseTo ?? minTo, minTo);
  target = Math.min(target, maxTo);

  if (target <= s.currentBet) {
    const pay = Math.min(toCall, me.stack);
    me.stack -= pay;
    me.committed += pay;
    me.contributed += pay;
    me.acted = true;
    log(s, who, `${me.name} calls ${pay}.`);
    return proceed(s, idx);
  }

  const pay = target - me.committed;
  me.stack -= pay;
  me.committed = target;
  me.contributed += pay;
  me.acted = true;
  s.minRaise = target - s.currentBet;
  s.currentBet = target;
  other.acted = false;
  log(s, who, `${me.name} raises to ${target}${me.stack === 0 ? ' (all-in)' : ''}.`);
  return proceed(s, idx);
}

function proceed(s: GameState, actor: 0 | 1): GameState {
  if (s.players[0].folded || s.players[1].folded) {
    settle(s, s.players[0].folded ? 1 : 0, 'fold');
    return s;
  }
  const bothActed = s.players[0].acted && s.players[1].acted;
  const equal = s.players[0].committed === s.players[1].committed;
  const allIn = s.players[0].stack === 0 || s.players[1].stack === 0;
  if (bothActed && (equal || allIn)) return advance(s);
  s.turn = (1 - actor) as 0 | 1;
  return s;
}

function advance(s: GameState): GameState {
  for (const p of s.players) {
    p.committed = 0;
    p.acted = false;
  }
  s.currentBet = 0;
  s.minRaise = s.bb;

  const allIn = s.players[0].stack === 0 || s.players[1].stack === 0;
  const next: Record<Phase, Phase> = {
    preflop: 'flop',
    flop: 'turn',
    turn: 'river',
    river: 'settled',
    settled: 'settled',
  };

  if (s.phase === 'river' || allIn) return showdown(s);

  s.phase = next[s.phase];
  s.turn = (1 - s.button) as 0 | 1;
  const streetName =
    s.phase === 'flop' ? 'Flop' : s.phase === 'turn' ? 'Turn' : 'River';
  log(s, 'table', `${streetName}: ${visibleBoard(s).map(cardLabel).join(' ')}.`);
  return s;
}

function showdown(s: GameState): GameState {
  const mine = evaluateBest([...s.players[0].hole, ...s.board]);
  const theirs = evaluateBest([...s.players[1].hole, ...s.board]);
  const winner: 0 | 1 | null =
    mine.score > theirs.score ? 0 : theirs.score > mine.score ? 1 : null;
  const result = settle(s, winner, winner === null ? 'split' : 'showdown');
  result.yourHandName = mine.name;
  result.theirHandName = theirs.name;
  log(s, 'table', `You: ${mine.name} \u00b7 RiverBot: ${theirs.name}.`);
  return s;
}

function settle(s: GameState, winner: 0 | 1 | null, reason: HandResult['reason']): HandResult {
  const a = s.players[0];
  const b = s.players[1];
  const diff = Math.abs(a.contributed - b.contributed);
  if (diff > 0) {
    const overIdx = a.contributed > b.contributed ? 0 : 1;
    s.players[overIdx].stack += diff;
  }
  const matched = Math.min(a.contributed, b.contributed);
  let amount: number;
  if (winner === null) {
    a.stack += matched;
    b.stack += matched;
    amount = matched;
  } else {
    s.players[winner].stack += matched * 2;
    amount = matched * 2;
  }

  s.phase = 'settled';
  const result: HandResult = { winner, amount, reason };
  s.result = result;
  log(
    s,
    'win',
    winner === null ? `Split pot \u2014 ${amount} each.` : `${s.players[winner].name} wins ${amount}.`,
  );
  return result;
}
