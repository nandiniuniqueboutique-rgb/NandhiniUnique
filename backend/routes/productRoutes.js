const fs = require("fs");
const path = require("path");
const express = require("express");
const Product = require("../models/Product");
const Offer = require("../models/Offer");
const { protect, adminOnly } = require("../middleware/auth");
const upload = require("../middleware/upload");
const asyncHandler = require("../utils/asyncHandler");

const router = express.Router();

function sanitizeProductImages(images = []) {
  if (!Array.isArray(images)) return [];
  return images.filter((img) => {
    if (!img || typeof img !== "string") return false;
    if (!img.startsWith("/uploads/")) return true;
    const diskPath = path.join(__dirname, "..", img.replace(/^\/+/, ""));
    return fs.existsSync(diskPath);
  });
}

async function cleanupUnusedImages(urls = [], excludeProductId = null) {
  const candidates = [...new Set((urls || []).filter((u) => typeof u === "string" && u.trim()))];
  if (!candidates.length) return { attempted: 0, deleted: 0 };

  const unused = [];
  for (const url of candidates) {
    const productFilter = excludeProductId ? { _id: { $ne: excludeProductId }, images: url } : { images: url };
    const [inProduct, inOffer] = await Promise.all([
      Product.exists(productFilter),
      Offer.exists({ image: url }),
    ]);
    if (inProduct || inOffer) continue;

    if (url.startsWith("/uploads/")) {
      const diskPath = path.join(__dirname, "..", url.replace(/^\/+/, ""));
      if (fs.existsSync(diskPath)) {
        fs.promises.unlink(diskPath).catch(() => {});
      }
    } else {
      unused.push(url);
    }
  }
  return upload.deleteCloudinaryImages(unused);
}

function withSanitizedImages(product, { includePrivate = false } = {}) {
  if (!product) return product;
  const json = product.toObject ? product.toObject() : { ...product };
  json.images = sanitizeProductImages(json.images);
  if (!includePrivate) {
    delete json.costPrice;
    delete json.uploadedStock;
  }
  return json;
}

function escapeRegex(str = "") {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function effectiveBasePrice(product) {
  const base = Number(product.basePrice || 0);
  const disc = Math.min(100, Math.max(0, Number(product.discountPercent || 0)));
  return Math.round(base * (1 - disc / 100));
}

function parseBool(val, fallback) {
  if (typeof val === "boolean") return val;
  if (val === "true") return true;
  if (val === "false") return false;
  return fallback;
}

function buildProductPayload(rawBody) {
  const payload = {};
  if (rawBody.name !== undefined) payload.name = String(rawBody.name).trim();
  if (rawBody.description !== undefined) payload.description = String(rawBody.description);
  if (rawBody.productType !== undefined && ["Saree", "Dress", "Other"].includes(rawBody.productType)) {
    payload.productType = rawBody.productType;
  }
  if (rawBody.category !== undefined) payload.category = String(rawBody.category).trim();
  if (rawBody.color !== undefined) payload.color = String(rawBody.color).trim();
  if (rawBody.fabric !== undefined) payload.fabric = String(rawBody.fabric).trim();

  if (rawBody.basePrice !== undefined) {
    const bp = Number(rawBody.basePrice);
    if (!Number.isFinite(bp) || bp < 0) throw Object.assign(new Error("Base price must be a non-negative number"), { status: 400 });
    payload.basePrice = bp;
  }
  if (rawBody.costPrice !== undefined) {
    const cp = Number(rawBody.costPrice);
    if (!Number.isFinite(cp) || cp < 0) throw Object.assign(new Error("Cost price must be a non-negative number"), { status: 400 });
    payload.costPrice = cp;
  }
  if (rawBody.discountPercent !== undefined) {
    const dp = Number(rawBody.discountPercent);
    payload.discountPercent = Number.isFinite(dp) ? Math.min(95, Math.max(0, dp)) : 0;
  }
  if (rawBody.stock !== undefined) {
    const st = Number(rawBody.stock);
    payload.stock = Number.isFinite(st) ? Math.max(0, Math.floor(st)) : 0;
  }
  if (rawBody.isFeatured !== undefined) payload.isFeatured = parseBool(rawBody.isFeatured, false);
  if (rawBody.isActive !== undefined) payload.isActive = parseBool(rawBody.isActive, true);

  if (rawBody.sizeOptions !== undefined) {
    let sizes = rawBody.sizeOptions;
    if (typeof sizes === "string" && sizes.length) {
      sizes = JSON.parse(sizes);
    }
    if (Array.isArray(sizes)) {
      payload.sizeOptions = sizes
        .filter((s) => s && String(s.size || "").trim())
        .map((s) => ({
          size: String(s.size).trim(),
          priceModifier: Number.isFinite(Number(s.priceModifier)) ? Number(s.priceModifier) : 0,
          stock: Number.isFinite(Number(s.stock)) ? Math.max(0, Math.floor(Number(s.stock))) : 0,
        }));
      const sumSizeStock = payload.sizeOptions.reduce((sum, s) => sum + s.stock, 0);
      if (sumSizeStock > 0 && (!payload.stock || payload.stock === 0)) {
        payload.stock = sumSizeStock;
      }
    }
  }

  if (rawBody.attributes !== undefined) {
    let attrs = rawBody.attributes;
    if (typeof attrs === "string" && attrs.length) {
      attrs = JSON.parse(attrs);
    }
    if (attrs && typeof attrs === "object" && !Array.isArray(attrs)) {
      payload.attributes = attrs;
    }
  }

  return payload;
}

// GET /api/products - public catalog with filtering, search & effective-price sorting
router.get("/", asyncHandler(async (req, res) => {
  const { q, category, type, minPrice, maxPrice, featured, inStock, sort, limit } = req.query;
  const filter = { isActive: true };

  if (q && String(q).trim()) {
    const rx = { $regex: escapeRegex(String(q).trim()), $options: "i" };
    filter.$or = [
      { name: rx },
      { category: rx },
      { fabric: rx },
      { color: rx },
      { description: rx },
      { productType: rx },
    ];
  }
  if (category && String(category).trim()) {
    filter.category = { $regex: escapeRegex(String(category).trim()), $options: "i" };
  }
  if (type) filter.productType = type;
  if (featured === "true") filter.isFeatured = true;

  let products = (await Product.find(filter).sort({ createdAt: -1 })).map(withSanitizedImages);

  const minP = minPrice !== undefined && minPrice !== "" ? Number(minPrice) : null;
  const maxP = maxPrice !== undefined && maxPrice !== "" ? Number(maxPrice) : null;
  if (minP !== null && Number.isFinite(minP)) {
    products = products.filter((p) => effectiveBasePrice(p) >= minP);
  }
  if (maxP !== null && Number.isFinite(maxP)) {
    products = products.filter((p) => effectiveBasePrice(p) <= maxP);
  }

  if (inStock === "true") {
    products = products.filter((p) => {
      if (Array.isArray(p.sizeOptions) && p.sizeOptions.length) {
        return p.sizeOptions.some((s) => Number(s.stock) > 0) || Number(p.stock) > 0;
      }
      return Number(p.stock) > 0;
    });
  }

  if (sort === "price_asc") {
    products.sort((a, b) => effectiveBasePrice(a) - effectiveBasePrice(b));
  } else if (sort === "price_desc") {
    products.sort((a, b) => effectiveBasePrice(b) - effectiveBasePrice(a));
  }

  const lim = Number(limit);
  if (Number.isInteger(lim) && lim > 0) {
    products = products.slice(0, Math.min(200, lim));
  }

  res.json({ products });
}));

// GET /api/products/meta/categories - distinct active category names for suggestions & filter chips
router.get("/meta/categories", asyncHandler(async (req, res) => {
  const categories = await Product.distinct("category", { isActive: true, category: { $ne: "" } });
  res.json({ categories: categories.filter(Boolean).sort() });
}));

// GET /api/products/admin/all - includes inactive/sold-out items + costPrice, admin only
router.get("/admin/all", protect, adminOnly, asyncHandler(async (req, res) => {
  const products = await Product.find().sort({ createdAt: -1 });
  res.json({ products: products.map((p) => withSanitizedImages(p, { includePrivate: true })) });
}));

// GET /api/products/:id
router.get("/:id", asyncHandler(async (req, res) => {
  const product = await Product.findById(req.params.id);
  if (!product) return res.status(404).json({ message: "Product not found" });
  res.json({ product: withSanitizedImages(product) });
}));

// POST /api/products - create new saree listing (admin), up to 6 images
router.post("/", protect, adminOnly, upload.array("images", 6), asyncHandler(async (req, res) => {
  let payload;
  try {
    payload = buildProductPayload(req.body);
  } catch (err) {
    return res.status(err.status || 400).json({ message: err.message });
  }
  if (!payload.name || payload.basePrice === undefined) {
    return res.status(400).json({ message: "Product name and base price are required" });
  }
  if (req.files && req.files.length) {
    payload.images = req.files.map((f) => f.path);
  }
  payload.uploadedStock = Number(payload.stock || 0);
  const product = await Product.create(payload);
  res.status(201).json({ product: withSanitizedImages(product, { includePrivate: true }) });
}));

// PUT /api/products/:id - edit details, price, stock, add more photos later
router.put("/:id", protect, adminOnly, upload.array("images", 6), asyncHandler(async (req, res) => {
  const product = await Product.findById(req.params.id);
  if (!product) return res.status(404).json({ message: "Product not found" });
  const prevStock = Number(product.stock || 0);

  let payload;
  try {
    payload = buildProductPayload(req.body);
  } catch (err) {
    return res.status(err.status || 400).json({ message: err.message });
  }

  let baseImages = product.images;
  if (req.body.existingImages !== undefined) {
    try {
      const parsed = typeof req.body.existingImages === "string"
        ? JSON.parse(req.body.existingImages)
        : req.body.existingImages;
      if (Array.isArray(parsed)) baseImages = parsed.filter((u) => typeof u === "string" && u.trim());
    } catch {
      /* keep existing */
    }
  }
  const newImages = req.files && req.files.length ? req.files.map((f) => f.path) : [];
  if (req.body.imageOrder) {
    try {
      const order = typeof req.body.imageOrder === "string" ? JSON.parse(req.body.imageOrder) : req.body.imageOrder;
      if (Array.isArray(order)) {
        const ordered = [];
        for (const token of order) {
          if (typeof token !== "string") continue;
          if (token.startsWith("existing:")) {
            const url = token.slice(9);
            if (baseImages.includes(url)) ordered.push(url);
          } else if (token.startsWith("new:")) {
            const idx = Number(token.slice(4));
            if (Number.isInteger(idx) && newImages[idx]) ordered.push(newImages[idx]);
          }
        }
        payload.images = ordered;
      } else {
        payload.images = [...baseImages, ...newImages];
      }
    } catch {
      payload.images = [...baseImages, ...newImages];
    }
  } else {
    payload.images = [...baseImages, ...newImages];
  }

  const prevImages = Array.isArray(product.images) ? [...product.images] : [];
  Object.assign(product, payload);
  const newStock = Number(product.stock || 0);
  if (Number(product.uploadedStock || 0) === 0 && prevStock > 0) {
    product.uploadedStock = Math.max(prevStock, newStock);
  } else if (newStock > prevStock) {
    product.uploadedStock = Number(product.uploadedStock || 0) + (newStock - prevStock);
  }
  await product.save();

  const removedImages = prevImages.filter((u) => !(product.images || []).includes(u));
  if (removedImages.length) {
    await cleanupUnusedImages(removedImages, product._id);
  }

  res.json({ product: withSanitizedImages(product, { includePrivate: true }) });
}));

// DELETE /api/products/:id - permanent delete if ?permanent=true, otherwise soft hide/restore (?active=true)
router.delete("/:id", protect, adminOnly, asyncHandler(async (req, res) => {
  if (req.query.permanent === "true") {
    const deleted = await Product.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ message: "Product not found" });
    const cleanup = await cleanupUnusedImages(deleted.images || [], deleted._id);
    return res.json({
      deleted: true,
      cloudinaryCleanup: cleanup,
      message: cleanup.deleted
        ? `Product deleted and ${cleanup.deleted} photo(s) removed from Cloudinary`
        : "Product permanently deleted",
    });
  }
  const product = await Product.findById(req.params.id);
  if (!product) return res.status(404).json({ message: "Product not found" });
  const nextActive = req.query.active === "true";
  product.isActive = nextActive;
  await product.save();
  res.json({
    product: withSanitizedImages(product, { includePrivate: true }),
    message: nextActive ? "Listing restored to the storefront" : "Listing hidden from the storefront",
  });
}));

module.exports = router;
