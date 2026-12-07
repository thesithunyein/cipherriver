export type Suit = 0 | 1 | 2 | 3;

export interface Card {
  id: number;
  rank: number;
  suit: Suit;
}

export type Phase = 'preflop' | 'flop' | 'turn' | 'river' | 'settled';

export type ActionKind = 'fold' | 'check' | 'call' | 'raise' | 'allin';

export interface PlayerState {
  name: string;
  isBot: boolean;
  stack: number;
  committed: number;
  contributed: number;
  hole: Card[];
  folded: boolean;
  acted: boolean;
}

export interface HandResult {
  winner: 0 | 1 | null;
  amount: number;
  reason: 'fold' | 'showdown' | 'split';
  yourHandName?: string;
  theirHandName?: string;
}

export interface LogEntry {
  id: number;
  who: 'you' | 'bot' | 'table' | 'win';
  text: string;
}

export interface GameState {
  phase: Phase;
  players: [PlayerState, PlayerState];
  board: Card[];
  deck: Card[];
  currentBet: number;
  minRaise: number;
  turn: 0 | 1;
  button: 0 | 1;
  handNo: number;
  result: HandResult | null;
  log: LogEntry[];
  logSeq: number;
  sb: number;
  bb: number;
  deckOrderId: string;
}
