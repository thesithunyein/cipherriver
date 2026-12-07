# CipherRiver

Confidential heads-up Texas Hold'em on Zama FHEVM. Your hole cards are encrypted on-chain — nobody, not even the contract's observers, can read them until the hand is over.

> This project is not audited, endorsed or operated by Zama. Use at your own risk.

**Judges, try this first:** play a hand on the [live table](https://cipherriver.vercel.app/) (Space deals, All-in, Space runs it out) and flip **Chain** in the top bar to watch every card turn into the `euint8` handle the chain stores until the showdown reveal, then run `npm test` in `contracts/` to watch the encrypted deal, the per-seat ACL denial and the KMS-verified showdown pass end to end.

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
  deploy/play-round.ts             plays a full hand on Sepolia, writes deployments/sepolia-round.json
web/                        React 18 + Vite + TypeScript (the demo player client)
site/index.html             single-file build of the demo shipped to GitHub Pages
site/contract/…abi.json     CipherRiverTable ABI for wallet/indexer integrations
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

**Live:** https://cipherriver.vercel.app/ (mirror: https://thesithunyein.github.io/cipherriver/) — `site/index.html` is a self-contained single-file build of the demo table (play chips, local engine, hand-strength hint, raises, showdown, hand log, sound, turbo). It has no build step: open the file or serve the folder.

`web/` is the React 18 + Vite + TypeScript source of the demo player client.

Both run a local engine with the same evaluator rules so the demo is playable without a wallet or RPC. The live UI includes a **Chain toggle** (top bar, next to Turbo): it swaps every hole and community card for an `euint8` handle — beige mono cards, lock glyph, slot-indexed handle — and shows a "What the chain sees" pill. At showdown the handles flip to real cards, because that is the moment the ciphertexts become publicly decryptable. Wallet wiring to `CipherRiverTable` on Sepolia is the next integration step (handles and the ABI are already exposed by `cardHandles()` / `publicCards()`; the ABI ships in `site/contract/CipherRiverTable.abi.json`).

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
npm run deploy:sepolia
```

The script prints the address and writes `contracts/deployments/sepolia.json` (address, deployer, tx hash). After deploying:

1. Put the address in `site/index.html` → `const CONTRACT_ADDRESS = '0x…'` — the header then shows a live Sepolia chip linking to the explorer, and the Pages workflow redeploys on push.
2. Replace the placeholder in the table below.

| Network | CipherRiverTable | Explorer |
|---|---|---|
| Sepolia | `0xf0b02494Dc517aD5df5c9cbdC88c870fFD7598c1` | https://sepolia.etherscan.io/address/0xf0b02494Dc517aD5df5c9cbdC88c870fFD7598c1 |

Deployment record: `contracts/deployments/sepolia.json` (deployer, tx hash, timestamp). Constants verified on-chain: buy-in 500, blinds 5/10. Source **verified on Etherscan** (solc 0.8.27): https://sepolia.etherscan.io/address/0xf0b02494Dc517aD5df5c9cbdC88c870fFD7598c1#code

To re-verify a fresh deployment (needs a free Etherscan API V2 key in `contracts/.env` as `ETHERSCAN_API_KEY`):

```bash
cd contracts
npm run verify:sepolia
```

ABI: [`site/contract/CipherRiverTable.abi.json`](site/contract/CipherRiverTable.abi.json) (regenerate with `npm run compile`, then copy from `artifacts/contracts/CipherRiverTable.sol/CipherRiverTable.json`).

Scope of the on-chain flow: `startHand → act → (public board decrypts) → showdown(handles, KMS proof)`. The demo UI plays the same rules against a local engine; it does not send transactions, because a full on-chain round also needs the Zama relayer for user decryption and the KMS-signed clear for settlement. The contract path is exercised end to end by the 7 tests in `contracts/test/CipherRiverTable.ts`.

### A real hand, played on Sepolia

`contracts/deploy/play-round.ts` plays a full round against the deployed table. It creates the table and a second seat wallet, deals the encrypted hand, checks/calls through all four streets, asks the Zama relayer to publicly decrypt the nine card ciphertexts, submits that KMS-signed proof to `showdown`, and writes `contracts/deployments/sepolia-round.json`. Reproduce with:

```bash
cd contracts
npm run play:sepolia
```

Hand #1, played December 7, 2026 — pot 20, split, both stacks back to 500. Board: `Jc 9c 4s Jh 3d`; seats held `3s 7d` (seat 0) and `2s 3h` (seat 1), so both make jacks and threes and the pot splits. Every step is a real Sepolia transaction:

| Step | Tx |
|---|---|
| `createTable` | [0xf0beacec…d575](https://sepolia.etherscan.io/tx/0xf0beacecddf6867ec0a63b39a0b310c5aaa079cd033c90aba6749e29edcbd575) |
| `joinTable` (seat 1) | [0xdcfaf731…6cb24](https://sepolia.etherscan.io/tx/0xdcfaf7314189b14a9a902f9c1d1c9738165d4f387a9e52958ab6276523b6cb24) |
| `startHand` — encrypted hole deal | [0x2b25c3ca…ce5a8](https://sepolia.etherscan.io/tx/0x2b25c3cabfa628c2d5c0c2c47a2a1d3223cc1323bef34747fd11a3c2a70ce5a8) |
| preflop: SB call | [0x9bc3764e…2ee18](https://sepolia.etherscan.io/tx/0x9bc3764e016f9405d575bce10d3541696723b81bd76bd0c88d46f0d845d2ee18) |
| preflop: BB check — **flop dealt** | [0x46dc90f2…156094](https://sepolia.etherscan.io/tx/0x46dc90f2f487b5f5f5a7c546e896f7a7558836bdd7724ba0179ae4364e156094) |
| flop: check | [0xa2fd5138…f26ce66](https://sepolia.etherscan.io/tx/0xa2fd51382c5cc353169d1d39506d4ffe60442413863965b0b162a9e59f26ce66) |
| flop: check — **turn dealt** | [0xf2b54f89…d8ffca](https://sepolia.etherscan.io/tx/0xf2b54f897cc88be2298d1d455d8df82f890c7117dffdb2a8a14d2f42d0d8ffca) |
| turn: check | [0x616be379…328a04c](https://sepolia.etherscan.io/tx/0x616be379adf5452824065ddafe9a41023958b38bf3ccca7f8ec2b1332328a04c) |
| turn: check — **river dealt** | [0x148a745d…2b2d2873](https://sepolia.etherscan.io/tx/0x148a745d75d5f4df1386387af302457141261929fe39ed6de8c501ca8b2d2873) |
| river: check | [0xcfbca760…5267ceb2](https://sepolia.etherscan.io/tx/0xcfbca760fc07ac885481dc92b8abb25146781ff92643a1256698fef75267ceb2) |
| river: check — **showdown opened** | [0x48267dbb…fcba1db3](https://sepolia.etherscan.io/tx/0x48267dbbcc4d1121adead48cce4033181eb5a595556319771a582a0bfcba1db3) |
| `showdown` — KMS-signed reveal, pot settled | [0x2dcd6a1f…da9af8d](https://sepolia.etherscan.io/tx/0x2dcd6a1fa3607087aa330a0843a60002dbd374ff5b980638a6558715eda9af8d) |

The full record (handles, clear values, winner, pot, tx map) is in [`contracts/deployments/sepolia-round.json`](contracts/deployments/sepolia-round.json).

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
