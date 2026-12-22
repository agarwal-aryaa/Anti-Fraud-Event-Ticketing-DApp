import { useEffect, useState, useCallback } from "react";
import { parseEther } from "ethers";
import { api } from "../utils/api";
import { useWallet } from "../context/WalletContext";
import { fmtDate, toLocalInput, isAddress, eth } from "../utils/format";
import { Loading, ErrorBox, Empty, Progress } from "../components/ui";

export default function Organizer() {
  const [tab, setTab] = useState("events");
  return (
    <div className="page">
      <h1>Organizer</h1>
      <div className="tabs" role="tablist">{[["events", "My events"], ["create", "Create event"], ["analytics", "Analytics"]].map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === "events" && <MyEvents />}
      {tab === "create" && <CreateEvent done={() => setTab("events")} />}
      {tab === "analytics" && <Analytics />}
    </div>
  );
}

function CreateEvent({ done }) {
  const { sendTx, notify } = useWallet();
  const [f, setF] = useState({ name: "", description: "", venue: "", category: "Music", imageUrl: "", price: "0.05", max: 100, start: toLocalInput(new Date(Date.now() + 7 * 864e5)) });
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setErr("");
    let price; try { price = parseEther(String(f.price || "0")); } catch { return setErr("Price must be a valid ETH amount"); }
    const start = Math.floor(new Date(f.start).getTime() / 1000);
    if (!(start > Date.now() / 1000)) return setErr("Start time must be in the future");
    setBusy(true);
    try {
      const hash = await sendTx(`Create event — ${f.name}`, "createEvent", [f.name, price, Number(f.max), start]);
      await api("/events", { method: "POST", body: { txHash: hash, description: f.description, venue: f.venue, category: f.category, imageUrl: f.imageUrl } });
      notify("Event created on-chain.", "success"); done();
    } catch (x) { if (!x.handled) setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <form className="card form-grid" onSubmit={submit}>
      <ErrorBox error={err} />
      <label className="span2">Event name<input required maxLength={120} value={f.name} onChange={set("name")} /></label>
      <label className="span2">Description<textarea rows={3} value={f.description} onChange={set("description")} /></label>
      <label>Venue<input value={f.venue} onChange={set("venue")} /></label>
      <label>Category<select value={f.category} onChange={set("category")}>{["Music", "Conference", "Sports", "Theatre", "Festival", "General"].map((c) => <option key={c}>{c}</option>)}</select></label>
      <label>Price (ETH)<input required inputMode="decimal" value={f.price} onChange={set("price")} /></label>
      <label>Ticket limit<input type="number" required min={1} max={100000} value={f.max} onChange={set("max")} /></label>
      <label>Starts<input type="datetime-local" required value={f.start} onChange={set("start")} /></label>
      <label>Image URL (optional)<input type="url" placeholder="https://…" value={f.imageUrl} onChange={set("imageUrl")} /></label>
      <div className="span2"><button className="btn" disabled={busy}>{busy ? "Creating…" : "Create event on-chain"}</button></div>
    </form>
  );
}

function MyEvents() {
  const [events, setEvents] = useState(null); const [err, setErr] = useState(""); const [sel, setSel] = useState(null);
  const load = useCallback(() => api("/events/mine").then((d) => setEvents(d.events)).catch((e) => { setErr(e.message); setEvents([]); }), []);
  useEffect(() => { load(); }, [load]);
  if (events === null) return <Loading />;
  return (
    <>
      <ErrorBox error={err} />
      {events.length === 0 ? <Empty title="No events yet">Create your first event — it is registered on the blockchain.</Empty> :
        <div className="list">{events.map((e) => (
          <div key={e.chainEventId} className="card row-card">
            <div className="grow">
              <h3>{e.name} {e.cancelled && <span className="chip chip-bad">Cancelled</span>} {!e.salesOpen && !e.cancelled && <span className="chip">Sales closed</span>}</h3>
              <p className="muted small">{fmtDate(e.startTime)} · {e.priceEth} ETH · event #{e.chainEventId}</p>
              <Progress value={e.sold} max={e.maxTickets} label="sold" />
              <p className="small muted">{e.sold}/{e.maxTickets} issued · {e.redeemed} checked in</p>
            </div>
            <button className="btn btn-sm btn-ghost" onClick={() => setSel(sel === e.chainEventId ? null : e.chainEventId)}>{sel === e.chainEventId ? "Hide" : "Manage"}</button>
            {sel === e.chainEventId && <Manage e={e} reload={load} />}
          </div>))}</div>}
    </>
  );
}

function Manage({ e, reload }) {
  const { sendTx, notify } = useWallet();
  const [price, setPrice] = useState(eth(e.priceWei)); const [max, setMax] = useState(e.maxTickets); const [open, setOpen] = useState(e.salesOpen);
  const [to, setTo] = useState(""); const [err, setErr] = useState(""); const [att, setAtt] = useState(null); const [busy, setBusy] = useState("");
  const run = async (key, fn, ok) => { setErr(""); setBusy(key); try { await fn(); notify(ok, "success"); await reload(); } catch (x) { if (!x.handled) setErr(x.message); } finally { setBusy(""); } };
  const sync = (h) => api("/chain/sync", { method: "POST", body: { txHash: h } });
  return (
    <div className="manage">
      <ErrorBox error={err} />
      <div className="manage-grid">
        <fieldset disabled={e.cancelled}><legend>Price, limit &amp; sales</legend>
          <label>Price (ETH)<input value={price} onChange={(x) => setPrice(x.target.value)} /></label>
          <label>Ticket limit<input type="number" min={e.sold || 1} value={max} onChange={(x) => setMax(x.target.value)} /></label>
          <label className="check"><input type="checkbox" checked={open} onChange={(x) => setOpen(x.target.checked)} /> Sales open</label>
          <button className="btn btn-sm" disabled={!!busy} onClick={() => run("upd", async () => {
            let p; try { p = parseEther(String(price)); } catch { throw new Error("Invalid price"); }
            await sync(await sendTx("Update event", "updateEvent", [e.chainEventId, p, Number(max), open]));
          }, "Event updated.")}>{busy === "upd" ? "Saving…" : "Save changes"}</button>
        </fieldset>
        <fieldset disabled={e.cancelled}><legend>Issue ticket</legend>
          <label>Recipient wallet<input placeholder="0x…" value={to} onChange={(x) => setTo(x.target.value)} /></label>
          <button className="btn btn-sm" disabled={!!busy} onClick={() => run("iss", async () => {
            if (!isAddress(to)) throw new Error("Enter a valid wallet address");
            await sync(await sendTx("Issue ticket", "issueTicket", [e.chainEventId, to])); setTo("");
          }, "Ticket issued.")}>{busy === "iss" ? "Issuing…" : "Issue ticket"}</button>
          <button className="btn btn-sm btn-ghost" onClick={async () => { try { setAtt((await api(`/events/${e.chainEventId}/attendees`)).tickets); } catch (x) { setErr(x.message); } }}>View attendees</button>
        </fieldset>
        <fieldset disabled={e.cancelled}><legend>Danger zone</legend>
          <p className="small muted">Cancelling blocks sales and redemption for every ticket of this event.</p>
          <button className="btn btn-sm btn-danger" disabled={!!busy} onClick={() => confirm("Cancel this event? This cannot be undone.") && run("can", async () => sync(await sendTx("Cancel event", "cancelEvent", [e.chainEventId])), "Event cancelled.")}>Cancel event</button>
        </fieldset>
      </div>
      {att && <table className="table"><thead><tr><th>Ticket</th><th>Owner</th><th>Status</th></tr></thead><tbody>
        {att.length === 0 && <tr><td colSpan={3} className="muted">No tickets yet.</td></tr>}
        {att.map((t) => <tr key={t.ticketId}><td>#{t.ticketId}</td><td className="mono small">{t.owner}</td><td>{t.redeemed ? <span className="chip chip-bad">Redeemed</span> : <span className="chip chip-ok">Unused</span>}</td></tr>)}</tbody></table>}
    </div>
  );
}

function Analytics() {
  const { sendTx, notify } = useWallet();
  const [d, setD] = useState(null); const [err, setErr] = useState("");
  const load = useCallback(() => api("/organizer/analytics").then(setD).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  if (err) return <ErrorBox error={err} />;
  if (!d) return <Loading />;
  const maxDay = Math.max(1, ...d.salesPerDay.map((x) => x.count));
  const withdraw = async () => { try { await sendTx("Withdraw proceeds", "withdrawProceeds"); notify("Proceeds withdrawn to your wallet.", "success"); load(); } catch (x) { if (!x.handled) notify(x.message, "error"); } };
  return (
    <>
      <div className="stats">
        {[["Events", d.totals.events], ["Tickets issued", d.totals.sold], ["Checked in", d.totals.redeemed], ["Revenue (ETH)", d.totals.revenueEth]].map(([l, v]) => <div key={l} className="stat"><b>{v}</b><span>{l}</span></div>)}
      </div>
      <div className="card row-card"><div className="grow"><b>{d.totals.withdrawableEth} ETH</b> available to withdraw<p className="small muted">Ticket payments are held by the contract until you withdraw them.</p></div>
        <button className="btn" disabled={Number(d.totals.withdrawableEth) === 0} onClick={withdraw}>Withdraw</button></div>
      <h3>Per event</h3>
      <table className="table"><thead><tr><th>Event</th><th>Sold</th><th>Check-ins</th><th>Revenue</th></tr></thead><tbody>
        {d.byEvent.map((e) => <tr key={e.eventId}><td>{e.name}</td><td>{e.sold}/{e.maxTickets}</td><td>{e.redeemed}</td><td>{e.revenueEth} ETH</td></tr>)}</tbody></table>
      <h3>Tickets issued per day</h3>
      {d.salesPerDay.length === 0 ? <p className="muted">No sales yet.</p> : <div className="bars">{d.salesPerDay.map((x) => <div key={x.date} className="bar"><i style={{ height: `${(x.count / maxDay) * 100}%` }} /><span>{x.count}</span><small>{x.date.slice(5)}</small></div>)}</div>}
    </>
  );
}
