const mongoose = require("mongoose");

const EXPENSE_CATEGORIES = [
  "Stock Purchase",
  "Packaging & Shipping",
  "Tailoring",
  "Marketing",
  "Operations",
  "Other",
];

const expenseSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    category: { type: String, enum: EXPENSE_CATEGORIES, default: "Stock Purchase" },
    amount: { type: Number, required: true, min: 0 },
    quantity: { type: Number, default: 0, min: 0 }, // units purchased (for Stock Purchase)
    product: { type: mongoose.Schema.Types.ObjectId, ref: "Product" }, // optional linked product
    vendor: { type: String, default: "", trim: true },
    notes: { type: String, default: "", trim: true },
    date: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Expense", expenseSchema);
module.exports.EXPENSE_CATEGORIES = EXPENSE_CATEGORIES;
