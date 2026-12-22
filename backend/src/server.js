const mongoose = require("mongoose");
const cfg = require("./config");
const app = require("./app");
const { reindex } = require("./services");
const { address } = require("./chain");

(async () => {
  await mongoose.connect(cfg.mongoUri);
  console.log("MongoDB connected");
  if (address) {
    try { const r = await reindex(); console.log(`Reindexed from chain: ${r.logsApplied} logs, ${r.events} events`); }
    catch (e) { console.warn("Chain reindex skipped:", e.message, "(is Ganache running & contract deployed?)"); }
  } else console.warn("No contract address — run `npm run deploy` from the project root.");
  app.listen(cfg.port, () => console.log(`API listening on http://localhost:${cfg.port}`));
})().catch((e) => { console.error("Startup failed:", e.message); process.exit(1); });
