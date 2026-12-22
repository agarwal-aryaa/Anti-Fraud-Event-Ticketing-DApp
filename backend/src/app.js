const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const cfg = require("./config");
const routes = require("./routes");
const { errorHandler } = require("./middleware");

const app = express();
app.disable("x-powered-by");
app.use(helmet());
app.use(cors({ origin: cfg.clientOrigin.split(","), credentials: false }));
app.use(express.json({ limit: "100kb" }));
app.get("/health", (req, res) => res.json({ ok: true }));
app.use("/api", routes);
app.use((req, res) => res.status(404).json({ error: "Not found" }));
app.use(errorHandler);
module.exports = app;
