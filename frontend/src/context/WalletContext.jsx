import { createContext, useContext, useEffect, useState, useCallback, useRef } from "react";
import { BrowserProvider, Contract } from "ethers";
import artifact from "../contract/EventTicketing.json";
import { api } from "../utils/api";
import { useAuth } from "./AuthContext";
import { short } from "../utils/format";

const Ctx = createContext(null);
export const useWallet = () => useContext(Ctx);
const CHAIN_HEX = "0x" + Number(artifact.chainId || 1337).toString(16);

function readable(e) {
  if (e?.code === 4001 || e?.code === "ACTION_REJECTED") return "You rejected the request in MetaMask.";
  if (e?.reason) return e.reason;
  const m = e?.shortMessage || e?.info?.error?.message || e?.message || "Transaction failed";
  const hit = /reverted with reason string '([^']+)'/.exec(m) || /revert(?:ed)?:? ([A-Za-z0-9 ]+)/.exec(m);
  return hit ? hit[1] : m.slice(0, 220);
}

export function WalletProvider({ children }) {
  const { user, refresh } = useAuth();
  const [account, setAccount] = useState(null);
  const [chainOk, setChainOk] = useState(true);
  const [tx, setTx] = useState(null); // {stage:'confirm'|'pending'|'done'|'error', label, hash, message}
  const [toast, setToast] = useState(null);
  const providerRef = useRef(null);
  const hasMM = typeof window !== "undefined" && !!window.ethereum;

  const notify = useCallback((message, kind = "info") => { setToast({ message, kind, id: Date.now() }); }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 5000); return () => clearTimeout(t); }, [toast]);

  const sync = useCallback(async () => {
    if (!hasMM) return;
    const accts = await window.ethereum.request({ method: "eth_accounts" });
    setAccount(accts[0]?.toLowerCase() || null);
    const cid = await window.ethereum.request({ method: "eth_chainId" });
    setChainOk(cid === CHAIN_HEX);
  }, [hasMM]);

  useEffect(() => {
    if (!hasMM) return;
    sync();
    const onAcc = () => sync(), onChain = () => sync();
    window.ethereum.on?.("accountsChanged", onAcc); window.ethereum.on?.("chainChanged", onChain);
    return () => { window.ethereum.removeListener?.("accountsChanged", onAcc); window.ethereum.removeListener?.("chainChanged", onChain); };
  }, [hasMM, sync]);

  const switchChain = useCallback(async () => {
    try { await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] }); }
    catch (e) {
      if (e.code === 4902 || e.code === -32603) {
        await window.ethereum.request({ method: "wallet_addEthereumChain", params: [{ chainId: CHAIN_HEX, chainName: "Ganache Local", rpcUrls: [artifact.rpcUrl || "http://127.0.0.1:7545"], nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 } }] });
      } else throw e;
    }
    await sync();
  }, [sync]);

  const connect = useCallback(async () => {
    if (!hasMM) { notify("MetaMask not detected. Install the MetaMask extension.", "error"); throw new Error("MetaMask not installed"); }
    try { await window.ethereum.request({ method: "eth_requestAccounts" }); await switchChain(); await sync(); }
    catch (e) { notify(readable(e), "error"); throw e; }
  }, [hasMM, switchChain, sync, notify]);

  /** Returns {signer, contract}; guarantees MetaMask is on Ganache and (if user has a linked wallet) on that account. */
  const getSigner = useCallback(async () => {
    if (!account || !chainOk) await connect();
    const provider = new BrowserProvider(window.ethereum); providerRef.current = provider;
    const signer = await provider.getSigner();
    const addr = (await signer.getAddress()).toLowerCase();
    if (user?.wallet && addr !== user.wallet) throw new Error(`Switch MetaMask to your linked account ${short(user.wallet, 8)} (currently ${short(addr, 8)}).`);
    return { signer, address: addr, contract: new Contract(artifact.address, artifact.abi, signer) };
  }, [account, chainOk, connect, user]);

  const linkWallet = useCallback(async () => {
    try {
      if (!account) await connect();
      const provider = new BrowserProvider(window.ethereum); const signer = await provider.getSigner();
      const { message } = await api("/auth/wallet-nonce", { method: "POST" });
      const signature = await signer.signMessage(message);
      await api("/auth/link-wallet", { method: "POST", body: { address: await signer.getAddress(), signature } });
      await refresh(); notify("Wallet linked to your account.", "success");
    } catch (e) { notify(readable(e), "error"); }
  }, [account, connect, refresh, notify]);

  /**
   * Run a contract write with preflight (to surface revert reasons), MetaMask confirmation,
   * pending + confirmed states. Resolves with the tx hash; throws a readable Error on failure.
   */
  const sendTx = useCallback(async (label, method, args = [], overrides = {}) => {
    try {
      setTx({ stage: "confirm", label });
      const { contract } = await getSigner();
      await contract[method].staticCall(...args, overrides); // throws with on-chain revert reason
      const resp = await contract[method](...args, overrides);
      setTx({ stage: "pending", label, hash: resp.hash });
      const receipt = await resp.wait();
      if (receipt.status !== 1) throw new Error("Transaction reverted");
      setTx({ stage: "done", label, hash: receipt.hash, block: receipt.blockNumber });
      return receipt.hash;
    } catch (e) {
      const message = readable(e); setTx({ stage: "error", label, message });
      throw Object.assign(new Error(message), { handled: true });
    }
  }, [getSigner]);

  const signText = useCallback(async (text) => { const { signer } = await getSigner(); return signer.signMessage(text); }, [getSigner]);

  return (
    <Ctx.Provider value={{ account, chainOk, hasMM, connect, switchChain, linkWallet, sendTx, signText, getSigner, notify, readable, contractAddress: artifact.address, abi: artifact.abi }}>
      {children}
      {tx && <TxModal tx={tx} onClose={() => setTx(null)} />}
      {toast && <div className={`toast toast-${toast.kind}`} role="status" onClick={() => setToast(null)}>{toast.message}</div>}
    </Ctx.Provider>
  );
}

function TxModal({ tx, onClose }) {
  const copy = {
    confirm: ["Confirm in MetaMask", "Review the request in your wallet and approve to continue."],
    pending: ["Waiting for confirmation", "Your transaction is on its way to being mined on Ganache."],
    done: ["Transaction confirmed", `Mined in block ${tx.block}.`],
    error: ["Transaction not sent", tx.message],
  }[tx.stage];
  const busy = tx.stage === "confirm" || tx.stage === "pending";
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label="Transaction status">
      <div className="modal">
        <div className={`tx-mark tx-${tx.stage}`}>{busy ? <span className="spinner" /> : tx.stage === "done" ? "✓" : "!"}</div>
        <h3>{tx.label}</h3>
        <p className="tx-title">{copy[0]}</p>
        <p className="muted">{copy[1]}</p>
        {tx.hash && <p className="mono small">Tx {short(tx.hash, 10)}</p>}
        {!busy && <button className="btn" onClick={onClose}>Close</button>}
      </div>
    </div>
  );
}
