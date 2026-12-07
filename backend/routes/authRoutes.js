const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { protect } = require("../middleware/auth");
const asyncHandler = require("../utils/asyncHandler");

const router = express.Router();

function signToken(user) {
  return jwt.sign({ id: user._id, role: user.role }, process.env.JWT_SECRET || "dev_secret", {
    expiresIn: "30d",
  });
}

function publicUser(user) {
  return {
    id: user._id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    addresses: user.addresses,
  };
}

// POST /api/auth/register
router.post("/register", asyncHandler(async (req, res) => {
  const name = String(req.body.name || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const phone = String(req.body.phone || "").trim();
  const password = String(req.body.password || "");

  if (!name || !email || !phone || !password) {
    return res.status(400).json({ message: "Name, email, phone and password are all required" });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ message: "Please enter a valid email address" });
  }
  if (phone.replace(/[^\d]/g, "").length < 10) {
    return res.status(400).json({ message: "Please enter a valid 10-digit phone number" });
  }
  if (password.length < 6) {
    return res.status(400).json({ message: "Password must be at least 6 characters" });
  }

  const existing = await User.findOne({ email });
  if (existing) return res.status(409).json({ message: "An account with this email already exists" });

  const hashed = await bcrypt.hash(password, 10);
  const user = await User.create({ name, email, phone, password: hashed });

  res.status(201).json({ token: signToken(user), user: publicUser(user) });
}));

// POST /api/auth/login
router.post("/login", asyncHandler(async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  if (!email || !password) {
    return res.status(400).json({ message: "Email and password are required" });
  }

  const user = await User.findOne({ email });
  if (!user) return res.status(401).json({ message: "Invalid email or password" });

  const match = await bcrypt.compare(password, user.password);
  if (!match) return res.status(401).json({ message: "Invalid email or password" });

  res.json({ token: signToken(user), user: publicUser(user) });
}));

// GET /api/auth/me
router.get("/me", protect, asyncHandler(async (req, res) => {
  res.json({ user: publicUser(req.user) });
}));

// PUT /api/auth/profile - update name/phone for the logged-in user
router.put("/profile", protect, asyncHandler(async (req, res) => {
  const name = req.body.name !== undefined ? String(req.body.name).trim() : req.user.name;
  const phone = req.body.phone !== undefined ? String(req.body.phone).trim() : req.user.phone;
  if (!name) return res.status(400).json({ message: "Name is required" });
  if (phone.replace(/[^\d]/g, "").length < 10) {
    return res.status(400).json({ message: "Please enter a valid 10-digit phone number" });
  }
  req.user.name = name;
  req.user.phone = phone;
  await req.user.save();
  res.json({ user: publicUser(req.user) });
}));

// PUT /api/auth/password - change password for the logged-in user
router.put("/password", protect, asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ message: "Current and new password are required" });
  }
  if (String(newPassword).length < 6) {
    return res.status(400).json({ message: "New password must be at least 6 characters" });
  }
  const userWithPass = await User.findById(req.user._id);
  const match = await bcrypt.compare(String(currentPassword), userWithPass.password);
  if (!match) return res.status(401).json({ message: "Current password is incorrect" });

  userWithPass.password = await bcrypt.hash(String(newPassword), 10);
  await userWithPass.save();
  res.json({ message: "Password updated successfully" });
}));

// PUT /api/auth/address - add/update saved shipping addresses for the logged-in customer
router.put("/address", protect, asyncHandler(async (req, res) => {
  if (!Array.isArray(req.body.addresses)) {
    return res.status(400).json({ message: "Addresses must be a list" });
  }
  req.user.addresses = req.body.addresses.slice(0, 5).map((a) => ({
    label: String(a.label || "Home").trim(),
    line1: String(a.line1 || "").trim(),
    line2: String(a.line2 || "").trim(),
    city: String(a.city || "").trim(),
    state: String(a.state || "").trim(),
    pincode: String(a.pincode || "").trim(),
    phone: String(a.phone || "").trim(),
  }));
  await req.user.save();
  res.json({ user: publicUser(req.user) });
}));

module.exports = router;
