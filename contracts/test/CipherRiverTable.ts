import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";

const PHASE = {
  Waiting: 0n,
  Preflop: 1n,
  Flop: 2n,
  Turn: 3n,
  River: 4n,
  Showdown: 5n,
  Settled: 6n,
};

const CATEGORY = (score: bigint) => Number(score / 759375n); // 15^5

describe("CipherRiverTable", function () {
  let alice: any; // seat 0, table creator
  let bob: any; // seat 1
  let table: any;

  beforeEach(async function () {
    [alice, bob] = await ethers.getSigners();
    table = await ethers.deployContract("CipherRiverTable");
    await table.waitForDeployment();
    await fhevm.assertCoprocessorInitialized(table, "CipherRiverTable");
    await table.createTable();
    await table.connect(bob).joinTable();
    await table.connect(bob).startHand();
  });

  async function decryptHole(handle: string, signer: any) {
    return fhevm.userDecryptEuint(
      FhevmType.euint8,
      handle,
      await table.getAddress(),
      signer,
    );
  }

  async function revealAll() {
    const handles: string[] = await table.cardHandles();
    const res = await fhevm.publicDecrypt(handles);
    const decoded = ethers.AbiCoder.defaultAbiCoder().decode(
      Array(9).fill("uint256"),
      res.abiEncodedClearValues,
    );
    const values = Array.from({ length: 9 }, (_, i) => BigInt(decoded[i]));
    return { values, proof: res.decryptionProof };
  }

  async function checkDownAllTheWay() {
    // preflop: SB (alice, button) calls, BB checks
    await table.act(1, 0);
    await table.connect(bob).act(1, 0);
    // flop
    expect(await table.phase()).to.equal(PHASE.Flop);
    await table.connect(bob).act(1, 0); // first to act is non-button
    await table.act(1, 0);
    // turn
    expect(await table.phase()).to.equal(PHASE.Turn);
    await table.connect(bob).act(1, 0);
    await table.act(1, 0);
    // river
    expect(await table.phase()).to.equal(PHASE.River);
    await table.connect(bob).act(1, 0);
    await table.act(1, 0);
    expect(await table.phase()).to.equal(PHASE.Showdown);
  }

  it("starts a hand with encrypted cards and per-owner decryption grants", async function () {
    expect(await table.phase()).to.equal(PHASE.Preflop);
    expect(await table.stacks(0)).to.equal(495n); // small blind posted
    expect(await table.stacks(1)).to.equal(490n); // big blind posted

    const handles: string[] = await table.cardHandles();
    for (let i = 0; i < 4; i++) expect(handles[i]).to.not.equal(ethers.ZeroHash);
    for (let i = 4; i < 9; i++) expect(handles[i]).to.equal(ethers.ZeroHash); // board dealt lazily

    const a0 = await decryptHole(handles[0], alice);
    const a1 = await decryptHole(handles[1], alice);
    const b0 = await decryptHole(handles[2], bob);
    expect(a0).to.be.lessThan(52n);
    expect(a1).to.be.lessThan(52n);
    expect(b0).to.be.lessThan(52n);
    expect(a0).to.not.equal(a1);

    let leaked = false;
    try {
      await decryptHole(handles[2], alice);
      leaked = true;
    } catch {
      // expected: Alice has no grant on Bob's hole card
    }
    expect(leaked).to.equal(false);
  });

  it("settles a fold and refunds the uncalled blind", async function () {
    await table.act(0, 0); // alice (SB) folds
    expect(await table.phase()).to.equal(PHASE.Settled);
    expect(await table.stacks(0)).to.equal(495n);
    expect(await table.stacks(1)).to.equal(505n); // wins the 5-chip SB, BB refunded
  });

  it("rejects actions out of turn", async function () {
    // button seat 0 (alice) posts the small blind and acts first preflop
    await expect(table.connect(bob).act(1, 0)).to.be.revertedWith("not your turn");
    await expect(table.connect(alice).act(1, 0)).to.be.not.reverted;
    await expect(table.connect(alice).act(1, 0)).to.be.revertedWith("not your turn");
  });

  it("settles a preflop all-in and deals the skipped board in the same tx", async function () {
    await table.act(3, 0); // alice shoves
    await table.connect(bob).act(1, 0); // bob calls all-in
    expect(await table.phase()).to.equal(PHASE.Showdown);

    const handles: string[] = await table.cardHandles();
    for (const h of handles) expect(h).to.not.equal(ethers.ZeroHash);

    const { values, proof } = await revealAll();
    await table.showdown(values, proof);
    expect(await table.phase()).to.equal(PHASE.Settled);
    expect((await table.stacks(0)) + (await table.stacks(1))).to.equal(1000n);
  });

  it("publishes board cards street by street", async function () {
    await table.act(1, 0);
    await table.connect(bob).act(1, 0);
    const handles: string[] = await table.cardHandles();
    const board = await fhevm.publicDecrypt([handles[4], handles[5], handles[6]]);
    for (const v of Object.values(board.clearValues as any)) {
      expect(BigInt(v as bigint)).to.be.lessThan(52n);
    }
  });

  it("runs a hand to showdown with a KMS-verified reveal", async function () {
    await checkDownAllTheWay();
    const handles: string[] = await table.cardHandles();
    const { values, proof } = await revealAll();
    await table.showdown(values, proof);

    expect(await table.phase()).to.equal(PHASE.Settled);
    expect(await table.revealed()).to.equal(true);

    const cards: bigint[] = Array.from(await table.publicCards());
    expect(new Set(cards.map(String)).size).to.equal(9);

    const [s0, s1] = await table.scores(cards);
    const total = (await table.stacks(0)) + (await table.stacks(1));
    expect(total).to.equal(1000n);
    if (s0 === s1) {
      expect(await table.stacks(0)).to.equal(500n);
      expect(await table.stacks(1)).to.equal(500n);
    } else if (s0 > s1) {
      expect(await table.stacks(0)).to.equal(510n);
    } else {
      expect(await table.stacks(1)).to.equal(510n);
    }

    // replaying the reveal is blocked
    await expect(table.showdown(values, proof)).to.be.revertedWith("not showdown");

    // handles were 9 distinct ciphertexts
    expect(new Set(handles).size).to.equal(9);
  });

  it("scores categories correctly", async function () {
    // Slots: 0,1 alice hole · 2,3 bob hole · 4..8 board
    // Royal flush (spades) for alice: A K Q J T of spades = 12,11,10,9,8
    const royal = [12, 11, 0, 1, 10, 9, 8, 2, 3].map(BigInt);
    let [s0, s1] = await table.scores(royal);
    expect(CATEGORY(s0)).to.equal(8); // straight flush
    expect(s0).to.be.greaterThan(s1);

    // Wheel straight (A-2-3-4-5) still beats high card but loses to a flush
    const wheel = [12, 13, 19, 47, 1, 2, 3, 30, 46].map(BigInt);
    [s0, s1] = await table.scores(wheel);
    expect(CATEGORY(s0)).to.equal(4); // straight
    expect(CATEGORY(s1)).to.equal(0); // high card
    expect(s0).to.be.greaterThan(s1);
  });
});
