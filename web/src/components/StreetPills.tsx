import type { Phase } from '../game/types';

const STREETS: Array<{ key: Phase; label: string }> = [
  { key: 'preflop', label: 'Preflop' },
  { key: 'flop', label: 'Flop' },
  { key: 'turn', label: 'Turn' },
  { key: 'river', label: 'River' },
  { key: 'settled', label: 'Showdown' },
];

export default function StreetPills({ phase }: { phase: Phase }) {
  const active = STREETS.findIndex((s) => s.key === phase);
  return (
    <div className="pills" role="list" aria-label="Hand street">
      {STREETS.map((s, i) => (
        <span
          key={s.key}
          role="listitem"
          className={`pill ${i === active ? 'pill-active' : ''} ${i < active ? 'pill-done' : ''}`}
        >
          {s.label}
        </span>
      ))}
    </div>
  );
}
