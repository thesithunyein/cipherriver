<p align="center">
  <img src="docs/logo.png" alt="CipherRiver logo" width="120" />
</p>

<h1 align="center">CipherRiver</h1>

<p align="center">
  <b>Heads-up Texas Hold'em where your cards stay encrypted on-chain until showdown.</b><br/>
  Built on Zama FHEVM for the Zama Developer Program, Season 5: Confidential Gaming.
</p>

<p align="center">
  <a href="https://cipherriver.sithunyein.com"><img alt="Play" src="https://img.shields.io/badge/play-cipherriver.sithunyein.com-e31b2f?style=flat-square" /></a>
  <a href="https://drive.google.com/file/d/1ksSgI6vI1FiqMJK8pESs-lR7p0vLIuEj/view?usp=sharing"><img alt="Watch the demo" src="https://img.shields.io/badge/watch-demo%20video%20(2%3A54)-10b981?style=flat-square" /></a>
  <a href="docs/CipherRiver-pitch.pdf"><img alt="Pitch deck" src="https://img.shields.io/badge/pitch-deck%20(PDF)-182433?style=flat-square" /></a>
  <a href="https://x.com/thesithunyein/status/2131356840340672811"><img alt="Post on X" src="https://img.shields.io/badge/X-launch%20post-000000?style=flat-square&logo=x" /></a>
  <a href="https://github.com/thesithunyein/cipherriver/actions/workflows/test.yml"><img alt="Contract tests" src="https://img.shields.io/github/actions/workflow/status/thesithunyein/cipherriver/test.yml?branch=main&label=contract%20tests&style=flat-square" /></a>
  <a href="https://sepolia.etherscan.io/address/0xA2E4545B60176EcCA96f1334dc4Ad7EBF297dC69#code"><img alt="Verified on Sepolia" src="https://img.shields.io/badge/sepolia-verified-10b981?style=flat-square" /></a>
  <img alt="Zama FHEVM" src="https://img.shields.io/badge/Zama-FHEVM-ffd208?style=flat-square" />
  <img alt="Solidity 0.8.27" src="https://img.shields.io/badge/solidity-0.8.27-363636?style=flat-square" />
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" /></a>
</p>

> [!WARNING]
> This project is not audited, endorsed or operated by Zama. Use at your own risk.

<p align="center">
  <a href="https://cipherriver.sithunyein.com"><img src="docs/screenshot.jpg" alt="CipherRiver table: you against RiverBot, preflop, 5/10 blinds" width="900" /></a>
</p>

---

## For judges

| Requirement / criterion | Where to see it |
|---|---|
| **Smart contract + frontend on Sepolia** | [`CipherRiverLobby` (verified)](https://sepolia.etherscan.io/address/0xA2E4545B60176EcCA96f1334dc4Ad7EBF297dC69#code) · live app at [cipherriver.sithunyein.com](https://cipherriver.sithunyein.com) |
| **3-minute video pitch** (real person) | [Demo video, 2:54](https://drive.google.com/file/d/1ksSgI6vI1FiqMJK8pESs-lR7p0vLIuEj/view?usp=sharing) · [pitch deck](docs/CipherRiver-pitch.pdf) |
| **X thread / article** | [Launch post](https://x.com/thesithunyein/status/2131356840340672811) · [Article: "I built a poker game where even the bot can't see its own cards"](https://x.com/thesithunyein/status/2131363115585655031) |
| **Gameplay & UX** | A 5-hand "Beat RiverBot" match, a bot that bets blind because it cannot see its own cards, Quick Play (one wallet confirmation, no pop-ups per move), friend tables by invite link, result effects, and a 4-step tour. See [What CipherRiver is](#what-cipherriver-is). |
| **Confidentiality design** | Every card is an encrypted `euint8`; each seat can decrypt only its own two cards (ACL); the board opens street by street; folded hands are never decrypted. See [Architecture](#architecture) and [A hand, step by step](#a-hand-step-by-step). |
| **Could it exist on a transparent chain?** | No. With public state, anyone could read every hole card from storage, a bot could see your hand before you act, folded hands would be exposed, and bluffing would be meaningless. RiverBot bets blind only because it cannot decrypt its own cards. |
| **ERC-7984 confidential tokens** | Not used in this version: in Hold'em the cards are the secret, while bets and stacks are public at a real table, so chips are play-money balances held in the contract. Confidential ERC-7984 chips for buy-ins are the next item on the [Roadmap](#roadmap). |
| **Fairness** | `FHE.randEuint8` deal with an encrypted duplicate check, showdown paid only after `FHE.checkSignatures` verifies the KMS proof, forged values revert, and the in-app Verify panel re-decrypts all 9 cards. See [Fairness you can check](#fairness-you-can-check). |
| **Functionality end to end** | Two real hands on Sepolia with transaction links and decoded cards: table #4 (wallet flow) and table #11 (a full Quick Play match ending in a caught bluff). See [A real hand on Sepolia](#a-real-hand-on-sepolia). |
| **Code quality** | 18 contract tests in CI, including a forged-proof test, plus 3 Playwright tests that play the real site. See [Testing](#testing). |

## Contents

[For judges](#for-judges) · [Problem](#the-problem) · [What it is](#what-cipherriver-is) · [Who it is for](#who-it-is-for) · [Try it](#try-it-in-3-steps) · [Architecture](#architecture) · [A hand, step by step](#a-hand-step-by-step) · [Fairness](#fairness-you-can-check) · [Real hand on Sepolia](#a-real-hand-on-sepolia) · [Contracts](#contracts) · [Run it](#run-it-yourself) · [Testing](#testing) · [Project structure](#project-structure) · [Roadmap](#roadmap) · [Security](#security) · [License](#license)

## The problem

Poker is a game of hidden information, and public blockchains hide nothing. Every value in contract storage or calldata can be read by anyone, so on-chain card games end up with one of two bad designs:

- **The deck is public.** Bots read the cards before you act.
- **A server deals.** The game is only as honest as the operator, and the chain just records the results.

Commit-reveal schemes help with a single secret, but poker needs a shared deck, private hands for each player, cards revealed street by street, and a showdown nobody can fake. If the state of a poker game is public, the game is broken.

## What CipherRiver is

A two-seat Texas Hold'em table where the dealer is Zama's FHE coprocessor:

- **Encrypted deal.** Cards are drawn on-chain with `FHE.randEuint8` and stored as `euint8` ciphertexts. Duplicates are rejected while still encrypted.
- **Private hands.** Each seat's two hole cards are ACL-granted to that player only. The opponent, other observers and RiverBot cannot decrypt them.
- **Board revealed on time.** Flop, turn and river become publicly decryptable exactly when the betting round opens them.
- **Proven showdown.** All nine cards are decrypted with a KMS signature bundle, and the contract runs `FHE.checkSignatures` before it evaluates hands and moves chips. A forged card reverts.
- **Folds stay secret.** If a player folds, the pot moves and the hole cards are never revealed.

Chips, bets and blinds are public, as they are in a real card room. Only card information is confidential.

### How confidentiality shapes the game

- **RiverBot bluffs blind.** The bot opponent never decrypts its own cards, so every bet, raise or fold it makes is a decision without information. You cannot tell a bluff from a monster until the KMS reveal, and after each hand the table tells you whether you caught a bluff.
- **Folding keeps secrets forever.** When someone folds, their cards are never decrypted. "Was it a bluff?" has no answer, which is how live poker works and impossible on a transparent chain.
- **Beat RiverBot.** Each table runs a 5-hand match with a scoreboard (hands won, biggest pot, bluffs caught) and a Share on X button that links the verified showdown.
- **Quick Play.** Confirm once in your wallet and a session key in your browser plays your seat, so moves need no pop-ups. It decrypts only your own cards, and leaving the table returns the unused gas to your wallet.
- **Every result lands.** When a hand settles, a result shield drops onto the board in the table's own style: **+50** with confetti and a chip rake when you win, a red **BLUFF CAUGHT** shield when RiverBot's blind bet loses at showdown, and a short shake when you lose. Winning the match plays a fanfare. Sound effects and a lo-fi soundtrack are synthesized in the browser; both can be muted.

## Who it is for

- **Players** who want to play heads-up poker on-chain without trusting a dealer, against a friend or against RiverBot, a bot wallet that runs in the browser.
- **Developers** looking for a worked example of FHEVM patterns: encrypted randomness, per-user ACL grants, user decryption through the relayer, staged public decryption, and verifying KMS proofs on-chain.
- **Reviewers** who want to check a hand themselves: every hand comes with its handles, transactions and proof in the **Verify** panel.

## Try it in 3 steps

1. Open **https://cipherriver.sithunyein.com** and press **Play on Sepolia → Play RiverBot** with **Quick Play** on. You need a wallet with a little Sepolia ETH, and you confirm one transaction.
2. Your two cards arrive encrypted and are decrypted only in your browser. RiverBot's stay encrypted, even from RiverBot.
3. Play the 5-hand match. Every showdown pays out only after the contract checks the KMS proof. Press **Verify** to see every transaction and re-decrypt the cards yourself.

Each move is a Sepolia transaction, so it takes about 10–20 seconds to confirm; the status bar shows the elapsed time and links each transaction.

No wallet? The same table runs in **Practice** mode with a local deck. To play a friend, choose **Play a Friend** and send them the invite link.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["Table UI<br/>site/index.html"]
    CH["Sepolia mode<br/>site/chain.js"]
    BOT["RiverBot<br/>plays blind"]
    QP["Quick Play key<br/>(optional)"]
  end
  W["Player wallet<br/>(MetaMask)"]
  subgraph Sepolia
    L["CipherRiverLobby<br/>tables, betting, settlement"]
    ACL["FHEVM ACL"]
  end
  CP["Zama coprocessor<br/>FHE ops, randomness"]
  R["Zama relayer + KMS<br/>user and public decryption"]

  UI <--> CH
  CH -->|"bets, deal"| W --> L
  BOT -->|"deal, blind bets, showdown"| L
  QP -->|"your moves, no pop-ups"| L
  L -->|"randEuint8, isIn, select"| CP
  L -->|"allow / makePubliclyDecryptable"| ACL
  CH -->|"userDecrypt (signed)"| R
  CH -->|"publicDecrypt"| R
  R -->|"clear values + KMS proof"| CH
  CH -->|"showdown(values, proof)"| L
```

The contract never sees plaintext cards until the showdown proof is checked. The browser holds the only clear copy of your hole cards.

## A hand, step by step

```mermaid
sequenceDiagram
  autonumber
  actor P as Player
  participant B as Browser (chain.js)
  participant L as CipherRiverLobby
  participant C as Zama coprocessor
  participant R as Relayer / KMS
  actor O as RiverBot or friend

  P->>L: openTable()
  O->>L: joinTable(id)
  O->>L: startHand(id)
  L->>C: FHE.randEuint8 x6 per card, encrypted duplicate check
  L-->>L: FHE.allow(hole cards, owner seat only)
  P->>B: sign EIP-712 decrypt request (no gas)
  B->>R: userDecrypt(my two handles)
  R-->>B: my cards, re-encrypted for this browser
  loop preflop, flop, turn, river
    P->>L: act(fold / check / call / raise)
    O->>L: act(...)
    L->>C: draw next street card
    L-->>L: makePubliclyDecryptable(board card)
    B->>R: publicDecrypt(board handle)
  end
  L-->>L: open showdown, all 9 cards decryptable
  B->>R: publicDecrypt(9 handles)
  R-->>B: 9 values + KMS proof
  B->>L: showdown(values, proof)
  L-->>L: FHE.checkSignatures, evaluate best 5 of 7, pay pot
```

| Step | Who can read the cards |
|---|---|
| Deal | each seat, only its own two (ACL) |
| Your cards | you, in your browser |
| Flop, turn, river | everyone, from the moment the street opens |
| Showdown | everyone, and only with a valid KMS proof |
| Fold | nobody, ever |

## Fairness you can check

The **Verify** panel shows, for the last hand:

- each card slot's ciphertext handle and who could decrypt it,
- the deal, street and showdown transactions on Etherscan,
- the on-chain proof check, plus an independent hand evaluation in your browser compared with the contract's winner,
- a button that asks the Zama relayer to decrypt the 9 handles again and compares them with what the contract accepted.

Duplicate cards are rejected under encryption, forged showdown values revert, and a hand that cannot settle can be refunded with `voidHand`.

## A real hand on Sepolia

Table #4 in the live lobby, played from the website on 10 December 2026: the player against RiverBot, checked down to showdown.

| Step | Transaction |
|---|---|
| Open table | [`0x791a4190…cefd3`](https://sepolia.etherscan.io/tx/0x791a41904360462cf39c0300f9890274a7497a165d0fca606cec30809c5cefd3) |
| RiverBot joins | [`0x6fb4b90b…49c7`](https://sepolia.etherscan.io/tx/0x6fb4b90b8b05d719c8acc981af58fbf2b716e94e2fe897d9ed7251b5a24149c7) |
| Encrypted deal (`startHand`) | [`0x4a17f729…bd0d`](https://sepolia.etherscan.io/tx/0x4a17f729a379fa6a9e2e830f458012a040bad832657f89259ea6488fa1ffbd0d) |
| 8 betting actions (flop, turn and river opened on-chain) | [table history](https://sepolia.etherscan.io/address/0xA2E4545B60176EcCA96f1334dc4Ad7EBF297dC69) |
| Showdown with KMS proof | [`0x6843ac41…2d46`](https://sepolia.etherscan.io/tx/0x6843ac419b4b1b3eea43b82f61c85cfcfb2d19cab8010ebbc94661d39c7b2d46#eventlog) |

The showdown transaction emits Zama's `PublicDecryptionVerified` event, then `ShowdownRevealed` with values `[10, 48, 16, 23, 1, 22, 8, 14, 13]`. Decoded (`rank = id % 13`, `suit = id / 13` in ♠ ♥ ♦ ♣ order):

| Seat | Cards | Best hand |
|---|---|---|
| Player (seat 0) | Q♠ J♣ | Two pair, jacks and threes |
| RiverBot (seat 1) | 5♥ Q♥ | Flush, queen high |
| Board | 3♠ J♥ 10♠ 3♥ 2♥ | |

The contract paid the 20-chip pot to seat 1, matching the flush. Until that transaction, the player's cards had only ever been decrypted in the player's browser, and RiverBot's had never been decrypted at all.

### A full Quick Play match: table #11

Table #11 was a complete 5-hand "Beat RiverBot" match played with **Quick Play** (one wallet confirmation, no pop-ups per move) on 10 December 2026. The result screen read **You Beat RiverBot**: 2 of 5 hands won, biggest pot 90, 1 bluff caught.

The last hand's showdown, [`0x693ce9dc…dd9e`](https://sepolia.etherscan.io/tx/0x693ce9dc9cd2dbbb9f02cd24f76485087cd61e4600a000f1b44a35568d86dd9e#eventlog), was sent by the Quick Play key and used 1,609,899 gas. Its `ShowdownRevealed` values `[46, 29, 48, 17, 0, 20, 51, 37, 43]` decode to:

| Seat | Cards | Best hand |
|---|---|---|
| Player (seat 0) | 9♣ 5♦ | Pair of nines |
| RiverBot (seat 1) | J♣ 6♥ | Pair of sixes |
| Board | 2♠ 9♥ A♣ K♦ 6♣ | |

RiverBot had bet blind and lost, so the table showed **Bluff caught**, and the contract paid the 90-chip pot to seat 0 after `PublicDecryptionVerified`.

## Contracts

| Contract | Network | Address |
|---|---|---|
| `CipherRiverLobby` (live, any number of tables) | Sepolia | [`0xA2E4545B60176EcCA96f1334dc4Ad7EBF297dC69`](https://sepolia.etherscan.io/address/0xA2E4545B60176EcCA96f1334dc4Ad7EBF297dC69#code) (verified) |
| `CipherRiverTable` (v1, single table) | Sepolia | [`0xf0b02494Dc517aD5df5c9cbdC88c870fFD7598c1`](https://sepolia.etherscan.io/address/0xf0b02494Dc517aD5df5c9cbdC88c870fFD7598c1#code) (verified) |

The lobby replaces v1, whose two seats were taken by the scripted test hand. It also fixes a v1 bug where a raise was counted twice and the betting round never closed.

**Gas** (measured on Sepolia, table #4 above): the encrypted deal used 4,821,669 gas and the showdown with the KMS proof check 1,615,936 gas. Opening a table is a small transaction.

## Run it yourself

Requirements: Node.js 20 or 22, npm.

```bash
cd contracts
npm install --legacy-peer-deps
npx hardhat test
```

The 18 tests run against the FHEVM mock and cover the encrypted deal, ACL denial of the opponent's cards, raises, folds, all-ins, street-by-street reveals, a forged showdown proof, the next hand, and hand scoring.

Deploy your own lobby (copy `contracts/.env.example` to `.env` and fill it in first):

```bash
npm run deploy:lobby    # deploys, verifies on Etherscan, writes site/contract/lobby.json
```

The site in `site/` is static. Serve the folder with any web server, or push it to any static host.

## Testing

Two layers, both runnable from a fresh clone:

| Layer | Where | What it proves |
|---|---|---|
| Contract tests (18) | `contracts/test/` · runs in CI on every push | Encrypted deal without duplicates, ACL denies the opponent's cards, betting rules, folds, all-ins, staged reveals, a forged KMS proof reverts, hand scoring |
| Browser end-to-end (3) | `e2e/` | The real `site/` in Chromium against a local FHEVM node: wallet and Quick Play, decryption of your own cards only, RiverBot bluffing blind, a full 5-hand match with rematch, two wallets at one table, the Verify re-decryption, top-up and leaving the table |

The browser tests swap MetaMask and the Zama relayer for local stand-ins (`contracts/e2e/bridge.ts`), and the stand-in checks the contract's ACL before it decrypts anything, so a page asking for the opponent's cards fails just as on Sepolia. Steps are in [`e2e/README.md`](e2e/README.md). A sample run:

```text
hand 1: You win 80 | One Pair beats One Pair · KMS proof verified
verify: relayer returned the same 9 cards
hand 3: RiverBot wins 10 | Won by fold · cards stay encrypted forever
host sees ['11d', '3h'] + sealed; friend sees ['11s', '7s'] + sealed
Bluff caught! RiverBot bet blind with 2♠ 3♣ · Three of a Kind beats One Pair · KMS proof verified
match: You Beat RiverBot | You finished +70 chips over 5 hands | Hands won 4 / 5
PASS test_riverbot · PASS test_friend · PASS test_match
```

## Project structure

```
cipherriver/
├── contracts/
│   ├── contracts/
│   │   ├── CipherRiverLobby.sol      game contract: tables, encrypted deal, betting, KMS-verified showdown
│   │   ├── PokerEval.sol             best-five-of-seven hand evaluator
│   │   └── CipherRiverTable.sol      v1 single-table contract (kept for its deployment)
│   ├── test/
│   │   ├── CipherRiverLobby.ts       11 tests for the lobby
│   │   └── CipherRiverTable.ts       7 tests for v1
│   ├── deploy/
│   │   ├── deploy-lobby.ts           deploy + verify the lobby, publish site/contract/lobby.json
│   │   ├── deploy.ts                 v1 deploy script
│   │   └── play-round.ts             scripted v1 hand on Sepolia
│   ├── e2e/bridge.ts                 local stand-in for wallet + relayer used by the browser tests
│   ├── deployments/                  deployment records (addresses, tx hashes, the v1 reference hand)
│   ├── hardhat.config.ts
│   └── .env.example
├── site/                             the live web app (static)
│   ├── index.html                    table UI, practice mode, sound and lo-fi soundtrack (Web Audio, no files)
│   ├── chain.js                      Sepolia mode: wallet, Quick Play, Zama relayer SDK, RiverBot, match, Verify
│   ├── og.png                        link preview image
│   └── contract/                     lobby address, ABIs, v1 reference hand
├── e2e/                              browser end-to-end tests (Playwright): RiverBot, friend, 5-hand match
├── web/                              earlier React + Vite prototype of the table
├── docs/
│   ├── logo.png
│   ├── screenshot.jpg
│   ├── CipherRiver-pitch.pdf         10-slide pitch deck
│   └── ui-ux-brief.md                design direction for the table
├── .github/workflows/
│   ├── test.yml                      runs the contract tests on every push
│   └── pages.yml                     publishes site/ to GitHub Pages
├── SECURITY.md
├── CODE_OF_CONDUCT.md
└── LICENSE
```

## Roadmap

- **Action timers** so a player who walks away loses the hand instead of stalling it.
- **Encrypted bet sizing** as an optional mode, where bet amounts are also hidden until the round closes.
- **More seats**: 3 to 6 players per table, which needs a larger encrypted deck pool per transaction.
- **Confidential chips** using an ERC-7984 confidential token for buy-ins.
- **Audit and mainnet** once the Zama protocol supports it for this kind of game.

## Security

**This project is not audited, endorsed or operated by Zama. Use at your own risk.** This is a competition demo on a testnet. Known limits: two seats per table, fixed 5/10 blinds, a demo rebuy, and no action timers. RiverBot's key and the optional Quick Play key live in your browser's local storage and only ever hold the Sepolia gas you send them; both return the rest when you leave the table.

Public Sepolia RPC endpoints balance requests across nodes that can be a block apart. The client tracks its own nonces, re-checks balances before declaring a key out of gas, re-reads the table before RiverBot acts, and retries a gas estimate for a few seconds when a revert can only come from a lagging node (for example "not seated" right after a seat was taken).

See [SECURITY.md](SECURITY.md) for the trust assumptions and how to report a vulnerability, and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for community guidelines.

## License

[MIT](LICENSE)
