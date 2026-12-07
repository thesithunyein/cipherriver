import { ethers } from "hardhat";
import { createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/node";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const PHASE = { Waiting: 0, Preflop: 1, Flop: 2, Turn: 3, River: 4, Showdown: 5, Settled: 6 };

const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"];
const SUITS = ["s", "h", "d", "c"];
const cardLabel = (id: number) => RANKS[id % 13] + SUITS[Math.floor(id / 13)];

async function main() {
  const [deployer] = await ethers.getSigners();
  const provider = ethers.provider;

  const record = JSON.parse(readFileSync(join(__dirname, "..", "deployments", "sepolia.json"), "utf8"));
  const address: string = record.address;
  const artifact = JSON.parse(
    readFileSync(join(__dirname, "..", "artifacts", "contracts", "CipherRiverTable.sol", "CipherRiverTable.json"), "utf8"),
  );
  const table: any = new ethers.Contract(address, artifact.abi, deployer);

  // Second seat: a local wallet persisted outside git so re-runs reuse the seat.
  const keyPath = join(__dirname, "..", ".sepolia-player.json");
  let playerKey: string;
  if (existsSync(keyPath)) {
    playerKey = JSON.parse(readFileSync(keyPath, "utf8")).privateKey;
  } else {
    const w = ethers.Wallet.createRandom();
    playerKey = w.privateKey;
    writeFileSync(keyPath, JSON.stringify({ address: w.address, privateKey: playerKey }, null, 2) + "\n");
  }
  const player = new ethers.Wallet(playerKey, provider);

  const playerBal = await provider.getBalance(player.address);
  if (playerBal < ethers.parseEther("0.01")) {
    const fund = await deployer.sendTransaction({ to: player.address, value: ethers.parseEther("0.02") });
    await fund.wait();
    console.log("funded seat 1:", player.address, "tx", fund.hash);
  }

  const txs: Record<string, string> = {};
  const send = async (fn: () => Promise<any>, gasLimit?: number) => {
    const tx = await fn();
    const rc = await tx.wait();
    if (rc.status !== 1) throw new Error("tx reverted: " + tx.hash);
    return { hash: tx.hash as string, rc };
  };

  if ((await table.seats(0)) === ethers.ZeroAddress) {
    const { hash } = await send(() => table.createTable());
    txs.createTable = hash;
    console.log("createTable", hash);
  }
  if ((await table.seats(1)) === ethers.ZeroAddress) {
    const { hash } = await send(() => table.connect(player).joinTable());
    txs.joinTable = hash;
    console.log("joinTable", hash);
  }
  const seat0: string = await table.seats(0);
  const seat1: string = await table.seats(1);
  if (seat0.toLowerCase() !== deployer.address.toLowerCase() || seat1.toLowerCase() !== player.address.toLowerCase()) {
    throw new Error(`table seats are ${seat0}/${seat1}; expected ${deployer.address}/${player.address}`);
  }

  const phaseNow = Number(await table.phase());
  if (phaseNow === PHASE.Waiting || phaseNow === PHASE.Settled) {
    const { hash } = await send(() => table.startHand({ gasLimit: 15_000_000 }));
    txs.startHand = hash;
    console.log("startHand", hash);
  } else {
    console.log(`resuming hand ${await table.handNo()} in phase ${phaseNow}`);
  }

  // Public RPCs load-balance across nodes that can lag a block behind; retry a
  // Waiting read before trusting it, since Waiting is impossible mid-hand.
  const readPhase = async () => {
    let phase = Number(await table.phase());
    for (let i = 0; i < 15 && phase === PHASE.Waiting; i++) {
      await sleep(2000);
      phase = Number(await table.phase());
    }
    return phase;
  };

  const signers = [deployer, player];
  let acted = 0;
  for (let i = 0; i < 40; i++) {
    const phase = await readPhase();
    if (phase === PHASE.Showdown || phase === PHASE.Settled) break;
    if (phase === PHASE.Waiting) throw new Error("hand ended unexpectedly");
    const seat = Number(await table.turn());
    try {
      const { hash } = await send(() => table.connect(signers[seat]).act(1, 0, { gasLimit: 15_000_000 }));
      txs[`act_${seat}_${++acted}`] = hash;
      console.log(`seat ${seat} checks/calls  tx ${hash}`);
    } catch (e: any) {
      console.log(`act from seat ${seat} failed (${e?.shortMessage ?? e?.message}); resyncing`);
    }
    await sleep(1000);
  }
  if ((await readPhase()) !== PHASE.Showdown) throw new Error("never reached showdown");

  const handles = (Array.from(await table.cardHandles()) as string[]).map((h) => h.toLowerCase());
  console.log("handles:", handles.join(" "));

  const instance = await createInstance({ ...SepoliaConfig, network: process.env.SEPOLIA_RPC_URL! });

  let decrypted: { clearValues: Record<string, bigint | boolean | string>; decryptionProof: string } | null = null;
  for (let attempt = 1; attempt <= 40; attempt++) {
    try {
      const res = await instance.publicDecrypt(handles);
      decrypted = res as any;
      break;
    } catch (e: any) {
      if (attempt === 40) throw e;
      console.log(`publicDecrypt not ready (${e?.message?.slice(0, 120)}), retrying ${attempt}/40`);
      await sleep(5000);
    }
  }
  if (!decrypted) throw new Error("decrypt failed");

  const lowerClear: Record<string, bigint | boolean | string> = {};
  for (const [k, v] of Object.entries(decrypted.clearValues)) lowerClear[k.toLowerCase()] = v;
  const values = handles.map((h) => Number(lowerClear[h]));
  if (values.some((v) => Number.isNaN(v))) throw new Error("missing clear value for a handle");
  console.log("cards:", values.map(cardLabel).join(" "));

  const { hash: showdownHash, rc } = await send(
    () => table.showdown(values, decrypted!.decryptionProof, { gasLimit: 5_000_000 }),
  );
  txs.showdown = showdownHash;

  // Let lagging RPC backends catch up to the settlement block before reading
  // the final stacks, so the record never stores a pre-settlement snapshot.
  for (let i = 0; i < 15 && Number(await table.phase()) !== PHASE.Settled; i++) await sleep(2000);

  let winner: number | null = null;
  let pot: number | null = null;
  for (const log of rc.logs) {
    try {
      const parsed = table.interface.parseLog({ topics: [...log.topics], data: log.data });
      if (parsed?.name === "Settled") {
        winner = Number(parsed.args.winner);
        pot = Number(parsed.args.pot);
      }
    } catch {
      /* not our event */
    }
  }

  const stacks = [Number(await table.stacks(0)), Number(await table.stacks(1))];
  const out = {
    contract: address,
    handNo: Number(await table.handNo()),
    winner,
    pot,
    cards: values,
    cardLabels: values.map(cardLabel),
    stacks,
    txs,
    playedAt: new Date().toISOString(),
  };
  mkdirSync(join(__dirname, "..", "deployments"), { recursive: true });
  writeFileSync(join(__dirname, "..", "deployments", "sepolia-round.json"), JSON.stringify(out, null, 2) + "\n");

  console.log("showdown", showdownHash);
  console.log("winner:", winner === 0 ? "seat 0" : winner === 1 ? "seat 1" : "split", "| pot", pot);
  console.log("stacks:", stacks.join(" / "));
  console.log("record: deployments/sepolia-round.json");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
