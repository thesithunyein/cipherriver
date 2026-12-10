"""Shared helpers for the CipherRiver browser end-to-end tests.

The tests drive the real site in Chromium against a local Hardhat node running
the FHEVM mock. contracts/e2e/bridge.ts deploys CipherRiverLobby, serves site/,
and answers the page's FHE calls (user and public decryption) with the mock,
checking the on-chain ACL before it decrypts anything for a user.
The page gets a wallet shim that forwards to the local node instead of MetaMask.
"""

import json
import os
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright  # noqa: F401  (re-exported for the tests)

ROOT = Path(__file__).resolve().parent.parent
BRIDGE = os.environ.get("E2E_BRIDGE", "http://127.0.0.1:8099")
RPC = os.environ.get("E2E_RPC", "http://127.0.0.1:8545")
# Second unlocked Hardhat account, used as the friend in the two-wallet test.
FRIEND = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"

CFG = json.load(urllib.request.urlopen(f"{BRIDGE}/__config"))

INIT = """
(() => {
  const RPC = '%(rpc)s'; let id = 1;
  const rpc = async (method, params) => {
    const r = await fetch(RPC, {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({jsonrpc:'2.0', id:id++, method, params: params||[]})}).then(r => r.json());
    if (r.error) { const e = new Error(r.error.message); e.code = r.error.code; e.data = r.error.data; throw e; }
    return r.result;
  };
  const call = async (method, args) => {
    const r = await fetch('/__fhe', {method:'POST', body: JSON.stringify({method, args})}).then(r => r.json());
    if (r.error) throw new Error(r.error);
    return r.ok;
  };
  window.__CR_TEST__ = {
    chainId: 31337, rpcUrl: RPC, pollMs: 700,
    botStyle: window.__BOT_STYLE__ || 'passive', botRng: window.__BOT_RNG__,
    lobby: { address: '%(address)s', deployBlock: %(deployBlock)d },
    ethereum: {
      request: async ({method, params}) => {
        if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [window.__ACCOUNT__ || '%(account)s'];
        if (method === 'eth_chainId') return '0x7a69';
        return rpc(method, params);
      },
      on() {},
    },
    fhe: {
      generateKeypair: () => call('generateKeypair', []),
      createEIP712: (...a) => call('createEIP712', a),
      userDecrypt: (...a) => call('userDecrypt', a),
      publicDecrypt: (...a) => call('publicDecrypt', a),
    },
  };
})();
""" % {**CFG, "rpc": RPC}

# Deterministic "blind" RiverBot for the match test.
SEEDED_BOT = """
window.__BOT_STYLE__ = 'blind';
(() => { let x = 1234567; window.__BOT_RNG__ = () => { x = (x * 1103515245 + 12345) %% 2147483648; return x / 2147483648; }; })();
""".replace("%%", "%")


def new_page(browser, account=None, extra_init="", width=1300, height=850):
    ctx = browser.new_context(viewport={"width": width, "height": height})
    pg = ctx.new_page()
    pg.errors = []
    pg.on("pageerror", lambda e: pg.errors.append(str(e)))
    if os.environ.get("E2E_OFFLINE"):
        # No internet: serve ethers from contracts/node_modules.
        ethers_js = ROOT / "contracts" / "node_modules" / "ethers" / "dist" / "ethers.min.js"
        pg.route(
            "https://cdn.jsdelivr.net/npm/ethers@6.17.0/dist/ethers.min.js",
            lambda r: r.fulfill(path=str(ethers_js), content_type="application/javascript", headers={"access-control-allow-origin": "*"}),
        )
        # Any other CDN (Tailwind, fonts) gets an empty reply so the page never waits on the network.
        pg.route(
            "https://**",
            lambda r: r.fulfill(body="", content_type="application/javascript") if "jsdelivr.net/npm/ethers" not in r.request.url else r.fallback(),
        )
    if account:
        pg.add_init_script(f"window.__ACCOUNT__ = '{account}';")
    pg.add_init_script("localStorage.setItem('cr.tour', '1');" + extra_init)
    pg.add_init_script(INIT)
    return pg


def launch(p):
    exe = os.environ.get("CHROME")
    return p.chromium.launch(executable_path=exe, args=["--no-sandbox"]) if exe else p.chromium.launch()


def st(pg):
    """A compact view of the table state the page is rendering."""
    return pg.evaluate(
        """() => { const s = window.CR && window.CR.state; if (!s) return null;
      const c = (x) => x.sealed ? 'SEALED' : x.r + x.s;
      return { mode: window.CR.mode, hand: s.handNum, turn: s.turn, pending: !!s.pendingTx, street: s.street, pot: s.pot,
        hero: (s.heroCards||[]).map(c), board: (s.board||[]).map(c), bot: (s.botCards||[]).map(c),
        heroStack: s.heroStack, botStack: s.botStack, heroBet: s.heroBet, botBet: s.botBet,
        winner: s.winner, reason: s.winReason, banner: s.banner && s.banner.title, bsub: s.banner && s.banner.subtitle,
        matchOver: !!s.matchOver, matchLabel: s.matchLabel || null }; }"""
    )


def topup_if_needed(pg, s):
    if s and s["banner"] in ("RiverBot is out of gas", "Quick Play is out of gas"):
        pg.click("#btn-next-hand")
        time.sleep(2)
        return True
    return False


def wait_for(pg, pred, timeout, label):
    t0 = time.time()
    while time.time() - t0 < timeout:
        s = st(pg)
        topup_if_needed(pg, s)
        if s and pred(s):
            return s
        time.sleep(0.4)
    raise AssertionError(f"timed out waiting for {label}: {st(pg)}")


def play_hand(pg, decide, timeout=240):
    """Plays the current hand to the end. `decide(state)` returns a key to press ('c', 'f') or a callable."""
    t0 = time.time()
    while time.time() - t0 < timeout:
        s = st(pg)
        topup_if_needed(pg, s)
        if s["winner"] is not None:
            return s
        if s["turn"] == "hero" and not s["pending"]:
            move = decide(s)
            if callable(move):
                move()
            else:
                pg.keyboard.press(move)
            time.sleep(1)
        time.sleep(0.4)
    raise AssertionError(f"hand did not finish: {st(pg)}")


def open_riverbot_table(pg):
    pg.goto(f"{BRIDGE}/index.html")
    pg.wait_for_function("window.CR && window.CRChain", timeout=15000)
    pg.click("#btn-onchain")
    pg.wait_for_selector("[data-act=bot]")
    pg.click("[data-act=bot]")
    return wait_for(pg, lambda s: s["mode"] == "chain" and s["hand"] == 1 and len(s["hero"]) == 2 and "SEALED" not in s["hero"], 120, "first hand dealt and decrypted")
