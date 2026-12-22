// Deploys to Ganache, assigns demo roles, writes ABI + address for backend and frontend.
require("dotenv").config();
const fs = require("fs"), path = require("path"), { ethers } = require("ethers");
const root = path.join(__dirname, "..");
(async () => {
  const buildFile = path.join(root, "build/EventTicketing.json");
  if (!fs.existsSync(buildFile)) throw new Error("Run `npm run compile` first.");
  const { abi, bytecode } = JSON.parse(fs.readFileSync(buildFile, "utf8"));
  const rpc = process.env.RPC_URL || "http://127.0.0.1:7545";
  const provider = new ethers.JsonRpcProvider(rpc);
  let net;
  try { net = await provider.getNetwork(); } catch { throw new Error(`Cannot reach Ganache at ${rpc}. Start it with: npm run ganache`); }
  const signer = await provider.getSigner(0); // Ganache account 0 -> admin
  console.log("Deploying from admin:", await signer.getAddress());
  const contract = await new ethers.ContractFactory(abi, bytecode, signer).deploy();
  const receipt = await contract.deploymentTransaction().wait();
  const address = await contract.getAddress();
  console.log("EventTicketing deployed at", address);

  const accounts = await provider.listAccounts();
  if (process.env.SEED_DEMO_ROLES !== "false" && accounts.length > 2) {
    await (await contract.grantRole(accounts[1].address, 1)).wait();
    await (await contract.grantRole(accounts[2].address, 2)).wait();
    console.log("Granted ORGANIZER ->", accounts[1].address, "\nGranted VERIFIER  ->", accounts[2].address);
  }
  const artifact = { address, chainId: Number(net.chainId), deployBlock: receipt.blockNumber, rpcUrl: rpc, adminAddress: accounts[0].address, abi };
  for (const dir of ["deployments", "backend/src/contract", "frontend/src/contract"]) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
    fs.writeFileSync(path.join(root, dir, "EventTicketing.json"), JSON.stringify(artifact, null, 2));
  }
  console.log("Wrote ABI + address to deployments/, backend/src/contract/, frontend/src/contract/");
})().catch(e => { console.error(e.message); process.exit(1); });
