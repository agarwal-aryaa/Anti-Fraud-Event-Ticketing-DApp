const mongoose = require("mongoose");
const { Schema } = mongoose;

const User = mongoose.model("User", new Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ["attendee", "organizer", "verifier", "admin"], default: "attendee" },
  // organizer/verifier start "pending" until admin approves AND the on-chain role exists
  status: { type: String, enum: ["active", "pending", "suspended"], default: "active" },
  wallet: { type: String, lowercase: true, index: true, unique: true, sparse: true },
  walletNonce: String,
}, { timestamps: true }));

const EventModel = mongoose.model("Event", new Schema({
  chainEventId: { type: Number, unique: true, required: true },
  name: String, description: { type: String, default: "" }, venue: { type: String, default: "" },
  category: { type: String, default: "General" }, imageUrl: { type: String, default: "" },
  organizerWallet: { type: String, lowercase: true, index: true },
  organizerName: String,
  priceWei: String, maxTickets: Number, sold: { type: Number, default: 0 }, redeemed: { type: Number, default: 0 },
  startTime: Date, cancelled: { type: Boolean, default: false }, salesOpen: { type: Boolean, default: true },
  hidden: { type: Boolean, default: false }, // admin moderation (off-chain visibility only)
  txHash: String,
}, { timestamps: true }));

const Ticket = mongoose.model("Ticket", new Schema({
  chainTicketId: { type: Number, unique: true, required: true },
  chainEventId: { type: Number, index: true },
  ownerWallet: { type: String, lowercase: true, index: true },
  ticketHash: String, paid: Boolean, txHash: String,
  issuedAt: Date, redeemedAt: Date, redeemedBy: String, redeemTxHash: String,
}, { timestamps: true }));

const Tx = mongoose.model("Tx", new Schema({
  hash: { type: String, index: true }, logIndex: Number,
  type: String, from: String, chainEventId: Number, chainTicketId: Number,
  valueWei: { type: String, default: "0" }, blockNumber: Number, timestamp: Date,
}, { timestamps: true }).index({ hash: 1, logIndex: 1 }, { unique: true }));

const ScanLog = mongoose.model("ScanLog", new Schema({
  verifier: { type: Schema.Types.ObjectId, ref: "User" }, verifierWallet: String,
  chainTicketId: Number, chainEventId: Number, result: String, detail: String,
}, { timestamps: true }));

module.exports = { User, Event: EventModel, Ticket, Tx, ScanLog };
