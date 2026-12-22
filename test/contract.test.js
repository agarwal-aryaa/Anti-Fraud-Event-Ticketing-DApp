const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), path = require("path");
const ganache = require("ganache");
const { ethers } = require("ethers");

const { abi, bytecode } = JSON.parse(fs.readFileSync(path.join(__dirname, "../build/EventTicketing.json"), "utf8"));
const PRICE = ethers.parseEther("0.5");
let provider, admin, org, ver, alice, bob, c, cOrg, cVer, cAlice, cBob, cAdmin;

const R = (cc) => new Proxy({}, { get: (_, m) => (...a) => cc[m].staticCall(...a) });
const rejects = (p, msg) => assert.rejects(p, (e) => (e.reason || "").includes(msg));

test.before(async () => {
  const gp = ganache.provider({ logging: { quiet: true }, chain: { chainId: 1337 }, wallet: { totalAccounts: 6, defaultBalance: 1000 } });
  provider = new ethers.BrowserProvider(gp);
  [admin, org, ver, alice, bob] = await Promise.all([0, 1, 2, 3, 4].map((i) => provider.getSigner(i)));
  c = await new ethers.ContractFactory(abi, bytecode, admin).deploy();
  await c.waitForDeployment();
  cAdmin = c; cOrg = c.connect(org); cVer = c.connect(ver); cAlice = c.connect(alice); cBob = c.connect(bob);
  await (await cAdmin.grantRole(org.address, 1)).wait();
  await (await cAdmin.grantRole(ver.address, 2)).wait();
});

const future = async () => (await provider.getBlock("latest")).timestamp + 86400;
async function newEvent(max = 3, price = PRICE) {
  const r = await (await cOrg.createEvent("Test Fest", price, max, await future())).wait();
  return Number(r.logs.map((l) => { try { return c.interface.parseLog(l); } catch { return null; } }).find((l) => l?.name === "EventCreated").args.eventId);
}
async function buy(signerC, eid, price = PRICE) {
  const r = await (await signerC.buyTicket(eid, { value: price })).wait();
  const ev = r.logs.map((l) => { try { return c.interface.parseLog(l); } catch { return null; } }).find((l) => l?.name === "TicketIssued");
  return { id: ev.args.ticketId, hash: ev.args.ticketHash };
}

test("access control: only admin grants roles; only organizer creates events", async () => {
  await rejects(R(cAlice).grantRole(alice.address, 1), "Only admin");
  await rejects(R(cOrg).grantRole(alice.address, 2), "Only admin");
  await rejects(R(cAlice).createEvent("x", PRICE, 5, await future()), "Only organizer");
  assert.equal(await c.isOrganizer(org.address), true);
  assert.equal(await c.isVerifier(alice.address), false);
});

test("booking: pays exact price, mints unique ticket, records owner", async () => {
  const eid = await newEvent();
  const t1 = await buy(cAlice, eid), t2 = await buy(cBob, eid);
  assert.notEqual(t1.id, t2.id);
  assert.notEqual(t1.hash, t2.hash);
  assert.equal(await c.ownerOf(t1.id), alice.address);
  assert.equal((await c.ticketsOf(bob.address)).length, 1);
  assert.equal((await c.getEventInfo(eid)).sold, 2n);
});

test("booking: wrong payment, closed sales and unknown event rejected", async () => {
  const eid = await newEvent();
  await rejects(R(cAlice).buyTicket(eid, { value: PRICE - 1n }), "Incorrect payment");
  await rejects(R(cAlice).buyTicket(eid, { value: PRICE + 1n }), "Incorrect payment");
  await rejects(R(cAlice).buyTicket(9999, { value: PRICE }), "Event not found");
  await (await cOrg.updateEvent(eid, PRICE, 3, false)).wait();
  await rejects(R(cAlice).buyTicket(eid, { value: PRICE }), "Sales closed");
});

test("supply limit: cannot exceed max tickets (paid + issued)", async () => {
  const eid = await newEvent(2);
  await buy(cAlice, eid);
  await (await cOrg.issueTicket(eid, bob.address)).wait();
  await rejects(R(cBob).buyTicket(eid, { value: PRICE }), "Sold out");
  await rejects(R(cOrg).issueTicket(eid, bob.address), "Sold out");
  await rejects(R(cOrg).updateEvent(eid, PRICE, 1, true), "Supply below sold");
});

test("issuance: only the event's own organizer can issue / update", async () => {
  const eid = await newEvent();
  await rejects(R(cAlice).issueTicket(eid, alice.address), "Not event organizer");
  await rejects(R(cAdmin).issueTicket(eid, alice.address), "Not event organizer");
  await rejects(R(cAlice).updateEvent(eid, 1, 10, true), "Not event organizer");
});

test("redemption: valid ticket redeems once; duplicate scan is rejected", async () => {
  const eid = await newEvent();
  const t = await buy(cAlice, eid);
  let [status] = await c.verifyTicket(t.id, alice.address, t.hash);
  assert.equal(Number(status), 0);
  await (await cVer.redeemTicket(t.id, alice.address, t.hash)).wait();
  [status] = await c.verifyTicket(t.id, alice.address, t.hash);
  assert.equal(Number(status), 2); // ALREADY_REDEEMED
  await rejects(R(cVer).redeemTicket(t.id, alice.address, t.hash), "Already redeemed");
  await assert.rejects(async () => (await cVer.redeemTicket(t.id, alice.address, t.hash)).wait()); // a real second transaction also fails
  assert.equal((await c.getEventInfo(eid)).redeemed, 1n);
  assert.ok((await c.getTicketInfo(t.id)).redeemedAt > 0n);
});

test("redemption: only verifiers; attendee/organizer/admin cannot redeem", async () => {
  const eid = await newEvent();
  const t = await buy(cAlice, eid);
  await rejects(R(cAlice).redeemTicket(t.id, alice.address, t.hash), "Only verifier");
  await rejects(R(cOrg).redeemTicket(t.id, alice.address, t.hash), "Only verifier");
  await rejects(R(cAdmin).redeemTicket(t.id, alice.address, t.hash), "Only verifier");
});

test("tampering: forged owner / hash / id are rejected", async () => {
  const eid = await newEvent();
  const t = await buy(cAlice, eid);
  assert.equal(Number((await c.verifyTicket(t.id, bob.address, t.hash))[0]), 3);          // owner mismatch
  assert.equal(Number((await c.verifyTicket(t.id, alice.address, ethers.ZeroHash))[0]), 5); // hash mismatch
  assert.equal(Number((await c.verifyTicket(99999, alice.address, t.hash))[0]), 1);       // not found
  await rejects(R(cVer).redeemTicket(t.id, bob.address, t.hash), "Owner mismatch");
  await rejects(R(cVer).redeemTicket(t.id, alice.address, ethers.ZeroHash), "hash mismatch");
  await rejects(R(cVer).redeemTicket(99999, alice.address, t.hash), "not found");
});

test("cancelled event: sales and redemption blocked; revoked verifier loses access", async () => {
  const eid = await newEvent();
  const t = await buy(cAlice, eid);
  await rejects(R(cAlice).cancelEvent(eid), "Not authorized");
  await (await cOrg.cancelEvent(eid)).wait();
  assert.equal(Number((await c.verifyTicket(t.id, alice.address, t.hash))[0]), 4);
  await rejects(R(cVer).redeemTicket(t.id, alice.address, t.hash), "Event cancelled");
  await rejects(R(cBob).buyTicket(eid, { value: PRICE }), "Sales closed");

  const eid2 = await newEvent();
  const t2 = await buy(cAlice, eid2);
  await (await cAdmin.revokeRole(ver.address, 2)).wait();
  await rejects(R(cVer).redeemTicket(t2.id, alice.address, t2.hash), "Only verifier");
  await (await cAdmin.grantRole(ver.address, 2)).wait();
});

test("proceeds: organizer can withdraw exactly what was paid; others cannot", async () => {
  const before = await c.proceeds(org.address);
  const eid = await newEvent(5);
  await buy(cAlice, eid);
  assert.equal(await c.proceeds(org.address), before + PRICE);
  await rejects(R(cBob).withdrawProceeds(), "Nothing to withdraw");
  await (await cOrg.withdrawProceeds()).wait();
  assert.equal(await c.proceeds(org.address), 0n);
});

test("per-wallet purchase limit enforced", async () => {
  const eid = await newEvent(20, 0n);
  for (let i = 0; i < 6; i++) await buy(cAlice, eid, 0n);
  await rejects(R(cAlice).buyTicket(eid, { value: 0 }), "Wallet limit reached");
});
