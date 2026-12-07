import type { Card, Suit } from '../game/types';
import { isRed, rankLabel } from '../game/cards';

const SUIT_NAMES = ['spades', 'hearts', 'diamonds', 'clubs'] as const;

export function SuitIcon({ suit, size = 16 }: { suit: Suit; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true } as const;
  switch (suit) {
    case 0:
      return (
        <svg {...common}>
          <path d="M12 2.4c-2.6 3.5-7.6 6-7.6 10.1 0 2.2 1.8 4 4 4 .95 0 1.85-.34 2.55-.95-.28 1.9-1 3.45-2.45 5h7c-1.45-1.55-2.17-3.1-2.45-5 .7.61 1.6.95 2.55.95 2.2 0 4-1.8 4-4 0-4.1-5-6.6-7.6-10.1z" />
        </svg>
      );
    case 1:
      return (
        <svg {...common}>
          <path d="M12 21.3S3.8 15.6 3.8 10.1c0-2.5 1.9-4.4 4.4-4.4 1.6 0 3 .8 3.8 2.1.8-1.3 2.2-2.1 3.8-2.1 2.5 0 4.4 1.9 4.4 4.4 0 5.5-8.2 11.2-8.2 11.2z" />
        </svg>
      );
    case 2:
      return (
        <svg {...common}>
          <path d="M12 2.3 19.3 12 12 21.7 4.7 12z" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="12" cy="6.3" r="3.6" />
          <circle cx="6.6" cy="14.1" r="3.6" />
          <circle cx="17.4" cy="14.1" r="3.6" />
          <path d="M12 11.4c-1 3-1.7 5.4-1.7 7.3 0 1.2.75 2 1.7 2s1.7-.8 1.7-2c0-1.9-.7-4.3-1.7-7.3z" />
        </svg>
      );
  }
}

export function ChipIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10" fill="currentColor" />
      <circle
        cx="12"
        cy="12"
        r="6"
        fill="none"
        stroke="rgba(255, 253, 248, 0.8)"
        strokeWidth="1.7"
        strokeDasharray="2.6 2.1"
      />
    </svg>
  );
}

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

export function ChipStack({ small = false }: { small?: boolean }) {
  return (
    <span className={`chip-stack ${small ? 'chip-stack-sm' : ''}`} aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

type Size = 'hole' | 'opp' | 'board';

export function PlayingCard({ card, size = 'board' }: { card: Card; size?: Size }) {
  const label = `${rankLabel(card.rank)} of ${SUIT_NAMES[card.suit]}`;
  return (
    <div className={`card card-${size} ${isRed(card) ? 'red' : ''}`} aria-label={label} role="img">
      <div className="card-corner">
        <span className="card-rank">{rankLabel(card.rank)}</span>
        <span className="card-suit">
          <SuitIcon suit={card.suit} size={18} />
        </span>
      </div>
      <span className="card-center">
        <SuitIcon suit={card.suit} size={64} />
      </span>
      <div className="card-corner card-corner-br" aria-hidden="true">
        <span className="card-rank">{rankLabel(card.rank)}</span>
        <span className="card-suit">
          <SuitIcon suit={card.suit} size={18} />
        </span>
      </div>
    </div>
  );
}

export function CardBack({ size = 'opp' }: { size?: Size }) {
  return (
    <div className={`card card-back card-${size}`} aria-label="Face-down card" role="img">
      <span className="back-badge">
        <LockIcon size={size === 'hole' ? 18 : 13} />
      </span>
    </div>
  );
}

export function CipherCard({ handle, size = 'board' }: { handle: string; size?: Size }) {
  return (
    <div className={`card cipher-card card-${size}`} title={`ciphertext ${handle} (euint8)`}>
      <span className="cipher-head">
        <LockIcon size={size === 'hole' ? 12 : 9} />
        <span className="cipher-type">euint8</span>
      </span>
      <span className="cipher-hex">{handle}</span>
      <span className="cipher-sub" aria-hidden="true">
        ACL &middot; owner
      </span>
    </div>
  );
}
