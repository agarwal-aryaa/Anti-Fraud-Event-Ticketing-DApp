import { Link, NavLink, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useWallet } from "../context/WalletContext";
import { short } from "../utils/format";

const LINKS = {
  attendee: [["/", "Events"], ["/tickets", "My tickets"]],
  organizer: [["/", "Events"], ["/organizer", "Organizer"]],
  verifier: [["/", "Events"], ["/verifier", "Scan & verify"]],
  admin: [["/", "Events"], ["/admin", "Admin"]],
};

export default function Navbar() {
  const { user, logout } = useAuth();
  const { account, chainOk, connect, switchChain, linkWallet } = useWallet();
  const nav = useNavigate();
  return (
    <>
      <header className="nav">
        <Link to="/" className="brand"><span className="brand-mark" aria-hidden="true" />TrustTix</Link>
        <nav className="nav-links" aria-label="Main">
          {(user ? LINKS[user.role] : [["/", "Events"]]).map(([to, label]) => <NavLink key={to} to={to} end={to === "/"}>{label}</NavLink>)}
        </nav>
        <div className="nav-right">
          {user && (account && chainOk
            ? <span className="chip chip-ok mono" title={account}>{short(account, 6)}</span>
            : <button className="btn btn-sm btn-ghost" onClick={account ? switchChain : connect}>{account ? "Switch to Ganache" : "Connect wallet"}</button>)}
          {user ? (<>
            <span className="who">{user.name}<em className={`role role-${user.role}`}>{user.role}</em></span>
            <button className="btn btn-sm btn-ghost" onClick={() => { logout(); nav("/login"); }}>Log out</button>
          </>) : (<><Link className="btn btn-sm btn-ghost" to="/login">Log in</Link><Link className="btn btn-sm" to="/register">Sign up</Link></>)}
        </div>
      </header>
      {user && !user.wallet && (
        <div className="banner">
          <span>Link your MetaMask wallet to buy, issue or redeem tickets. It proves you own the address with a free signature.</span>
          <button className="btn btn-sm" onClick={linkWallet}>Link wallet</button>
        </div>
      )}
      {user && user.status === "pending" && (
        <div className="banner banner-warn">Your {user.role} account is waiting for admin approval. You can browse events in the meantime.</div>
      )}
    </>
  );
}
