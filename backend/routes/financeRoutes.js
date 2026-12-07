const express = require("express");
const mongoose = require("mongoose");
const Order = require("../models/Order");
const Product = require("../models/Product");
const Expense = require("../models/Expense");
const { protect, adminOnly } = require("../middleware/auth");
const asyncHandler = require("../utils/asyncHandler");

const router = express.Router();

function productCurrentStock(product) {
  const sizes = Array.isArray(product.sizeOptions) ? product.sizeOptions : [];
  if (sizes.length) {
    const sum = sizes.reduce((acc, s) => acc + Math.max(0, Number(s.stock || 0)), 0);
    if (sum > 0) return sum;
  }
  return Math.max(0, Number(product.stock || 0));
}

function buildDateFilter(fromStr, toStr, field = "createdAt") {
  const range = {};
  if (fromStr) {
    const d = new Date(fromStr);
    if (!Number.isNaN(d.getTime())) range.$gte = d;
  }
  if (toStr) {
    const d = new Date(toStr);
    if (!Number.isNaN(d.getTime())) {
      d.setHours(23, 59, 59, 999);
      range.$lte = d;
    }
  }
  return Object.keys(range).length ? { [field]: range } : {};
}

// GET /api/finance/summary - comprehensive billing, stock, earnings, spending & profit stats
router.get("/summary", protect, adminOnly, asyncHandler(async (req, res) => {
  const { from, to } = req.query;
  const orderDateFilter = buildDateFilter(from, to, "createdAt");
  const expenseDateFilter = buildDateFilter(from, to, "date");

  const [products, orders, expenses] = await Promise.all([
    Product.find().sort({ createdAt: -1 }),
    Order.find(orderDateFilter).populate("user", "name email phone").sort({ createdAt: -1 }),
    Expense.find(expenseDateFilter).populate("product", "name").sort({ date: -1, createdAt: -1 }),
  ]);

  const productMap = new Map(products.map((p) => [p._id.toString(), p]));
  const perProduct = new Map();
  for (const p of products) {
    const curStock = productCurrentStock(p);
    const sellingPrice = Math.round(Number(p.basePrice || 0) * (1 - Number(p.discountPercent || 0) / 100));
    perProduct.set(p._id.toString(), {
      _id: p._id,
      name: p.name,
      productType: p.productType,
      category: p.category,
      isActive: p.isActive,
      costPrice: Number(p.costPrice || 0),
      sellingPrice,
      currentStock: curStock,
      uploadedStock: Math.max(Number(p.uploadedStock || 0), curStock),
      unitsSold: 0,
      salesEarnings: 0,
      cogs: 0,
      profit: 0,
    });
  }

  let totalPaidAmount = 0;
  let pendingPaymentAmount = 0;
  let refundedAmount = 0;
  let grossSalesAmount = 0;
  let totalDiscounts = 0;
  let totalShippingCollected = 0;
  let unitsSold = 0;
  let paidUnitsSold = 0;
  let paidCOGS = 0;
  let activeCOGS = 0;
  let paidOrderCount = 0;
  let activeOrderCount = 0;
  let cancelledOrderCount = 0;

  for (const o of orders) {
    const isCancelled = o.orderStatus === "Cancelled" || o.orderStatus === "Returned";
    const payStatus = o.payment?.status || "Pending";

    if (payStatus === "Refunded") refundedAmount += Number(o.totalAmount || 0);
    if (isCancelled) {
      cancelledOrderCount += 1;
      continue;
    }

    activeOrderCount += 1;
    grossSalesAmount += Number(o.totalAmount || 0);
    totalDiscounts += Number(o.discountAmount || 0);
    totalShippingCollected += Number(o.shippingFee || 0);

    let orderCOGS = 0;
    let orderUnits = 0;
    for (const it of o.items || []) {
      const pid = it.product ? it.product.toString() : "";
      const prod = productMap.get(pid);
      const unitCost = Number(it.costPrice || prod?.costPrice || 0);
      const qty = Math.max(0, Number(it.quantity || 0));
      const lineSales = Number(it.price || 0) * qty;
      const lineCost = unitCost * qty;

      orderUnits += qty;
      orderCOGS += lineCost;

      if (perProduct.has(pid)) {
        const stat = perProduct.get(pid);
        stat.unitsSold += qty;
        stat.salesEarnings += lineSales;
        stat.cogs += lineCost;
        stat.profit = stat.salesEarnings - stat.cogs;
      }
    }

    unitsSold += orderUnits;
    activeCOGS += orderCOGS;

    if (payStatus === "Verified") {
      paidOrderCount += 1;
      totalPaidAmount += Number(o.totalAmount || 0);
      paidUnitsSold += orderUnits;
      paidCOGS += orderCOGS;
    } else if (payStatus === "Pending") {
      pendingPaymentAmount += Number(o.totalAmount || 0);
    }
  }

  // Ensure legacy uploadedStock accounts for sold units too
  let currentStockUnits = 0;
  let totalUploadedUnits = 0;
  let inventoryValueCost = 0;
  let inventoryValueRetail = 0;
  for (const stat of perProduct.values()) {
    stat.uploadedStock = Math.max(stat.uploadedStock, stat.currentStock + stat.unitsSold);
    currentStockUnits += stat.currentStock;
    totalUploadedUnits += stat.uploadedStock;
    inventoryValueCost += stat.currentStock * stat.costPrice;
    inventoryValueRetail += stat.currentStock * stat.sellingPrice;
  }

  let totalSpending = 0;
  let stockPurchaseSpending = 0;
  let operatingSpending = 0;
  let stocksPurchasedUnits = 0;
  const spendingByCategory = {};

  for (const ex of expenses) {
    const amt = Number(ex.amount || 0);
    totalSpending += amt;
    spendingByCategory[ex.category] = (spendingByCategory[ex.category] || 0) + amt;
    if (ex.category === "Stock Purchase") {
      stockPurchaseSpending += amt;
      stocksPurchasedUnits += Number(ex.quantity || 0);
    } else {
      operatingSpending += amt;
    }
  }

  const grossProfitOnPaid = totalPaidAmount - paidCOGS;
  const netBusinessProfit = grossProfitOnPaid - operatingSpending;
  const netCashFlow = totalPaidAmount - totalSpending;

  const invoices = orders.slice(0, 30).map((o) => ({
    _id: o._id,
    invoiceNumber: o.invoiceNumber || `INV-${new Date(o.createdAt).toISOString().slice(0, 7).replace("-", "")}-${o._id.toString().slice(-6).toUpperCase()}`,
    customerName: o.user?.name || o.shippingAddress?.name || "Guest",
    customerPhone: o.user?.phone || o.shippingAddress?.phone || "",
    totalAmount: o.totalAmount,
    payment: o.payment,
    orderStatus: o.orderStatus,
    createdAt: o.createdAt,
  }));

  res.json({
    billing: {
      totalPaidAmount,
      pendingPaymentAmount,
      refundedAmount,
      grossSalesAmount,
      totalDiscounts,
      totalShippingCollected,
      paidOrderCount,
      activeOrderCount,
      cancelledOrderCount,
    },
    stock: {
      totalProducts: products.length,
      liveProducts: products.filter((p) => p.isActive).length,
      currentStockUnits,
      totalUploadedUnits,
      stocksPurchasedUnits,
      unitsSold,
      paidUnitsSold,
      inventoryValueCost,
      inventoryValueRetail,
    },
    profitAndLoss: {
      earningsPaid: totalPaidAmount,
      earningsAllActive: grossSalesAmount,
      paidCOGS,
      activeCOGS,
      grossProfitOnPaid,
      totalSpending,
      stockPurchaseSpending,
      operatingSpending,
      netBusinessProfit,
      netCashFlow,
      spendingByCategory,
    },
    productStats: [...perProduct.values()],
    expenses,
    invoices,
  });
}));

// GET /api/finance/expenses
router.get("/expenses", protect, adminOnly, asyncHandler(async (req, res) => {
  const { category, from, to } = req.query;
  const filter = { ...buildDateFilter(from, to, "date") };
  if (category) filter.category = category;
  const expenses = await Expense.find(filter).populate("product", "name").sort({ date: -1, createdAt: -1 });
  res.json({ expenses });
}));

// POST /api/finance/expenses - log stock purchase or business spending
router.post("/expenses", protect, adminOnly, asyncHandler(async (req, res) => {
  const title = String(req.body.title || "").trim();
  const category = Expense.EXPENSE_CATEGORIES.includes(req.body.category) ? req.body.category : "Stock Purchase";
  const amount = Number(req.body.amount);
  const quantity = Math.max(0, Math.floor(Number(req.body.quantity || 0)));
  const productId = req.body.product && mongoose.Types.ObjectId.isValid(req.body.product) ? req.body.product : undefined;
  const vendor = String(req.body.vendor || "").trim();
  const notes = String(req.body.notes || "").trim();
  const date = req.body.date ? new Date(req.body.date) : new Date();
  const addStockToProduct = req.body.addStockToProduct === true || req.body.addStockToProduct === "true";
  const updateCostPrice = req.body.updateCostPrice === true || req.body.updateCostPrice === "true";

  if (!title) return res.status(400).json({ message: "Title / description is required" });
  if (!Number.isFinite(amount) || amount < 0) return res.status(400).json({ message: "Please enter a valid spending amount" });

  const expense = await Expense.create({
    title,
    category,
    amount,
    quantity,
    product: productId,
    vendor,
    notes,
    date: Number.isNaN(date.getTime()) ? new Date() : date,
  });

  if (productId && quantity > 0 && addStockToProduct) {
    const product = await Product.findById(productId);
    if (product) {
      product.stock = Math.max(0, Number(product.stock || 0)) + quantity;
      product.uploadedStock = Math.max(Number(product.uploadedStock || 0), product.stock - quantity) + quantity;
      if (Array.isArray(product.sizeOptions) && product.sizeOptions.length === 1) {
        product.sizeOptions[0].stock = Math.max(0, Number(product.sizeOptions[0].stock || 0)) + quantity;
      }
      if (updateCostPrice && amount > 0) {
        product.costPrice = Math.round(amount / quantity);
      }
      await product.save();
    }
  } else if (productId && quantity > 0 && updateCostPrice && amount > 0) {
    await Product.findByIdAndUpdate(productId, { costPrice: Math.round(amount / quantity) });
  }

  const populated = await Expense.findById(expense._id).populate("product", "name");
  res.status(201).json({ expense: populated });
}));

// DELETE /api/finance/expenses/:id
router.delete("/expenses/:id", protect, adminOnly, asyncHandler(async (req, res) => {
  const deleted = await Expense.findByIdAndDelete(req.params.id);
  if (!deleted) return res.status(404).json({ message: "Expense entry not found" });
  res.json({ message: "Expense entry deleted" });
}));

module.exports = router;
