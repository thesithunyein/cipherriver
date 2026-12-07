import { ethers } from "hardhat";

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Deploying CipherRiverTable with", deployer.address);

  const table = await ethers.deployContract("CipherRiverTable");
  await table.waitForDeployment();

  const address = await table.getAddress();
  console.log("CipherRiverTable deployed to:", address);
  console.log("Set VITE_TABLE_ADDRESS=" + address + " in web/.env.local");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
