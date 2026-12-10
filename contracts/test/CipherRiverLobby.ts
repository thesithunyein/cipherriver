import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";

const PHASE = { Waiting: 0n, Preflop: 1n, Flop: 2n, Turn: 3n, River: 4n, Showdown: 5n, Settled: 6n };
const CATEGORY = (score: bigint) => Number(score / 759375n); // 15^5

describe("CipherRiverLobby", function () {
  let alice: any; // seat 0, host
  let bob: any; // seat 1
  let carol: any; // outsider
  let lobby: any;
  const T = 1n; // first table id

  beforeEach(async function () {
    [alice, bob, carol] = await ethers.getSigners();
    lobby = await ethers.deployContract("CipherRiverLobby");
    await lobby.waitForDeployment();
    await fhevm.assertCoprocessorInitialized(lobby, "CipherRiverLobby");
    await lobby.openTable();
    await lobby.connect(bob).joinTable(T);
    await lobby.connect(bob).startHand(T);
  });

  const state = () => lobby.tableState(T);

  async function decryptHole(handle: string, signer: any) {
    return fhevm.userDecryptEuint(FhevmType.euint8, handle, await lobby.getAddress(), signer);
  }

  async function revealAll(tableId = T) {
    const handles: string[] = await lobby.cardHandles(tableId);
    const res = await fhevm.publicDecrypt(handles);
    const decoded = ethers.AbiCoder.defaultAbiCoder().decode(Array(9).fill("uint256"), res.abiEncodedClearValues);
    return { values: Array.from({ length: 9 }, (_, i) => BigInt(decoded[i])), proof: res.decryptionProof };
  }

  async function checkDownAllTheWay() {
    await lobby.act(T, 1, 0); // SB (alice, button) completes
    await lobby.connect(bob).act(T, 1, 0); // BB checks
    for (const phase of [PHASE.Flop, PHASE.Turn, PHASE.River]) {
      expect((await state()).phase).to.equal(phase);
      await lobby.connect(bob).act(T, 1, 0); // non-button acts first post-flop
      await lobby.act(T, 1, 0);
    }
    expect((await state()).phase).to.equal(PHASE.Showdown);
  }

  it("opens independent tables with their own ids", async function () {
    await lobby.connect(carol).openTable();
    expect(await lobby.tableCount()).to.equal(2n);
    const t2 = await lobby.tableState(2n);
    expect(t2.seats[0]).to.equal(carol.address);
    expect(t2.phase).to.equal(PHASE.Waiting);
    // table 1 is untouched by table 2
    expect((await state()).phase).to.equal(PHASE.Preflop);
    await expect(lobby.connect(carol).act(T, 1, 0)).to.be.revertedWith("not seated");
    await expect(lobby.connect(carol).joinTable(T)).to.be.revertedWith("table full");
    await expect(lobby.joinTable(99n)).to.be.revertedWith("no table");
  });

  it("deals encrypted hole cards that only their owner can decrypt", async function () {
    const s = await state();
    expect(s.phase).to.equal(PHASE.Preflop);
    expect(s.stacks[0]).to.equal(495n); // SB posted
    expect(s.stacks[1]).to.equal(490n); // BB posted

    for (let i = 0; i < 4; i++) expect(s.handles[i]).to.not.equal(ethers.ZeroHash);
    for (let i = 4; i < 9; i++) expect(s.handles[i]).to.equal(ethers.ZeroHash); // board dealt lazily

    const a0 = await decryptHole(s.handles[0], alice);
    const a1 = await decryptHole(s.handles[1], alice);
    const b0 = await decryptHole(s.handles[2], bob);
    for (const v of [a0, a1, b0]) expect(v).to.be.lessThan(52n);
    expect(a0).to.not.equal(a1);

    let leaked = false;
    try {
      await decryptHole(s.handles[2], alice);
      leaked = true;
    } catch {
      // expected: alice has no ACL grant on bob's hole card
    }
    expect(leaked).to.equal(false);
  });

  it("settles a fold and refunds the uncalled blind", async function () {
    await lobby.act(T, 0, 0); // alice (SB) folds
    const s = await state();
    expect(s.phase).to.equal(PHASE.Settled);
    expect(s.stacks[0]).to.equal(495n);
    expect(s.stacks[1]).to.equal(505n);
  });

  it("rejects actions out of turn", async function () {
    await expect(lobby.connect(bob).act(T, 1, 0)).to.be.revertedWith("not your turn");
    await expect(lobby.act(T, 1, 0)).to.be.not.reverted;
    await expect(lobby.act(T, 1, 0)).to.be.revertedWith("not your turn");
  });

  it("handles a raise and a call without double-counting the raiser", async function () {
    await lobby.act(T, 2, 30); // alice raises to 30
    let s = await state();
    expect(s.committed[0]).to.equal(30n);
    expect(s.currentBet).to.equal(30n);
    expect(s.stacks[0]).to.equal(470n);

    await lobby.connect(bob).act(T, 1, 0); // bob calls 20 more
    s = await state();
    expect(s.phase).to.equal(PHASE.Flop); // street closes once bets match
    expect(s.contributed[0]).to.equal(30n);
    expect(s.contributed[1]).to.equal(30n);

    // post-flop: bob bets 40, alice re-raises to 120, bob calls
    await lobby.connect(bob).act(T, 2, 40);
    await lobby.act(T, 2, 120);
    s = await state();
    expect(s.committed[0]).to.equal(120n);
    await lobby.connect(bob).act(T, 1, 0);
    s = await state();
    expect(s.phase).to.equal(PHASE.Turn);
    expect(s.contributed[0]).to.equal(150n);
    expect(s.contributed[1]).to.equal(150n);
  });

  it("publishes board cards street by street", async function () {
    await lobby.act(T, 1, 0);
    await lobby.connect(bob).act(T, 1, 0);
    const s = await state();
    expect(s.publicBoardCount).to.equal(3n);
    const board = await fhevm.publicDecrypt([s.handles[4], s.handles[5], s.handles[6]]);
    for (const v of Object.values(board.clearValues as any)) expect(BigInt(v as bigint)).to.be.lessThan(52n);
    expect(s.handles[7]).to.equal(ethers.ZeroHash); // turn not dealt yet
  });

  it("settles a preflop all-in and deals the skipped board in the same tx", async function () {
    await lobby.act(T, 3, 0); // alice shoves
    await lobby.connect(bob).act(T, 1, 0); // bob calls all-in
    expect((await state()).phase).to.equal(PHASE.Showdown);
    const { values, proof } = await revealAll();
    await lobby.connect(carol).showdown(T, values, proof); // anyone can submit the proof
    const s = await state();
    expect(s.phase).to.equal(PHASE.Settled);
    expect(s.stacks[0] + s.stacks[1]).to.equal(1000n);
  });

  it("runs a hand to showdown with a KMS-verified reveal", async function () {
    await checkDownAllTheWay();
    const { values, proof } = await revealAll();
    await expect(lobby.showdown(T, values, proof)).to.emit(lobby, "ShowdownRevealed");

    const s = await state();
    expect(s.phase).to.equal(PHASE.Settled);
    expect(s.revealed).to.equal(true);
    const cards = Array.from(s.cards as bigint[]);
    expect(cards.map(BigInt)).to.deep.equal(values);
    expect(new Set(cards.map(String)).size).to.equal(9);

    const [s0, s1] = await lobby.scores(cards);
    expect(s.stacks[0] + s.stacks[1]).to.equal(1000n);
    if (s0 === s1) expect(s.stacks[0]).to.equal(500n);
    else if (s0 > s1) expect(s.stacks[0]).to.equal(510n);
    else expect(s.stacks[1]).to.equal(510n);

    await expect(lobby.showdown(T, values, proof)).to.be.revertedWith("not showdown");
  });

  it("rejects a showdown with forged card values", async function () {
    await checkDownAllTheWay();
    const { values, proof } = await revealAll();
    const forged = [...values];
    [forged[0], forged[2]] = [forged[2], forged[0]]; // swap alice's and bob's first hole card
    await expect(lobby.showdown(T, forged, proof)).to.be.reverted;
  });

  it("starts the next hand with fresh ciphertexts and a moved button", async function () {
    await lobby.act(T, 0, 0); // alice folds hand 1
    const before = await state();
    await lobby.startHand(T);
    const s = await state();
    expect(s.handNo).to.equal(2n);
    expect(s.button).to.equal(1n);
    expect(s.turn).to.equal(1n); // bob is SB/button now
    for (let i = 0; i < 4; i++) expect(s.handles[i]).to.not.equal(before.handles[i]);
    for (let i = 4; i < 9; i++) expect(s.handles[i]).to.equal(ethers.ZeroHash);
  });

  it("scores categories correctly", async function () {
    const royal = [12, 11, 0, 1, 10, 9, 8, 2, 3];
    let [s0, s1] = await lobby.scores(royal);
    expect(CATEGORY(s0)).to.equal(8);
    expect(s0).to.be.greaterThan(s1);

    const wheel = [12, 13, 19, 47, 1, 2, 3, 30, 46];
    [s0, s1] = await lobby.scores(wheel);
    expect(CATEGORY(s0)).to.equal(4);
    expect(CATEGORY(s1)).to.equal(0);
  });
});
