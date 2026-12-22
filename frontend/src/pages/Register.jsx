import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { ErrorBox } from "../components/ui";

const ROLES = [["attendee", "Attendee", "Browse events and hold tickets."], ["organizer", "Organizer", "Create events and issue tickets. Needs admin approval."], ["verifier", "Verifier", "Scan and redeem tickets at the door. Needs admin approval."]];
export default function Register() {
  const { register } = useAuth(); const nav = useNavigate();
  const [f, setF] = useState({ name: "", email: "", password: "", role: "attendee" }); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try { await register(f); nav("/"); } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="auth">
      <form className="card auth-card" onSubmit={submit}>
        <h1>Create your account</h1>
        <ErrorBox error={err} />
        <label>Full name<input required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>Email<input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <label>Password<input type="password" required minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /><span className="hint">8+ characters, with letters and numbers.</span></label>
        <fieldset><legend>I am a…</legend>
          {ROLES.map(([v, t, d]) => (
            <label key={v} className={`radio ${f.role === v ? "on" : ""}`}>
              <input type="radio" name="role" value={v} checked={f.role === v} onChange={() => setF({ ...f, role: v })} />
              <span><b>{t}</b><small>{d}</small></span>
            </label>))}
        </fieldset>
        <button className="btn btn-block" disabled={busy}>{busy ? "Creating…" : "Create account"}</button>
        <p className="muted small">Already registered? <Link to="/login">Log in</Link></p>
      </form>
    </div>
  );
}
