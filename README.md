# CipherRiver

Confidential heads-up Texas Hold'em on Zama FHEVM. Your hole cards are encrypted on-chain — nobody, not even the contract's observers, can read them until the hand is over.

> This project is not audited, endorsed or operated by Zama. Use at your own risk.

**Judges, try this first:** open the [live table](https://cipherriver.sithunyein.com/), press **Play on Sepolia**, and pick **Play RiverBot**. With a Sepolia wallet you get your own table: your hole cards arrive as ciphertexts, one signature lets the Zama KMS re-encrypt them for you alone, the board opens street by street, and the showdown pays out only after the contract checks the KMS proof. Then press **Verify** to see every handle, transaction and proof for the hand, and re-decrypt it yourself. No wallet? Practice mode plays the same rules locally, and `npm test` in `contracts/` runs the full encrypted flow (18 tests).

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
  contracts/CipherRiverLobby.sol   v2: any number of tables in one contract (what the live site plays)
  contracts/PokerEval.sol          best-five-of-seven evaluator shared by the lobby
  contracts/CipherRiverTable.sol   v1: the original single table (deployed 0xf0b0…98c1)
  test/CipherRiverLobby.ts         11 tests: multi-table, ACL denial, raises, fold, all-in, forged proof, next hand
  test/CipherRiverTable.ts         7 tests for v1
  deploy/deploy-lobby.ts           deploys + verifies the lobby, publishes site/contract/lobby.json
  deploy/play-round.ts             scripted v1 hand on Sepolia (deployments/sepolia-round.json)
site/index.html             the table UI (practice mode + rendering)
site/chain.js               Sepolia mode: wallet, Zama relayer SDK, RiverBot, showdown proof, Verify panel
site/contract/lobby.json    lobby address the site plays against
web/                        React 18 + Vite + TypeScript (earlier demo client)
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

## Playing on Sepolia

**Live:** https://cipherriver.sithunyein.com/ (mirrors: https://cipherriver.vercel.app/ and https://thesithunyein.github.io/cipherriver/). `site/` is static: no build step.

Press **Play on Sepolia**:

- **Play RiverBot**: opens your own table in the lobby (one cheap transaction), creates a throwaway RiverBot wallet in your browser, and funds its gas once (about 0.003–0.05 Sepolia ETH, depending on gas prices). RiverBot deals, checks or calls every bet, and submits the showdown proof, so the only wallet pop-ups you see are your own bets. It never decrypts its own cards. When you leave the table it sends its leftover ETH back to you.
- **Play a friend**: opens a table and copies an invite link (`?table=<id>`). Your friend joins with their own wallet; each of you can decrypt only your own two cards.

What happens on-chain in one hand:

| Step | Who | What is encrypted |
|---|---|---|
| `startHand` | either seat | 4 hole cards drawn as `euint8`; each pair ACL-granted to its seat only |
| your cards | you | one EIP-712 signature (no gas) → `userDecrypt` through the Zama relayer; the clear values exist only in your browser |
| `act` | seat to act | chips are plaintext; the bet that closes a street draws the next board card(s) and makes them publicly decryptable |
| `showdown` | anyone | `publicDecrypt` of all 9 handles returns the values plus a KMS proof; the contract runs `FHE.checkSignatures` before evaluating and paying |
| fold | – | the pot moves and the hole cards stay encrypted forever |

**Verify** (top bar) shows, for the last hand: each slot's handle and who could read it, the deal, street and showdown transactions on Etherscan, the proof check, an independent hand evaluation in your browser compared with the contract's winner, and a button that asks the Zama relayer to decrypt the 9 handles again and compares them with the values the contract accepted.

Practice mode (no wallet) keeps the original local engine; its **Chain** toggle shows what the chain would store.

### Tested end to end

Besides the Hardhat tests, the full web flow was driven in headless Chrome against a local FHEVM node (mock coprocessor): opening a RiverBot table, decrypting hole cards, raise / bet / call / check / fold, street reveals, KMS-proof showdowns, the Verify re-check, RiverBot running out of gas and being topped up, leaving the table (gas returned), and a two-wallet game where each player could decrypt only their own cards.

## Quickstart

Contracts:

```bash
cd contracts
npm install --legacy-peer-deps
npx hardhat test
```

Deploy the lobby to Sepolia (the live site needs this once):

```bash
cd contracts
cp .env.example .env      # SEPOLIA_RPC_URL, DEPLOYER_PRIVATE_KEY, ETHERSCAN_API_KEY (never commit .env)
npm run deploy:lobby
```

The script deploys `CipherRiverLobby`, writes `contracts/deployments/sepolia-lobby.json`, writes the address to `site/contract/lobby.json` and the ABI to `site/contract/CipherRiverLobby.abi.json`, and verifies the source on Etherscan when `ETHERSCAN_API_KEY` is set. Commit and push those files; Vercel redeploys and the site plays against the new lobby.

| Network | Contract | Address |
|---|---|---|
| Sepolia | CipherRiverLobby (v2, live site) | see `site/contract/lobby.json` |
| Sepolia | CipherRiverTable (v1) | [`0xf0b02494Dc517aD5df5c9cbdC88c870fFD7598c1`](https://sepolia.etherscan.io/address/0xf0b02494Dc517aD5df5c9cbdC88c870fFD7598c1#code) (verified) |

### Why a v2 lobby

The v1 table holds exactly two seats, and they were taken by the scripted hand below, so no one else could play it. The lobby keeps the same deal, ACL and proof logic but addresses tables by id, so every visitor opens a fresh table for the cost of one small transaction instead of a 26M-gas deploy. It also fixes a v1 bug: on a regular raise v1 set `committed[seat] = target` and then added the payment again, so after any raise and call the street never closed. The new `handles a raise and a call without double-counting the raiser` test covers it.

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
- Known demo constraints: two seats per table, fixed 5/10 blinds, demo rebuy below the big blind, no rake, no action timers (a stalled opponent can only be resolved with `voidHand`), no audited randomness beyond the coprocessor's.
- RiverBot's private key lives in your browser's local storage; it only ever holds the small amount of Sepolia ETH you give it for gas.
- This code is a competition demo and has not been audited.

## Disclaimer

This project is not audited, endorsed or operated by Zama. Use at your own risk.

## License

MIT — see `LICENSE`.
