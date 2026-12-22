// Read-only chain access. The backend never holds private keys: all state-changing
// transactions are signed by users' wallets (MetaMask); the backend only verifies them.
const fs = require("fs"), path = require("path");
const { ethers } = require("ethers");
const cfg = require("./config");

let artifact = {};
const file = path.join(__dirname, "contract/EventTicketing.json");
if (fs.existsSync(file)) artifact = JSON.parse(fs.readFileSync(file, "utf8"));
const address = process.env.CONTRACT_ADDRESS || artifact.address;
const abi = artifact.abi || JSON.parse(fs.readFileSync(path.join(__dirname, "../../abi/EventTicketing.abi.json"), "utf8"));
const iface = new ethers.Interface(abi);
const provider = new ethers.JsonRpcProvider(cfg.rpcUrl, undefined, { staticNetwork: false, polling: false });
const contract = address ? new ethers.Contract(address, abi, provider) : null;

const STATUS = {
  0: { code: "VALID", message: "Valid ticket" },
  1: { code: "NOT_FOUND", message: "Ticket does not exist on-chain" },
  2: { code: "ALREADY_REDEEMED", message: "Duplicate scan: ticket already redeemed" },
  3: { code: "OWNER_MISMATCH", message: "Ticket owner does not match QR (tampered)" },
  4: { code: "EVENT_CANCELLED", message: "Event was cancelled" },
  5: { code: "HASH_MISMATCH", message: "Ticket fingerprint mismatch (forged)" },
};
function requireContract() { if (!contract) throw Object.assign(new Error("Contract not deployed. Run `npm run deploy`."), { status: 503 }); return contract; }
const lc = (a) => String(a || "").toLowerCase();
const isAddr = (a) => typeof a === "string" && ethers.isAddress(a);

module.exports = { provider, contract, iface, abi, address, STATUS, requireContract, lc, isAddr, ethers };
