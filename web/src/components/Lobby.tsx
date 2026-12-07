function LockIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5" y="10.5" width="14" height="9.5" rx="2.5" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </svg>
  );
}

function SpadeGlyph({ width = 16, height = 16 }: { width?: number; height?: number }) {
  return (
    <svg width={width} height={height} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2.4c-2.6 3.5-7.6 6-7.6 10.1 0 2.2 1.8 4 4 4 .95 0 1.85-.34 2.55-.95-.28 1.9-1 3.45-2.45 5h7c-1.45-1.55-2.17-3.1-2.45-5 .7.61 1.6.95 2.55.95 2.2 0 4-1.8 4-4 0-4.1-5-6.6-7.6-10.1z" />
    </svg>
  );
}

function ShuffleIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 7h3.5c2 0 3.2 1.1 4.5 3s2.5 3 4.5 3H21" />
      <path d="M3 17h3.5c2 0 3.2-1.1 4.5-3" />
      <path d="M15 13c1.3-1.9 2.5-3 4.5-3H21" />
      <path d="m18 7 3 3-3 3" />
      <path d="m18 14 3 3-3 3" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 3l18 18" />
      <path d="M10.6 5.1A10.6 10.6 0 0 1 12 5c7 0 10 7 10 7a17.4 17.4 0 0 1-3 3.6" />
      <path d="M6.6 6.6C4.3 8.3 2 12 2 12s3 7 10 7a10.4 10.4 0 0 0 5.4-1.5" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </svg>
  );
}

interface Props {
  onStart: () => void;
}

export default function Lobby({ onStart }: Props) {
  return (
    <div className="screen lobby-screen">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">&#9824;</span>
          <span className="brand-name">CipherRiver</span>
        </div>
        <div className="topbar-right">
          <span className="mode-chip">Season 5 &middot; Zama Dev Program</span>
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

      <main className="lobby">
        <div className="fan" aria-hidden="true">
          <span className="fan-felt" />
          <div className="fan-card fan-back">
            <LockIcon />
          </div>
          <div className="fan-card fan-face">
            <span className="fan-rank">A</span>
            <span className="fan-suit">
              <SpadeGlyph />
            </span>
          </div>
          <div className="fan-card fan-cipher">
            <LockIcon />
            <span>0x7f&hellip;a93e</span>
          </div>
        </div>

        <p className="eyebrow">Confidential heads-up Hold&rsquo;em</p>
        <h1>
          Poker with
          <br />
          nothing to leak.
        </h1>
        <p className="lede">
          Every card is encrypted on-chain with FHE. Your hole cards stay yours &mdash; the table, the
          chain, and the bots see static.
        </p>

        <div className="cta-row">
          <button className="btn btn-coral btn-xl" onClick={onStart}>
            Deal me in
          </button>
          <a
            className="btn btn-ghost btn-xl"
            href="https://github.com/thesithunyein/cipherriver"
            target="_blank"
            rel="noreferrer"
          >
            View the contract
          </a>
        </div>

        <div className="features">
          <div className="feature">
            <span className="feature-ic"><LockIcon /></span>
            <b>Encrypted hole cards</b>
            <span>euint8 handles on-chain &mdash; the decryption grant is yours alone</span>
          </div>
          <div className="feature">
            <span className="feature-ic"><ShuffleIcon /></span>
            <b>Provably dealt</b>
            <span>FHE randomness and KMS-signed reveals, verified by the contract</span>
          </div>
          <div className="feature">
            <span className="feature-ic"><EyeOffIcon /></span>
            <b>Spectator view</b>
            <span>Flip one switch to see exactly what a block explorer sees</span>
          </div>
        </div>

        <p className="footnote">
          Demo table uses play chips and a local engine. The FHEVM contract ships in the repo for
          Sepolia. This project is not audited, endorsed or operated by Zama. Use at your own risk.
        </p>
      </main>
    </div>
  );
}
