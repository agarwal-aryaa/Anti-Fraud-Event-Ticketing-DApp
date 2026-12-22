// Starts a deterministic Ganache chain matching .env.example (chainId 1337, port 7545).
require("dotenv").config();
const ganache = require("ganache");
const PORT = Number(process.env.GANACHE_PORT || 7545);
const MNEMONIC = process.env.GANACHE_MNEMONIC || "test test test test test test test test test test test junk";
const server = ganache.server({
  wallet: { mnemonic: MNEMONIC, totalAccounts: 10, defaultBalance: 1000 },
  chain: { chainId: 1337, networkId: 1337 },
  logging: { quiet: true },
  miner: { blockGasLimit: 30000000 },
});
server.listen(PORT, "127.0.0.1", (err) => {
  if (err) throw err;
  const accts = Object.entries(server.provider.getInitialAccounts());
  console.log(`Ganache running at http://127.0.0.1:${PORT}  (chainId 1337)\n`);
  accts.forEach(([a, v], i) => console.log(`(${i}) ${a}  private key: ${v.secretKey}`));
  console.log("\nMnemonic:", MNEMONIC);
  console.log("(0)=Admin  (1)=Organizer  (2)=Verifier  (3..9)=Attendees");
});
