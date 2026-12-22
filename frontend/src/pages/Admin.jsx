import { useEffect, useState, useCallback } from "react";
import { api } from "../utils/api";
import { useWallet } from "../context/WalletContext";
import { fmtDate, short, eth } from "../utils/format";
import { Loading, ErrorBox } from "../components/ui";

export default function Admin() {
  const [tab, setTab] = useState("overview");
  const tabs = [["overview", "Overview"], ["users", "Users"], ["events", "Events"], ["tx", "Transactions"]];
  return (
    <div className="page">
      <h1>Admin</h1>
      <div className="tabs" role="tablist">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === "overview" && <Overview />}{tab === "users" && <Users />}{tab === "events" && <AdminEvents />}{tab === "tx" && <Txs />}
    </div>
  );
}

function useLoad(path, key) {
  const [d, setD] = useState(null); const [err, setErr] = useState("");
  const load = useCallback(() => api(path).then((x) => setD(key ? x[key] : x)).catch((e) => setErr(e.message)), [path, key]);
  useEffect(() => { load(); }, [load]);
  return [d, err, load];
}

function Overview() {
  const { notify } = useWallet();
  const [s, err, load] = useLoad("/admin/stats");
  if (err) return <ErrorBox error={err} />; if (!s) return <Loading />;
  const u = s.users || {}, sc = s.scans || {};
  const reindex = async () => { try { const r = await api("/admin/reindex", { method: "POST" }); notify(`Reindexed ${r.logsApplied} on-chain logs.`, "success"); load(); } catch (e) { notify(e.message, "error"); } };
  const cards = [["Attendees", u.attendee || 0], ["Organizers", u.organizer || 0], ["Verifiers", u.verifier || 0], ["Events (chain)", s.chain.events], ["Tickets (chain)", s.chain.tickets], ["Redeemed", s.dbRedeemed], ["Volume (ETH)", s.volumeEth], ["Valid scans", (sc.VALID || 0) + (sc.REDEEMED || 0)], ["Rejected scans", Object.entries(sc).filter(([k]) => !["VALID", "REDEEMED"].includes(k)).reduce((a, [, v]) => a + v, 0)]];
  return (<>
    <div className="stats">{cards.map(([l, v]) => <div key={l} className="stat"><b>{v}</b><span>{l}</span></div>)}</div>
    <div className="card row-card"><div className="grow"><b>Contract</b><p className="mono small">{s.chain.contract}</p><p className="small muted">The database mirrors the chain; reindex rebuilds it from contract logs.</p></div><button className="btn btn-ghost" onClick={reindex}>Reindex from chain</button></div>
  </>);
}

function Users() {
  const { sendTx, notify } = useWallet();
  const [users, err, load] = useLoad("/admin/users", "users"); const [e2, setE2] = useState(""); const [busy, setBusy] = useState("");
  const act = async (id, fn, ok) => { setE2(""); setBusy(id); try { await fn(); notify(ok, "success"); await load(); } catch (x) { if (!x.handled) setE2(x.message); } finally { setBusy(""); } };
  const roleNum = (r) => (r === "organizer" ? 1 : 2);
  if (err) return <ErrorBox error={err} />; if (!users) return <Loading />;
  return (<>
    <ErrorBox error={e2} />
    <div className="scroll"><table className="table"><thead><tr><th>Name</th><th>Role</th><th>Status</th><th>Wallet</th><th>Actions</th></tr></thead><tbody>
      {users.map((u) => (
        <tr key={u.id}><td>{u.name}<div className="muted small">{u.email}</div></td><td><span className={`role role-${u.role}`}>{u.role}</span></td>
          <td><span className={`chip ${u.status === "active" ? "chip-ok" : "chip-bad"}`}>{u.status}</span></td><td className="mono small">{short(u.wallet, 8)}</td>
          <td className="actions">
            {["organizer", "verifier"].includes(u.role) && u.status === "pending" && (
              u.wallet ? <button className="btn btn-sm" disabled={busy === u.id} onClick={() => act(u.id, async () => {
                const h = await sendTx(`Grant ${u.role} role`, "grantRole", [u.wallet, roleNum(u.role)]);
                await api("/chain/sync", { method: "POST", body: { txHash: h } });
                await api(`/admin/users/${u.id}/approve`, { method: "POST" });
              }, `${u.name} approved on-chain.`)}>Grant on-chain &amp; approve</button> : <span className="muted small">Needs wallet</span>)}
            {u.role !== "admin" && u.status !== "suspended" && <button className="btn btn-sm btn-ghost" onClick={() => act(u.id, () => api(`/admin/users/${u.id}/status`, { method: "PATCH", body: { status: "suspended" } }), "User suspended.")}>Suspend</button>}
            {u.role !== "admin" && u.status === "suspended" && <button className="btn btn-sm btn-ghost" onClick={() => act(u.id, () => api(`/admin/users/${u.id}/status`, { method: "PATCH", body: { status: "active" } }), "User reactivated.")}>Reactivate</button>}
            {["organizer", "verifier"].includes(u.role) && u.wallet && u.status === "active" && <button className="btn btn-sm btn-ghost" onClick={() => act(u.id, async () => {
              const h = await sendTx(`Revoke ${u.role} role`, "revokeRole", [u.wallet, roleNum(u.role)]); await api("/chain/sync", { method: "POST", body: { txHash: h } });
              await api(`/admin/users/${u.id}/status`, { method: "PATCH", body: { status: "pending" } });
            }, "Role revoked on-chain.")}>Revoke role</button>}
            {u.role !== "admin" && <button className="btn btn-sm btn-danger" onClick={() => confirm(`Delete ${u.name}?`) && act(u.id, () => api(`/admin/users/${u.id}`, { method: "DELETE" }), "User deleted.")}>Delete</button>}
          </td></tr>))}</tbody></table></div>
  </>);
}

function AdminEvents() {
  const { sendTx, notify } = useWallet();
  const [events, err, load] = useLoad("/admin/events", "events"); const [e2, setE2] = useState("");
  if (err) return <ErrorBox error={err} />; if (!events) return <Loading />;
  const hide = async (e) => { try { await api(`/admin/events/${e.chainEventId}/hidden`, { method: "PATCH", body: { hidden: !e.hidden } }); load(); } catch (x) { setE2(x.message); } };
  const cancel = async (e) => { if (!confirm(`Cancel "${e.name}" on-chain?`)) return; try { const h = await sendTx("Cancel event", "cancelEvent", [e.chainEventId]); await api("/chain/sync", { method: "POST", body: { txHash: h } }); notify("Event cancelled.", "success"); load(); } catch (x) { if (!x.handled) setE2(x.message); } };
  return (<><ErrorBox error={e2} /><div className="scroll"><table className="table"><thead><tr><th>Event</th><th>Organizer</th><th>Sold</th><th>Status</th><th>Actions</th></tr></thead><tbody>
    {events.length === 0 && <tr><td colSpan={5} className="muted">No events yet.</td></tr>}
    {events.map((e) => <tr key={e.chainEventId}><td>{e.name}<div className="muted small">{fmtDate(e.startTime)} · {e.priceEth} ETH</div></td><td className="small">{e.organizerName || short(e.organizerWallet, 8)}</td><td>{e.sold}/{e.maxTickets}</td>
      <td>{e.cancelled ? <span className="chip chip-bad">Cancelled</span> : e.hidden ? <span className="chip chip-bad">Hidden</span> : <span className="chip chip-ok">Live</span>}</td>
      <td className="actions"><button className="btn btn-sm btn-ghost" onClick={() => hide(e)}>{e.hidden ? "Unhide" : "Hide"}</button>{!e.cancelled && <button className="btn btn-sm btn-danger" onClick={() => cancel(e)}>Cancel on-chain</button>}</td></tr>)}</tbody></table></div></>);
}

function Txs() {
  const [tx, err] = useLoad("/admin/transactions", "transactions");
  if (err) return <ErrorBox error={err} />; if (!tx) return <Loading />;
  return (<div className="scroll"><table className="table"><thead><tr><th>Time</th><th>Type</th><th>From</th><th>Event</th><th>Ticket</th><th>Value</th><th>Tx</th></tr></thead><tbody>
    {tx.length === 0 && <tr><td colSpan={7} className="muted">No transactions indexed yet.</td></tr>}
    {tx.map((t) => <tr key={t._id}><td>{fmtDate(t.timestamp)}</td><td><span className="chip">{t.type}</span></td><td className="mono small">{short(t.from, 6)}</td><td>{t.chainEventId ?? "—"}</td><td>{t.chainTicketId ?? "—"}</td><td>{t.valueWei !== "0" ? `${eth(t.valueWei)} ETH` : "—"}</td><td className="mono small" title={t.hash}>{short(t.hash, 8)}</td></tr>)}</tbody></table></div>);
}
