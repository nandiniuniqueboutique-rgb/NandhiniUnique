const express = require("express");
const Offer = require("../models/Offer");
const Product = require("../models/Product");
const { protect, adminOnly } = require("../middleware/auth");
const upload = require("../middleware/upload");
const asyncHandler = require("../utils/asyncHandler");

const router = express.Router();

function parseOfferPayload(rawBody, { isUpdate = false } = {}) {
  const payload = {};
  if (rawBody.title !== undefined) payload.title = String(rawBody.title).trim();
  if (rawBody.description !== undefined) payload.description = String(rawBody.description).trim();

  if (rawBody.discountPercent !== undefined) {
    const dp = Number(rawBody.discountPercent);
    if (!Number.isFinite(dp) || dp < 1 || dp > 95) {
      throw Object.assign(new Error("Discount percent must be between 1 and 95"), { status: 400 });
    }
    payload.discountPercent = dp;
  }

  // Sparse unique index on `code` only skips undefined/null, NOT empty string ""
  if (rawBody.code !== undefined) {
    const clean = String(rawBody.code || "").trim().toUpperCase();
    if (clean) payload.code = clean;
    else if (isUpdate) payload.code = undefined;
  }

  if (rawBody.validFrom !== undefined) {
    const vf = String(rawBody.validFrom || "").trim();
    if (vf) payload.validFrom = new Date(vf);
  }
  if (rawBody.validTill !== undefined) {
    const vt = String(rawBody.validTill || "").trim();
    payload.validTill = vt ? new Date(vt) : null;
  }

  if (rawBody.appliesTo !== undefined && ["all", "category"].includes(rawBody.appliesTo)) {
    payload.appliesTo = rawBody.appliesTo;
  }
  if (rawBody.category !== undefined) {
    payload.category = String(rawBody.category || "").trim();
  }
  if (rawBody.isActive !== undefined) {
    payload.isActive = rawBody.isActive === true || rawBody.isActive === "true";
  }

  return payload;
}

// GET /api/offers - active offers visible to customers
router.get("/", asyncHandler(async (req, res) => {
  const now = new Date();
  const offers = await Offer.find({
    isActive: true,
    validFrom: { $lte: now },
    $or: [{ validTill: null }, { validTill: { $gte: now } }],
  }).sort({ createdAt: -1 });
  res.json({ offers });
}));

// GET /api/offers/admin/all
router.get("/admin/all", protect, adminOnly, asyncHandler(async (req, res) => {
  const offers = await Offer.find().sort({ createdAt: -1 });
  res.json({ offers });
}));

// GET /api/offers/validate/:code - check a coupon code at checkout
router.get("/validate/:code", asyncHandler(async (req, res) => {
  const now = new Date();
  const code = String(req.params.code || "").toUpperCase().trim();
  if (!code) return res.status(400).json({ message: "Please enter a coupon code" });
  const offer = await Offer.findOne({
    code,
    isActive: true,
    validFrom: { $lte: now },
    $or: [{ validTill: null }, { validTill: { $gte: now } }],
  });
  if (!offer) return res.status(404).json({ message: "This offer code is invalid or has expired" });
  res.json({ offer });
}));

// POST /api/offers - owner creates a new offer/discount
router.post("/", protect, adminOnly, upload.single("image"), asyncHandler(async (req, res) => {
  let payload;
  try {
    payload = parseOfferPayload(req.body);
  } catch (err) {
    return res.status(err.status || 400).json({ message: err.message });
  }
  if (!payload.title || payload.discountPercent === undefined) {
    return res.status(400).json({ message: "Offer title and discount percent are required" });
  }
  if (req.file) payload.image = req.file.path; // permanent Cloudinary URL
  const offer = await Offer.create(payload);
  res.status(201).json({ offer });
}));

// PUT /api/offers/:id
router.put("/:id", protect, adminOnly, upload.single("image"), asyncHandler(async (req, res) => {
  const offer = await Offer.findById(req.params.id);
  if (!offer) return res.status(404).json({ message: "Offer not found" });

  let payload;
  try {
    payload = parseOfferPayload(req.body, { isUpdate: true });
  } catch (err) {
    return res.status(err.status || 400).json({ message: err.message });
  }
  if (req.file) payload.image = req.file.path;

  const prevImage = offer.image;
  Object.assign(offer, payload);
  await offer.save();

  if (req.file && prevImage && prevImage !== offer.image) {
    const [inProduct, inOffer] = await Promise.all([
      Product.exists({ images: prevImage }),
      Offer.exists({ _id: { $ne: offer._id }, image: prevImage }),
    ]);
    if (!inProduct && !inOffer) await upload.deleteCloudinaryImages([prevImage]);
  }

  res.json({ offer });
}));

// DELETE /api/offers/:id
router.delete("/:id", protect, adminOnly, asyncHandler(async (req, res) => {
  const deleted = await Offer.findByIdAndDelete(req.params.id);
  if (!deleted) return res.status(404).json({ message: "Offer not found" });
  if (deleted.image) {
    const [inProduct, inOffer] = await Promise.all([
      Product.exists({ images: deleted.image }),
      Offer.exists({ image: deleted.image }),
    ]);
    if (!inProduct && !inOffer) await upload.deleteCloudinaryImages([deleted.image]);
  }
  res.json({ message: "Offer deleted" });
}));

module.exports = router;
