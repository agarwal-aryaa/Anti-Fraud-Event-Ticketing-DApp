import { ethers } from "ethers";
export const short = (a, n = 6) => (a ? `${a.slice(0, n)}…${a.slice(-4)}` : "—");
export const fmtDate = (d) => (d ? new Date(d).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "—");
export const eth = (wei) => { try { return ethers.formatEther(wei ?? 0); } catch { return "0"; } };
export const toLocalInput = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
export const isAddress = (a) => ethers.isAddress(a);
