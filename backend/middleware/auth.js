const jwt = require("jsonwebtoken");
const User = require("../models/User");

const JWT_SECRET = () => process.env.JWT_SECRET || "dev_secret";

// Verifies the Bearer token and attaches the user to req.user
async function protect(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) return res.status(401).json({ message: "Not logged in" });

    const decoded = jwt.verify(token, JWT_SECRET());
    if (!decoded.id) return res.status(401).json({ message: "Invalid session, please log in again" });
    const user = await User.findById(decoded.id).select("-password");
    if (!user) return res.status(401).json({ message: "User no longer exists" });

    req.user = user;
    next();
  } catch (err) {
    return res.status(401).json({ message: "Invalid or expired session, please log in again" });
  }
}

// Attaches req.user when a valid user JWT is present, or req.guestOrderId when a guest order token is present.
// Never blocks unauthenticated requests (used for guest checkout / guest support queries).
async function optionalProtect(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    const orderToken = req.headers["x-order-token"] || null;

    if (token) {
      const decoded = jwt.verify(token, JWT_SECRET());
      if (decoded.id) {
        const user = await User.findById(decoded.id).select("-password");
        if (user) req.user = user;
      } else if (decoded.guestOrderId) {
        req.guestOrderId = decoded.guestOrderId;
      }
    }
    if (!req.guestOrderId && orderToken) {
      const decodedOrder = jwt.verify(orderToken, JWT_SECRET());
      if (decodedOrder.guestOrderId) req.guestOrderId = decodedOrder.guestOrderId;
    }
  } catch (err) {
    /* ignore invalid optional tokens so guest flows still work */
  }
  next();
}

// Use after protect() to restrict a route to the shop owner/admin only
function adminOnly(req, res, next) {
  if (!req.user || req.user.role !== "admin") {
    return res.status(403).json({ message: "Admin access only" });
  }
  next();
}

module.exports = { protect, optionalProtect, adminOnly };
