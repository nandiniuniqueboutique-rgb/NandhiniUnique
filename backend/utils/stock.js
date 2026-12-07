const Product = require("../models/Product");

/**
 * Determine available stock for a requested product + size option.
 * Falls back to overall product.stock only when sizeOptions are not individually stocked.
 */
function availableStockForItem(product, sizeName) {
  const sizes = Array.isArray(product.sizeOptions) ? product.sizeOptions : [];
  if (!sizes.length) return Math.max(0, Number(product.stock || 0));

  const anySizeStocked = sizes.some((s) => Number(s.stock || 0) > 0);
  if (!anySizeStocked && Number(product.stock || 0) > 0) {
    return Math.max(0, Number(product.stock || 0));
  }

  const opt = sizes.find((s) => s.size === sizeName);
  return opt ? Math.max(0, Number(opt.stock || 0)) : 0;
}

/**
 * Atomically deduct (-1) or restore (+1) product stock for an order, guarded by order.stockDeducted.
 */
async function adjustOrderStock(order, deltaSign) {
  if (!order) return;
  if (deltaSign < 0 && order.stockDeducted) return;
  if (deltaSign > 0 && !order.stockDeducted) return;

  for (const item of order.items || []) {
    const product = await Product.findById(item.product);
    if (!product) continue;

    const qty = Math.max(1, Number(item.quantity || 1));
    const sizes = Array.isArray(product.sizeOptions) ? product.sizeOptions : [];
    const anySizeStocked = sizes.some((s) => Number(s.stock || 0) > 0);
    const opt = sizes.find((s) => s.size === item.size);

    if (opt && (anySizeStocked || Number(product.stock || 0) <= 0)) {
      opt.stock = Math.max(0, Number(opt.stock || 0) + deltaSign * qty);
      product.stock = sizes.reduce((sum, s) => sum + Math.max(0, Number(s.stock || 0)), 0);
    } else {
      product.stock = Math.max(0, Number(product.stock || 0) + deltaSign * qty);
    }
    await product.save();
  }

  order.stockDeducted = deltaSign < 0;
  await order.save();
}

module.exports = { availableStockForItem, adjustOrderStock };
