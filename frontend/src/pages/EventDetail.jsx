import { useEffect, useState, useCallback } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { api } from "../utils/api";
import { useAuth } from "../context/AuthContext";
import { useWallet } from "../context/WalletContext";
import { fmtDate } from "../utils/format";
import { Loading, ErrorBox, Progress } from "../components/ui";
import { parseEther } from "ethers";

export default function EventDetail() {
  const { id } = useParams(); const nav = useNavigate();
  const { user } = useAuth(); const { sendTx, notify } = useWallet();
  const [e, setE] = useState(null); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const load = useCallback(() => api(`/events/${id}`).then((d) => setE(d.event)).catch((x) => setErr(x.message)), [id]);
  useEffect(() => { load(); }, [load]);

  const buy = async () => {
    setErr(""); setBusy(true);
    try {
      const hash = await sendTx(`Buy ticket — ${e.name}`, "buyTicket", [e.chainEventId], { value: BigInt(e.priceWei) });
      await api("/chain/sync", { method: "POST", body: { txHash: hash } });
      notify("Ticket minted! Find it under My tickets.", "success"); await load(); nav("/tickets");
    } catch (x) { if (!x.handled) setErr(x.message); } finally { setBusy(false); }
  };

  if (!e) return err ? <div className="page"><ErrorBox error={err} /></div> : <Loading />;
  const left = e.maxTickets - e.sold;
  const blocked = e.cancelled ? "This event was cancelled." : left <= 0 ? "Sold out." : !e.salesOpen ? "Ticket sales are closed." : new Date(e.startTime) < new Date() ? "This event has started." : null;
  return (
    <div className="page narrow">
      <Link to="/" className="back">← All events</Link>
      <div className="detail">
        <div className="detail-art" style={e.imageUrl ? { backgroundImage: `url(${e.imageUrl})` } : undefined} />
        <div>
          <span className="chip">{e.category}</span>
          <h1>{e.name}</h1>
          <p className="muted">{fmtDate(e.startTime)}{e.venue ? ` · ${e.venue}` : ""}</p>
          {e.organizerName && <p className="small muted">Organized by {e.organizerName}</p>}
          <p className="desc">{e.description || "No description provided."}</p>
          <Progress value={e.sold} max={e.maxTickets} label="tickets sold" />
          <p className="small muted">{e.sold} of {e.maxTickets} tickets issued · {e.redeemed} checked in</p>
          <div className="buybox">
            <div><span className="muted small">Price</span><div className="price big">{Number(e.priceEth) === 0 ? "Free" : `${e.priceEth} ETH`}</div></div>
            {!user ? <Link className="btn" to="/login">Log in to book</Link>
              : !user.wallet ? <span className="muted small">Link your wallet (top of page) to book.</span>
              : blocked ? <span className="chip chip-bad">{blocked}</span>
              : <button className="btn" disabled={busy} onClick={buy}>{busy ? "Processing…" : "Book ticket"}</button>}
          </div>
          <ErrorBox error={err} />
          <p className="small muted">Payment and ownership are recorded on-chain. Max 6 tickets per wallet per event.</p>
          {!e.onchain && <p className="small" style={{ color: "var(--bad)" }}>Warning: live blockchain data unavailable — showing cached values.</p>}
        </div>
      </div>
    </div>
  );
}
