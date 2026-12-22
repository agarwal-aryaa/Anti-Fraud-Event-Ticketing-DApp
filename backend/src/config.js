require("dotenv").config({ path: require("path").join(__dirname, "../.env") });
require("dotenv").config({ path: require("path").join(__dirname, "../../.env") }); // fallback: root .env
const must = (k, d) => process.env[k] || d;
module.exports = {
  port: Number(must("PORT", 5000)),
  mongoUri: must("MONGO_URI", "mongodb://127.0.0.1:27017/antifraud_ticketing"),
  jwtSecret: must("JWT_SECRET", "dev_only_insecure_secret_change_me"),
  jwtExpires: must("JWT_EXPIRES_IN", "8h"),
  clientOrigin: must("CLIENT_ORIGIN", "http://localhost:5173"),
  rpcUrl: must("RPC_URL", "http://127.0.0.1:7545"),
  adminEmail: must("ADMIN_EMAIL", "admin@ticketing.local"),
  adminPassword: must("ADMIN_PASSWORD", "Admin@12345"),
  adminWallet: must("ADMIN_WALLET", "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"),
  qrTtlSeconds: 10 * 60,
};
