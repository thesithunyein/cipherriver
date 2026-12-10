import hre, { ethers } from "hardhat";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Deploys CipherRiverLobby, writes the deployment record, publishes the address
// and ABI to site/contract/ for the web table, and verifies the source on
// Etherscan when ETHERSCAN_API_KEY is set.
async function main() {
  const [deployer] = await ethers.getSigners();
  const net = await ethers.provider.getNetwork();
  const name = net.name === "unknown" ? String(net.chainId) : net.name;
  console.log("Deploying CipherRiverLobby with", deployer.address, "on", name);

  const lobby = await ethers.deployContract("CipherRiverLobby");
  const tx = lobby.deploymentTransaction();
  await lobby.waitForDeployment();
  const address = await lobby.getAddress();
  const receipt = tx ? await tx.wait() : null;

  const record = {
    network: name,
    chainId: Number(net.chainId),
    contract: "CipherRiverLobby",
    address,
    deployer: deployer.address,
    txHash: tx?.hash ?? null,
    deployBlock: receipt?.blockNumber ?? null,
    deployedAt: new Date().toISOString(),
  };

  const deployments = join(__dirname, "..", "deployments");
  mkdirSync(deployments, { recursive: true });
  writeFileSync(join(deployments, `${name}-lobby.json`), JSON.stringify(record, null, 2) + "\n");

  if (record.chainId !== 11155111) {
    console.log("CipherRiverLobby deployed to:", address, "(local network: site/contract left unchanged)");
    return;
  }

  // The web table reads these two files at runtime.
  const site = join(__dirname, "..", "..", "site", "contract");
  mkdirSync(site, { recursive: true });
  const artifact = JSON.parse(
    readFileSync(join(__dirname, "..", "artifacts", "contracts", "CipherRiverLobby.sol", "CipherRiverLobby.json"), "utf8"),
  );
  writeFileSync(join(site, "CipherRiverLobby.abi.json"), JSON.stringify(artifact.abi, null, 2) + "\n");
  writeFileSync(
    join(site, "lobby.json"),
    JSON.stringify({ chainId: record.chainId, address, deployBlock: record.deployBlock }, null, 2) + "\n",
  );

  console.log("CipherRiverLobby deployed to:", address);
  console.log("Explorer: https://sepolia.etherscan.io/address/" + address);
  console.log("Wrote site/contract/lobby.json — commit and push it so the live table uses this lobby.");

  if (process.env.ETHERSCAN_API_KEY && record.chainId === 11155111) {
    console.log("Waiting for Etherscan to index the bytecode before verifying...");
    await new Promise((r) => setTimeout(r, 30_000));
    try {
      await hre.run("verify:verify", { address, constructorArguments: [] });
    } catch (e: any) {
      console.log("Verification did not complete:", e?.message ?? e);
      console.log("Retry with: npx hardhat verify --network sepolia", address);
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
