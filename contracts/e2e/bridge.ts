import { ethers, fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

// Serves ../../site and answers the page's FHE calls with the local FHEVM mock.
// Run against a local node: `npx hardhat node`, then
// `npx hardhat run e2e/bridge.ts --network localhost` (from contracts/).
const SITE = path.resolve(__dirname, "..", "..", "site");
const PORT = Number(process.env.E2E_PORT || 8099);
const conv = (x: any) => JSON.parse(JSON.stringify(x, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "application/javascript", ".json": "application/json", ".cjs": "application/javascript" };

async function main() {
  await fhevm.initializeCLIApi();
  const lobby = await ethers.deployContract("CipherRiverLobby");
  await lobby.waitForDeployment();
  await fhevm.assertCoprocessorInitialized(lobby, "CipherRiverLobby");
  const address = await lobby.getAddress();
  const deployBlock = await ethers.provider.getBlockNumber();
  const [acct] = await ethers.getSigners();

  http
    .createServer(async (req, res) => {
      try {
        const url = (req.url || "/").split("?")[0];
        if (url === "/__config") {
          res.writeHead(200, { "content-type": "application/json" });
          return res.end(JSON.stringify({ address, deployBlock, account: acct.address }));
        }
        if (url === "/__fhe" && req.method === "POST") {
          let body = "";
          for await (const c of req) body += c;
          const { method, args } = JSON.parse(body);
          try {
            let out: any;
            if (method === "generateKeypair") out = { publicKey: "11".repeat(32), privateKey: "22".repeat(32) };
            else if (method === "createEIP712") {
              const [publicKey, contractAddresses, startTimestamp, durationDays] = args;
              out = {
                domain: { name: "Decryption", version: "1", chainId: 31337, verifyingContract: "0x0000000000000000000000000000000000000001" },
                types: {
                  UserDecryptRequestVerification: [
                    { name: "publicKey", type: "bytes" },
                    { name: "contractAddresses", type: "address[]" },
                    { name: "startTimestamp", type: "uint256" },
                    { name: "durationDays", type: "uint256" },
                    { name: "extraData", type: "bytes" },
                  ],
                },
                primaryType: "UserDecryptRequestVerification",
                message: { publicKey: "0x" + publicKey, contractAddresses, startTimestamp: String(startTimestamp), durationDays: String(durationDays), extraData: "0x00" },
              };
            } else if (method === "userDecrypt") {
              const [pairs, , , , , userAddress] = args;
              out = {};
              for (const p of pairs) {
                const cfg = await fhevm.getCoprocessorConfig(p.contractAddress);
                const acl = new ethers.Contract(cfg.ACLAddress, ["function isAllowed(bytes32,address) view returns (bool)"], ethers.provider);
                if (!(await acl.isAllowed(p.handle, userAddress)) || !(await acl.isAllowed(p.handle, p.contractAddress))) {
                  throw new Error(`ACL: ${userAddress} is not allowed to decrypt ${p.handle}`);
                }
                out[p.handle] = await fhevm.debugger.decryptEuint(FhevmType.euint8, p.handle);
              }
            } else out = await (fhevm as any)[method](...args);
            res.writeHead(200, { "content-type": "application/json" });
            return res.end(JSON.stringify({ ok: conv(out) }));
          } catch (e: any) {
            res.writeHead(200, { "content-type": "application/json" });
            return res.end(JSON.stringify({ error: String(e?.message || e) }));
          }
        }
        const file = path.join(SITE, url === "/" ? "index.html" : url);
        if (!file.startsWith(SITE) || !fs.existsSync(file)) {
          res.writeHead(404);
          return res.end("nf");
        }
        res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
        fs.createReadStream(file).pipe(res);
      } catch (e: any) {
        res.writeHead(500);
        res.end(String(e));
      }
    })
    .listen(PORT, "127.0.0.1");
  console.log(`READY lobby=${address} block=${deployBlock} account=${acct.address} url=http://127.0.0.1:${PORT}/index.html`);
  await new Promise(() => {});
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
