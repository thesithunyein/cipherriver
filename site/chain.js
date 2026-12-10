// CipherRiver: Sepolia mode.
//
// Plays real hands against the CipherRiverLobby contract on Sepolia:
//   - your hole cards are euint8 ciphertexts that only your wallet can decrypt
//     (one EIP-712 signature lets the Zama KMS re-encrypt them for you),
//   - board cards are decrypted publicly as each street opens,
//   - the showdown submits all 9 values with the KMS decryption proof, which the
//     contract checks with FHE.checkSignatures before it moves any chips,
//   - "Verify" shows every transaction, handle and proof for the hand.
//
// RiverBot is a throwaway wallet created in this browser. You fund it once for
// gas; it deals, checks/calls every bet and submits showdown proofs, and it never
// decrypts its own cards. Play a friend instead by sharing the invite link.

import { ethers } from "https://cdn.jsdelivr.net/npm/ethers@6.17.0/dist/ethers.min.js";

const CR = window.CR;
const TEST = window.__CR_TEST__ || null;

const SDK_VERSION = "0.4.1";
const SDK_BASE = `https://cdn.jsdelivr.net/npm/@zama-fhe/relayer-sdk@${SDK_VERSION}/bundle/`;
const CHAIN_ID = TEST?.chainId ?? 11155111;
const READ_RPC = TEST?.rpcUrl ?? "https://ethereum-sepolia-rpc.publicnode.com";
const EXPLORER = "https://sepolia.etherscan.io";
const SOURCE_URL = "https://github.com/thesithunyein/cipherriver/blob/main/contracts/contracts/CipherRiverLobby.sol";
const FAUCET_URL = "https://cloud.google.com/application/web3/faucet/ethereum/sepolia";
const POLL_MS = TEST?.pollMs ?? 4000;
const MAX_GAS = 16_000_000n; // under the 2^24 per-transaction cap

const ABI = [
  "error InvalidKMSSignatures()",
  "event Acted(uint256 indexed tableId, uint8 seat, uint8 action, uint64 amount)",
  "event HandStarted(uint256 indexed tableId, uint256 handNo, uint8 button)",
  "event HandVoided(uint256 indexed tableId, uint64 refund)",
  "event SeatJoined(uint256 indexed tableId, uint8 seat, address player)",
  "event Settled(uint256 indexed tableId, uint8 winner, uint64 pot)",
  "event ShowdownReady(uint256 indexed tableId)",
  "event ShowdownRevealed(uint256 indexed tableId, uint256[9] values, uint8 winner, uint64 pot)",
  "event Street(uint256 indexed tableId, uint8 phase)",
  "event TableOpened(uint256 indexed tableId, address indexed host)",
  "function act(uint256 tableId, uint8 action, uint64 amount)",
  "function joinTable(uint256 tableId)",
  "function openTable() returns (uint256 tableId)",
  "function scores(uint8[9] ids) pure returns (uint32[2])",
  "function showdown(uint256 tableId, uint256[9] values, bytes decryptionProof)",
  "function startHand(uint256 tableId)",
  "function tableCount() view returns (uint256)",
  "function tableState(uint256 tableId) view returns ((address[2] seats, uint64[2] stacks, uint64[2] committed, uint64[2] contributed, bool[2] folded, uint8 button, uint8 turn, uint8 publicBoardCount, bool revealed, uint8 phase, uint64 currentBet, uint64 minRaise, uint256 handNo, bytes32[9] handles, uint8[9] cards) v)",
  "function voidHand(uint256 tableId)",
];
const IFACE = new ethers.Interface(ABI);

const PHASE = { Waiting: 0, Preflop: 1, Flop: 2, Turn: 3, River: 4, Showdown: 5, Settled: 6 };
const PHASE_NAME = ["Waiting", "Preflop", "Flop", "Turn", "River", "Showdown", "Settled"];
const SUITS = ["s", "h", "d", "c"];
const ZERO = ethers.ZeroHash;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (h, a = 6, b = 4) => (h ? `${h.slice(0, a)}…${h.slice(-b)}` : "");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const toCard = (id, handle) => ({ r: (id % 13) + 2, s: SUITS[Math.floor(id / 13)], id, handle });
const sealed = (handle, note) => ({ sealed: true, handle, note });
const txLink = (hash, label) => `<a href="${EXPLORER}/tx/${hash}" target="_blank" rel="noopener" class="text-emerald-300 hover:underline font-mono">${esc(label || short(hash, 10, 6))}</a>`;
const addrLink = (a, label) => `<a href="${EXPLORER}/address/${a}" target="_blank" rel="noopener" class="text-emerald-300 hover:underline font-mono">${esc(label || short(a))}</a>`;

function store(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch (_) {
    return null;
  }
}

// ------------------------------------------------------------------ session

const S = {
  lobby: null, // { address, deployBlock }
  provider: null, // read provider (public RPC)
  read: null,
  eth: null,
  signer: null,
  me: null,
  write: null,
  tableId: null,
  fromBlock: 0,
  seat: -1,
  bot: null,
  view: null,
  events: [],
  seenLogs: new Set(),
  lastLogBlock: null,
  clear: new Map(), // handle -> card id
  handHandles: new Map(), // handNo -> handles at showdown/settle
  handStart: new Map(), // handNo -> stacks at hand start
  counted: new Set(),
  stats: { won: 0, streak: 0 },
  pending: null,
  busy: { hole: false, board: false, bot: false, showdown: false, deal: false },
  authDeclined: false,
  showdownNote: "",
  showdownError: null,
  botBroke: false,
  pollTimer: null,
  fhePromise: null,
  lastBoard: 0,
  lastHand: 0,
};

// ---------------------------------------------------------------- UI shell

function logoSrc() {
  return document.querySelector("header img")?.src || "";
}

const RANK_TXT = { 11: "J", 12: "Q", 13: "K", 14: "A" };
const SUIT_TXT = { s: "♠", h: "♥", d: "♦", c: "♣" };
const SUIT_CLS = { h: "text-[#e31b2f]", d: "text-[#ea580c]", s: "text-[#111827]", c: "text-[#111827]" };

// Mini card face in the same style as the table's white cards.
function miniCard(id, size = "md") {
  const dims = size === "sm" ? "w-6 h-8 text-[10px]" : "w-7 h-9 text-[11px]";
  if (id == null) {
    return `<span class="card-cipher ${dims} rounded-md inline-flex items-center justify-center shrink-0"><svg class="w-3 h-3 text-emerald-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/></svg></span>`;
  }
  const c = toCard(id);
  return `<span class="${dims} rounded-md bg-white shadow-md inline-flex flex-col items-center justify-center leading-none font-black shrink-0 ${SUIT_CLS[c.s]}"><span>${RANK_TXT[c.r] || c.r}</span><span class="mt-0.5">${SUIT_TXT[c.s]}</span></span>`;
}

const sectionTitle = (t) => `<h3 class="text-[10px] font-bold uppercase tracking-wider text-white/50">${t}</h3>`;
const statTile = (label, value, cls = "text-white", icon = "") =>
  `<div class="py-2 px-2 rounded-xl bg-black/30 border border-white/10 text-center min-w-0"><div class="flex items-center justify-center gap-1 text-[10px] text-white/50 uppercase tracking-wider">${icon ? `<span class="w-3 h-3 text-white/45">${icon}</span>` : ""}${label}</div><div class="text-sm font-extrabold mt-0.5 tabular-nums truncate ${cls}">${value}</div></div>`;
const rankRow = (n, title, right, numCls = "text-rose-400", icon = "") =>
  `<div class="flex items-center justify-between gap-3 px-3 py-1.5 rounded-lg bg-white/[0.04]"><div class="flex items-center gap-2 min-w-0">${icon ? `<span class="w-6 h-6 shrink-0 rounded-md bg-black/30 border border-white/10 flex items-center justify-center ${numCls}"><span class="w-3.5 h-3.5">${icon}</span></span>` : `<span class="w-4 shrink-0 text-[10px] font-bold ${numCls}">${n}</span>`}<span class="font-semibold text-white truncate">${title}</span></div><span class="text-[11px] font-mono text-white/70 shrink-0">${right}</span></div>`;

function mountUI() {
  document.body.insertAdjacentHTML(
    "beforeend",
    `
  <div id="chain-status" class="hidden fixed top-[68px] left-1/2 -translate-x-1/2 z-[60] max-w-[92vw] h-9 px-3.5 rounded-xl bg-[#111923]/95 border border-white/10 shadow-xl text-xs font-semibold text-white/90 flex items-center gap-2.5 backdrop-blur-md"></div>

  <div id="chain-modal" class="hidden fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4">
    <div id="chain-modal-card" class="w-full sm:max-w-md max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-[#131e2b] border border-white/15 shadow-2xl"></div>
  </div>

  <aside id="verify-drawer" class="hidden fixed inset-y-0 right-0 w-full sm:w-[400px] bg-[#111a25]/95 border-l border-white/10 shadow-2xl backdrop-blur-md z-50 flex flex-col">
    <div class="px-4 py-3.5 border-b border-white/10 flex items-center justify-between">
      <div class="flex items-center gap-2">
        <img data-logo alt="" class="w-5 h-5 object-contain" />
        <span class="text-xs font-bold uppercase tracking-wider text-white">Verify Hand</span>
      </div>
      <button data-close="verify-drawer" class="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 transition" aria-label="Close">
        <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
      </button>
    </div>
    <div id="verify-body" class="flex-1 overflow-y-auto p-3.5 space-y-4 text-xs text-slate-200"></div>
  </aside>`,
  );

  document.querySelectorAll("img[data-logo]").forEach((img) => (img.src = logoSrc()));
  document.querySelectorAll("[data-close]").forEach((b) =>
    b.addEventListener("click", () => document.getElementById(b.dataset.close).classList.add("hidden")),
  );
  document.getElementById("chain-modal").addEventListener("click", (e) => {
    if (e.target.id === "chain-modal") e.target.classList.add("hidden");
  });
  document.getElementById("chain-modal-card").addEventListener("click", onModalClick);
  document.getElementById("verify-body").addEventListener("click", onVerifyClick);
  document.getElementById("btn-onchain")?.addEventListener("click", () => openModal());
  document.getElementById("btn-verify")?.addEventListener("click", () => openVerify());
  document.getElementById("hero-cards")?.addEventListener("click", () => {
    if (CR.mode === "chain" && heroSealed()) {
      S.authDeclined = false;
      decryptHole(true);
    }
  });
}

let statusTimer = null;
function status(text, opts = {}) {
  const el = document.getElementById("chain-status");
  if (!el) return;
  clearTimeout(statusTimer);
  if (!text) {
    el.classList.add("hidden");
    return;
  }
  const spinner = opts.busy
    ? `<span class="w-3.5 h-3.5 rounded-full border-2 border-emerald-300/30 border-t-emerald-300 animate-spin shrink-0"></span>`
    : opts.error
      ? `<span class="w-2 h-2 rounded-full bg-rose-400 shrink-0"></span>`
      : `<span class="w-2 h-2 rounded-full bg-emerald-400 shrink-0"></span>`;
  el.classList.toggle("border-rose-400/40", Boolean(opts.error));
  el.classList.toggle("border-white/10", !opts.error);
  el.innerHTML = `${spinner}<span class="leading-snug">${esc(text)}</span>${opts.hash ? `<span class="shrink-0">${txLink(opts.hash, "tx ↗")}</span>` : ""}`;
  el.classList.remove("hidden");
  if (opts.ttl) statusTimer = setTimeout(() => el.classList.add("hidden"), opts.ttl);
}

function errText(e) {
  if (!e) return "Something went wrong";
  if (e.code === "ACTION_REJECTED" || e.code === 4001 || /user (rejected|denied)/i.test(e.message || "")) return "Cancelled in wallet";
  if (e.code === "INSUFFICIENT_FUNDS" || /insufficient funds|enough funds/i.test(e.message || "") || /enough funds/i.test(e.error?.message || "")) return "Not enough Sepolia ETH for gas";
  const reason = e.reason || e.revert?.args?.[0] || e.info?.error?.message || e.shortMessage || e.message || String(e);
  return String(reason).replace(/^execution reverted:?\s*/i, "").slice(0, 160);
}

// ----------------------------------------------------------------- plumbing

async function loadLobby() {
  if (S.lobby) return S.lobby;
  if (TEST?.lobby) return (S.lobby = TEST.lobby);
  const res = await fetch("contract/lobby.json", { cache: "no-store" });
  if (!res.ok) throw new Error("lobby.json missing");
  const j = await res.json();
  if (!j.address || Number(j.chainId) !== CHAIN_ID) throw new Error("lobby not deployed");
  return (S.lobby = { address: ethers.getAddress(j.address), deployBlock: Number(j.deployBlock || 0) });
}

function readSide() {
  if (!S.provider) {
    S.provider = new ethers.JsonRpcProvider(READ_RPC, CHAIN_ID, { staticNetwork: true });
    S.read = new ethers.Contract(S.lobby.address, ABI, S.provider);
  }
}

async function connect() {
  await loadLobby();
  readSide();
  const eth = TEST?.ethereum || window.ethereum;
  if (!eth) throw Object.assign(new Error("No wallet found"), { code: "NO_WALLET" });
  S.eth = eth;
  await eth.request({ method: "eth_requestAccounts" });
  const id = parseInt(await eth.request({ method: "eth_chainId" }), 16);
  if (id !== CHAIN_ID) {
    const hex = "0x" + CHAIN_ID.toString(16);
    try {
      await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
    } catch (e) {
      if (e?.code !== 4902) throw e;
      await eth.request({
        method: "wallet_addEthereumChain",
        params: [{ chainId: hex, chainName: "Sepolia", nativeCurrency: { name: "Sepolia ETH", symbol: "ETH", decimals: 18 }, rpcUrls: [READ_RPC], blockExplorerUrls: [EXPLORER] }],
      });
    }
  }
  const browser = new ethers.BrowserProvider(eth, CHAIN_ID);
  S.signer = await browser.getSigner();
  S.me = ethers.getAddress(await S.signer.getAddress());
  S.write = new ethers.Contract(S.lobby.address, ABI, S.signer);
  if (eth.on && !S.listening) {
    S.listening = true;
    eth.on("accountsChanged", () => location.reload());
    eth.on("chainChanged", () => location.reload());
  }
  return S.me;
}

function botKey(tableId) {
  return `cr.bot.${S.lobby.address}.${tableId}`;
}

function loadBot(tableId) {
  const pk = store(botKey(tableId));
  S.bot = pk ? new ethers.Wallet(pk, S.provider) : null;
  S.botNonce = 0;
  if (S.bot) S.botWrite = new ethers.Contract(S.lobby.address, ABI, S.bot);
}

async function gasPrice() {
  const fd = await S.provider.getFeeData();
  return fd.maxFeePerGas ?? fd.gasPrice ?? 1_000_000_000n;
}

async function botFundAmount() {
  const price = await gasPrice();
  let v = price * 40_000_000n; // ~3 hands of dealing, calling and showdowns
  const lo = ethers.parseEther("0.003");
  const hi = ethers.parseEther("0.05");
  if (v < lo) v = lo;
  if (v > hi) v = hi;
  return v;
}

// Sends one contract call and waits for it. `who` = "me" (wallet popup) or "bot".
async function send(label, who, method, args) {
  const c = who === "bot" ? S.botWrite : S.write;
  const isMe = who !== "bot";
  if (isMe) S.pending = label;
  paint();
  status(isMe ? `${label}: confirm in your wallet…` : `RiverBot: ${label}…`, { busy: true });
  try {
    let gas = await c[method].estimateGas(...args);
    gas = (gas * 13n) / 10n + 60_000n;
    if (gas > MAX_GAS) gas = MAX_GAS;
    const overrides = { gasLimit: gas };
    // Public RPC nodes can lag a block behind, so RiverBot tracks its own nonce.
    if (!isMe) {
      overrides.nonce = Math.max(S.botNonce || 0, await S.provider.getTransactionCount(S.bot.address, "pending"));
      const [bal, price] = await Promise.all([S.provider.getBalance(S.bot.address), gasPrice()]);
      if (bal < gas * price) {
        S.botBroke = true;
        throw Object.assign(new Error("RiverBot is out of gas"), { code: "INSUFFICIENT_FUNDS" });
      }
    }
    const tx = await c[method](...args, overrides);
    if (!isMe) S.botNonce = overrides.nonce + 1;
    status(`${isMe ? label : "RiverBot: " + label} · waiting for Sepolia…`, { busy: true, hash: tx.hash });
    const rc = await tx.wait();
    if (!rc || rc.status !== 1) throw new Error("transaction reverted");
    status(`${isMe ? label : "RiverBot: " + label} ✓`, { hash: tx.hash, ttl: 3500 });
    return rc;
  } catch (e) {
    console.warn(`tx failed: ${label}`, e?.error?.message || e?.info?.error?.message || e?.message, e);
    if (who === "bot" && /not your turn|no betting|hand in progress|not showdown|revealed|execution reverted$/i.test(errText(e))) {
      status("");
      throw e;
    }
    if (who === "bot" && /Not enough Sepolia/i.test(errText(e))) S.botBroke = true;
    status(`${label} failed: ${errText(e)}`, { error: true, ttl: 9000 });
    throw e;
  } finally {
    if (isMe) S.pending = null;
    refreshSoon();
  }
}

// ---------------------------------------------------------------- FHE (Zama)

function fhe() {
  if (TEST?.fhe) return Promise.resolve(TEST.fhe);
  if (!S.fhePromise) {
    S.fhePromise = (async () => {
      status("Loading the Zama FHE SDK…", { busy: true });
      const sdk = await import(SDK_BASE + "relayer-sdk-js.js");
      await sdk.initSDK({ tfheParams: SDK_BASE + "tfhe_bg.wasm", kmsParams: SDK_BASE + "kms_lib_bg.wasm" });
      const inst = await sdk.createInstance({ ...sdk.SepoliaConfig, network: READ_RPC });
      status("");
      return inst;
    })().catch((e) => {
      S.fhePromise = null;
      throw e;
    });
  }
  return S.fhePromise;
}

function pick(map, handle) {
  for (const [k, v] of Object.entries(map)) if (k.toLowerCase() === handle.toLowerCase()) return v;
  return undefined;
}

async function retry(fn, tries, waitMs, onWait) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (/rejected|denied|ACTION_REJECTED/i.test(String(e?.message || e?.code))) throw e;
      onWait?.(i + 1);
      await sleep(waitMs);
    }
  }
  throw last;
}

function authKey() {
  return `cr.auth.${S.lobby.address}.${S.me}`;
}

async function decryptAuth() {
  if (S.auth && S.auth.user === S.me && S.auth.expires > Date.now() / 1000 + 600) return S.auth;
  try {
    const saved = JSON.parse(sessionStorage.getItem(authKey()) || "null");
    if (saved && saved.expires > Date.now() / 1000 + 600) return (S.auth = saved);
  } catch (_) {}
  const inst = await fhe();
  const kp = await inst.generateKeypair();
  const start = Math.floor(Date.now() / 1000);
  const days = 1;
  const eip = await inst.createEIP712(kp.publicKey, [S.lobby.address], start, days);
  status("Sign once so the Zama KMS can re-encrypt your hole cards for you (no gas)", { busy: true });
  const sig = await S.signer.signTypedData(eip.domain, { UserDecryptRequestVerification: eip.types.UserDecryptRequestVerification }, eip.message);
  S.auth = { user: S.me, kp, sig, start, days, expires: start + days * 86400 };
  try {
    sessionStorage.setItem(authKey(), JSON.stringify(S.auth));
  } catch (_) {}
  return S.auth;
}

function heroSealed() {
  const v = S.view;
  if (!v || S.seat < 0 || !v.handNo) return false;
  const h = [v.handles[S.seat * 2], v.handles[S.seat * 2 + 1]];
  return h.every((x) => x !== ZERO) && h.some((x) => !S.clear.has(x));
}

async function decryptHole(force = false) {
  if (S.busy.hole || !heroSealed() || (S.authDeclined && !force)) return;
  S.busy.hole = true;
  paint();
  const v = S.view;
  const handles = [v.handles[S.seat * 2], v.handles[S.seat * 2 + 1]];
  try {
    const auth = await decryptAuth();
    const inst = await fhe();
    status("Decrypting your hole cards (only your key can read them)…", { busy: true });
    const res = await retry(
      () =>
        inst.userDecrypt(
          handles.map((handle) => ({ handle, contractAddress: S.lobby.address })),
          auth.kp.privateKey,
          auth.kp.publicKey,
          auth.sig.replace(/^0x/, ""),
          [S.lobby.address],
          S.me,
          auth.start,
          auth.days,
        ),
      10,
      3000,
    );
    for (const h of handles) {
      const val = pick(res, h);
      if (val !== undefined) S.clear.set(h, Number(val));
    }
    status("Your cards are decrypted locally. Nobody else can read them.", { ttl: 3500 });
    if (S.setup && S.setup.status.decrypt === "active") {
      step("decrypt", "done");
      finishSetup();
    }
  } catch (e) {
    if (/Cancelled/.test(errText(e))) {
      S.authDeclined = true;
      status("Decryption cancelled. Click your cards to try again.", { error: true, ttl: 6000 });
      if (S.setup && S.setup.status.decrypt === "active") {
        S.setup.status.decrypt = "error";
        S.setup.error = "Signature cancelled. Your cards stay sealed; click them on the table to decrypt any time.";
        renderModal();
      }
    } else {
      status(`Could not decrypt your cards: ${errText(e)}`, { error: true, ttl: 8000 });
    }
  } finally {
    S.busy.hole = false;
    paint();
  }
}

async function decryptBoard() {
  const v = S.view;
  if (S.busy.board || !v) return;
  const missing = [];
  for (let i = 0; i < v.board; i++) {
    const h = v.handles[4 + i];
    if (h !== ZERO && !S.clear.has(h)) missing.push(h);
  }
  if (!missing.length) return;
  S.busy.board = true;
  try {
    const inst = await fhe();
    const res = await retry(() => inst.publicDecrypt(missing), 30, 3000, (n) => {
      if (n === 2) status("Revealing the board (public decryption by the Zama KMS)…", { busy: true });
    });
    for (const h of missing) {
      const val = pick(res.clearValues, h);
      if (val !== undefined) S.clear.set(h, Number(val));
    }
    status("");
    CR.sfx?.deal?.(missing.length);
  } catch (e) {
    status(`Board reveal is slow: ${errText(e)}. Retrying…`, { error: true, ttl: 5000 });
  } finally {
    S.busy.board = false;
    paint();
  }
}

// ------------------------------------------------------------- auto-pilot

function opSeat() {
  return S.seat >= 0 ? 1 - S.seat : 1;
}

function botSeat() {
  const v = S.view;
  if (!S.bot || !v) return -1;
  return v.seats.findIndex((a) => a.toLowerCase() === S.bot.address.toLowerCase());
}

async function botTurn() {
  const v = S.view;
  const b = botSeat();
  if (b < 0 || S.busy.bot || S.botBroke) return;
  if (!(v.phase >= PHASE.Preflop && v.phase <= PHASE.River && v.turn === b)) return;
  // Public RPC nodes can lag a block: never act twice on the same table state.
  const key = (x) => `${x.handNo}:${x.phase}:${x.turn}:${x.contributed[0]}:${x.contributed[1]}:${x.committed[0]}:${x.committed[1]}`;
  if (S.botActedOn === key(v)) return;
  S.busy.bot = true;
  try {
    await sleep(700);
    const fresh = normalize(await S.read.tableState(S.tableId));
    if (!(fresh.phase >= PHASE.Preflop && fresh.phase <= PHASE.River && fresh.turn === b) || S.botActedOn === key(fresh)) return;
    const toCall = Math.max(0, fresh.currentBet - fresh.committed[b]);
    S.botActedOn = key(fresh);
    await send(toCall === 0 ? "checks" : `calls ${Math.min(toCall, fresh.stacks[b])}`, "bot", "act", [S.tableId, 1, 0]);
  } catch (e) {
    if (!/not your turn|no betting/i.test(errText(e))) S.botActedOn = null; // a real failure: allow a retry
    await sleep(3000);
  } finally {
    S.busy.bot = false;
  }
}

async function runShowdown() {
  const v = S.view;
  if (!v || v.phase !== PHASE.Showdown || v.revealed || S.busy.showdown || S.showdownError) return;
  const hasBot = botSeat() >= 0 && !S.botBroke;
  if (!hasBot) {
    if (S.seat < 0) return;
    // In a two-human game seat 0 submits; seat 1 steps in if it has not landed.
    if (S.seat === 1) {
      S.showdownSince ??= Date.now();
      if (Date.now() - S.showdownSince < 45_000) return;
    }
  }
  S.busy.showdown = true;
  const handles = v.handles.slice();
  try {
    const inst = await fhe();
    S.showdownNote = "Asking the Zama KMS to decrypt all 9 cards with a signed proof…";
    paint();
    status(S.showdownNote, { busy: true });
    const res = await retry(() => inst.publicDecrypt(handles), 40, 4000);
    const values = handles.map((h) => {
      const x = pick(res.clearValues, h);
      if (x === undefined) throw new Error("missing clear value");
      return BigInt(x);
    });
    handles.forEach((h, i) => S.clear.set(h, Number(values[i])));
    S.handHandles.set(v.handNo, handles);
    S.showdownNote = "Submitting the KMS proof. The contract checks it before paying the pot…";
    paint();
    const fresh = normalize(await S.read.tableState(S.tableId));
    if (fresh.phase !== PHASE.Showdown) return;
    await send("Showdown with KMS proof", hasBot ? "bot" : "me", "showdown", [S.tableId, values, res.decryptionProof]);
  } catch (e) {
    const msg = errText(e);
    if (/duplicate card|bad card/i.test(msg)) S.showdownError = msg;
    else if (!/not showdown|revealed/i.test(msg)) await sleep(5000);
  } finally {
    S.showdownNote = "";
    S.busy.showdown = false;
    S.showdownSince = null;
    paint();
  }
}

async function deal() {
  if (S.busy.deal || !S.tableId) return;
  S.busy.deal = true;
  let v = null;
  for (let i = 0; i < 10; i++) {
    v = normalize(await S.read.tableState(S.tableId));
    if (v.seats[1] !== ethers.ZeroAddress) break;
    await sleep(1500);
  }
  if (v.seats[1] === ethers.ZeroAddress || !(v.phase === PHASE.Waiting || v.phase === PHASE.Settled)) {
    S.busy.deal = false;
    return;
  }
  S.view = v;
  S.showdownError = null;
  try {
    const useBot = botSeat() >= 0 && !S.botBroke;
    S.dealWanted = false;
    return await send(useBot ? "deals a new hand" : "Deal new hand", useBot ? "bot" : "me", "startHand", [S.tableId]);
  } catch (_) {
    if (S.botBroke) S.dealWanted = true; // resume after the top-up
    return null;
  } finally {
    S.busy.deal = false;
  }
}

// ------------------------------------------------------------------ polling

function normalize(v) {
  return {
    seats: [v.seats[0], v.seats[1]],
    stacks: v.stacks.map(Number),
    committed: v.committed.map(Number),
    contributed: v.contributed.map(Number),
    folded: [v.folded[0], v.folded[1]],
    button: Number(v.button),
    turn: Number(v.turn),
    board: Number(v.publicBoardCount),
    revealed: v.revealed,
    phase: Number(v.phase),
    currentBet: Number(v.currentBet),
    minRaise: Number(v.minRaise),
    handNo: Number(v.handNo),
    handles: v.handles.map((h) => h.toLowerCase()),
    cards: v.cards.map(Number),
  };
}

async function fetchLogs() {
  const latest = await S.provider.getBlockNumber();
  let from = S.lastLogBlock == null ? S.fromBlock : Math.max(S.fromBlock, S.lastLogBlock - 3);
  if (from > latest) return;
  const topic = ethers.zeroPadValue(ethers.toBeHex(S.tableId), 32);
  const step = 5000;
  for (let a = from; a <= latest; a += step) {
    const b = Math.min(latest, a + step - 1);
    const logs = await S.provider.getLogs({ address: S.lobby.address, fromBlock: a, toBlock: b, topics: [null, topic] });
    for (const l of logs) {
      const key = `${l.transactionHash}:${l.index}`;
      if (S.seenLogs.has(key)) continue;
      S.seenLogs.add(key);
      let p;
      try {
        p = IFACE.parseLog({ topics: l.topics, data: l.data });
      } catch (_) {
        continue;
      }
      if (p) S.events.push({ name: p.name, args: p.args, hash: l.transactionHash, block: l.blockNumber, index: l.index });
    }
  }
  S.events.sort((x, y) => x.block - y.block || x.index - y.index);
  S.lastLogBlock = latest;
}

let refreshing = false;
let refreshAgain = false;
async function refresh() {
  if (!S.tableId) return;
  if (refreshing) {
    refreshAgain = true;
    return;
  }
  refreshing = true;
  try {
    const v = normalize(await S.read.tableState(S.tableId));
    if (S.view && v.handNo < S.view.handNo) return; // lagging RPC node
    S.view = v;
    S.seat = S.me ? v.seats.findIndex((a) => a.toLowerCase() === S.me.toLowerCase()) : -1;
    if (v.handNo && !S.handStart.has(v.handNo) && v.phase >= PHASE.Preflop && v.phase <= PHASE.River) {
      S.handStart.set(v.handNo, [v.stacks[0] + v.contributed[0], v.stacks[1] + v.contributed[1]]);
    }
    if (v.phase >= PHASE.Showdown && v.handles[0] !== ZERO) S.handHandles.set(v.handNo, v.handles.slice());
    await fetchLogs().catch((e) => console.warn("logs", e));
    paint();
    // background work: none of these block the poll loop
    if (S.seat >= 0) decryptHole();
    decryptBoard();
    botTurn();
    runShowdown();
  } catch (e) {
    console.warn("refresh", e);
  } finally {
    refreshing = false;
    if (refreshAgain) {
      refreshAgain = false;
      setTimeout(refresh, 300);
    }
  }
}

let soonTimer = null;
function refreshSoon() {
  clearTimeout(soonTimer);
  soonTimer = setTimeout(refresh, 600);
}

function startPolling() {
  clearInterval(S.pollTimer);
  S.pollTimer = setInterval(refresh, POLL_MS);
  refresh();
}

// ------------------------------------------------------------ hand records

function hands() {
  const out = [];
  let cur = null;
  for (const ev of S.events) {
    if (ev.name === "HandStarted") {
      cur = { handNo: Number(ev.args.handNo), button: Number(ev.args.button), deal: ev.hash, acts: [], streets: [], street: 0, timeline: [] };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    if (ev.name === "Acted") {
      const a = { seat: Number(ev.args.seat), action: Number(ev.args.action), amount: Number(ev.args.amount), hash: ev.hash, street: cur.street };
      cur.acts.push(a);
      cur.timeline.push({ kind: "act", a });
    } else if (ev.name === "Street") {
      const ph = Number(ev.args.phase);
      if (ph > PHASE.Preflop) {
        cur.streets.push({ phase: ph, hash: ev.hash });
        cur.timeline.push({ kind: "street", phase: ph });
      }
      cur.street = ph - 1;
    } else if (ev.name === "ShowdownReady") cur.ready = ev.hash;
    else if (ev.name === "ShowdownRevealed") cur.reveal = { values: Array.from(ev.args[1], Number), // args.values collides with Array#values
         winner: Number(ev.args.winner), pot: Number(ev.args.pot), hash: ev.hash };
    else if (ev.name === "Settled") cur.settled = { winner: Number(ev.args.winner), pot: Number(ev.args.pot), hash: ev.hash };
    else if (ev.name === "HandVoided") cur.voided = { refund: Number(ev.args.refund), hash: ev.hash };
  }
  return out;
}

function who(seat) {
  if (seat === S.seat) return "You";
  if (botSeat() === seat) return "RiverBot";
  return S.seat < 0 ? `Seat ${seat}` : "Opponent";
}

function cardText(id) {
  return id == null ? "??" : CR.formatCardText(toCard(id));
}

function actionLabel(a) {
  if (a.action === 0) return "Fold";
  if (a.action === 1) return a.amount === 0 ? "Check" : `Call ${a.amount}`;
  if (a.action === 3) return `All-In ${a.amount}`;
  return `Raise ${a.amount}`;
}

function actionSentence(a) {
  const name = who(a.seat);
  const you = name === "You";
  if (a.action === 0) return `${name} fold${you ? "" : "s"}`;
  if (a.action === 1) return a.amount === 0 ? `${name} check${you ? "" : "s"}` : `${name} call${you ? "" : "s"} ${a.amount}`;
  if (a.action === 3) return `${name} ${you ? "go" : "goes"} all-in (${a.amount})`;
  return `${name} raise${you ? "" : "s"} to ${a.amount}`;
}

function buildLogs(hs) {
  const logs = [];
  for (const h of hs) {
    logs.push({ text: `Hand #${h.handNo} · ${who(h.button)} on the button · cards dealt encrypted`, tone: "meta" });
    for (const t of h.timeline) {
      if (t.kind === "street") {
        const n = t.phase - 4;
        const ids = [];
        const hh = S.handHandles.get(h.handNo) || (h.handNo === S.view?.handNo ? S.view.handles : null);
        const slots = t.phase === PHASE.Flop ? [4, 5, 6] : t.phase === PHASE.Turn ? [7] : [8];
        if (hh) for (const i of slots) if (S.clear.has(hh[i])) ids.push(cardText(S.clear.get(hh[i])));
        logs.push({ text: `${PHASE_NAME[t.phase]}${ids.length === slots.length ? ": " + ids.join(" ") : " · card made public"}`, tone: "street" });
      } else {
        const a = t.a;
        logs.push({ text: actionSentence(a), tone: a.action === 0 ? "fold" : a.action >= 2 ? "raise" : "normal" });
      }
    }
    if (h.ready) logs.push({ text: "Showdown · all 9 cards opened for public decryption", tone: "street" });
    if (h.reveal) logs.push({ text: `KMS proof verified on-chain · ${h.reveal.values.map(cardText).join(" ")}`, tone: "street" });
    if (h.settled) {
      const w = h.settled.winner;
      logs.push({ text: w === 2 ? `Split pot ${h.settled.pot}` : `${who(w)} win${who(w) === "You" ? "" : "s"} ${h.settled.pot}`, tone: "win" });
    }
    if (h.voided) logs.push({ text: `Hand voided · ${h.voided.refund} refunded`, tone: "fold" });
  }
  return logs.reverse();
}

// ------------------------------------------------------------------ painting

function paint() {
  const v = S.view;
  if (!v || CR.mode !== "chain") return;
  const me = S.seat >= 0 ? S.seat : 0;
  const op = 1 - me;
  const hs = hands();
  const hand = hs.find((h) => h.handNo === v.handNo) || null;
  const betting = v.phase >= PHASE.Preflop && v.phase <= PHASE.River;
  const started = v.handNo > 0;

  // sounds for fresh events
  if (v.handNo !== S.lastHand) {
    if (S.lastHand) CR.sfx?.deal?.(2);
    S.lastHand = v.handNo;
  }

  const holeCard = (slot) => {
    const h = v.handles[slot];
    if (!started || h === ZERO) return null;
    if (v.revealed) return toCard(v.cards[slot], h);
    if (S.clear.has(h)) return toCard(S.clear.get(h), h);
    return sealed(h);
  };
  const heroCards = S.seat >= 0 ? [holeCard(me * 2), holeCard(me * 2 + 1)].filter(Boolean) : [];
  const botCards = started ? [holeCard(op * 2), holeCard(op * 2 + 1)].filter(Boolean) : [];
  if (S.seat < 0 && started) heroCards.push(...[holeCard(0), holeCard(1)].filter(Boolean));

  const board = [];
  for (let i = 0; i < v.board; i++) {
    const h = v.handles[4 + i];
    if (v.revealed) board.push(toCard(v.cards[4 + i], h));
    else if (S.clear.has(h)) board.push(toCard(S.clear.get(h), h));
    else board.push(sealed(h, "revealing"));
  }

  let street = 0;
  if (betting) street = v.phase - 1;
  else if (v.phase === PHASE.Showdown || (v.phase === PHASE.Settled && v.revealed)) street = 4;
  else if (hand) street = hand.street;

  let pot = v.contributed[0] + v.contributed[1];
  let winner = null;
  let winReason = "";
  let winningCards = [];
  if (v.phase === PHASE.Settled && hand?.settled) {
    pot = hand.settled.pot;
    const w = hand.settled.winner;
    winner = w === 2 ? "split" : w === me ? "hero" : "bot";
    if (v.folded[0] || v.folded[1]) winReason = "Won by fold";
    else if (v.revealed) {
      const all = v.cards.map((id) => toCard(id));
      const e0 = CR.evaluateBest([all[0], all[1], ...all.slice(4)]);
      const e1 = CR.evaluateBest([all[2], all[3], ...all.slice(4)]);
      const ew = w === 1 ? e1 : e0;
      const el = w === 1 ? e0 : e1;
      winReason = w === 2 ? `Split pot · ${e0.name} · KMS proof verified` : `${ew.name} beats ${el.name} · KMS proof verified`;
      winningCards = ew.best5 || [];
    }
    if (!S.counted.has(v.handNo)) {
      S.counted.add(v.handNo);
      if (winner === "hero") {
        S.stats.won += 1;
        S.stats.streak += 1;
        CR.sfx?.win?.();
        if (pot >= 120) CR.fireWinConfetti?.(false);
      } else if (winner === "bot") S.stats.streak = 0;
    }
  }

  // last action per seat on the current street
  let heroLast = "";
  let botLast = "";
  if (hand && (betting || v.phase === PHASE.Settled)) {
    for (const a of hand.acts) {
      if (a.street !== hand.street) continue;
      if (a.seat === me) heroLast = actionLabel(a);
      else botLast = actionLabel(a);
    }
  }

  const start = S.handStart.get(v.handNo);
  const heroSealedNow = heroCards.some((c) => c.sealed);
  let heroHint = "";
  if (heroSealedNow) heroHint = S.busy.hole ? "Decrypting…" : S.authDeclined ? "Sealed · click to decrypt" : "Sealed";

  const banner = bannerFor(v, hand, winner, pot, me, winReason);
  const name = botSeat() === op ? "RiverBot" : S.seat < 0 ? "Seat 1" : `Opponent ${short(v.seats[op], 6, 4)}`;
  CR.setOpponentName(v.seats[op] === ethers.ZeroAddress ? "Empty seat" : name);

  CR.setState({
    handNum: v.handNo,
    handsWon: S.stats.won,
    winStreak: S.stats.streak,
    heroStack: v.stacks[me],
    botStack: v.stacks[op],
    heroStartStack: start ? start[me] : v.stacks[me],
    botStartStack: start ? start[op] : v.stacks[op],
    heroDealer: started && v.button === me,
    deck: [],
    heroCards,
    botCards,
    board,
    street,
    pot,
    heroBet: betting ? v.committed[me] : 0,
    botBet: betting ? v.committed[op] : 0,
    turn: betting ? (v.turn === me && S.seat >= 0 ? "hero" : "bot") : "done",
    actedThisStreet: { hero: false, bot: false },
    heroLastAction: heroLast,
    botLastAction: botLast,
    winner,
    winReason,
    winningCards,
    logs: buildLogs(hs),
    matchOver: false,
    pendingTx: S.pending || S.seat < 0 || S.busy.deal,
    banner,
    heroHint,
    minRaiseTo: v.currentBet + v.minRaise,
  });

  updateChip();
}

function bannerFor(v, hand, winner, pot, me, winReason) {
  const id = S.tableId;
  if (v.seats[1] === ethers.ZeroAddress) {
    return { title: `Table #${id} · waiting for an opponent`, subtitle: "Send the invite link to a friend with a Sepolia wallet.", button: "Copy invite link", action: "invite" };
  }
  if (S.botBroke) return { title: "RiverBot is out of gas", subtitle: "Top it up to keep playing (Sepolia ETH, refundable when you leave).", button: "Top up RiverBot", action: "topup" };
  if (S.showdownError) return { title: "Showdown blocked", subtitle: `${S.showdownError}. Void the hand to refund both players.`, button: "Void hand", action: "void" };
  if (!v.handNo && v.phase === PHASE.Waiting) {
    return { title: `Table #${id} is ready`, subtitle: "Each card is dealt on Sepolia as an encrypted euint8.", button: S.busy.deal ? null : "Deal first hand", action: "deal" };
  }
  if (v.phase === PHASE.Showdown) {
    return { title: "Showdown", subtitle: S.showdownNote || "Waiting for the KMS-signed reveal of all 9 cards…", button: null };
  }
  if (v.phase === PHASE.Settled) {
    let title = "Hand voided · chips refunded";
    if (hand?.settled) title = winner === "hero" ? `You win ${pot}` : winner === "bot" ? `${who(1 - me)} wins ${pot}` : `Split pot (${pot})`;
    let subtitle = "";
    if (hand?.settled) {
      subtitle = v.folded[0] || v.folded[1] ? "Won by fold · cards stay encrypted forever" : winReason || "";
    }
    if (S.seat < 0) return { title, subtitle: subtitle || "You are watching this table.", button: null };
    return { title, subtitle, button: S.busy.deal ? null : "Deal next hand", action: "deal", verify: true };
  }
  if (S.seat < 0) return { title: `Watching table #${id}`, subtitle: "Connect the seated wallet to play.", button: null };
  return null;
}

function updateChip() {
  CR.setModeLabel?.(`Sepolia · Table #${S.tableId}`, true);
  const label = document.getElementById("onchain-label");
  if (label) label.textContent = `Table #${S.tableId}`;
}

// ------------------------------------------------------------------ actions

window.CRChain = {
  async onAction(type, amount) {
    const v = S.view;
    if (!v || S.pending || S.seat < 0 || v.turn !== S.seat) return;
    if (!(v.phase >= PHASE.Preflop && v.phase <= PHASE.River)) return;
    try {
      if (type === "fold") await send("Fold", "me", "act", [S.tableId, 0, 0]);
      else if (type === "call") {
        const toCall = Math.max(0, v.currentBet - v.committed[S.seat]);
        await send(toCall === 0 ? "Check" : `Call ${Math.min(toCall, v.stacks[S.seat])}`, "me", "act", [S.tableId, 1, 0]);
      } else {
        const max = v.committed[S.seat] + v.stacks[S.seat];
        const target = Math.round(Number(amount) || 0);
        if (target >= max) await send("All-in", "me", "act", [S.tableId, 3, 0]);
        else await send(`Raise to ${target}`, "me", "act", [S.tableId, 2, target]);
      }
    } catch (_) {}
  },
  onNextHand() {
    const b = CR.state?.banner;
    if (!b || !b.action) return;
    bannerAction(b.action);
  },
  open: () => openModal(),
  verify: () => openVerify(),
};

async function bannerAction(action) {
  if (action === "deal") return deal();
  if (action === "invite") return copyInvite();
  if (action === "topup") return topUpBot();
  if (action === "void") {
    try {
      await send("Void hand", "me", "voidHand", [S.tableId]);
      S.showdownError = null;
    } catch (_) {}
  }
}

function inviteUrl() {
  const u = new URL(location.href);
  u.search = `?table=${S.tableId}`;
  u.hash = "";
  return u.toString();
}

async function copyInvite() {
  const url = inviteUrl();
  try {
    await navigator.clipboard.writeText(url);
    status("Invite link copied. Your friend opens it and joins with their wallet.", { ttl: 5000 });
  } catch (_) {
    prompt("Copy this invite link:", url);
  }
}

async function topUpBot() {
  if (!S.bot) return;
  try {
    const amount = await botFundAmount();
    S.pending = "Top up RiverBot";
    status(`Send ${ethers.formatEther(amount)} ETH to RiverBot for gas: confirm in your wallet…`, { busy: true });
    const tx = await S.signer.sendTransaction({ to: S.bot.address, value: amount });
    status("Funding RiverBot…", { busy: true, hash: tx.hash });
    await tx.wait();
    S.botBroke = false;
    status("RiverBot topped up ✓", { hash: tx.hash, ttl: 3500 });
    if (S.dealWanted) {
      S.pending = null;
      await deal();
    }
  } catch (e) {
    status(`Top-up failed: ${errText(e)}`, { error: true, ttl: 8000 });
  } finally {
    S.pending = null;
    refreshSoon();
  }
}

async function cashOutBot(tableId) {
  const pk = store(`cr.bot.${S.lobby.address}.${tableId}`);
  if (!pk || !S.me) return;
  const bot = new ethers.Wallet(pk, S.provider);
  const bal = await S.provider.getBalance(bot.address);
  const fd = await S.provider.getFeeData();
  const maxFee = (fd.maxFeePerGas ?? fd.gasPrice ?? 1_000_000_000n) * 2n;
  const cost = 21_000n * maxFee;
  if (bal <= cost * 2n) {
    status("RiverBot has nothing left to return.", { ttl: 4000 });
    return;
  }
  status("Returning RiverBot's leftover gas to your wallet…", { busy: true });
  const tx = await bot.sendTransaction({
    to: S.me,
    value: bal - cost,
    gasLimit: 21_000n,
    maxFeePerGas: maxFee,
    maxPriorityFeePerGas: fd.maxPriorityFeePerGas ?? maxFee / 2n,
  });
  await tx.wait();
  status(`Returned ${Number(ethers.formatEther(bal - cost)).toFixed(4)} ETH ✓`, { hash: tx.hash, ttl: 5000 });
}

const SETUP_STEPS = {
  bot: [
    ["open", "Open your table", "Wallet: one small transaction"],
    ["fund", "Fund RiverBot's gas", "Wallet: refunded when you leave"],
    ["join", "RiverBot takes a seat", "Automatic"],
    ["deal", "Deal 4 encrypted cards", "Automatic · FHE.randEuint8"],
    ["decrypt", "Decrypt your two cards", "Wallet: free signature, no gas"],
  ],
  friend: [
    ["open", "Open your table", "Wallet: one small transaction"],
    ["invite", "Copy the invite link", "Send it to your opponent"],
  ],
};

function startSetup(kind) {
  S.setup = { kind, status: {}, hash: {}, error: null, note: "" };
  renderModal();
}

function step(id, status, hash) {
  if (!S.setup) return;
  S.setup.status[id] = status;
  if (hash) S.setup.hash[id] = hash;
  renderModal();
}

function finishSetup(delay = 1400) {
  if (!S.setup) return;
  S.setup.done = true;
  renderModal();
  setTimeout(() => {
    if (S.setup?.done) {
      S.setup = null;
      closeModal();
    }
  }, delay);
}

async function openWithBot() {
  startSetup("bot");
  await connect();
  const amount = await botFundAmount();
  const bal = await S.provider.getBalance(S.me);
  const need = amount + ethers.parseEther("0.002");
  if (bal < need) throw new Error(`You need about ${Number(ethers.formatEther(need)).toFixed(3)} Sepolia ETH (you have ${Number(ethers.formatEther(bal)).toFixed(4)}). Top up from a faucet first.`);

  step("open", "active");
  const rc = await send("Open a table", "me", "openTable", []);
  const ev = rc.logs.map((l) => safeParse(l)).find((p) => p?.name === "TableOpened");
  const tableId = Number(ev.args.tableId);
  rememberTable(tableId, rc.blockNumber);
  step("open", "done", rc.hash);

  step("fund", "active");
  const wallet = ethers.Wallet.createRandom();
  store(`cr.bot.${S.lobby.address}.${tableId}`, wallet.privateKey);
  S.pending = "Fund RiverBot";
  status(`Send RiverBot ${Number(ethers.formatEther(amount)).toFixed(4)} ETH for gas: confirm in your wallet…`, { busy: true });
  const tx = await S.signer.sendTransaction({ to: wallet.address, value: amount });
  status("Funding RiverBot…", { busy: true, hash: tx.hash });
  await tx.wait();
  S.pending = null;
  step("fund", "done", tx.hash);

  await enterTable(tableId, rc.blockNumber);
  step("join", "active");
  const jr = await send("joins your table", "bot", "joinTable", [tableId]);
  step("join", "done", jr.hash);

  step("deal", "active");
  const dr = await deal();
  if (!dr) throw new Error("The deal did not go through. Press Deal on the table to retry.");
  step("deal", "done", dr.hash);
  step("decrypt", "active");
  await refresh();
}

async function openForFriend() {
  startSetup("friend");
  await connect();
  step("open", "active");
  const rc = await send("Open a table", "me", "openTable", []);
  const ev = rc.logs.map((l) => safeParse(l)).find((p) => p?.name === "TableOpened");
  const tableId = Number(ev.args.tableId);
  rememberTable(tableId, rc.blockNumber);
  step("open", "done", rc.hash);
  await enterTable(tableId, rc.blockNumber);
  step("invite", "active");
  await copyInvite();
  S.setup.note = inviteUrl();
  step("invite", "done");
  finishSetup(4000);
}

async function joinOrResume(tableId) {
  await connect();
  const v = normalize(await S.read.tableState(tableId));
  if (v.seats[0] === ethers.ZeroAddress) throw new Error(`Table #${tableId} does not exist`);
  const seated = v.seats.some((a) => a.toLowerCase() === S.me.toLowerCase());
  closeModal();
  const remembered = JSON.parse(store("cr.tables") || "{}")[`${S.lobby.address}:${tableId}`];
  const fromBlock = remembered ?? Math.max(S.lobby.deployBlock, (await S.provider.getBlockNumber()) - 20_000);
  if (!seated && v.seats[1] === ethers.ZeroAddress) {
    const rc = await send(`Join table #${tableId}`, "me", "joinTable", [tableId]);
    rememberTable(tableId, Math.min(fromBlock, rc.blockNumber));
  } else if (seated) rememberTable(tableId, fromBlock);
  await enterTable(tableId, fromBlock);
}

function safeParse(l) {
  try {
    return IFACE.parseLog({ topics: l.topics, data: l.data });
  } catch (_) {
    return null;
  }
}

function rememberTable(tableId, block) {
  const all = JSON.parse(store("cr.tables") || "{}");
  all[`${S.lobby.address}:${tableId}`] = block;
  store("cr.tables", JSON.stringify(all));
  store("cr.lastTable", `${S.lobby.address}:${tableId}`);
}

async function enterTable(tableId, fromBlock) {
  S.tableId = tableId;
  S.fromBlock = fromBlock;
  S.events = [];
  S.seenLogs = new Set();
  S.lastLogBlock = null;
  S.view = null;
  S.counted = new Set();
  S.stats = { won: 0, streak: 0 };
  S.botBroke = false;
  S.showdownError = null;
  loadBot(tableId);
  CR.enterChain(S.bot ? "RiverBot" : "Opponent");
  const u = new URL(location.href);
  u.searchParams.set("table", tableId);
  history.replaceState(null, "", u);
  startPolling();
}

async function leaveTable() {
  clearInterval(S.pollTimer);
  const id = S.tableId;
  S.tableId = null;
  S.view = null;
  status("");
  const u = new URL(location.href);
  u.searchParams.delete("table");
  history.replaceState(null, "", u);
  const label = document.getElementById("onchain-label");
  if (label) label.textContent = "Play on Sepolia";
  CR.exitChain();
  if (id && S.bot) {
    try {
      await cashOutBot(id);
    } catch (e) {
      status(`Could not return RiverBot's gas: ${errText(e)}`, { error: true, ttl: 6000 });
    }
  }
}

// -------------------------------------------------------------------- modal

function closeModal() {
  document.getElementById("chain-modal").classList.add("hidden");
}

const svg = (body, fill = false) =>
  `<svg viewBox="0 0 24 24" class="w-full h-full" fill="${fill ? "currentColor" : "none"}" stroke="${fill ? "none" : "currentColor"}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICONS = {
  bot: svg('<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4"/><circle cx="12" cy="3.5" r="1"/><path d="M9 13h.01M15 13h.01M9.5 16.5h5"/><path d="M2 13v3M22 13v3"/>'),
  friend: svg('<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><path d="M16 5.5a3 3 0 0 1 0 5.6M18 14.5a5 5 0 0 1 2.5 4.5"/>'),
  resume: svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M10 9l5 3-5 3z" fill="currentColor"/>'),
  join: svg('<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M10 17l5-5-5-5M15 12H3"/>'),
  leave: svg('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/>'),
  link: svg('<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/>'),
  wallet: svg('<path d="M3 7a2 2 0 0 1 2-2h13v4"/><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M16 13.5h2"/>'),
  network: svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'),
  eth: svg('<path d="M12 2l6 10-6 3.5L6 12z"/><path d="M6 13.5l6 8.5 6-8.5-6 3.5z"/>'),
  lock: svg('<rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>'),
  eye: svg('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>'),
  shield: svg('<path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z"/><path d="M9 12l2 2 4-4"/>'),
  gas: svg('<path d="M4 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16"/><path d="M3 21h13M7 8h5"/><path d="M15 10h2a2 2 0 0 1 2 2v4a1.5 1.5 0 0 0 3 0V8l-3-3"/>'),
  table: svg('<rect x="2.5" y="6" width="19" height="12" rx="6"/><path d="M8 12h.01M12 12h.01M16 12h.01"/>'),
  progress: svg('<path d="M12 3a9 9 0 1 1-9 9"/><path d="M12 7v5l3 2"/>'),
  pot: svg('<ellipse cx="12" cy="7" rx="7" ry="3"/><path d="M5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7"/><path d="M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5"/>'),
  cards: svg('<rect x="3" y="5" width="12" height="16" rx="2"/><path d="M9 3h10a2 2 0 0 1 2 2v13"/>'),
  close: svg('<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>'),
  arrow: svg('<path d="M5 12h14M13 6l6 6-6 6"/>'),
};

function modalHeader(title) {
  return `<div class="px-5 py-3.5 border-b border-white/10 flex items-center justify-between sticky top-0 bg-[#131e2b] z-10">
    <div class="flex items-center gap-2.5">
      <img src="${logoSrc()}" alt="" class="w-6 h-6 object-contain" />
      <h2 class="text-sm font-bold text-white tracking-tight">${title}</h2>
    </div>
    <button data-act="close" class="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 transition" aria-label="Close"><span class="block w-4 h-4">${ICONS.close}</span></button>
  </div>`;
}

// Big choice buttons, styled like the table's Raise and preset buttons.
function choice({ act, title, sub, right, icon, primary = false, extra = "" }) {
  const cls = primary ? "btn-crimson text-white" : "bg-black/35 hover:bg-black/55 border border-white/10 text-white";
  const tile = primary ? "bg-white/15 text-white" : "bg-black/30 border border-white/10 text-emerald-300";
  return `<button data-act="${act}" ${extra} class="${cls} group w-full px-3.5 py-3 rounded-xl transition flex items-center gap-3 text-left">
    ${icon ? `<span class="w-10 h-10 shrink-0 rounded-lg ${tile} flex items-center justify-center"><span class="w-5 h-5">${icon}</span></span>` : ""}
    <span class="flex-1 min-w-0"><span class="block text-sm font-bold leading-tight">${title}</span><span class="block text-[11px] ${primary ? "text-white/85" : "text-white/55"} mt-0.5 leading-snug">${sub}</span></span>
    ${right ? `<span class="shrink-0 text-right text-[11px] font-semibold tabular-nums ${primary ? "text-white/90" : "text-white/70"}">${right}</span>` : ""}
    <span class="w-4 h-4 shrink-0 ${primary ? "text-white/80" : "text-white/35"} group-hover:translate-x-0.5 transition">${ICONS.arrow}</span>
  </button>`;
}

async function walletSnapshot() {
  const eth = TEST?.ethereum || window.ethereum;
  if (!eth) return { wallet: false };
  try {
    const accts = await eth.request({ method: "eth_accounts" });
    if (!accts || !accts.length) return { wallet: true, connected: false };
    const chainId = parseInt(await eth.request({ method: "eth_chainId" }), 16);
    const addr = ethers.getAddress(accts[0]);
    const bal = await S.provider.getBalance(addr);
    return { wallet: true, connected: true, addr, chainOk: chainId === CHAIN_ID, bal };
  } catch (_) {
    return { wallet: true, connected: false };
  }
}

let modalNote = null;
let modalCache = null;

async function openModal(note) {
  modalNote = note || null;
  document.getElementById("chain-modal").classList.remove("hidden");
  const card = document.getElementById("chain-modal-card");
  if (!S.setup) card.innerHTML = modalHeader("Play on Sepolia") + `<div class="p-4 text-white/50 text-xs">Loading…</div>`;
  let lobbyOk = true;
  try {
    await loadLobby();
    readSide();
  } catch (_) {
    lobbyOk = false;
  }
  let snap = { wallet: false };
  let fund = null;
  if (lobbyOk) {
    [snap, fund] = await Promise.all([walletSnapshot(), botFundAmount().catch(() => null)]);
  }
  modalCache = { lobbyOk, snap, fund };
  renderModal();
}

function renderModal() {
  const card = document.getElementById("chain-modal-card");
  if (!card || !modalCache) return;
  if (S.setup) {
    card.innerHTML = setupHTML();
    return;
  }
  const { lobbyOk, snap, fund } = modalCache;
  let html = modalHeader("Play on Sepolia") + `<div class="p-4 space-y-3.5 text-xs text-slate-200">`;
  if (modalNote) html += `<div class="rounded-xl bg-rose-500/10 border border-rose-400/30 px-3 py-2.5 text-rose-100 leading-snug">${esc(modalNote)}</div>`;

  if (!lobbyOk) {
    card.innerHTML = html + `<div class="rounded-xl bg-black/45 border border-white/15 p-3 text-white/80">The Sepolia lobby is not deployed for this site yet. Practice mode still works.</div></div>`;
    return;
  }

  const balEth = snap.bal != null ? Number(ethers.formatEther(snap.bal)) : null;
  const needEth = fund != null ? Number(ethers.formatEther(fund + ethers.parseEther("0.002"))) : null;
  const low = balEth != null && needEth != null && balEth < needEth;

  if (!snap.wallet) {
    html += `<div class="grid grid-cols-3 gap-2">${statTile("Wallet", "None", "text-white/60", ICONS.wallet)}${statTile("Network", "Sepolia", "text-white", ICONS.network)}${statTile("Balance", "—", "text-white/60", ICONS.eth)}</div>
      <div class="rounded-xl bg-black/45 border border-white/15 p-3 flex items-center justify-between gap-3">
        <span class="text-white/80 leading-snug">Install MetaMask, switch to Sepolia and grab free test ETH.</span>
        <span class="flex gap-1.5 shrink-0"><a href="https://metamask.io/download/" target="_blank" rel="noopener" class="px-2.5 py-1.5 rounded-lg bg-black/35 hover:bg-black/55 border border-white/10 font-semibold text-white">Wallet ↗</a><a href="${FAUCET_URL}" target="_blank" rel="noopener" class="px-2.5 py-1.5 rounded-lg bg-black/35 hover:bg-black/55 border border-white/10 font-semibold text-white">Faucet ↗</a></span>
      </div>`;
  } else if (!snap.connected) {
    html += `<div class="grid grid-cols-3 gap-2">${statTile("Wallet", `<button data-act="connect" class="text-emerald-300 hover:text-emerald-200">Connect</button>`, "text-white", ICONS.wallet)}${statTile("Network", "Sepolia", "text-white", ICONS.network)}${statTile("Balance", "—", "text-white/60", ICONS.eth)}</div>`;
  } else {
    html += `<div class="grid grid-cols-3 gap-2">${statTile("Wallet", short(snap.addr, 5, 3), "text-white", ICONS.wallet)}${statTile("Network", snap.chainOk ? "Sepolia" : "Switch", snap.chainOk ? "text-white" : "text-amber-300", ICONS.network)}${statTile("Balance", balEth.toFixed(3), low ? "text-amber-300" : "text-white", ICONS.eth)}</div>`;
    if (low) html += `<div class="rounded-xl bg-amber-500/10 border border-amber-400/30 px-3 py-2 text-amber-100 flex items-center justify-between gap-2"><span>You need about ${needEth.toFixed(3)} Sepolia ETH to play RiverBot.</span><a class="underline font-semibold shrink-0" href="${FAUCET_URL}" target="_blank" rel="noopener">Faucet ↗</a></div>`;
  }

  if (snap.wallet) {
    const params = new URLSearchParams(location.search);
    const linked = Number(params.get("table")) || null;
    const last = store("cr.lastTable");
    const lastId = last && last.startsWith(S.lobby.address + ":") ? Number(last.split(":")[1]) : null;
    const gas = fund != null ? `<span class="inline-flex items-center gap-1"><span class="w-3 h-3">${ICONS.gas}</span>≈ ${Number(ethers.formatEther(fund)).toFixed(3)} ETH</span>` : "";
    html += `<div class="space-y-2">`;
    if (CR.mode === "chain" && S.tableId) {
      html += choice({ act: "invite", icon: ICONS.link, title: `Table #${S.tableId}`, sub: "Copy the invite link for this table", right: "Copy" });
      html += choice({ act: "leave", icon: ICONS.leave, title: "Leave Table", sub: S.bot ? "RiverBot returns its leftover gas to you" : "Back to practice mode", right: "Exit" });
    } else {
      if (linked) html += choice({ act: "join", icon: ICONS.join, title: `Join Table #${linked}`, sub: "Take the open seat, or resume if you are seated", right: "Invite", primary: true, extra: `data-table="${linked}"` });
      html += choice({ act: "bot", icon: ICONS.bot, title: "Play RiverBot", sub: "Your own table · bot calls every bet, never peeks", right: gas ? `${gas}<br><span class="opacity-70 font-medium">gas · refundable</span>` : "", primary: !linked });
      html += choice({ act: "friend", icon: ICONS.friend, title: "Play a Friend", sub: "Share a link · each decrypts only their own cards", right: "1 confirm" });
      if (lastId && lastId !== linked) html += choice({ act: "join", icon: ICONS.resume, title: `Resume Table #${lastId}`, sub: "Pick up where you left off", right: "Resume", extra: `data-table="${lastId}"` });
    }
    html += `</div>`;
  }

  html += `<div class="space-y-1.5">
    ${sectionTitle("How it stays fair")}
    ${rankRow(1, "Encrypted deal", "FHE.randEuint8", "text-rose-400", ICONS.lock)}
    ${rankRow(2, "Only you see your cards", "ACL · your wallet", "text-rose-400", ICONS.eye)}
    ${rankRow(3, "Proven showdown", "KMS proof check", "text-rose-400", ICONS.shield)}
  </div>`;

  html += `<div class="pt-2 border-t border-white/10 flex flex-wrap items-center justify-center gap-3 text-[11px] text-white/65">
    <span>Lobby ${addrLink(S.lobby.address)}</span>
    <span class="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-semibold">Verified</span>
    <a class="hover:text-white" href="${SOURCE_URL}" target="_blank" rel="noopener">Source ↗</a>
  </div></div>`;
  card.innerHTML = html;
}

function setupHTML() {
  const st = S.setup;
  const steps = SETUP_STEPS[st.kind];
  const title = st.done ? (st.kind === "bot" ? "You're In · Good Luck" : "Table Open") : st.kind === "bot" ? "Setting Up Your Table" : "Opening Your Table";
  let html = modalHeader(title) + `<div class="p-4 space-y-3.5 text-xs text-slate-200">`;
  const doneCount = steps.filter(([id]) => st.status[id] === "done").length;
  html += `<div class="grid grid-cols-3 gap-2">${statTile("Table", S.tableId ? `#${S.tableId}` : "—", "text-white", ICONS.table)}${statTile("Network", "Sepolia", "text-white", ICONS.network)}${statTile("Progress", `${doneCount} / ${steps.length}`, st.error ? "text-rose-300" : doneCount === steps.length ? "text-emerald-300" : "text-white", ICONS.progress)}</div>`;
  html += `<div class="space-y-1.5">`;
  steps.forEach(([id, label, hint], i) => {
    const state = st.status[id] || "todo";
    const badge =
      state === "done"
        ? `<span class="w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center text-[10px] font-black shrink-0">✓</span>`
        : state === "active"
          ? `<span class="w-5 h-5 rounded-full border-2 border-white/20 border-t-white animate-spin shrink-0"></span>`
          : state === "error"
            ? `<span class="w-5 h-5 rounded-full bg-[#e31b2f] text-white flex items-center justify-center text-[10px] font-black shrink-0">!</span>`
            : `<span class="w-5 h-5 rounded-full bg-black/30 border border-white/10 text-rose-400 flex items-center justify-center text-[10px] font-bold shrink-0">${i + 1}</span>`;
    const hash = st.hash[id];
    const sub = (/Wallet/.test(hint) ? `<span class="inline-block w-3 h-3 align-[-2px] mr-1">${ICONS.wallet}</span>` : `<span class="inline-block w-3 h-3 align-[-2px] mr-1">${ICONS.bot}</span>`) + (state === "active" && /Wallet/.test(hint) ? "Confirm in your wallet…" : hint);
    html += `<div class="flex items-center justify-between gap-3 px-3 py-2 rounded-lg ${state === "active" ? "bg-white/[0.08] ring-1 ring-white/15" : "bg-white/[0.04]"}">
      <div class="flex items-center gap-2.5 min-w-0">${badge}<div class="min-w-0"><div class="font-semibold ${state === "todo" ? "text-white/50" : "text-white"}">${label}</div><div class="text-[10.5px] ${state === "active" ? "text-amber-200" : "text-white/45"}">${sub}</div></div></div>
      ${hash ? `<span class="text-[11px] shrink-0">${txLink(hash, "tx ↗")}</span>` : ""}
    </div>`;
  });
  html += `</div>`;
  if (st.status.fund === "active") {
    html += `<div class="rounded-xl bg-amber-500/10 border border-amber-400/30 px-3 py-2.5 text-amber-100 leading-snug flex gap-2.5"><span class="w-4 h-4 shrink-0 mt-0.5">${ICONS.shield}</span><span>MetaMask may warn that this is a <b>new address</b>. That is expected: RiverBot is a fresh wallet created in this browser just now, and it returns its leftover ETH when you leave.</span></div>`;
  }
  if (st.status.decrypt === "active") {
    html += `<div class="rounded-xl bg-black/30 border border-white/10 px-3 py-2.5 text-white/75 leading-snug flex gap-2.5"><span class="w-4 h-4 shrink-0 mt-0.5 text-emerald-300">${ICONS.eye}</span><span>This signature costs no gas. It lets the Zama KMS re-encrypt your two cards so only your browser can read them.</span></div>`;
  }
  if (st.note) html += `<div class="rounded-xl bg-black/30 border border-white/10 px-3 py-2 font-mono text-[11px] text-emerald-200 break-all">${esc(st.note)}</div>`;
  if (st.error) {
    html += `<div class="rounded-xl bg-rose-500/10 border border-rose-400/30 px-3 py-2.5 text-rose-100 leading-snug">${esc(st.error)}</div>
      <div class="grid grid-cols-2 gap-2">
        <button data-act="setup-close" class="btn-fold py-2.5 rounded-xl text-rose-100 text-sm font-bold transition">${S.tableId ? "Go to Table" : "Close"}</button>
        <button data-act="${st.kind}" class="btn-crimson py-2.5 rounded-xl text-white text-sm font-bold transition">Start Over</button>
      </div>`;
  } else if (st.done) {
    html += `<button data-act="setup-close" class="btn-crimson w-full py-2.5 rounded-xl text-white text-sm font-bold transition">Go to the Table</button>`;
  } else {
    html += `<div class="pt-2 border-t border-white/10 text-center text-[11px] text-white/55">Each step is a real Sepolia transaction · blocks take ~12s</div>`;
  }
  return html + `</div>`;
}

async function onModalClick(e) {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const act = b.dataset.act;
  if (act === "close" || act === "setup-close") {
    S.setup = null;
    closeModal();
    return;
  }
  try {
    if (act === "connect") {
      await connect();
      return openModal();
    }
    if (act === "bot") await openWithBot();
    else if (act === "friend") await openForFriend();
    else if (act === "join") {
      closeModal();
      await joinOrResume(Number(b.dataset.table));
    } else if (act === "invite") await copyInvite();
    else if (act === "leave") {
      closeModal();
      await leaveTable();
    }
  } catch (err) {
    S.pending = null;
    if (err?.code === "NO_WALLET") {
      S.setup = null;
      return openModal("No wallet found.");
    }
    if (S.setup) {
      const active = Object.entries(S.setup.status).find(([, v]) => v === "active");
      if (active) S.setup.status[active[0]] = "error";
      S.setup.error = errText(err);
      document.getElementById("chain-modal").classList.remove("hidden");
      renderModal();
    } else {
      status(errText(err), { error: true, ttl: 9000 });
      if (!S.tableId) openModal(errText(err));
    }
  }
}

// ------------------------------------------------------------------- verify

async function openVerify() {
  document.getElementById("verify-drawer").classList.remove("hidden");
  const body = document.getElementById("verify-body");
  if (CR.mode !== "chain" || !S.view) {
    body.innerHTML = `<div class="text-white/60">Loading reference hand…</div>`;
    let ref = null;
    try {
      ref = await (await fetch("contract/reference-hand.json", { cache: "no-store" })).json();
    } catch (_) {}
    body.innerHTML = practiceVerifyHTML(ref);
    return;
  }
  body.innerHTML = chainVerifyHTML();
}

function slotRow(i, handle, value, access) {
  const label = i < 2 ? `Seat 0 · Hole ${i + 1}` : i < 4 ? `Seat 1 · Hole ${i - 1}` : ["Flop 1", "Flop 2", "Flop 3", "Turn", "River"][i - 4];
  return `<div class="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg bg-white/[0.04]">
    ${miniCard(value, "sm")}
    <div class="flex-1 min-w-0"><div class="font-semibold text-white text-[11px]">${label}</div><div class="text-[10px] text-white/45">${access}</div></div>
    <div class="font-mono text-[10px] text-emerald-200/80 truncate max-w-[45%]" title="${handle}">${handle === ZERO ? "not dealt" : handle.slice(0, 14) + "…"}</div>
  </div>`;
}

function check(ok, text) {
  const badge =
    ok === true
      ? `<span class="w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center text-[10px] font-black shrink-0">✓</span>`
      : ok === false
        ? `<span class="w-5 h-5 rounded-full bg-[#e31b2f] text-white flex items-center justify-center text-[10px] font-black shrink-0">✗</span>`
        : `<span class="w-5 h-5 rounded-full border-2 border-white/20 border-t-white animate-spin shrink-0"></span>`;
  return `<div class="flex gap-2.5 px-3 py-2 rounded-lg bg-white/[0.04]">${badge}<span class="text-white/80 leading-snug">${text}</span></div>`;
}

function glance(values, known) {
  const v = (i) => (values ? values[i] : known(i));
  const seat = (a, b, name) => `<div class="flex flex-col items-center gap-1"><div class="flex gap-1">${miniCard(v(a))}${miniCard(v(b))}</div><div class="text-[10px] text-white/55 font-semibold">${name}</div></div>`;
  return `<div class="rounded-xl bg-black/30 border border-white/10 p-3 flex items-center justify-between gap-2">
    ${seat(0, 1, esc(who(0)))}
    <div class="flex flex-col items-center gap-1"><div class="flex gap-1">${[4, 5, 6, 7, 8].map((i) => miniCard(v(i), "sm")).join("")}</div><div class="text-[10px] text-white/55 font-semibold">Board</div></div>
    ${seat(2, 3, esc(who(1)))}
  </div>`;
}

function chainVerifyHTML() {
  const v = S.view;
  const hs = hands();
  const h = hs.filter((x) => x.settled || x.voided).pop() || hs[hs.length - 1];
  if (!h) return `<div class="rounded-xl bg-black/45 border border-white/15 p-3 text-white/70">No hand dealt yet at table #${S.tableId}.</div>`;
  const isCurrent = h.handNo === v.handNo;
  const handles = S.handHandles.get(h.handNo) || (isCurrent ? v.handles : null);
  const values = h.reveal?.values || null;
  const me = S.seat;
  const access = (i) => (i < 4 ? (values ? "opened at showdown" : `${who(Math.floor(i / 2))} only`) : "public");
  const known = (i) => {
    if (values) return values[i];
    if (!handles) return null;
    const x = S.clear.get(handles[i]);
    if (i < 4 && !(me >= 0 && Math.floor(i / 2) === me)) return null;
    return x ?? null;
  };

  const pot = h.settled?.pot ?? (isCurrent ? v.contributed[0] + v.contributed[1] : 0);
  let html = `<div class="grid grid-cols-3 gap-2">${statTile("Table", `#${S.tableId}`, "text-white", ICONS.table)}${statTile("Hand", `#${h.handNo}`, "text-white", ICONS.cards)}${statTile("Pot", pot, "text-white", ICONS.pot)}</div>`;
  html += glance(values, known);

  html += `<section class="space-y-1.5">${sectionTitle("1 · What was encrypted")}`;
  if (handles) for (let i = 0; i < 9; i++) html += slotRow(i, handles[i], known(i), access(i));
  else html += `<div class="text-white/50">Handles for this hand were replaced by the next deal.</div>`;
  html += `<p class="text-[11px] text-white/45 leading-relaxed px-1">Each value is a 32-byte handle to an FHE ciphertext held by the Zama coprocessor. Hole cards carry an ACL grant for their seat only; board cards are opened with <span class="font-mono">makePubliclyDecryptable</span> street by street.</p></section>`;

  html += `<section class="space-y-1.5">${sectionTitle("2 · On-chain timeline")}`;
  const rows = [[`Deal · 4 hole cards drawn encrypted`, h.deal]];
  for (const s of h.streets) rows.push([`${PHASE_NAME[s.phase]} · card drawn + made public`, s.hash]);
  if (h.ready) rows.push(["Showdown opened · all 9 cards decryptable", h.ready]);
  if (h.reveal) rows.push(["KMS proof checked · cards revealed", h.reveal.hash]);
  if (h.settled) rows.push([`Pot ${h.settled.pot} paid`, h.settled.hash]);
  if (h.voided) rows.push([`Hand voided · ${h.voided.refund} refunded`, h.voided.hash]);
  html += rows.map(([t, hash], i) => rankRow(i + 1, t, txLink(hash, short(hash, 6, 4)), "text-emerald-400")).join("");
  html += `</section>`;

  html += `<section class="space-y-1.5">${sectionTitle("3 · Fairness checks")}`;
  html += check(true, `Cards come from <span class="font-mono">FHE.randEuint8</span> inside the deal transaction. Duplicates are rejected under encryption, so nobody (including whoever sends the deal) sees or picks a card.`);
  if (h.reveal) {
    const all = h.reveal.values.map((id) => toCard(id));
    const e0 = CR.evaluateBest([all[0], all[1], ...all.slice(4)]);
    const e1 = CR.evaluateBest([all[2], all[3], ...all.slice(4)]);
    const cmp = CR.compareEval(e0, e1);
    const local = cmp > 0 ? 0 : cmp < 0 ? 1 : 2;
    html += check(true, `The contract accepted the reveal only after <span class="font-mono">FHE.checkSignatures</span> verified the KMS proof that these 9 values decrypt these 9 handles. A forged card reverts.`);
    html += check(local === h.reveal.winner, `Independent check in your browser: seat 0 has ${e0.name}, seat 1 has ${e1.name} → ${local === 2 ? "split" : "seat " + local} wins. The contract said ${h.reveal.winner === 2 ? "split" : "seat " + h.reveal.winner}.`);
    html += `<div id="verify-recheck">${handles ? `<button data-vact="recheck" class="btn-call mt-1 w-full py-2.5 rounded-xl text-white text-sm font-bold transition">Re-decrypt All 9 Cards Now</button>` : ""}</div>`;
  } else if (h.settled) {
    html += check(true, "Won by fold: the pot moved without revealing any hole card. Those cards stay encrypted forever.");
  } else {
    html += check(null, "Hand still running. Proof checks appear after the showdown.");
  }
  html += `</section>`;
  return html;
}

function practiceVerifyHTML(ref) {
  let html = `<div class="rounded-xl bg-black/45 border border-white/15 p-3 flex items-center justify-between gap-3">
    <div><div class="text-sm font-extrabold text-white">Practice mode</div><div class="text-white/65 mt-0.5 leading-snug">This table deals from a local deck. Play on Sepolia to verify your own encrypted hand.</div></div>
    <button data-vact="sepolia" class="btn-crimson shrink-0 px-3 py-2 rounded-lg text-white font-bold">Play</button>
  </div>`;
  if (!ref) return html;
  const values = ref.cards;
  html += `<div class="grid grid-cols-3 gap-2">${statTile("Table", "v1", "text-white", ICONS.table)}${statTile("Hand", `#${ref.handNo}`, "text-white", ICONS.cards)}${statTile("Pot", ref.pot ?? "—", "text-white", ICONS.pot)}</div>`;
  html += `<p class="text-[11px] text-white/45 px-1">Reference hand played on the v1 table ${addrLink(ref.contract)} on ${esc(String(ref.playedAt).slice(0, 10))}.</p>`;
  html += `<div class="rounded-xl bg-black/30 border border-white/10 p-3 flex items-center justify-between gap-2">
    <div class="flex flex-col items-center gap-1"><div class="flex gap-1">${miniCard(values[0])}${miniCard(values[1])}</div><div class="text-[10px] text-white/55 font-semibold">Seat 0</div></div>
    <div class="flex flex-col items-center gap-1"><div class="flex gap-1">${[4, 5, 6, 7, 8].map((i) => miniCard(values[i], "sm")).join("")}</div><div class="text-[10px] text-white/55 font-semibold">Board</div></div>
    <div class="flex flex-col items-center gap-1"><div class="flex gap-1">${miniCard(values[2])}${miniCard(values[3])}</div><div class="text-[10px] text-white/55 font-semibold">Seat 1</div></div>
  </div>`;
  html += `<section class="space-y-1.5">${sectionTitle("Encrypted slots")}`;
  for (let i = 0; i < 9; i++) html += slotRow(i, (ref.handles || [])[i] || ZERO, values[i], "opened at showdown");
  html += `</section><section class="space-y-1.5">${sectionTitle("Transactions")}`;
  Object.entries(ref.txs || {}).forEach(([k, hash], i) => (html += rankRow(i + 1, esc(k), txLink(hash, short(hash, 6, 4)), "text-emerald-400")));
  html += `</section>`;
  return html;
}

async function onVerifyClick(e) {
  const b = e.target.closest("[data-vact]");
  if (b?.dataset.vact === "sepolia") {
    document.getElementById("verify-drawer").classList.add("hidden");
    return openModal();
  }
  if (!b || b.dataset.vact !== "recheck") return;
  const box = document.getElementById("verify-recheck");
  const hs = hands();
  const h = hs.filter((x) => x.reveal).pop();
  const handles = h && (S.handHandles.get(h.handNo) || (h.handNo === S.view?.handNo ? S.view.handles : null));
  if (!h || !handles) return;
  box.innerHTML = check(null, "Asking the Zama relayer to decrypt the 9 handles again…");
  try {
    const inst = await fhe();
    const res = await inst.publicDecrypt(handles);
    const got = handles.map((x) => Number(pick(res.clearValues, x)));
    const same = got.every((x, i) => x === h.reveal.values[i]);
    box.innerHTML = check(same, same ? `Relayer returned the same 9 cards: ${got.map(cardText).join(" ")}` : `Mismatch: relayer returned ${got.map(cardText).join(" ")}`);
  } catch (err) {
    box.innerHTML = check(false, `Could not reach the relayer: ${esc(errText(err))}`);
  }
}

// -------------------------------------------------------------------- boot

mountUI();
(async () => {
  const params = new URLSearchParams(location.search);
  if (params.get("table")) {
    try {
      await loadLobby();
      readSide();
      openModal();
    } catch (_) {}
  }
})();
