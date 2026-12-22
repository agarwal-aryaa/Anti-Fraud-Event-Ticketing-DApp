// Mirrors on-chain facts into MongoDB (idempotent). The DB is a cache + metadata store;
// reindex() rebuilds everything chain-derived from logs, so the blockchain stays authoritative.
const { ethers, iface, provider, requireContract, lc } = require("./chain");
const { Event, Ticket, Tx, User } = require("./models");

async function applyLog(parsed, log, txInfo, block) {
  const a = parsed.args, ts = block ? new Date(block.timestamp * 1000) : new Date();
  const base = { hash: log.transactionHash, logIndex: log.index, type: parsed.name, from: lc(txInfo?.from), blockNumber: log.blockNumber, timestamp: ts };
  switch (parsed.name) {
    case "EventCreated": {
      const id = Number(a.eventId);
      const organizer = lc(a.organizer);
      const u = await User.findOne({ wallet: organizer });
      await Event.updateOne({ chainEventId: id }, { $set: {
        name: a.name, organizerWallet: organizer, organizerName: u?.name, priceWei: a.price.toString(),
        maxTickets: Number(a.maxTickets), startTime: new Date(Number(a.startTime) * 1000), txHash: log.transactionHash,
      } }, { upsert: true });
      await Tx.updateOne({ hash: base.hash, logIndex: base.logIndex }, { $set: { ...base, chainEventId: id } }, { upsert: true });
      break;
    }
    case "EventUpdated":
      await Event.updateOne({ chainEventId: Number(a.eventId) }, { $set: { priceWei: a.price.toString(), maxTickets: Number(a.maxTickets), salesOpen: a.salesOpen } });
      await Tx.updateOne({ hash: base.hash, logIndex: base.logIndex }, { $set: { ...base, chainEventId: Number(a.eventId) } }, { upsert: true });
      break;
    case "EventCancelled":
      await Event.updateOne({ chainEventId: Number(a.eventId) }, { $set: { cancelled: true, salesOpen: false } });
      await Tx.updateOne({ hash: base.hash, logIndex: base.logIndex }, { $set: { ...base, chainEventId: Number(a.eventId) } }, { upsert: true });
      break;
    case "TicketIssued": {
      const c = requireContract(); const tid = Number(a.ticketId);
      const paid = a.paid; const value = paid ? (txInfo?.value ?? 0n).toString() : "0";
      await Ticket.updateOne({ chainTicketId: tid }, { $set: {
        chainEventId: Number(a.eventId), ownerWallet: lc(a.owner), ticketHash: a.ticketHash, paid, txHash: log.transactionHash, issuedAt: ts,
      } }, { upsert: true });
      await Event.updateOne({ chainEventId: Number(a.eventId) }, { $inc: { sold: 0 } });
      await Tx.updateOne({ hash: base.hash, logIndex: base.logIndex }, { $set: { ...base, chainEventId: Number(a.eventId), chainTicketId: tid, valueWei: value } }, { upsert: true });
      break;
    }
    case "TicketRedeemed":
      await Ticket.updateOne({ chainTicketId: Number(a.ticketId) }, { $set: { redeemedAt: ts, redeemedBy: lc(a.verifier), redeemTxHash: log.transactionHash } });
      await Tx.updateOne({ hash: base.hash, logIndex: base.logIndex }, { $set: { ...base, chainEventId: Number(a.eventId), chainTicketId: Number(a.ticketId) } }, { upsert: true });
      break;
    case "RoleGranted":
    case "RoleRevoked":
      await Tx.updateOne({ hash: base.hash, logIndex: base.logIndex }, { $set: base }, { upsert: true });
      break;
    case "ProceedsWithdrawn":
      await Tx.updateOne({ hash: base.hash, logIndex: base.logIndex }, { $set: { ...base, valueWei: a.amount.toString() } }, { upsert: true });
      break;
    default: break;
  }
}

/** Refresh live counters (sold/redeemed/cancelled/price) of an event straight from the chain. */
async function refreshEvent(chainEventId) {
  const e = await requireContract().getEventInfo(chainEventId);
  await Event.updateOne({ chainEventId }, { $set: { sold: Number(e.sold), redeemed: Number(e.redeemed), priceWei: e.price.toString(), maxTickets: Number(e.maxTickets), cancelled: e.cancelled, salesOpen: e.salesOpen } });
}

/** Verify a user-submitted tx hash against the chain and mirror every contract log in it. */
async function syncReceipt(txHash) {
  const c = requireContract();
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash || "")) throw Object.assign(new Error("Invalid transaction hash"), { status: 400 });
  const receipt = await provider.getTransactionReceipt(txHash);
  if (!receipt) throw Object.assign(new Error("Transaction not found or not yet mined"), { status: 404 });
  if (receipt.status !== 1) throw Object.assign(new Error("Transaction failed on-chain"), { status: 400 });
  if (lc(receipt.to) !== lc(await c.getAddress())) throw Object.assign(new Error("Transaction is not addressed to the ticketing contract"), { status: 400 });
  const [tx, block] = await Promise.all([provider.getTransaction(txHash), provider.getBlock(receipt.blockNumber)]);
  const events = [];
  for (const log of receipt.logs) {
    if (lc(log.address) !== lc(await c.getAddress())) continue;
    let parsed; try { parsed = iface.parseLog(log); } catch { continue; }
    await applyLog(parsed, log, tx, block);
    events.push({ name: parsed.name, args: Object.fromEntries(Object.entries(parsed.args.toObject()).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v])) });
    if (parsed.args.eventId !== undefined) await refreshEvent(Number(parsed.args.eventId));
  }
  return { receipt: { hash: txHash, from: receipt.from, blockNumber: receipt.blockNumber }, events };
}

/** Rebuild chain-derived collections from contract logs (startup + admin endpoint). */
async function reindex() {
  const c = requireContract();
  const logs = await provider.getLogs({ address: await c.getAddress(), fromBlock: 0, toBlock: "latest" });
  let n = 0;
  for (const log of logs) {
    let parsed; try { parsed = iface.parseLog(log); } catch { continue; }
    const [tx, block] = await Promise.all([provider.getTransaction(log.transactionHash), provider.getBlock(log.blockNumber)]);
    await applyLog(parsed, log, tx, block); n++;
  }
  const count = Number(await c.eventCount());
  for (let i = 1; i <= count; i++) await refreshEvent(i);
  return { logsApplied: n, events: count };
}

/** Live on-chain event data merged over DB metadata. */
async function enrichEvents(docs) {
  const c = requireContract();
  return Promise.all(docs.map(async (d) => {
    const o = d.toObject ? d.toObject() : d;
    try {
      const e = await c.getEventInfo(o.chainEventId);
      Object.assign(o, { sold: Number(e.sold), redeemed: Number(e.redeemed), maxTickets: Number(e.maxTickets), priceWei: e.price.toString(), cancelled: e.cancelled, salesOpen: e.salesOpen, onchain: true });
    } catch { o.onchain = false; }
    o.priceEth = ethers.formatEther(o.priceWei || "0");
    return o;
  }));
}

module.exports = { syncReceipt, reindex, enrichEvents, refreshEvent };
