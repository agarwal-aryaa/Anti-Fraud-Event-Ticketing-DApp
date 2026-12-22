// Creates the admin account (idempotent). Admin wallet must be the on-chain admin (Ganache account 0).
const mongoose = require("mongoose"), bcrypt = require("bcryptjs");
const cfg = require("./config");
const { User } = require("./models");
let deployedAdmin; try { deployedAdmin = require("./contract/EventTicketing.json").adminAddress; } catch {}
(async () => {
  await mongoose.connect(cfg.mongoUri);
  const email = cfg.adminEmail.toLowerCase();
  let u = await User.findOne({ email });
  if (!u) u = await User.create({ name: "Platform Admin", email, role: "admin", status: "active", wallet: (deployedAdmin || cfg.adminWallet).toLowerCase(), passwordHash: await bcrypt.hash(cfg.adminPassword, 10) });
  else { u.role = "admin"; u.status = "active"; u.wallet = (deployedAdmin || cfg.adminWallet).toLowerCase(); await u.save(); }
  console.log(`Admin ready: ${email} / (password from .env)  wallet ${u.wallet}`);
  await mongoose.disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
