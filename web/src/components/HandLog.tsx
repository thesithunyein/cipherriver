import type { GameState } from '../game/types';
import { LockIcon } from './PlayingCard';

export default function HandLog({ game }: { game: GameState }) {
  return (
    <aside className="rail" aria-label="Hand history">
      <div className="rail-head">
        <span className="rail-title">Hand history</span>
        <span className="rail-hand">#{game.handNo}</span>
      </div>
      <div className="rail-commit" title={`Deck commitment ${game.deckOrderId}`}>
        <LockIcon size={12} />
        <span>deck {game.deckOrderId.slice(0, 10)}&hellip;</span>
      </div>
      <div className="rail-list">
        {game.log
          .slice()
          .reverse()
          .map((entry) => (
            <p key={entry.id} className={`log log-${entry.who}`}>
              {entry.text}
            </p>
          ))}
      </div>
    </aside>
  );
}
