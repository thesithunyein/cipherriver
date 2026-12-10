# Browser end-to-end tests

These tests play CipherRiver in a real Chromium browser against a local Hardhat node with the FHEVM mock. They use the same `site/index.html` and `site/chain.js` that run on Sepolia, with two test doubles injected into the page:

- a wallet shim that forwards to the local node instead of MetaMask, and
- an FHE shim whose calls go to `contracts/e2e/bridge.ts`, which decrypts with the FHEVM mock **only after checking the on-chain ACL** (so decrypting someone else's card fails, as it does on Sepolia).

| Test | What it covers |
|---|---|
| `test_riverbot.py` | Quick Play table against RiverBot: raise, bet, check-down to a KMS-verified showdown, Verify re-decryption, a fold that keeps RiverBot's cards sealed, RiverBot / Quick Play top-up, leaving the table and getting the gas back |
| `test_friend.py` | Two wallets at one table via an invite link: each player decrypts only their own cards, both see the same showdown and chip counts |
| `test_match.py` | A full 5-hand "Beat RiverBot" match against the blind-betting bot (seeded), the scoreboard and Share on X link, a rematch, and a hand with Quick Play switched off |

## Run

```bash
# terminal 1
cd contracts && npx hardhat node

# terminal 2: deploys the lobby, serves site/ and the FHE bridge on :8099
cd contracts && npx hardhat run e2e/bridge.ts --network localhost

# terminal 3
pip install playwright && playwright install chromium
cd e2e
python test_riverbot.py
python test_friend.py
python test_match.py
```

Set `E2E_OFFLINE=1` to load ethers from `contracts/node_modules` instead of the CDN, and `CHROME=/path/to/chrome` to use an installed browser.

The local mock uses more gas per FHE operation than Sepolia, so RiverBot and Quick Play run out of gas sooner here; the tests press the in-game **Top up** button when that happens.
