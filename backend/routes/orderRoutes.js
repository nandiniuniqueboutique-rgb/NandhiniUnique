const express = require("express");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const Order = require("../models/Order");
const Product = require("../models/Product");
const Offer = require("../models/Offer");
const { protect, optionalProtect, adminOnly } = require("../middleware/auth");
const { sendMail } = require("../utils/email");
const { sendWhatsAppMessage } = require("../utils/whatsapp");
const { availableStockForItem, adjustOrderStock } = require("../utils/stock");
const asyncHandler = require("../utils/asyncHandler");

const router = express.Router();
const ALLOWED_METHODS = ["UPI", "Bank Transfer", "Card/Online", "Cash on Delivery"];
const ALLOWED_PAYMENT_STATUSES = ["Pending", "Verified", "Failed", "Refunded"];

function formatInvoiceNumber(orderId, createdAt = new Date()) {
  const ym = new Date(createdAt).toISOString().slice(0, 7).replace("-", "");
  return `INV-${ym}-${orderId.toString().slice(-6).toUpperCase()}`;
}

function publicOrder(order) {
  if (!order) return order;
  const json = order.toObject ? order.toObject() : { ...order };
  if (Array.isArray(json.items)) {
    json.items = json.items.map(({ costPrice, ...rest }) => rest);
  }
  return json;
}

function signGuestOrderToken(orderId) {
  return jwt.sign({ guestOrderId: orderId.toString() }, process.env.JWT_SECRET || "dev_secret", {
    expiresIn: "2h",
  });
}

function itemMatchesOfferCategory(product, offerCategory) {
  const target = String(offerCategory || "").trim().toLowerCase();
  if (!target) return true;
  const cat = String(product.category || "").trim().toLowerCase();
  const type = String(product.productType || "").trim().toLowerCase();
  return cat.includes(target) || type === target;
}

// POST /api/orders - place a new order (supports both logged-in customers and guest checkout)
// PAYMENTS: "Card/Online" orders are paid through Razorpay (see routes/paymentRoutes.js) and are
// marked Verified automatically once the signature checks out. UPI / Bank Transfer / Cash on
// Delivery keep the manual flow: the owner verifies the UTR from the admin panel.
router.post("/", optionalProtect, asyncHandler(async (req, res) => {
  const { items, shippingAddress, payment, couponCode, customerEmail } = req.body;
  if (!Array.isArray(items) || !items.length) {
    return res.status(400).json({ message: "Your cart is empty" });
  }

  const addr = shippingAddress || {};
  const cleanPincode = String(addr.pincode || "").replace(/\s+/g, "");
  if (!addr.name || !addr.phone || !addr.line1 || !addr.city || !addr.state || !cleanPincode) {
    return res.status(400).json({ message: "Please complete all required shipping address fields" });
  }
  if (!/^\d{6}$/.test(cleanPincode)) {
    return res.status(400).json({ message: "Please enter a valid 6-digit pincode" });
  }
  const cleanPhone = String(addr.phone).replace(/[^\d]/g, "");
  if (cleanPhone.length < 10) {
    return res.status(400).json({ message: "Please enter a valid 10-digit mobile number" });
  }
  const emailToSave = (req.user?.email || customerEmail || addr.email || "").trim().toLowerCase();
  if (!req.user && !emailToSave) {
    return res.status(400).json({ message: "Please enter your email address for order updates" });
  }
  if (emailToSave && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailToSave)) {
    return res.status(400).json({ message: "Please enter a valid email address" });
  }

  const method = payment?.method || "UPI";
  if (!ALLOWED_METHODS.includes(method)) {
    return res.status(400).json({ message: "Invalid payment method" });
  }
  const isOnline = method === "Card/Online";
  const txId = isOnline ? "" : String(payment?.transactionId || "").trim();
  if ((method === "UPI" || method === "Bank Transfer") && txId.length < 4) {
    return res.status(400).json({ message: "Please enter your UPI / Bank Transfer Transaction ID (UTR)" });
  }

  // Merge duplicate (product, size) entries so combined quantities are checked accurately against stock
  const mergedMap = new Map();
  for (const it of items) {
    if (!it || !mongoose.Types.ObjectId.isValid(it.product)) {
      return res.status(400).json({ message: "A product in your cart is invalid" });
    }
    const quantity = Number(it.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      return res.status(400).json({ message: "Please check the quantity of the items in your cart" });
    }
    const key = `${it.product}::${it.size || ""}`;
    if (mergedMap.has(key)) {
      const prev = mergedMap.get(key);
      prev.quantity = Math.min(20, prev.quantity + quantity);
    } else {
      mergedMap.set(key, { product: it.product, size: it.size || "", quantity });
    }
  }

  let itemsTotal = 0;
  const finalItems = [];
  const loadedProducts = [];
  for (const it of mergedMap.values()) {
    const product = await Product.findById(it.product);
    if (!product || !product.isActive) {
      return res.status(400).json({ message: "A product in your cart is no longer available" });
    }

    const chosenSize = it.size || product.sizeOptions?.[0]?.size || "Free Size";
    const avail = availableStockForItem(product, chosenSize);
    if (avail < it.quantity) {
      const msg = avail <= 0
        ? `"${product.name}" (${chosenSize}) is currently out of stock`
        : `Only ${avail} left in stock for "${product.name}" (${chosenSize})`;
      return res.status(400).json({ message: msg });
    }

    const price = product.priceForSize(chosenSize);
    const lineTotal = price * it.quantity;
    itemsTotal += lineTotal;
    loadedProducts.push({ product, lineTotal });
    finalItems.push({
      product: product._id,
      name: product.name,
      image: product.images[0] || "",
      size: chosenSize,
      quantity: it.quantity,
      price,
      costPrice: Number(product.costPrice || 0),
    });
  }

  // Shipping is free from Rs 1500 (else Rs 79); coupon applies to matching items or full total
  const finalShippingFee = itemsTotal >= 1500 ? 0 : 79;
  let finalDiscount = 0;
  let appliedCode = "";
  if (couponCode) {
    const now = new Date();
    const offer = await Offer.findOne({
      code: String(couponCode).toUpperCase().trim(),
      isActive: true,
      validFrom: { $lte: now },
      $or: [{ validTill: null }, { validTill: { $gte: now } }],
    });
    if (!offer) return res.status(400).json({ message: "This offer code is invalid or has expired" });
    const pct = Math.min(100, Math.max(0, Number(offer.discountPercent) || 0));

    let eligibleTotal = itemsTotal;
    if (offer.appliesTo === "category" && offer.category) {
      eligibleTotal = loadedProducts
        .filter(({ product }) => itemMatchesOfferCategory(product, offer.category))
        .reduce((sum, { lineTotal }) => sum + lineTotal, 0);
      if (eligibleTotal <= 0) {
        return res.status(400).json({ message: `Coupon ${offer.code} applies only to ${offer.category} items` });
      }
    }
    finalDiscount = Math.round((eligibleTotal * pct) / 100);
    appliedCode = offer.code;
  }
  const total = Math.max(0, itemsTotal + finalShippingFee - finalDiscount);

  const order = await Order.create({
    user: req.user ? req.user._id : undefined,
    customerEmail: emailToSave,
    items: finalItems,
    shippingAddress: {
      name: String(addr.name).trim(),
      phone: String(addr.phone).trim(),
      line1: String(addr.line1).trim(),
      line2: String(addr.line2 || "").trim(),
      city: String(addr.city).trim(),
      state: String(addr.state).trim(),
      pincode: cleanPincode,
    },
    itemsTotal,
    shippingFee: finalShippingFee,
    discountAmount: finalDiscount,
    totalAmount: total,
    couponCode: appliedCode,
    payment: {
      method,
      transactionId: txId,
      status: "Pending",
    },
    statusHistory: [{ status: "Placed", note: "Order placed by customer" }],
  });

  order.invoiceNumber = formatInvoiceNumber(order._id, order.createdAt);
  await order.save();

  if (!isOnline) {
    await adjustOrderStock(order, -1);
  }

  // Save address onto logged-in user profile for faster future checkouts
  if (req.user) {
    const existing = req.user.addresses || [];
    const dup = existing.some(
      (a) => a.line1 === order.shippingAddress.line1 && a.pincode === order.shippingAddress.pincode && a.phone === order.shippingAddress.phone
    );
    if (!dup) {
      req.user.addresses = [
        {
          label: "Last Used",
          line1: order.shippingAddress.line1,
          line2: order.shippingAddress.line2,
          city: order.shippingAddress.city,
          state: order.shippingAddress.state,
          pincode: order.shippingAddress.pincode,
          phone: order.shippingAddress.phone,
        },
        ...existing.slice(0, 2),
      ];
      await req.user.save().catch(() => {});
    }
  }

  const shortId = order._id.toString().slice(-6).toUpperCase();
  const customerName = req.user?.name || order.shippingAddress.name;
  if (!isOnline && emailToSave) {
    sendMail({
      to: emailToSave,
      subject: `Order Confirmed - Nandini Unique (#${shortId})`,
      html: `<p>Hi ${customerName},</p><p>Thank you for shopping with Nandini Unique! Your order <b>#${shortId}</b> (ID: <code>${order._id}</code>) for ₹${total} has been placed and is being reviewed.</p><p>You can track it anytime on our Track Order page using <b>#${shortId}</b> and your phone number.</p>`,
    });
  }

  const response = { order: publicOrder(order) };
  if (!req.user) response.orderAccessToken = signGuestOrderToken(order._id);
  res.status(201).json(response);
}));

// GET /api/orders/track/:id?phone=... - public order tracking (no login needed).
// Accepts either the full 24-character Order ID or the 6-character short reference (#ABCDEF).
router.get("/track/:id", asyncHandler(async (req, res) => {
  const rawId = String(req.params.id || "").trim().replace(/^#/, "");
  const phone = String(req.query.phone || "").replace(/[^\d]/g, "");
  if (!phone || phone.length < 6) {
    return res.status(400).json({ message: "Please enter the phone number used at checkout" });
  }

  const suffix = phone.slice(-10);
  let order = null;
  if (mongoose.Types.ObjectId.isValid(rawId)) {
    order = await Order.findById(rawId);
    if (order) {
      const orderPhone = String(order.shippingAddress?.phone || "").replace(/[^\d]/g, "");
      if (!orderPhone.endsWith(suffix)) {
        return res.status(403).json({ message: "The phone number doesn't match this order. Please check and try again." });
      }
    }
  } else if (/^[a-fA-F0-9]{6}$/.test(rawId)) {
    const shortUpper = rawId.toUpperCase();
    const candidates = await Order.find({
      "shippingAddress.phone": { $regex: suffix + "$" },
    }).sort({ createdAt: -1 });
    order = candidates.find((o) => o._id.toString().slice(-6).toUpperCase() === shortUpper) || null;
    if (!order) {
      const recent = await Order.find().sort({ createdAt: -1 }).limit(300);
      order = recent.find((o) => {
        const op = String(o.shippingAddress?.phone || "").replace(/[^\d]/g, "");
        return o._id.toString().slice(-6).toUpperCase() === shortUpper && op.endsWith(suffix);
      }) || null;
    }
  }

  if (!order) return res.status(404).json({ message: "We couldn't find an order matching that ID and phone number" });

  // Return tracking-safe fields only (no customer email or full street address on unauthenticated endpoint)
  res.json({
    order: {
      _id: order._id,
      items: order.items,
      orderStatus: order.orderStatus,
      statusHistory: order.statusHistory,
      trackingNote: order.trackingNote,
      itemsTotal: order.itemsTotal,
      shippingFee: order.shippingFee,
      discountAmount: order.discountAmount,
      totalAmount: order.totalAmount,
      couponCode: order.couponCode,
      invoiceNumber: order.invoiceNumber || formatInvoiceNumber(order._id, order.createdAt),
      payment: {
        method: order.payment?.method,
        status: order.payment?.status,
      },
      shippingAddress: {
        name: order.shippingAddress?.name,
        city: order.shippingAddress?.city,
        state: order.shippingAddress?.state,
      },
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
    },
  });
}));

// GET /api/orders/my - logged-in customer's own order history
router.get("/my", protect, asyncHandler(async (req, res) => {
  const orders = await Order.find({ user: req.user._id }).sort({ createdAt: -1 });
  res.json({ orders: orders.map(publicOrder) });
}));

// GET /api/orders/admin/all - owner sees every order
router.get("/admin/all", protect, adminOnly, asyncHandler(async (req, res) => {
  const { status } = req.query;
  const filter = status ? { orderStatus: status } : {};
  const orders = await Order.find(filter).populate("user", "name email phone").sort({ createdAt: -1 });
  res.json({ orders });
}));

// GET /api/orders/:id - single order detail (owner, guest order token, or admin)
router.get("/:id", optionalProtect, asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id).populate("user", "name email phone");
  if (!order) return res.status(404).json({ message: "Order not found" });
  const isOwner = req.user && order.user && order.user._id.toString() === req.user._id.toString();
  const isGuestOwner = req.guestOrderId && req.guestOrderId === order._id.toString();
  const isAdminUser = req.user && req.user.role === "admin";
  if (!isOwner && !isGuestOwner && !isAdminUser) {
    return res.status(403).json({ message: "Not your order" });
  }
  const out = isAdminUser ? order : publicOrder(order);
  res.json({ order: out });
}));

// PUT /api/orders/:id/status - admin updates order status (placed/shipped/delivered/etc)
// and notifies the customer over WhatsApp (auto-send if Twilio is configured, otherwise
// returns a wa.me link the admin panel can open) as well as email.
router.put("/:id/status", protect, adminOnly, asyncHandler(async (req, res) => {
  const { status, note, trackingNote } = req.body;
  if (!Order.ORDER_STATUSES.includes(status)) {
    return res.status(400).json({ message: "Invalid order status" });
  }
  const order = await Order.findById(req.params.id).populate("user", "name email phone");
  if (!order) return res.status(404).json({ message: "Order not found" });

  order.orderStatus = status;
  if (trackingNote !== undefined) order.trackingNote = trackingNote;
  order.statusHistory.push({ status, note: note || "" });
  await order.save();

  if (status === "Cancelled" || status === "Returned") {
    await adjustOrderStock(order, +1);
  }

  const shortId = order._id.toString().slice(-6).toUpperCase();
  const customerName = order.user?.name || order.shippingAddress?.name || "Customer";
  const customerPhone = order.user?.phone || order.shippingAddress?.phone || "";
  const customerEmail = order.user?.email || order.customerEmail || "";
  const message = `Hi ${customerName}, your Nandini Unique order #${shortId} is now: *${status}*.${
    trackingNote ? " " + trackingNote : ""
  } Thank you for shopping with us!`;

  const waResult = await sendWhatsAppMessage(customerPhone, message);
  order.whatsappUpdatesSent.push({ status, at: new Date() });
  await order.save();

  if (customerEmail) {
    sendMail({
      to: customerEmail,
      subject: `Order #${shortId} update: ${status}`,
      html: `<p>${message}</p>`,
    });
  }

  res.json({ order, whatsapp: waResult });
}));

// PUT /api/orders/:id/payment - admin verifies a UTR/transaction ID against the payment received
router.put("/:id/payment", protect, adminOnly, asyncHandler(async (req, res) => {
  const { status, transactionId } = req.body;
  if (status && !ALLOWED_PAYMENT_STATUSES.includes(status)) {
    return res.status(400).json({ message: "Invalid payment status" });
  }
  const order = await Order.findById(req.params.id).populate("user", "name email");
  if (!order) return res.status(404).json({ message: "Order not found" });

  const wasVerified = order.payment.status === "Verified";
  if (transactionId !== undefined) order.payment.transactionId = String(transactionId).trim();
  if (status) {
    order.payment.status = status;
    if (status === "Verified") {
      order.payment.paidAt = order.payment.paidAt || new Date();
      order.payment.verifiedBy = req.user._id;
    }
  }
  await order.save();

  if (!wasVerified && status === "Verified") {
    const email = order.user?.email || order.customerEmail;
    const name = order.user?.name || order.shippingAddress?.name || "Customer";
    const shortId = order._id.toString().slice(-6).toUpperCase();
    if (email) {
      sendMail({
        to: email,
        subject: `Payment verified - Nandini Unique (#${shortId})`,
        html: `<p>Hi ${name},</p><p>We've verified your payment of ₹${order.totalAmount} for order <b>#${shortId}</b>. Your order will be packed shortly!</p>`,
      });
    }
  }

  res.json({ order });
}));

// PUT /api/orders/:id/cancel - customer cancels their own order while it's still early stage
router.put("/:id/cancel", protect, asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id);
  if (!order) return res.status(404).json({ message: "Order not found" });
  if (!order.user || order.user.toString() !== req.user._id.toString()) {
    return res.status(403).json({ message: "Not your order" });
  }
  if (["Shipped", "Out for Delivery", "Delivered", "Cancelled", "Returned"].includes(order.orderStatus)) {
    return res.status(400).json({ message: "This order can no longer be cancelled online. Please contact us." });
  }
  order.orderStatus = "Cancelled";
  order.statusHistory.push({ status: "Cancelled", note: "Cancelled by customer" });
  await order.save();
  await adjustOrderStock(order, +1);
  res.json({ order });
}));

// PUT /api/orders/:id/details - admin removes unneeded order item, tracking/UTR detail, or history entry
router.put("/:id/details", protect, adminOnly, asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id).populate("user", "name email phone");
  if (!order) return res.status(404).json({ message: "Order not found" });

  const { removeItemIndex, removeHistoryIndex, clearTrackingNote, clearTransactionId } = req.body;

  if (Number.isInteger(removeItemIndex)) {
    if (order.items.length <= 1) {
      return res.status(400).json({ message: "Cannot remove the only item. Use Delete Order instead." });
    }
    const removed = order.items[removeItemIndex];
    if (!removed) return res.status(400).json({ message: "Item not found on order" });

    if (order.stockDeducted && removed.product) {
      const product = await Product.findById(removed.product);
      if (product) {
        const qty = Math.max(1, Number(removed.quantity || 1));
        const sizes = Array.isArray(product.sizeOptions) ? product.sizeOptions : [];
        const opt = sizes.find((s) => s.size === removed.size);
        if (opt && (sizes.some((s) => Number(s.stock || 0) > 0) || Number(product.stock || 0) <= 0)) {
          opt.stock = Math.max(0, Number(opt.stock || 0) + qty);
          product.stock = sizes.reduce((sum, s) => sum + Math.max(0, Number(s.stock || 0)), 0);
        } else {
          product.stock = Math.max(0, Number(product.stock || 0) + qty);
        }
        await product.save();
      }
    }

    order.items.splice(removeItemIndex, 1);
    order.itemsTotal = order.items.reduce((sum, it) => sum + Number(it.price || 0) * Number(it.quantity || 1), 0);
    order.shippingFee = order.itemsTotal >= 1500 ? 0 : 79;
    order.totalAmount = Math.max(0, order.itemsTotal + order.shippingFee - Number(order.discountAmount || 0));
  }

  if (Number.isInteger(removeHistoryIndex)) {
    if (order.statusHistory.length > 1 && order.statusHistory[removeHistoryIndex]) {
      order.statusHistory.splice(removeHistoryIndex, 1);
    }
  }

  if (clearTrackingNote) order.trackingNote = "";
  if (clearTransactionId && order.payment) order.payment.transactionId = "";

  await order.save();
  res.json({ order });
}));

// DELETE /api/orders/admin/cleanup?status=Cancelled - bulk delete cancelled/returned orders
router.delete("/admin/cleanup", protect, adminOnly, asyncHandler(async (req, res) => {
  const status = ["Cancelled", "Returned"].includes(req.query.status) ? req.query.status : "Cancelled";
  const targets = await Order.find({ orderStatus: status });
  for (const order of targets) {
    if (order.stockDeducted) await adjustOrderStock(order, +1);
  }
  const result = await Order.deleteMany({ orderStatus: status });
  res.json({ deletedCount: result.deletedCount || 0, message: `Deleted ${result.deletedCount || 0} ${status} order(s)` });
}));

// DELETE /api/orders/:id - admin deletes a billing invoice / order record and restores stock if deducted
router.delete("/:id", protect, adminOnly, asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id);
  if (!order) return res.status(404).json({ message: "Order / invoice not found" });

  if (order.stockDeducted) {
    await adjustOrderStock(order, +1);
  }
  await Order.findByIdAndDelete(order._id);
  res.json({ deleted: true, message: "Billing invoice deleted" });
}));

module.exports = router;
