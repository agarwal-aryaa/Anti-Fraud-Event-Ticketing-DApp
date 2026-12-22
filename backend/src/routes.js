const express = require("express");
const bcrypt = require("bcryptjs");
const rateLimit = require("express-rate-limit");
const { ethers, requireContract, contract, address, STATUS, lc, isAddr } = require("./chain");
const cfg = require("./config");
const { User, Event, Ticket, Tx, ScanLog } = require("./models");
const { wrap, auth, requireRole, sign, publicUser } = require("./middleware");
const { syncReceipt, reindex, enrichEvents } = require("./services");

const r = express.Router();
const bad = (m, s = 400) => Object.assign(new Error(m), { status: s });
const str = (v, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// ───────────── Public config ─────────────
r.get("/config", wrap(async (req, res) => {
  const c = contract; let chain = null;
  try { const n = await require("./chain").provider.getNetwork(); chain = Number(n.chainId); } catch {}
  res.json({ contractAddress: address || null, chainId: chain, qrTtlSeconds: cfg.qrTtlSeconds, adminWallet: c ? await c.admin().catch(() => null) : null });
}));

// ───────────── Auth ─────────────
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 100, standardHeaders: true, legacyHeaders: false, skip: () => process.env.NODE_ENV === "test" });

r.post("/auth/register", authLimiter, wrap(async (req, res) => {
  const name = str(req.body.name, 80), email = str(req.body.email, 200).toLowerCase(), password = typeof req.body.password === "string" ? req.body.password : "";
  const role = str(req.body.role, 20) || "attendee";
  if (name.length < 2) throw bad("Name must be at least 2 characters");
  if (!emailRe.test(email)) throw bad("Enter a valid email address");
  if (password.length < 8 || !/\d/.test(password) || !/[A-Za-z]/.test(password)) throw bad("Password needs 8+ characters with letters and numbers");
  if (!["attendee", "organizer", "verifier"].includes(role)) throw bad("Role must be attendee, organizer or verifier"); // admin can never self-register
  if (await User.findOne({ email })) throw bad("Email already registered", 409);
  const user = await User.create({ name, email, role, status: role === "attendee" ? "active" : "pending", passwordHash: await bcrypt.hash(password, 10) });
  res.status(201).json({ token: sign(user), user: publicUser(user) });
}));

r.post("/auth/login", authLimiter, wrap(async (req, res) => {
  const email = str(req.body.email, 200).toLowerCase(), password = typeof req.body.password === "string" ? req.body.password : "";
  const user = await User.findOne({ email });
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) throw bad("Invalid email or password", 401);
  if (user.status === "suspended") throw bad("Account suspended", 403);
  res.json({ token: sign(user), user: publicUser(user) });
}));

r.get("/auth/me", auth, wrap(async (req, res) => res.json({ user: publicUser(req.user) })));

// Wallet linking via signed challenge (proves control of the address)
r.post("/auth/wallet-nonce", auth, wrap(async (req, res) => {
  req.user.walletNonce = ethers.hexlify(ethers.randomBytes(16)); await req.user.save();
  res.json({ message: `Link wallet to Anti-Fraud Ticketing account ${req.user.id}\nNonce: ${req.user.walletNonce}` });
}));
r.post("/auth/link-wallet", auth, wrap(async (req, res) => {
  const { address: addr, signature } = req.body;
  if (!isAddr(addr) || typeof signature !== "string") throw bad("Address and signature required");
  if (!req.user.walletNonce) throw bad("Request a nonce first");
  const msg = `Link wallet to Anti-Fraud Ticketing account ${req.user.id}\nNonce: ${req.user.walletNonce}`;
  let signer; try { signer = ethers.verifyMessage(msg, signature); } catch { throw bad("Bad signature"); }
  if (lc(signer) !== lc(addr)) throw bad("Signature does not match wallet", 401);
  if (req.user.role === "admin" && lc(addr) !== lc(await requireContract().admin())) throw bad("Admin account must use the on-chain admin wallet", 403);
  const taken = await User.findOne({ wallet: lc(addr), _id: { $ne: req.user._id } });
  if (taken) throw bad("Wallet already linked to another account", 409);
  req.user.wallet = lc(addr); req.user.walletNonce = undefined; await req.user.save();
  res.json({ user: publicUser(req.user) });
}));

// ───────────── Chain sync (verifies tx on-chain, mirrors facts) ─────────────
r.post("/chain/sync", auth, wrap(async (req, res) => res.json(await syncReceipt(str(req.body.txHash, 80)))));

// ───────────── Events ─────────────
r.get("/events", wrap(async (req, res) => {
  const q = { hidden: false };
  const s = str(req.query.q, 100), cat = str(req.query.category, 40);
  if (s) q.$or = [{ name: new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") }, { venue: new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") }, { description: new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") }];
  if (cat && cat !== "All") q.category = cat;
  const docs = await Event.find(q).sort({ startTime: 1 }).limit(100);
  res.json({ events: await enrichEvents(docs) });
}));

// Create event metadata for an event that was created on-chain by the caller
r.post("/events", auth, requireRole("organizer"), wrap(async (req, res) => {
  const { receipt, events } = await syncReceipt(str(req.body.txHash, 80));
  const created = events.find((e) => e.name === "EventCreated");
  if (!created) throw bad("Transaction did not create an event");
  if (lc(created.args.organizer) !== req.user.wallet) throw bad("Event was not created by your linked wallet", 403);
  const doc = await Event.findOneAndUpdate({ chainEventId: Number(created.args.eventId) }, { $set: {
    description: str(req.body.description, 3000), venue: str(req.body.venue, 200), category: str(req.body.category, 40) || "General",
    imageUrl: /^https?:\/\//.test(str(req.body.imageUrl, 500)) ? str(req.body.imageUrl, 500) : "", organizerName: req.user.name,
  } }, { new: true });
  res.status(201).json({ event: (await enrichEvents([doc]))[0], receipt });
}));

r.get("/events/mine", auth, requireRole("organizer"), wrap(async (req, res) => {
  res.json({ events: await enrichEvents(await Event.find({ organizerWallet: req.user.wallet }).sort({ createdAt: -1 })) });
}));

r.get("/events/:id", wrap(async (req, res) => {
  const d = await Event.findOne({ chainEventId: Number(req.params.id) });
  if (!d || d.hidden) throw bad("Event not found", 404);
  res.json({ event: (await enrichEvents([d]))[0] });
}));

// Edit off-chain metadata (price/supply/cancel are on-chain and synced via /chain/sync)
r.patch("/events/:id", auth, requireRole("organizer"), wrap(async (req, res) => {
  const d = await Event.findOne({ chainEventId: Number(req.params.id) });
  if (!d || d.organizerWallet !== req.user.wallet) throw bad("Not your event", 403);
  for (const k of ["description", "venue", "category"]) if (req.body[k] !== undefined) d[k] = str(req.body[k], k === "description" ? 3000 : 200);
  if (req.body.imageUrl !== undefined) d.imageUrl = /^https?:\/\//.test(str(req.body.imageUrl, 500)) ? str(req.body.imageUrl, 500) : "";
  await d.save(); res.json({ event: (await enrichEvents([d]))[0] });
}));

r.get("/events/:id/attendees", auth, requireRole("organizer", "admin"), wrap(async (req, res) => {
  const id = Number(req.params.id); const d = await Event.findOne({ chainEventId: id });
  if (!d) throw bad("Event not found", 404);
  if (req.user.role === "organizer" && d.organizerWallet !== req.user.wallet) throw bad("Not your event", 403);
  const ids = (await requireContract().ticketsOfEvent(id)).map(Number);
  const out = await Promise.all(ids.map(async (tid) => {
    const t = await contract.getTicketInfo(tid);
    return { ticketId: tid, owner: t.owner, redeemed: t.redeemedAt > 0n, issuedAt: Number(t.issuedAt) };
  }));
  res.json({ tickets: out });
}));

// ───────────── Tickets (blockchain is the source of truth) ─────────────
r.get("/tickets/mine", auth, wrap(async (req, res) => {
  if (!req.user.wallet) return res.json({ tickets: [], needsWallet: true });
  const c = requireContract();
  const ids = (await c.ticketsOf(req.user.wallet)).map(Number);
  const tickets = await Promise.all(ids.map(async (id) => {
    const t = await c.getTicketInfo(id);
    const ev = await Event.findOne({ chainEventId: Number(t.eventId) });
    return { ticketId: id, eventId: Number(t.eventId), owner: t.owner, ticketHash: t.ticketHash, issuedAt: Number(t.issuedAt),
      redeemed: t.redeemedAt > 0n, redeemedAt: Number(t.redeemedAt) || null,
      event: ev && { name: ev.name, venue: ev.venue, startTime: ev.startTime, imageUrl: ev.imageUrl, cancelled: ev.cancelled } };
  }));
  res.json({ tickets: tickets.reverse() });
}));

// ───────────── Verification ─────────────
const qrMessage = (chainId, contractAddr, ticketId, eventId, ts) => `ANTIFRAUD-TICKET|${chainId}|${lc(contractAddr)}|${ticketId}|${eventId}|${ts}`;

r.post("/verify", auth, requireRole("verifier"), wrap(async (req, res) => {
  const c = requireContract();
  let p; try { p = typeof req.body.payload === "string" ? JSON.parse(req.body.payload) : req.body.payload; } catch { p = null; }
  const log = async (result, detail, ticketId, eventId) => ScanLog.create({ verifier: req.user._id, verifierWallet: req.user.wallet, chainTicketId: ticketId, chainEventId: eventId, result, detail });
  const reject = async (code, message, extra = {}) => { await log(code, message, extra.ticketId, extra.eventId); return res.json({ valid: false, code, message, canRedeem: false, ...extra }); };

  if (!p || !Number.isInteger(p.t) || p.t < 1 || !Number.isInteger(p.e) || !isAddr(p.o) || !/^0x[0-9a-fA-F]{64}$/.test(p.h || "") || !Number.isInteger(p.ts) || typeof p.s !== "string")
    return reject("MALFORMED_QR", "QR code is not a valid ticket");
  const now = Math.floor(Date.now() / 1000);
  if (p.ts > now + 60 || now - p.ts > cfg.qrTtlSeconds) return reject("QR_EXPIRED", "QR code expired — ask the attendee to refresh it", { ticketId: p.t });
  const chainId = Number((await require("./chain").provider.getNetwork()).chainId);
  let signer; try { signer = ethers.verifyMessage(qrMessage(chainId, await c.getAddress(), p.t, p.e, p.ts), p.s); } catch { signer = null; }
  if (!signer || lc(signer) !== lc(p.o)) return reject("BAD_SIGNATURE", "QR signature invalid — ticket data was tampered with or forged", { ticketId: p.t });

  const [status, eventId, owner] = await c.verifyTicket(p.t, p.o, p.h);
  const st = STATUS[Number(status)] || { code: "UNKNOWN", message: "Unknown status" };
  let ev = null;
  if (Number(eventId) > 0) { const d = await Event.findOne({ chainEventId: Number(eventId) }); ev = d && { id: d.chainEventId, name: d.name, venue: d.venue, startTime: d.startTime }; }
  const result = { valid: Number(status) === 0, code: st.code, message: st.message, ticketId: p.t, eventId: Number(eventId), owner, event: ev, canRedeem: Number(status) === 0,
    redeemArgs: Number(status) === 0 ? { ticketId: p.t, owner: p.o, ticketHash: p.h } : undefined };
  await log(st.code, st.message, p.t, Number(eventId));
  res.json(result);
}));

r.post("/verify/confirm", auth, requireRole("verifier"), wrap(async (req, res) => {
  const { events } = await syncReceipt(str(req.body.txHash, 80));
  const red = events.find((e) => e.name === "TicketRedeemed");
  if (!red) throw bad("Transaction is not a redemption");
  if (lc(red.args.verifier) !== req.user.wallet) throw bad("Redemption was not made by your wallet", 403);
  await ScanLog.create({ verifier: req.user._id, verifierWallet: req.user.wallet, chainTicketId: Number(red.args.ticketId), chainEventId: Number(red.args.eventId), result: "REDEEMED", detail: "Redeemed on-chain" });
  res.json({ redeemed: true, ticketId: Number(red.args.ticketId) });
}));

r.get("/verify/history", auth, requireRole("verifier"), wrap(async (req, res) => {
  res.json({ scans: await ScanLog.find({ verifier: req.user._id }).sort({ createdAt: -1 }).limit(50) });
}));

// ───────────── Organizer analytics ─────────────
r.get("/organizer/analytics", auth, requireRole("organizer"), wrap(async (req, res) => {
  const c = requireContract();
  const events = await enrichEvents(await Event.find({ organizerWallet: req.user.wallet }));
  const ids = events.map((e) => e.chainEventId);
  const txs = await Tx.find({ chainEventId: { $in: ids }, type: "TicketIssued" });
  const byEvent = events.map((e) => {
    const paid = txs.filter((t) => t.chainEventId === e.chainEventId && t.valueWei !== "0");
    const revenue = paid.reduce((a, t) => a + BigInt(t.valueWei), 0n);
    return { eventId: e.chainEventId, name: e.name, sold: e.sold, maxTickets: e.maxTickets, redeemed: e.redeemed, paidTickets: paid.length, revenueEth: ethers.formatEther(revenue), cancelled: e.cancelled };
  });
  const perDay = {};
  txs.forEach((t) => { const d = t.timestamp.toISOString().slice(0, 10); perDay[d] = (perDay[d] || 0) + 1; });
  const withdrawable = await c.proceeds(req.user.wallet);
  res.json({
    totals: { events: events.length, sold: byEvent.reduce((a, e) => a + e.sold, 0), redeemed: byEvent.reduce((a, e) => a + e.redeemed, 0),
      revenueEth: ethers.formatEther(byEvent.reduce((a, e) => a + ethers.parseEther(e.revenueEth), 0n)), withdrawableEth: ethers.formatEther(withdrawable) },
    byEvent, salesPerDay: Object.entries(perDay).sort().map(([date, count]) => ({ date, count })),
  });
}));

// ───────────── Admin ─────────────
const admin = [auth, requireRole("admin")];
r.get("/admin/users", ...admin, wrap(async (req, res) => res.json({ users: (await User.find().sort({ createdAt: -1 })).map(publicUser) })));

r.post("/admin/users/:id/approve", ...admin, wrap(async (req, res) => {
  const u = await User.findById(req.params.id); if (!u) throw bad("User not found", 404);
  if (!["organizer", "verifier"].includes(u.role)) throw bad("Only organizer/verifier accounts need approval");
  if (!u.wallet) throw bad("User has not linked a wallet yet");
  const c = requireContract();
  const has = u.role === "organizer" ? await c.isOrganizer(u.wallet) : await c.isVerifier(u.wallet);
  if (!has) throw bad(`Grant the ${u.role} role on-chain first (grantRole), then approve`, 409);
  u.status = "active"; await u.save(); res.json({ user: publicUser(u) });
}));

r.patch("/admin/users/:id/status", ...admin, wrap(async (req, res) => {
  const status = str(req.body.status, 20);
  if (!["active", "suspended", "pending"].includes(status)) throw bad("Invalid status");
  const u = await User.findById(req.params.id); if (!u) throw bad("User not found", 404);
  if (u.role === "admin") throw bad("Cannot change admin status", 403);
  u.status = status; await u.save(); res.json({ user: publicUser(u) });
}));

r.delete("/admin/users/:id", ...admin, wrap(async (req, res) => {
  const u = await User.findById(req.params.id); if (!u) throw bad("User not found", 404);
  if (u.role === "admin") throw bad("Cannot delete admin", 403);
  await u.deleteOne(); res.json({ deleted: true });
}));

r.get("/admin/events", ...admin, wrap(async (req, res) => res.json({ events: await enrichEvents(await Event.find().sort({ createdAt: -1 })) })));
r.patch("/admin/events/:id/hidden", ...admin, wrap(async (req, res) => {
  const d = await Event.findOneAndUpdate({ chainEventId: Number(req.params.id) }, { hidden: !!req.body.hidden }, { new: true });
  if (!d) throw bad("Event not found", 404); res.json({ event: d });
}));

r.get("/admin/transactions", ...admin, wrap(async (req, res) => res.json({ transactions: await Tx.find().sort({ blockNumber: -1, logIndex: -1 }).limit(200) })));

r.get("/admin/stats", ...admin, wrap(async (req, res) => {
  const c = requireContract();
  const [users, events, tickets, redeemed, scans, vol] = await Promise.all([
    User.aggregate([{ $group: { _id: "$role", n: { $sum: 1 } } }]), Event.countDocuments(), Ticket.countDocuments(), Ticket.countDocuments({ redeemedAt: { $ne: null } }),
    ScanLog.aggregate([{ $group: { _id: "$result", n: { $sum: 1 } } }]), Tx.find({ type: "TicketIssued", valueWei: { $ne: "0" } }),
  ]);
  res.json({
    users: Object.fromEntries(users.map((x) => [x._id, x.n])), dbEvents: events, dbTickets: tickets, dbRedeemed: redeemed,
    chain: { events: Number(await c.eventCount()), tickets: Number(await c.ticketCount()), contract: await c.getAddress() },
    scans: Object.fromEntries(scans.map((x) => [x._id, x.n])),
    volumeEth: ethers.formatEther(vol.reduce((a, t) => a + BigInt(t.valueWei), 0n)),
  });
}));
r.post("/admin/reindex", ...admin, wrap(async (req, res) => res.json(await reindex())));

module.exports = r;
