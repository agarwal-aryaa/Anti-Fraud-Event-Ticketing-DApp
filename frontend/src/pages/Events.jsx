import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../utils/api";
import { fmtDate } from "../utils/format";
import { Loading, ErrorBox, Empty, Progress } from "../components/ui";

const CATS = ["All", "Music", "Conference", "Sports", "Theatre", "Festival", "General"];
export function EventCard({ e }) {
  const left = e.maxTickets - e.sold;
  const state = e.cancelled ? "Cancelled" : left <= 0 ? "Sold out" : !e.salesOpen ? "Sales closed" : null;
  return (
    <Link to={`/events/${e.chainEventId}`} className="ticket-card">
      <div className="ticket-art" style={e.imageUrl ? { backgroundImage: `url(${e.imageUrl})` } : undefined}><span className="chip">{e.category}</span></div>
      <div className="ticket-body">
        <h3>{e.name}</h3>
        <p className="muted">{fmtDate(e.startTime)}{e.venue ? ` · ${e.venue}` : ""}</p>
        <Progress value={e.sold} max={e.maxTickets} label="tickets sold" />
        <div className="ticket-foot"><b className="price">{Number(e.priceEth) === 0 ? "Free" : `${e.priceEth} ETH`}</b>{state ? <span className="chip chip-bad">{state}</span> : <span className="muted small">{left} left</span>}</div>
      </div>
    </Link>
  );
}

export default function Events() {
  const [q, setQ] = useState(""); const [cat, setCat] = useState("All");
  const [events, setEvents] = useState(null); const [err, setErr] = useState("");
  useEffect(() => {
    const t = setTimeout(() => {
      setErr(""); api(`/events?q=${encodeURIComponent(q)}&category=${cat}`).then((d) => setEvents(d.events)).catch((e) => { setErr(e.message); setEvents([]); });
    }, 250);
    return () => clearTimeout(t);
  }, [q, cat]);
  return (
    <div className="page">
      <section className="hero">
        <h1>Tickets that can’t be copied.</h1>
        <p>Every ticket is minted on the blockchain and redeemed exactly once at the door. No screenshots, no resale fraud.</p>
      </section>
      <div className="toolbar">
        <input type="search" placeholder="Search events, venues…" aria-label="Search events" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="pills" role="group" aria-label="Category">{CATS.map((c) => <button key={c} className={`pill ${cat === c ? "on" : ""}`} onClick={() => setCat(c)}>{c}</button>)}</div>
      </div>
      <ErrorBox error={err} />
      {events === null ? <Loading /> : events.length === 0 ? <Empty title="No events found">Try another search, or check back when organizers publish new events.</Empty> :
        <div className="grid">{events.map((e) => <EventCard key={e.chainEventId} e={e} />)}</div>}
    </div>
  );
}
