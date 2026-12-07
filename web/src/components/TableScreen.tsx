import { useEffect, useState } from 'react';
import type { Dispatch } from 'react';
import { cipherHandle } from '../game/cards';
import { potTotal, visibleBoard } from '../game/engine';
import type { UIAction } from '../game/engine';
import type { GameState, HandResult } from '../game/types';
import ActionDock from './ActionDock';
import HandLog from './HandLog';
import { CardBack, CipherCard, PlayingCard } from './PlayingCard';
import StreetPills from './StreetPills';

interface Props {
  game: GameState;
  dispatch: Dispatch<UIAction>;
}

function WinnerBanner({ result }: { result: HandResult }) {
  const title = result.winner === null ? 'Split pot' : result.winner === 0 ? 'You win' : 'RiverBot wins';
  const sub =
    result.reason === 'fold'
      ? 'won by fold'
      : result.yourHandName && result.theirHandName
        ? `${result.yourHandName} vs ${result.theirHandName}`
        : '';
  return (
    <div className={`winner ${result.winner === 0 ? 'winner-you' : ''}`} role="status">
      <span className="winner-title">{title}</span>
      <span className="winner-amount">{result.amount}</span>
      {sub && <span className="winner-sub">{sub}</span>}
    </div>
  );
}

export default function TableScreen({ game, dispatch }: Props) {
  const [spectator, setSpectator] = useState(false);

  const botTurn = game.turn === 1 && game.phase !== 'settled';
  useEffect(() => {
    if (!botTurn) return;
    const timer = setTimeout(() => dispatch({ type: 'BOT' }), 1050);
    return () => clearTimeout(timer);
  }, [botTurn, game.logSeq, game.handNo, dispatch]);

  const settled = game.phase === 'settled';
  const revealed = settled && game.result?.reason !== 'fold';
  const cipher = spectator && !settled;
  const board = visibleBoard(game);
  const youActive = game.turn === 0 && !settled;
  const seed = game.handNo * 7919;

  return (
    <div className="screen">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">&#9824;</span>
          <span className="brand-name">CipherRiver</span>
          <span className="mode-chip">Demo table</span>
        </div>
        <div className="topbar-right">
          <label className="spectator">
            <span>Show what the chain sees</span>
            <button
              type="button"
              role="switch"
              aria-checked={spectator}
              aria-label="Spectator view"
              className={`switch ${spectator ? 'on' : ''}`}
              onClick={() => setSpectator((v) => !v)}
            >
              <span className="switch-knob" />
            </button>
          </label>
          <a
            className="gh-link"
            href="https://github.com/thesithunyein/cipherriver"
            target="_blank"
            rel="noreferrer"
          >
            GitHub
          </a>
        </div>
      </header>

      <div className="streetbar">
        <StreetPills phase={game.phase} />
      </div>

      <main className="table-main">
        <section className="table-stage">
          {spectator && (
            <div className="spectator-note">
              Live hand &mdash; both players&rsquo; hole cards are FHE ciphertexts. Only the owner
              holds the decryption grant.
            </div>
          )}

          <div className="table-wrap">
            <div className="felt">
              <span className="felt-mark" aria-hidden="true">CIPHERRIVER</span>

              <div className={`seat seat-top ${botTurn ? 'seat-active' : ''}`}>
                <div className="seat-line">
                  <div className="avatar">R</div>
                  <div className="seat-meta">
                    <span className="seat-name">RiverBot</span>
                    <span className="seat-stack">
                      <i className="chip-dot" />
                      {game.players[1].stack}
                    </span>
                  </div>
                </div>
                <div className="hole-cards opp-cards">
                  {game.players[1].hole.map((card) =>
                    revealed ? (
                      <PlayingCard key={card.id} card={card} size="opp" />
                    ) : cipher ? (
                      <CipherCard key={card.id} handle={cipherHandle(card, seed)} size="opp" />
                    ) : (
                      <CardBack key={card.id} size="opp" />
                    ),
                  )}
                </div>
                {botTurn && <span className="thinking">thinking&hellip;</span>}
              </div>

              <div className="table-center">
                <div className="pot">
                  <span className="pot-chips" aria-hidden="true" />
                  <span>Pot {potTotal(game)}</span>
                </div>
                <div className="board">
                  {Array.from({ length: 5 }).map((_, i) => {
                    const card = board[i];
                    if (!card) return <div key={`slot-${i}`} className="card-slot" />;
                    return <PlayingCard key={card.id} card={card} size="board" />;
                  })}
                </div>
                {settled && game.result && <WinnerBanner result={game.result} />}
              </div>

              <div className={`seat seat-bottom ${youActive ? 'seat-active' : ''}`}>
                <div className="hole-cards me-cards">
                  {game.players[0].hole.map((card) =>
                    cipher ? (
                      <CipherCard key={card.id} handle={cipherHandle(card, seed)} size="hole" />
                    ) : (
                      <PlayingCard key={card.id} card={card} size="hole" />
                    ),
                  )}
                </div>
                <div className="seat-line">
                  <div className="avatar you">Y</div>
                  <div className="seat-meta">
                    <span className="seat-name">
                      You{youActive && <span className="turn-dot" aria-label="Your turn" />}
                    </span>
                    <span className="seat-stack">
                      <i className="chip-dot" />
                      {game.players[0].stack}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <HandLog game={game} />
      </main>

      <ActionDock game={game} dispatch={dispatch} />

      <p className="disclaimer">
        Play-chip demo &middot; FHEVM contract in repo for Sepolia &middot; Not audited, endorsed or
        operated by Zama. Use at your own risk.
      </p>
    </div>
  );
}
