// Demo data: users linked to Ganache accounts 1-4 + three sample events created on-chain.
// Safe to re-run. Requires Ganache running, contract deployed and MongoDB up.
const mongoose = require("mongoose"), bcrypt = require("bcryptjs");
const cfg = require("./config");
const { User, Event } = require("./models");
const { provider, requireContract, lc } = require("./chain");
const { reindex } = require("./services");
const { ethers } = require("ethers");

(async () => {
  await mongoose.connect(cfg.mongoUri);
  await require("child_process").execFileSync(process.execPath, [require("path").join(__dirname, "seed.js")], { stdio: "inherit" });
  const accts = await provider.listAccounts();
  const hash = await bcrypt.hash("Demo@12345", 10);
  const people = [["Olivia Organizer", "organizer@demo.local", "organizer", 1], ["Victor Verifier", "verifier@demo.local", "verifier", 2], ["Alice Attendee", "alice@demo.local", "attendee", 3], ["Bob Attendee", "bob@demo.local", "attendee", 4]];
  for (const [name, email, role, i] of people) {
    await User.updateOne({ email }, { $set: { name, role, status: "active", wallet: lc(accts[i].address), passwordHash: hash } }, { upsert: true });
  }
  const c = requireContract();
  if (Number(await c.eventCount()) === 0) {
    const org = c.connect(await provider.getSigner(1));
    const now = Math.floor(Date.now() / 1000), day = 86400;
    const samples = [
      ["Neon Nights Live", "Music", "Aurora Hall", "An all-night electronic showcase with three stages and visual installations.", "0.05", 150, 7],
      ["Chain & Code Summit", "Conference", "Innovation Centre", "A one-day conference on blockchain, security and the future of digital identity.", "0.1", 60, 14],
      ["Community Open Mic (free)", "Theatre", "The Old Courthouse", "Free entry. Poetry, stand-up and music — blockchain-checked so every seat is real.", "0", 3, 21],
    ];
    for (const [name, , , , price, max, d] of samples) await (await org.createEvent(name, ethers.parseEther(price), max, now + d * day)).wait();
    await reindex();
    for (const [i, [, category, venue, description]] of samples.entries()) await Event.updateOne({ chainEventId: i + 1 }, { $set: { category, venue, description, organizerName: "Olivia Organizer" } });
  } else await reindex();
  console.log("Demo ready. Password for all demo users: Demo@12345\n  organizer@demo.local (acct 1)  verifier@demo.local (acct 2)  alice@demo.local (acct 3)  bob@demo.local (acct 4)");
  await mongoose.disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
