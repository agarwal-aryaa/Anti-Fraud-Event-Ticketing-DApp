// Compiles contracts/EventTicketing.sol with solc-js -> build/ and abi/.
const fs = require("fs"), path = require("path"), solc = require("solc");
const root = path.join(__dirname, "..");
const src = fs.readFileSync(path.join(root, "contracts/EventTicketing.sol"), "utf8");
const input = {
  language: "Solidity",
  sources: { "EventTicketing.sol": { content: src } },
  settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "paris", outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
};
const out = JSON.parse(solc.compile(JSON.stringify(input)));
const errs = out.errors || [];
errs.filter(e => e.severity === "warning").forEach(e => console.warn(e.formattedMessage));
if (errs.some(e => e.severity === "error")) { errs.filter(e => e.severity === "error").forEach(e => console.error(e.formattedMessage)); process.exit(1); }
const c = out.contracts["EventTicketing.sol"].EventTicketing;
fs.mkdirSync(path.join(root, "build"), { recursive: true });
fs.mkdirSync(path.join(root, "abi"), { recursive: true });
fs.writeFileSync(path.join(root, "build/EventTicketing.json"), JSON.stringify({ abi: c.abi, bytecode: "0x" + c.evm.bytecode.object }, null, 2));
fs.writeFileSync(path.join(root, "abi/EventTicketing.abi.json"), JSON.stringify(c.abi, null, 2));
console.log("Compiled EventTicketing -> build/EventTicketing.json, abi/EventTicketing.abi.json");
