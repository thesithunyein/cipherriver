import { useEffect, useMemo, useState } from 'react';
import type { Dispatch } from 'react';
import { maxRaiseTo, minRaiseTo, toCallFor } from '../game/engine';
import type { UIAction } from '../game/engine';
import type { GameState } from '../game/types';

interface Props {
  game: GameState;
  dispatch: Dispatch<UIAction>;
}

export default function ActionDock({ game, dispatch }: Props) {
  const [raiseOpen, setRaiseOpen] = useState(false);
  const [raiseValue, setRaiseValue] = useState(0);

  const settled = game.phase === 'settled';
  const yourTurn = !settled && game.turn === 0;
  const toCall = toCallFor(game, 0);
  const stack = game.players[0].stack;
  const callAmount = Math.min(toCall, stack);
  const maxTo = maxRaiseTo(game, 0);
  const minTo = Math.min(minRaiseTo(game), maxTo);
  const canRaise = yourTurn && maxTo > game.currentBet;

  const sliderValue = useMemo(
    () => Math.max(minTo, Math.min(raiseValue || minTo, maxTo)),
    [raiseValue, minTo, maxTo],
  );

  useEffect(() => {
    setRaiseOpen(false);
  }, [game.handNo, game.turn, game.phase]);

  const openRaise = () => {
    if (!canRaise) return;
    setRaiseValue(minTo);
    setRaiseOpen(true);
  };

  let hint: string;
  if (settled && game.result) {
    const r = game.result;
    hint =
      r.winner === null
        ? `Split pot \u2014 ${r.amount} each`
        : r.winner === 0
          ? `You win ${r.amount}`
          : `RiverBot wins ${r.amount}`;
  } else if (yourTurn) {
    hint = toCall > 0 ? `Your move \u00b7 ${toCall} to call` : 'Your move \u00b7 check or raise';
  } else {
    hint = 'RiverBot is thinking\u2026';
  }

  return (
    <div className={`dock ${yourTurn ? 'dock-yours' : ''}`}>
      {raiseOpen && yourTurn && (
        <div className="raise-panel">
          <span className="raise-label">Raise to</span>
          <input
            className="raise-slider"
            type="range"
            min={minTo}
            max={maxTo}
            step={5}
            value={sliderValue}
            aria-label="Raise amount"
            onChange={(e) => setRaiseValue(Number(e.target.value))}
          />
          <span className="raise-amount">{sliderValue}</span>
          <button
            className="btn btn-gold btn-compact"
            onClick={() => {
              dispatch({ type: 'ACT', act: 'raise', raiseTo: sliderValue });
              setRaiseOpen(false);
            }}
          >
            Confirm
          </button>
          <button className="btn-cancel" aria-label="Cancel raise" onClick={() => setRaiseOpen(false)}>
            &times;
          </button>
        </div>
      )}

      <div className={`dock-hint ${yourTurn ? 'dock-hint-yours' : ''}`}>
        {yourTurn && <span className="turn-chip">Your turn</span>}
        <span>{hint}</span>
      </div>

      <div className="dock-actions">
        {settled ? (
          <button className="btn btn-coral btn-wide" onClick={() => dispatch({ type: 'NEXT' })}>
            Next hand
          </button>
        ) : (
          <>
            <button
              className="btn btn-fold"
              disabled={!yourTurn}
              onClick={() => dispatch({ type: 'ACT', act: 'fold' })}
            >
              Fold
            </button>
            <button
              className="btn btn-sage"
              disabled={!yourTurn}
              onClick={() => dispatch({ type: 'ACT', act: toCall > 0 ? 'call' : 'check' })}
            >
              {toCall === 0 ? 'Check' : `Call ${callAmount}`}
            </button>
            <button className="btn btn-gold" disabled={!canRaise} onClick={openRaise}>
              Raise
            </button>
            <button
              className="btn btn-ink"
              disabled={!yourTurn || stack === 0}
              onClick={() => dispatch({ type: 'ACT', act: 'allin' })}
            >
              All-in
            </button>
          </>
        )}
      </div>
    </div>
  );
}
