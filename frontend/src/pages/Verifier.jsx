import { useEffect, useRef, useState, useCallback } from "react";
import { Html5Qrcode } from "html5-qrcode";
import { api } from "../utils/api";
import { useWallet } from "../context/WalletContext";
import { fmtDate, short } from "../utils/format";
import { ErrorBox, Loading } from "../components/ui";

export default function Verifier() {
  const { sendTx, notify } = useWallet();
  const [result, setResult] = useState(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const [scanning, setScanning] = useState(false); const [manual, setManual] = useState(""); const [history, setHistory] = useState([]);
  const scanner = useRef(null); const lastRef = useRef({ v: "", t: 0 });

  const loadHistory = useCallback(() => api("/verify/history").then((d) => setHistory(d.scans)).catch(() => {}), []);
  useEffect(() => { loadHistory(); }, [loadHistory]);

  const verify = useCallback(async (payload) => {
    setErr(""); setBusy(true); setResult(null);
    try { setResult({ ...(await api("/verify", { method: "POST", body: { payload } })), payload }); loadHistory(); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  }, [loadHistory]);

  const stop = useCallback(async () => { try { await scanner.current?.stop(); scanner.current?.clear(); } catch {} scanner.current = null; setScanning(false); }, []);
  const start = async () => {
    setErr(""); setScanning(true);
    try {
      await new Promise((r) => setTimeout(r, 50));
      scanner.current = new Html5Qrcode("qr-reader");
      await scanner.current.start({ facingMode: "environment" }, { fps: 10, qrbox: 240 }, async (text) => {
        const now = Date.now(); if (text === lastRef.current.v && now - lastRef.current.t < 4000) return; lastRef.current = { v: text, t: now };
        await stop(); verify(text);
      }, () => {});
    } catch (e) { setScanning(false); setErr("Camera unavailable (" + (e?.message || e) + "). Upload a QR image or paste the code below instead."); }
  };
  useEffect(() => () => { scanner.current?.stop().catch(() => {}); }, []);

  
const fromImage = async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;

  setErr("");
  const s = new Html5Qrcode("qr-file");

  try {
    const text = await s.scanFile(file, true);
    s.clear();
    verify(text);
  } catch (error) {
    console.error("QR scan error:", error);
    setErr("QR decode failed. Try a clearer image.");
  }

  e.target.value = "";
};


  const redeem = async () => {
    const a = result.redeemArgs; setErr("");
    try {
      const hash = await sendTx(`Redeem ticket #${a.ticketId}`, "redeemTicket", [a.ticketId, a.owner, a.ticketHash]);
      await api("/verify/confirm", { method: "POST", body: { txHash: hash } });
      notify(`Ticket #${a.ticketId} redeemed. Entry granted.`, "success");
      setResult({ ...result, valid: false, canRedeem: false, code: "REDEEMED", message: "Redeemed — entry granted", redeemed: true }); loadHistory();
    } catch (x) {
      if (!x.handled) setErr(x.message);
      else await verify(result.payload); // re-check: e.g. another verifier redeemed first
    }
  };

  const tone = result?.redeemed || result?.valid ? "ok" : "bad";
  return (
    <div className="page narrow">
      <h1>Scan &amp; verify</h1>
      <p className="muted">Every scan is checked against the blockchain. Redeeming writes a one-time on-chain record.</p>
      <ErrorBox error={err} />
      <div className="card">
        <div id="qr-reader" className="reader" style={{ display: scanning ? "block" : "none" }} />
        <div id="qr-file" style={{ display: "none" }} />
        <div className="row wrap">
          {scanning ? <button className="btn btn-ghost" onClick={stop}>Stop camera</button> : <button className="btn" onClick={start}>Scan with camera</button>}
          <label className="btn btn-ghost file-btn">Upload QR image<input type="file" accept="image/*" onChange={fromImage} hidden /></label>
        </div>
        <details><summary>Paste QR text manually</summary>
          <textarea rows={3} placeholder='{"t":1,"e":1,"o":"0x…"}' value={manual} onChange={(e) => setManual(e.target.value)} />
          <button className="btn btn-sm" disabled={!manual.trim() || busy} onClick={() => verify(manual.trim())}>Verify</button>
        </details>
      </div>
      {busy && <Loading text="Checking ticket on-chain…" />}
      {result && (
        <div className={`verdict verdict-${tone}`} role="status">
          <div className="stamp">{result.redeemed ? "ENTERED" : result.valid ? "VALID" : "REJECTED"}</div>
          <h2>{result.message}</h2>
          {result.event && <p><b>{result.event.name}</b>{result.event.venue ? ` · ${result.event.venue}` : ""}</p>}
          {result.ticketId && <p className="mono small">Ticket #{result.ticketId}{result.owner ? ` · owner ${short(result.owner, 8)}` : ""}</p>}
          <p className="small muted">Code: {result.code}</p>
          {result.canRedeem && <button className="btn btn-block" onClick={redeem}>Redeem &amp; admit</button>}
          <button className="btn btn-ghost btn-block" onClick={() => setResult(null)}>Next ticket</button>
        </div>)}
      <h3>Recent scans</h3>
      <table className="table"><thead><tr><th>Time</th><th>Ticket</th><th>Result</th></tr></thead><tbody>
        {history.length === 0 && <tr><td colSpan={3} className="muted">No scans yet.</td></tr>}
        {history.map((s) => <tr key={s._id}><td>{fmtDate(s.createdAt)}</td><td>{s.chainTicketId ? `#${s.chainTicketId}` : "—"}</td><td><span className={`chip ${["VALID", "REDEEMED"].includes(s.result) ? "chip-ok" : "chip-bad"}`}>{s.result}</span></td></tr>)}</tbody></table>
    </div>
  );
}
