# CipherRiver

Confidential heads-up Texas Hold'em on Zama FHEVM. Your hole cards are encrypted on-chain — nobody, not even the contract's observers, can read them until the hand is over.

> This project is not audited, endorsed or operated by Zama. Use at your own risk.

**Judges, try this first:** play a hand on the [live table](https://thesithunyein.github.io/cipherriver/) (Space deals, All-in, Space runs it out), then run `npm test` in `contracts/` to watch the encrypted deal, the per-seat ACL denial and the KMS-verified showdown pass end to end.

## The problem

Every on-chain poker room today is stuck between two bad options:

- **Reveal everything.** Cards live in plaintext calldata or storage; bots scrape the deck before you act.
- **Trust an operator.** Cards live in a server database; you have to believe the house isn't peeking.

Poker needs hidden information, and blockchains are built for the opposite. That mismatch is why on-chain poker has never worked without a trusted dealer.

## What we built

CipherRiver is a two-seat Hold'em table where the dealer is a coprocessor:

- **Encrypted deal.** Each card is drawn on-chain as an `euint8` ciphertext. The deal uses `FHE.randEuint8(64)` candidates plus encrypted membership tests against already-dealt cards — no modular reduction, which keeps the deal inside FHEVM's per-transaction HCU budget.
- **Per-player decryption rights.** Your hole cards are ACL-granted to your seat only. The opponent's decrypt request simply fails.
- **Board revealed street by street.** Flop, turn and river ciphertexts become publicly decryptable exactly when the street opens.
- **KMS-verified showdown.** At showdown all nine card ciphertexts are publicly decrypted off-chain, and settlement requires the relayer's decryption proof — `FHE.checkSignatures` verifies it on-chain before any chips move.
- **Plaintext chip accounting.** Betting, blinds, all-ins, side pots are public table state, as in a real card room; only card information is confidential.

The trust model: you no longer trust a dealer. You trust that the FHE coprocessor's ciphertexts are not decryptable without ACL rights, and that the KMS signature bundle matches the ciphertexts that were actually dealt.

## Architecture

```
contracts/                  Hardhat + @fhevm/hardhat-plugin
  contracts/CipherRiverTable.sol   the table: sealed deal, betting, evaluator, settlement
  test/CipherRiverTable.ts         7 end-to-end tests (deal, ACL denial, fold, all-in, showdown)
  deploy/deploy.ts                 Sepolia deploy script
web/                        React 18 + Vite + TypeScript (the demo player client)
site/index.html             single-file build of the demo shipped to GitHub Pages
docs/ui-ux-brief.md         product/UI direction for the table screen
```

### Deal design

A full nine-card deal in one transaction exceeded the local node's per-transaction gas cap, and a `randEuint16 % 52` design blew the per-tx HCU limit outright. The shipped design sidesteps both:

1. **Street-split dealing.** Holes (4 cards) are drawn at `startHand`; flop (3), turn (1) and river (1) are drawn when each street opens. A preflop all-in draws the skipped board cards inside the showdown transition. Every transaction stays under ~13M gas locally.
2. **Six candidates per slot.** Each slot draws 6 uniform 6-bit candidates and keeps the first that is `< 52` and not already dealt. Per-slot rejection probability is `(20/64)^6 ≈ 0.09%`; the fallback branch biases the rare residue, and the showdown duplicate check rejects it. `voidHand()` refunds both players if a hand must be abandoned — the residual failure path is a refund, never a wrong payout.
3. **One `fheIsIn` per candidate.** Membership against previously dealt cards is a single host call; the alternative (per-card equality + OR tree) costs more HCU.
4. **No ACL grants on transient candidates.** Only the stored card keeps `allowThis`; the ~75k HCU saved per candidate goes a long way.

Measured on the local coprocessor mock: a hole draw costs ~5.9M HCU, a full 5-card skipped-board deal fits comfortably, and no step approaches the 20M/tx or 5M-depth HCU limits.

### Evaluator

Best-five-of-seven is evaluated on-chain in plaintext after the showdown reveal: 21 five-card combinations, packed score `category * 15^5 + ordered ranks in base 15`, monotonic across all nine categories including the wheel (`A-2-3-4-5` counts as a five-high straight). `scores(uint8[9])` is a pure view, so indexers and tests can mirror it exactly.

## The web demo

**Live:** https://thesithunyein.github.io/cipherriver/ — `site/index.html` is a self-contained single-file build of the demo table (play chips, local engine, hand-strength hint, raises, showdown, hand log, sound, turbo). It has no build step: open the file or serve the folder.

`web/` is the React 18 + Vite + TypeScript source of the demo player client.

Both run a local engine with the same evaluator rules so the demo is playable without a wallet or RPC. The on-chain contract is the production path; wallet wiring to `CipherRiverTable` on Sepolia is the next integration step (handles and the ABI are already exposed by `cardHandles()` / `publicCards()`).

## Quickstart

Contracts:

```bash
cd contracts
npm install --legacy-peer-deps
npx hardhat test
```

Deploy to Sepolia:

```bash
cd contracts
cp .env.example .env      # add SEPOLIA_RPC_URL + DEPLOYER_PRIVATE_KEY (never commit .env)
npx hardhat run deploy/deploy.ts --network sepolia
```

Web:

```bash
cd web
npm install
npm run dev               # http://localhost:5173/cipherriver/
npm run build             # static build in web/dist
```

## Security notes

- No custom trust assumptions beyond the FHEVM stack: encryption at rest, ACL-gated decryption, KMS-signed reveal.
- Settlement refuses unsigned or mismatched clears (`FHE.checkSignatures`), bad card ids, and duplicates.
- Chip payouts are plaintext integer math with uncalled-bet refunds; all-in and split pots covered by tests.
- Known demo constraints: two seats only, fixed 5/10 blinds, demo rebuy below the big blind, no rake, no timers, no audited randomness beyond the coprocessor's.
- This code is a competition demo and has not been audited.

## Disclaimer

This project is not audited, endorsed or operated by Zama. Use at your own risk.

## License

MIT — see `LICENSE`.
