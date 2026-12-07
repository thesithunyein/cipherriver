import type { Card } from '../game/types';
import { isRed, rankLabel, SUIT_CHARS } from '../game/cards';

export function LockIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="5" y="10.5" width="14" height="9.5" rx="2.5" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </svg>
  );
}

type Size = 'hole' | 'opp' | 'board';

export function PlayingCard({ card, size = 'board' }: { card: Card; size?: Size }) {
  return (
    <div className={`card card-${size} ${isRed(card) ? 'red' : ''}`}>
      <div className="card-corner">
        <span className="card-rank">{rankLabel(card.rank)}</span>
        <span className="card-suit">{SUIT_CHARS[card.suit]}</span>
      </div>
      <span className="card-center" aria-hidden="true">
        {SUIT_CHARS[card.suit]}
      </span>
    </div>
  );
}

export function CardBack({ size = 'opp' }: { size?: Size }) {
  return (
    <div className={`card card-back card-${size}`} aria-label="Face-down card">
      <LockIcon size={size === 'hole' ? 20 : 15} />
    </div>
  );
}

export function CipherCard({ handle, size = 'board' }: { handle: string; size?: Size }) {
  return (
    <div className={`card cipher-card card-${size}`} title={`ciphertext ${handle} (euint8)`}>
      <LockIcon size={size === 'hole' ? 14 : 10} />
      <span className="cipher-hex">{handle}</span>
      <span className="cipher-type">euint8</span>
    </div>
  );
}
