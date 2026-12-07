const express = require("express");
const bcrypt = require("bcryptjs");
const Order = require("../models/Order");
const Product = require("../models/Product");
const Complaint = require("../models/Complaint");
const User = require("../models/User");
const { protect, adminOnly } = require("../middleware/auth");
const asyncHandler = require("../utils/asyncHandler");

const router = express.Router();

// GET /api/admin/stats - quick numbers for the dashboard home
router.get("/stats", protect, adminOnly, asyncHandler(async (req, res) => {
  const [totalOrders, pendingOrders, totalProducts, openComplaints, totalCustomers, revenueAgg] = await Promise.all([
    Order.countDocuments(),
    Order.countDocuments({ orderStatus: { $in: ["Placed", "Confirmed", "Packed", "Shipped", "Out for Delivery"] } }),
    Product.countDocuments({ isActive: true }),
    Complaint.countDocuments({ status: { $ne: "Resolved" } }),
    User.countDocuments({ role: "customer" }),
    Order.aggregate([
      { $match: { "payment.status": "Verified" } },
      { $group: { _id: null, total: { $sum: "$totalAmount" } } },
    ]),
  ]);

  res.json({
    totalOrders,
    pendingOrders,
    totalProducts,
    openComplaints,
    totalCustomers,
    totalRevenue: revenueAgg[0]?.total || 0,
  });
}));

// GET /api/admin/users - list users with their order & purchase summaries
router.get("/users", protect, adminOnly, asyncHandler(async (req, res) => {
  const q = String(req.query.q || "").trim().toLowerCase();
  const role = String(req.query.role || "").trim();

  const filter = {};
  if (role && ["customer", "admin"].includes(role)) filter.role = role;

  const [users, orders] = await Promise.all([
    User.find(filter).select("-password").sort({ createdAt: -1 }),
    Order.find().select("user customerEmail items totalAmount payment.status orderStatus createdAt"),
  ]);

  const statsByUser = new Map();
  const ensureStat = (uid) => {
    if (!statsByUser.has(uid)) {
      statsByUser.set(uid, {
        orderCount: 0,
        paidOrderCount: 0,
        totalSpentPaid: 0,
        totalPending: 0,
        totalOrderValue: 0,
        itemsPurchased: 0,
        lastOrderAt: null,
      });
    }
    return statsByUser.get(uid);
  };

  const userByEmail = new Map(users.map((u) => [u.email.toLowerCase(), u._id.toString()]));

  for (const o of orders) {
    const uid = o.user ? o.user.toString() : userByEmail.get(String(o.customerEmail || "").toLowerCase());
    if (!uid) continue;
    const st = ensureStat(uid);
    const isCancelled = o.orderStatus === "Cancelled" || o.orderStatus === "Returned";
    st.orderCount += 1;
    if (!st.lastOrderAt || o.createdAt > st.lastOrderAt) st.lastOrderAt = o.createdAt;
    if (isCancelled) continue;

    st.totalOrderValue += Number(o.totalAmount || 0);
    st.itemsPurchased += (o.items || []).reduce((sum, it) => sum + Number(it.quantity || 0), 0);
    if (o.payment?.status === "Verified") {
      st.paidOrderCount += 1;
      st.totalSpentPaid += Number(o.totalAmount || 0);
    } else if (o.payment?.status === "Pending") {
      st.totalPending += Number(o.totalAmount || 0);
    }
  }

  let list = users.map((u) => {
    const obj = u.toObject();
    obj.stats = ensureStat(u._id.toString());
    return obj;
  });

  if (q) {
    list = list.filter((u) => {
      const hay = `${u.name || ""} ${u.email || ""} ${u.phone || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }

  res.json({ users: list });
}));

// GET /api/admin/users/:id - user details + all orders + purchased items list
router.get("/users/:id", protect, adminOnly, asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id).select("-password");
  if (!user) return res.status(404).json({ message: "User not found" });

  const orders = await Order.find({
    $or: [{ user: user._id }, { customerEmail: user.email.toLowerCase() }],
  }).sort({ createdAt: -1 });

  let totalPaid = 0;
  let totalPending = 0;
  let totalOrderValue = 0;
  let totalItemsPurchased = 0;
  const purchases = [];

  for (const o of orders) {
    const isCancelled = o.orderStatus === "Cancelled" || o.orderStatus === "Returned";
    if (!isCancelled) {
      totalOrderValue += Number(o.totalAmount || 0);
      if (o.payment?.status === "Verified") totalPaid += Number(o.totalAmount || 0);
      else if (o.payment?.status === "Pending") totalPending += Number(o.totalAmount || 0);
    }
    for (const it of o.items || []) {
      const qty = Number(it.quantity || 0);
      if (!isCancelled) totalItemsPurchased += qty;
      purchases.push({
        orderId: o._id,
        invoiceNumber: o.invoiceNumber || `INV-${new Date(o.createdAt).toISOString().slice(0, 7).replace("-", "")}-${o._id.toString().slice(-6).toUpperCase()}`,
        orderStatus: o.orderStatus,
        paymentStatus: o.payment?.status || "Pending",
        orderedAt: o.createdAt,
        product: it.product,
        name: it.name,
        image: it.image,
        size: it.size,
        quantity: qty,
        unitPrice: Number(it.price || 0),
        lineTotal: Number(it.price || 0) * qty,
      });
    }
  }

  res.json({
    user,
    orders,
    purchases,
    summary: {
      orderCount: orders.length,
      totalItemsPurchased,
      totalPaid,
      totalPending,
      totalOrderValue,
    },
  });
}));

// PUT /api/admin/users/:id - modify user profile, role, addresses, or reset password
router.put("/users/:id", protect, adminOnly, asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) return res.status(404).json({ message: "User not found" });

  const { name, email, phone, role, addresses, newPassword } = req.body;

  if (name !== undefined) {
    const cleanName = String(name).trim();
    if (!cleanName) return res.status(400).json({ message: "Name cannot be empty" });
    user.name = cleanName;
  }

  if (email !== undefined) {
    const cleanEmail = String(email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ message: "Please enter a valid email address" });
    }
    if (cleanEmail !== user.email) {
      const existing = await User.findOne({ email: cleanEmail, _id: { $ne: user._id } });
      if (existing) return res.status(409).json({ message: "Another account already uses this email" });
      user.email = cleanEmail;
    }
  }

  if (phone !== undefined) {
    const cleanPhone = String(phone).trim();
    if (cleanPhone.replace(/[^\d]/g, "").length < 10) {
      return res.status(400).json({ message: "Please enter a valid 10-digit phone number" });
    }
    user.phone = cleanPhone;
  }

  if (role !== undefined) {
    if (!["customer", "admin"].includes(role)) {
      return res.status(400).json({ message: "Invalid role" });
    }
    if (user._id.toString() === req.user._id.toString() && role !== "admin") {
      return res.status(400).json({ message: "You cannot remove your own admin access" });
    }
    user.role = role;
  }

  if (addresses !== undefined) {
    if (!Array.isArray(addresses)) {
      return res.status(400).json({ message: "Addresses must be a list" });
    }
    user.addresses = addresses
      .filter((a) => a && (a.line1 || a.city || a.pincode))
      .slice(0, 5)
      .map((a) => ({
        label: String(a.label || "Home").trim(),
        line1: String(a.line1 || "").trim(),
        line2: String(a.line2 || "").trim(),
        city: String(a.city || "").trim(),
        state: String(a.state || "").trim(),
        pincode: String(a.pincode || "").trim(),
        phone: String(a.phone || "").trim(),
      }));
  }

  if (newPassword !== undefined && String(newPassword).length > 0) {
    if (String(newPassword).length < 6) {
      return res.status(400).json({ message: "New password must be at least 6 characters" });
    }
    user.password = await bcrypt.hash(String(newPassword), 10);
  }

  await user.save();
  const safeUser = user.toObject();
  delete safeUser.password;
  res.json({ user: safeUser });
}));

// DELETE /api/admin/users/:id - remove a non-self user account
router.delete("/users/:id", protect, adminOnly, asyncHandler(async (req, res) => {
  if (req.params.id === req.user._id.toString()) {
    return res.status(400).json({ message: "You cannot delete your own active admin account" });
  }
  const deleted = await User.findByIdAndDelete(req.params.id);
  if (!deleted) return res.status(404).json({ message: "User not found" });
  res.json({ message: "User deleted" });
}));

module.exports = router;
