// Full-stack integration test: Express + MongoDB + Ganache + real wallet signatures.
// Needs a MongoDB (TEST_MONGO_URI, default mongodb://127.0.0.1:27017/antifraud_test). Skips if unreachable.
process.env.NODE_ENV = "test";
process.env.RPC_URL = "http://127.0.0.1:7777";
process.env.JWT_SECRET = "test_secret";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), path = require("path");
const ganache = require("ganache");
const mongoose = require("mongoose");
const request = require("supertest");
const bcrypt = require("bcryptjs");
const { ethers } = require("ethers");

const MNEMONIC = "test test test test test test test test test test test junk";
const MONGO = process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017/antifraud_test";
const { abi, bytecode } = JSON.parse(fs.readFileSync(path.join(__dirname, "../../build/EventTicketing.json"), "utf8"));

let server, provider, W = [], app, models, c, S = {};
const api = () => request(app);
const bearer = (t) => ({ Authorization: `Bearer ${t}` });
const send = async (wallet, fn, ...args) => { const tx = await c.connect(wallet)[fn](...args); return (await tx.wait()).hash; };

async function register(name, role, wallet) {
  const email = `${name.toLowerCase()}@test.io`;
  const res = await api().post("/api/auth/register").send({ name, email, password: "Passw0rd!", role });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const token = res.body.token;
  const n = await api().post("/api/auth/wallet-nonce").set(bearer(token));
  const signature = await wallet.signMessage(n.body.message);
  const l = await api().post("/api/auth/link-wallet").set(bearer(token)).send({ address: wallet.address, signature });
  assert.equal(l.status, 200, JSON.stringify(l.body));
  return token;
}
async function qrFor(wallet, ticket, ts = Math.floor(Date.now() / 1000)) {
  const cfgRes = await api().get("/api/config");
  const msg = `ANTIFRAUD-TICKET|${cfgRes.body.chainId}|${cfgRes.body.contractAddress.toLowerCase()}|${ticket.ticketId}|${ticket.eventId}|${ts}`;
  return JSON.stringify({ t: ticket.ticketId, e: ticket.eventId, o: ticket.owner, h: ticket.ticketHash, ts, s: await wallet.signMessage(msg) });
}

test.before(async () => {
  try { await mongoose.connect(MONGO, { serverSelectionTimeoutMS: 2500 }); } catch (e) { console.log("MongoDB unavailable — skipping API tests:", e.message); process.exit(0); }
  await mongoose.connection.dropDatabase();
  server = ganache.server({ logging: { quiet: true }, chain: { chainId: 1337 }, wallet: { mnemonic: MNEMONIC, totalAccounts: 8, defaultBalance: 1000 } });
  await server.listen(7777);
  provider = new ethers.JsonRpcProvider("http://127.0.0.1:7777", undefined, { cacheTimeout: -1 });
  W = [0, 1, 2, 3, 4, 5].map((i) => ethers.HDNodeWallet.fromPhrase(MNEMONIC, undefined, `m/44'/60'/0'/0/${i}`).connect(provider));
  const deployed = await new ethers.ContractFactory(abi, bytecode, W[0]).deploy(); await deployed.waitForDeployment();
  process.env.CONTRACT_ADDRESS = await deployed.getAddress();
  c = deployed;
  app = require("../src/app"); models = require("../src/models");
  await models.User.create({ name: "Admin", email: "admin@test.io", role: "admin", status: "active", wallet: W[0].address.toLowerCase(), passwordHash: await bcrypt.hash("Admin@12345", 4) });
});
test.after(async () => { await mongoose.disconnect(); await server?.close(); });

test("auth: registration validation, duplicate email, admin self-registration blocked, login", async () => {
  assert.equal((await api().post("/api/auth/register").send({ name: "X", email: "bad", password: "short" })).status, 400);
  assert.equal((await api().post("/api/auth/register").send({ name: "Mallory", email: "m@test.io", password: "Passw0rd!", role: "admin" })).status, 400);
  S.alice = await register("Alice", "attendee", W[3]);
  assert.equal((await api().post("/api/auth/register").send({ name: "Alice", email: "alice@test.io", password: "Passw0rd!" })).status, 409);
  assert.equal((await api().post("/api/auth/login").send({ email: "alice@test.io", password: "wrong" })).status, 401);
  const ok = await api().post("/api/auth/login").send({ email: "admin@test.io", password: "Admin@12345" });
  assert.equal(ok.status, 200); S.admin = ok.body.token;
  assert.equal((await api().get("/api/auth/me")).status, 401);
});

test("wallet link: forged signature rejected, wallet cannot be reused", async () => {
  const t = (await api().post("/api/auth/register").send({ name: "Eve", email: "eve@test.io", password: "Passw0rd!" })).body.token;
  const n = await api().post("/api/auth/wallet-nonce").set(bearer(t));
  const badSig = await W[5].signMessage(n.body.message); // signed by someone else
  assert.equal((await api().post("/api/auth/link-wallet").set(bearer(t)).send({ address: W[4].address, signature: badSig })).status, 401);
  const sig = await W[3].signMessage(n.body.message);   // Alice's wallet, validly signed — but already linked
  assert.equal((await api().post("/api/auth/link-wallet").set(bearer(t)).send({ address: W[3].address, signature: sig })).status, 409);
});

test("role gating: pending organizer/verifier blocked until admin grants on-chain role + approves", async () => {
  S.org = await register("Olivia", "organizer", W[1]);
  S.ver = await register("Victor", "verifier", W[2]);
  assert.equal((await api().get("/api/events/mine").set(bearer(S.org))).status, 403);       // pending
  const u = await models.User.findOne({ email: "olivia@test.io" });
  assert.equal((await api().post(`/api/admin/users/${u.id}/approve`).set(bearer(S.admin))).status, 409); // no on-chain role yet
  assert.equal((await api().post(`/api/admin/users/${u.id}/approve`).set(bearer(S.alice))).status, 403); // not admin
  await send(W[0], "grantRole", W[1].address, 1); await send(W[0], "grantRole", W[2].address, 2);
  assert.equal((await api().post(`/api/admin/users/${u.id}/approve`).set(bearer(S.admin))).status, 200);
  const v = await models.User.findOne({ email: "victor@test.io" });
  assert.equal((await api().post(`/api/admin/users/${v.id}/approve`).set(bearer(S.admin))).status, 200);
  assert.equal((await api().get("/api/events/mine").set(bearer(S.org))).status, 200);
});

test("organizer creates event on-chain; backend verifies tx and stores metadata", async () => {
  const start = Math.floor(Date.now() / 1000) + 86400;
  const hash = await send(W[1], "createEvent", "Neon Nights", ethers.parseEther("0.1"), 2, start);
  assert.equal((await api().post("/api/events").set(bearer(S.alice)).send({ txHash: hash })).status, 403);   // attendee can't
  assert.equal((await api().post("/api/events").set(bearer(S.org)).send({ txHash: "0x123" })).status, 400);
  const res = await api().post("/api/events").set(bearer(S.org)).send({ txHash: hash, description: "Live music", venue: "Hall A", category: "Music" });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.event.chainEventId, 1);
  assert.equal(res.body.event.priceEth, "0.1");
  const list = await api().get("/api/events?q=neon");
  assert.equal(list.body.events.length, 1);
  assert.equal(list.body.events[0].maxTickets, 2);
});

test("booking → QR → verify → redeem → duplicate scan rejected", async () => {
  const buy = await send(W[3], "buyTicket", 1, { value: ethers.parseEther("0.1") });
  assert.equal((await api().post("/api/chain/sync").set(bearer(S.alice)).send({ txHash: buy })).status, 200);
  const mine = await api().get("/api/tickets/mine").set(bearer(S.alice));
  assert.equal(mine.body.tickets.length, 1);
  const t = mine.body.tickets[0]; assert.equal(t.redeemed, false);

  // verifier cannot be an attendee
  assert.equal((await api().post("/api/verify").set(bearer(S.alice)).send({ payload: "{}" })).status, 403);

  const qr = await qrFor(W[3], t);
  const v1 = await api().post("/api/verify").set(bearer(S.ver)).send({ payload: qr });
  assert.equal(v1.body.valid, true, JSON.stringify(v1.body)); assert.equal(v1.body.event.name, "Neon Nights");

  // an attendee (not a verifier) cannot redeem on-chain
  await assert.rejects(c.connect(W[3]).redeemTicket.staticCall(t.ticketId, t.owner, t.ticketHash), (e) => e.reason === "Only verifier");

  const redeem = await send(W[2], "redeemTicket", v1.body.redeemArgs.ticketId, v1.body.redeemArgs.owner, v1.body.redeemArgs.ticketHash);
  assert.equal((await api().post("/api/verify/confirm").set(bearer(S.ver)).send({ txHash: redeem })).body.redeemed, true);

  const v2 = await api().post("/api/verify").set(bearer(S.ver)).send({ payload: qr });
  assert.equal(v2.body.valid, false); assert.equal(v2.body.code, "ALREADY_REDEEMED");
  await assert.rejects(c.connect(W[2]).redeemTicket.staticCall(t.ticketId, t.owner, t.ticketHash), (e) => /Already redeemed/.test(e.reason));
  assert.equal((await api().get("/api/tickets/mine").set(bearer(S.alice))).body.tickets[0].redeemed, true);
});

test("tampering: forged signature, edited owner, wrong hash, expired QR, garbage, unknown ticket", async () => {
  const t = (await api().get("/api/tickets/mine").set(bearer(S.alice))).body.tickets[0];
  const verify = async (p) => (await api().post("/api/verify").set(bearer(S.ver)).send({ payload: p })).body;
  assert.equal((await verify(await qrFor(W[5], t))).code, "BAD_SIGNATURE");                    // signed by wrong wallet
  const good = JSON.parse(await qrFor(W[3], t)); good.o = W[5].address;
  assert.equal((await verify(JSON.stringify(good))).code, "BAD_SIGNATURE");                    // owner edited
  assert.equal((await verify(await qrFor(W[3], t, Math.floor(Date.now() / 1000) - 3600))).code, "QR_EXPIRED");
  assert.equal((await verify("not json")).code, "MALFORMED_QR");
  const hashEdited = JSON.parse(await qrFor(W[3], t)); hashEdited.h = ethers.ZeroHash;
  assert.equal((await verify(JSON.stringify(hashEdited))).code, "HASH_MISMATCH");
  assert.equal((await verify(await qrFor(W[3], { ...t, ticketId: 999 }))).code, "NOT_FOUND");
});

test("supply limit and sold-out reflected through API", async () => {
  await send(W[1], "issueTicket", 1, W[4].address);                       // 2nd of 2
  await assert.rejects(c.connect(W[3]).buyTicket.staticCall(1, { value: ethers.parseEther("0.1") }), (e) => e.reason === "Sold out");
  const ev = await api().get("/api/events/1");
  assert.equal(ev.body.event.sold, 2);
});

test("access control: cross-role and cross-tenant endpoints", async () => {
  assert.equal((await api().get("/api/admin/users").set(bearer(S.alice))).status, 403);
  assert.equal((await api().get("/api/admin/stats").set(bearer(S.org))).status, 403);
  assert.equal((await api().get("/api/organizer/analytics").set(bearer(S.alice))).status, 403);
  assert.equal((await api().get("/api/organizer/analytics").set(bearer(S.ver))).status, 403);
  assert.equal((await api().get("/api/events/1/attendees").set(bearer(S.alice))).status, 403);
  assert.equal((await api().get("/api/events/1/attendees").set(bearer(S.org))).status, 200);
  assert.equal((await api().post("/api/verify").set(bearer(S.org)).send({ payload: "{}" })).status, 403);
  assert.equal((await api().get("/api/admin/users")).status, 401);
  assert.equal((await api().get("/api/admin/users").set(bearer("garbage.token.here"))).status, 401);
  const o2 = await register("Oscar", "organizer", W[4]);                  // second organizer, never granted on-chain
  assert.equal((await api().get("/api/events/mine").set(bearer(o2))).status, 403);
});

test("revoked on-chain verifier is locked out of the API (blockchain is source of truth)", async () => {
  await send(W[0], "revokeRole", W[2].address, 2);
  assert.equal((await api().post("/api/verify").set(bearer(S.ver)).send({ payload: "{}" })).status, 403);
  await send(W[0], "grantRole", W[2].address, 2);
  assert.equal((await api().post("/api/verify").set(bearer(S.ver)).send({ payload: "{}" })).status, 200);
});

test("analytics, admin stats/transactions and reindex from chain", async () => {
  const an = await api().get("/api/organizer/analytics").set(bearer(S.org));
  assert.equal(an.status, 200); assert.equal(an.body.totals.sold, 2); assert.equal(an.body.totals.redeemed, 1);
  assert.equal(an.body.totals.revenueEth, "0.1"); assert.equal(an.body.totals.withdrawableEth, "0.1");
  const st = await api().get("/api/admin/stats").set(bearer(S.admin));
  assert.equal(st.body.chain.tickets, 2); assert.ok(st.body.scans.ALREADY_REDEEMED >= 1);
  assert.ok((await api().get("/api/admin/transactions").set(bearer(S.admin))).body.transactions.length >= 3);
  await models.Event.deleteMany({}); await models.Ticket.deleteMany({}); await models.Tx.deleteMany({});
  const ri = await api().post("/api/admin/reindex").set(bearer(S.admin));
  assert.equal(ri.status, 200);
  assert.equal(await models.Ticket.countDocuments(), 2);
  assert.equal((await models.Ticket.findOne({ chainTicketId: 1 })).redeemTxHash.length, 66);
});
