import { ethers } from "hardhat";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

async function main() {
  const [deployer] = await ethers.getSigners();
  const net = await ethers.provider.getNetwork();
  console.log("Deploying CipherRiverTable with", deployer.address, "on chain", net.chainId);

  const table = await ethers.deployContract("CipherRiverTable");
  const tx = table.deploymentTransaction();
  await table.waitForDeployment();

  const address = await table.getAddress();
  const record = {
    network: net.name === "unknown" ? String(net.chainId) : net.name,
    chainId: Number(net.chainId),
    address,
    deployer: deployer.address,
    txHash: tx?.hash ?? null,
    deployedAt: new Date().toISOString(),
  };

  const dir = join(__dirname, "..", "deployments");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${record.network}.json`);
  writeFileSync(file, JSON.stringify(record, null, 2) + "\n");

  console.log("CipherRiverTable deployed to:", address);
  console.log("Deployment record written to:", file);
  console.log("Sepolia explorer: https://sepolia.etherscan.io/address/" + address);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
