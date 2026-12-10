# CipherRiver

**Heads-up Texas Hold'em where your cards stay encrypted on-chain until showdown.**
Built on Zama FHEVM · Sepolia · not audited.

**Play:** https://cipherriver.sithunyein.com

---

## Try it in 3 steps

1. Open the site and press **Play on Sepolia → Play RiverBot** (you need a wallet with a little Sepolia ETH).
2. Sign once to decrypt your two cards. Nobody else can read them, not even RiverBot.
3. Play the hand. At showdown the pot pays out only after the contract checks Zama's KMS proof. Press **Verify** to see every transaction and re-decrypt the cards yourself.

No wallet? The same table runs in **Practice** mode with a local deck.

## Why it needs FHE

On a normal blockchain every value is public, so on-chain poker either leaks the deck or trusts a dealer server. CipherRiver removes the dealer: cards are dealt, held and compared as ciphertexts. If the state were public the game would break; with FHE it works.

## How a hand works

| Step | What happens | Who can read the cards |
|---|---|---|
| Deal | 4 hole cards drawn with `FHE.randEuint8` as `euint8` ciphertexts | each seat, only its own two (ACL) |
| Your cards | one gas-free signature, then `userDecrypt` through the Zama relayer | you, in your browser |
| Flop, turn, river | the bet that closes a street draws the next card and makes it public | everyone |
| Showdown | all 9 cards publicly decrypted with a KMS proof; `FHE.checkSignatures` verifies it before any chips move | everyone |
| Fold | pot moves, hole cards are never revealed | nobody |

Chips and bets are public table state, like a real card room. Only the cards are confidential.

## Fairness you can check

The **Verify** panel shows, for the last hand:

- each card slot's ciphertext handle and who could decrypt it,
- the deal, street and showdown transactions on Etherscan,
- the on-chain proof check, plus an independent hand evaluation in your browser,
- a button that asks the Zama relayer to decrypt the 9 handles again and compares them with what the contract accepted.

Duplicate cards are rejected under encryption, forged showdown values revert, and a stuck hand can be refunded with `voidHand`.

## Contracts (Sepolia)

| Contract | Address |
|---|---|
| `CipherRiverLobby` (live, any number of tables) | [`0xA2E4545B60176EcCA96f1334dc4Ad7EBF297dC69`](https://sepolia.etherscan.io/address/0xA2E4545B60176EcCA96f1334dc4Ad7EBF297dC69#code) · verified |
| `CipherRiverTable` (v1, single table) | [`0xf0b02494Dc517aD5df5c9cbdC88c870fFD7598c1`](https://sepolia.etherscan.io/address/0xf0b02494Dc517aD5df5c9cbdC88c870fFD7598c1#code) · verified |

The lobby replaces v1, whose two seats were taken by the scripted test hand. It also fixes a v1 bug where a raise was counted twice and the street never closed.

## Run it yourself

```bash
cd contracts
npm install --legacy-peer-deps
npx hardhat test              # 18 tests: deal, ACL denial, raises, fold, all-in, forged proof, showdown
```

Deploy your own lobby (fill `contracts/.env` from `.env.example` first):

```bash
npm run deploy:lobby          # deploys, verifies on Etherscan, writes site/contract/lobby.json
```

The site in `site/` is static: serve the folder or push it to any static host.

## Project layout

```
contracts/contracts/CipherRiverLobby.sol   game contract: encrypted deal, betting, KMS-verified showdown
contracts/contracts/PokerEval.sol          best-five-of-seven evaluator
contracts/test/                            Hardhat tests (FHEVM mock)
site/index.html                            table UI and practice mode
site/chain.js                              Sepolia mode: wallet, Zama relayer SDK, RiverBot, Verify
```

## Limits

Two seats per table, fixed 5/10 blinds, demo rebuy, no action timers. RiverBot is a throwaway wallet stored in your browser that only ever holds the gas you send it, and it returns the rest when you leave. This is a competition demo: not audited, not endorsed or operated by Zama.

## License

MIT
