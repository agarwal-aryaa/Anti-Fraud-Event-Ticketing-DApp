import { useEffect, useState, useCallback } from "react";
import QRCode from "qrcode";
import { api } from "../utils/api";
import { useWallet } from "../context/WalletContext";
import { fmtDate, short } from "../utils/format";
import { Loading, ErrorBox, Empty } from "../components/ui";

export default function MyTickets() {
  const [tickets, setTickets] = useState(null); const [needsWallet, setNW] = useState(false); const [err, setErr] = useState("");
  const [open, setOpen] = useState(null);
  const load = useCallback(() => api("/tickets/mine").then((d) => { setTickets(d.tickets); setNW(!!d.needsWallet); }).catch((e) => { setErr(e.message); setTickets([]); }), []);
  useEffect(() => { load(); }, [load]);
  return (
    <div className="page">
      <h1>My tickets</h1>
      <p className="muted">Read live from the blockchain. Your QR code is signed by your wallet, so only you can generate a working one.</p>
      <ErrorBox error={err} />
      {tickets === null ? <Loading /> : needsWallet ? <Empty title="Link your wallet first">Your tickets belong to your wallet address. Use “Link wallet” at the top of the page.</Empty>
        : tickets.length === 0 ? <Empty title="No tickets yet">Book an event and your ticket will appear here.</Empty>
        : <div className="stubs">{tickets.map((t) => <Stub key={t.ticketId} t={t} onQr={() => setOpen(t)} />)}</div>}
      {open && <QrModal t={open} onClose={() => { setOpen(null); load(); }} />}
    </div>
  );
}

function Stub({ t, onQr }) {
  const state = t.redeemed ? ["Used", "chip-bad"] : t.event?.cancelled ? ["Cancelled", "chip-bad"] : ["Valid", "chip-ok"];
  return (
    <article className={`stub ${t.redeemed ? "stub-used" : ""}`}>
      <div className="stub-main">
        <span className={`chip ${state[1]}`}>{state[0]}</span>
        <h3>{t.event?.name || `Event #${t.eventId}`}</h3>
        <p className="muted">{fmtDate(t.event?.startTime)}{t.event?.venue ? ` · ${t.event.venue}` : ""}</p>
        <p className="mono small">Ticket ID #{t.ticketId} · {short(t.ticketHash, 10)}</p>
        {t.redeemed && <p className="small muted">Checked in {fmtDate(t.redeemedAt * 1000)}</p>}
      </div>
      <div className="stub-side"><button className="btn btn-sm" disabled={t.redeemed || t.event?.cancelled} onClick={onQr}>Show QR</button></div>
    </article>
  );
}

function QrModal({ t, onClose }) {
  const { signText, notify } = useWallet();
  const [img, setImg] = useState(null); const [err, setErr] = useState(""); const [left, setLeft] = useState(0); const [ttl, setTtl] = useState(600);

  const generate = useCallback(async () => {
    setErr(""); setImg(null);
    try {
      const cfg = await api("/config"); setTtl(cfg.qrTtlSeconds);
      const ts = Math.floor(Date.now() / 1000);
      const msg = `ANTIFRAUD-TICKET|${cfg.chainId}|${cfg.contractAddress.toLowerCase()}|${t.ticketId}|${t.eventId}|${ts}`;
      const s = await signText(msg);
      const payload = JSON.stringify({ t: t.ticketId, e: t.eventId, o: t.owner, h: t.ticketHash, ts, s });
      setImg(await QRCode.toDataURL(payload, { errorCorrectionLevel: "M", margin: 1, width: 360 }));
      setLeft(cfg.qrTtlSeconds);
    } catch (e) { setErr(e.message || "Could not sign"); notify(e.message, "error"); }
  }, [t, signText, notify]);
  useEffect(() => { generate(); }, [generate]);
  useEffect(() => { if (!img) return; const i = setInterval(() => setLeft((l) => Math.max(0, l - 1)), 1000); return () => clearInterval(i); }, [img]);

  const mm = String(Math.floor(left / 60)).padStart(2, "0"), ss = String(left % 60).padStart(2, "0");
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label="Ticket QR code">
      <div className="modal qr-modal">
        <h3>{t.event?.name || `Event #${t.eventId}`}</h3>
        <p className="mono small">Ticket #{t.ticketId}</p>
        {err ? <div className="alert">{err}</div> : !img ? <Loading text="Sign in MetaMask to create your QR…" /> : (
          <>
            <img className={`qr ${left === 0 ? "qr-expired" : ""}`} src={img} alt={`QR code for ticket ${t.ticketId}`} />
            <p className={left === 0 ? "alert" : "muted small"}>{left === 0 ? "QR expired — refresh it." : `Valid for ${mm}:${ss}. Present this at the door.`}</p>
          </>)}
        <div className="row"><button className="btn btn-ghost" onClick={generate}>Refresh QR</button><button className="btn" onClick={onClose}>Close</button></div>
        <p className="small muted">Single use: once scanned, the ticket is redeemed on-chain and every copy stops working.</p>
      </div>
    </div>
  );
}
