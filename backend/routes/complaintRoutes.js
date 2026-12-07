const express = require("express");
const mongoose = require("mongoose");
const Complaint = require("../models/Complaint");
const Order = require("../models/Order");
const { protect, optionalProtect, adminOnly } = require("../middleware/auth");
const { sendMail } = require("../utils/email");
const { buildWaLink } = require("../utils/whatsapp");
const asyncHandler = require("../utils/asyncHandler");

const router = express.Router();
const ALLOWED_TYPES = ["Query", "Complaint", "Return/Exchange", "Other"];
const ALLOWED_PREFS = ["Email", "WhatsApp"];
const ALLOWED_STATUSES = ["Open", "In Progress", "Resolved"];

// POST /api/complaints - raise a query/complaint (works for logged-in customers or guests)
router.post("/", optionalProtect, asyncHandler(async (req, res) => {
  const name = String(req.body.name || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const phone = String(req.body.phone || "").trim();
  const rawOrder = String(req.body.order || "").trim().replace(/^#/, "");
  const type = ALLOWED_TYPES.includes(req.body.type) ? req.body.type : "Query";
  const contactPreference = ALLOWED_PREFS.includes(req.body.contactPreference) ? req.body.contactPreference : "Email";
  let subject = String(req.body.subject || "").trim();
  const message = String(req.body.message || "").trim();

  if (!name || !email || !subject || !message) {
    return res.status(400).json({ message: "Name, email, subject and message are required" });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ message: "Please enter a valid email address" });
  }

  let resolvedOrderId;
  if (rawOrder) {
    if (mongoose.Types.ObjectId.isValid(rawOrder)) {
      resolvedOrderId = rawOrder;
    } else if (/^[a-fA-F0-9]{6}$/.test(rawOrder)) {
      const upper = rawOrder.toUpperCase();
      const recent = await Order.find().sort({ createdAt: -1 }).limit(300).select("_id");
      const found = recent.find((o) => o._id.toString().slice(-6).toUpperCase() === upper);
      if (found) resolvedOrderId = found._id;
      else subject = `[Order #${upper}] ${subject}`;
    } else {
      subject = `[Order Ref: ${rawOrder}] ${subject}`;
    }
  }

  const complaint = await Complaint.create({
    user: req.user ? req.user._id : undefined,
    name,
    email,
    phone,
    order: resolvedOrderId,
    type,
    subject,
    message,
    contactPreference,
  });

  sendMail({
    to: process.env.STORE_EMAIL || process.env.SMTP_USER,
    subject: `New ${type} from ${name}: ${subject}`,
    html: `<p><b>From:</b> ${name} (${email}, ${phone || "no phone given"})</p><p><b>Message:</b> ${message}</p>`,
  });

  const waLink = buildWaLink(
    process.env.STORE_WHATSAPP_NUMBER,
    `New ${type} from ${name}: ${subject} - ${message}`
  );

  res.status(201).json({ complaint, waLink });
}));

// GET /api/complaints/my - a customer's own past queries (if logged in)
router.get("/my", protect, asyncHandler(async (req, res) => {
  const complaints = await Complaint.find({ user: req.user._id }).sort({ createdAt: -1 });
  res.json({ complaints });
}));

// GET /api/complaints/admin/all - owner's support inbox
router.get("/admin/all", protect, adminOnly, asyncHandler(async (req, res) => {
  const { status } = req.query;
  const filter = status ? { status } : {};
  const complaints = await Complaint.find(filter).sort({ createdAt: -1 });
  res.json({ complaints });
}));

// PUT /api/complaints/:id - owner replies / updates status
router.put("/:id", protect, adminOnly, asyncHandler(async (req, res) => {
  const complaint = await Complaint.findById(req.params.id);
  if (!complaint) return res.status(404).json({ message: "Not found" });

  const { status, reply } = req.body;
  if (status) {
    if (!ALLOWED_STATUSES.includes(status)) {
      return res.status(400).json({ message: "Invalid complaint status" });
    }
    complaint.status = status;
  }
  if (reply !== undefined) complaint.reply = String(reply);
  await complaint.save();

  if (reply && String(reply).trim()) {
    sendMail({
      to: complaint.email,
      subject: `Re: ${complaint.subject} - Nandini Unique`,
      html: `<p>Hi ${complaint.name},</p><p>${reply}</p><p>- Team Nandini Unique</p>`,
    });
  }

  res.json({ complaint });
}));

module.exports = router;
