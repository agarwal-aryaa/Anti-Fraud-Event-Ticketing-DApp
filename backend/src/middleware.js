const jwt = require("jsonwebtoken");
const cfg = require("./config");
const { User } = require("./models");
const { requireContract } = require("./chain");

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const auth = wrap(async (req, res, next) => {
  const h = req.headers.authorization || "";
  if (!h.startsWith("Bearer ")) return res.status(401).json({ error: "Authentication required" });
  let payload;
  try { payload = jwt.verify(h.slice(7), cfg.jwtSecret); } catch { return res.status(401).json({ error: "Invalid or expired session" }); }
  const user = await User.findById(payload.id);
  if (!user) return res.status(401).json({ error: "Account no longer exists" });
  if (user.status === "suspended") return res.status(403).json({ error: "Account suspended" });
  req.user = user; next();
});

/** Role gate. Elevated roles must also be approved (active) and hold the on-chain role. */
const requireRole = (...roles) => wrap(async (req, res, next) => {
  const u = req.user;
  if (!roles.includes(u.role)) return res.status(403).json({ error: `Requires role: ${roles.join(" or ")}` });
  if (u.status !== "active") return res.status(403).json({ error: "Account is pending admin approval" });
  if (u.role === "organizer" || u.role === "verifier") {
    if (!u.wallet) return res.status(403).json({ error: "Link your wallet first" });
    const c = requireContract();
    const ok = u.role === "organizer" ? await c.isOrganizer(u.wallet) : await c.isVerifier(u.wallet);
    if (!ok) return res.status(403).json({ error: `Wallet does not hold the on-chain ${u.role} role` });
  }
  if (u.role === "admin" && u.wallet) {
    if ((await requireContract().admin()).toLowerCase() !== u.wallet) return res.status(403).json({ error: "Wallet is not the on-chain admin" });
  }
  next();
});

const sign = (u) => jwt.sign({ id: u.id, role: u.role }, cfg.jwtSecret, { expiresIn: cfg.jwtExpires });
const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, status: u.status, wallet: u.wallet || null, createdAt: u.createdAt });

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  if (!err.status && (["NETWORK_ERROR", "SERVER_ERROR", "TIMEOUT"].includes(err.code) || /ECONNREFUSED|failed to detect network/i.test(err.message || ""))) {
    return res.status(503).json({ error: "Blockchain node unreachable. Start Ganache (npm run ganache) and check RPC_URL." });
  }
  const status = err.status || (err.name === "ValidationError" ? 400 : err.code === 11000 ? 409 : 500);
  if (status === 500) console.error(err);
  const msg = err.code === 11000 ? "Duplicate value (already exists)" : err.status || err.name === "ValidationError" ? err.message : "Internal server error";
  res.status(status).json({ error: msg });
};
module.exports = { wrap, auth, requireRole, sign, publicUser, errorHandler };
