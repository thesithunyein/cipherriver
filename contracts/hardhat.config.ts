import "@fhevm/hardhat-plugin";
import "@nomicfoundation/hardhat-ethers";
import "@nomicfoundation/hardhat-chai-matchers";
import "@nomicfoundation/hardhat-verify";
import "dotenv/config";
import type { HardhatUserConfig } from "hardhat/config";

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.27",
    settings: {
      optimizer: { enabled: true, runs: 800 },
      evmVersion: "cancun",
      metadata: { bytecodeHash: "none" },
    },
  },
  networks: {
    hardhat: {
      chainId: 31337,
      blockGasLimit: 60_000_000,
    },
    sepolia: {
      url: process.env.SEPOLIA_RPC_URL ?? "",
      accounts: process.env.DEPLOYER_PRIVATE_KEY ? [process.env.DEPLOYER_PRIVATE_KEY] : [],
    },
  },
  etherscan: {
    // Etherscan API V2 key (free): https://etherscan.io/myapikey
    apiKey: process.env.ETHERSCAN_API_KEY ?? "",
  },
  sourcify: {
    // hardhat-verify still calls the removed Sourcify v1 API; disable the noisy failure.
    enabled: false,
  },
  mocha: {
    timeout: 240000,
  },
};

export default config;
