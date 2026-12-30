// ===========================================================
// Nandini Unique — shared frontend helpers
// Loaded on every page before the page's own inline script.
// ===========================================================

// API_ORIGIN comes from js/config.js, loaded before this file on every page.
const API_BASE = API_ORIGIN + "/api";
const STORE_WHATSAPP_NUMBER = "917411211052"; // shown to customers as a fallback contact number
const STORE_SOCIAL_LINKS = [
  { name: "Instagram", handle: "@nandini_unique", url: "https://www.instagram.com/nandini_unique/" },
  { name: "Facebook", handle: "Nandini Unique", url: "https://www.facebook.com/share/1FX3R7kGjK/" },
  { name: "YouTube", handle: "@nandiniuniqueboutique", url: "https://www.youtube.com/@nandiniuniqueboutique" },
];
const FREE_SHIPPING_THRESHOLD = 1500;
const STANDARD_SHIPPING_FEE = 79;

function socialIconSvg(name) {
  if (name === "Instagram") {
    return `<span class="social-badge is-instagram"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="2.5" width="19" height="19" rx="5.5" ry="5.5"/><circle cx="12" cy="12" r="4.2"/><circle cx="17.5" cy="6.5" r="1.1" fill="currentColor" stroke="none"/></svg></span>`;
  }
  if (name === "YouTube") {
    return `<span class="social-badge is-youtube"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9.2 7.4v9.2l7.8-4.6-7.8-4.6z"/></svg></span>`;
  }
  if (name === "Facebook") {
    return `<span class="social-badge is-facebook"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.8 21v-7.8h2.6l.4-3h-3V8.3c0-.9.3-1.5 1.5-1.5h1.6V4.1c-.3 0-1.3-.1-2.4-.1-2.4 0-4 1.4-4 4.1v2.1H8v3h2.5V21h3.3z"/></svg></span>`;
  }
  return "";
}

function renderSocialLinksHtml({ iconOnly = false } = {}) {
  const cls = iconOnly ? "social-logo-btn" : "social-pill";
  return `<div class="social-links">${STORE_SOCIAL_LINKS.map((s) =>
    `<a class="${cls}" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" title="${esc(s.name)} (${esc(s.handle)})" aria-label="${esc(s.name)} (${esc(s.handle)})">${socialIconSvg(s.name)}${iconOnly ? "" : `<span>${esc(s.name)}</span>`}</a>`
  ).join("")}</div>`;
}

// ---------- HTML escape helper ----------
function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ---------- session helpers ----------
function getToken() { return localStorage.getItem("nu_token"); }
function getUser() {
  try { return JSON.parse(localStorage.getItem("nu_user") || "null"); } catch { return null; }
}
function saveSession(token, user) {
  localStorage.setItem("nu_token", token);
  localStorage.setItem("nu_user", JSON.stringify(user));
}
function clearSession() {
  localStorage.removeItem("nu_token");
  localStorage.removeItem("nu_user");
}
function isLoggedIn() { return !!getToken(); }
function isAdmin() { return getUser()?.role === "admin"; }

// ---------- coupon persistence across offers -> checkout ----------
function saveCouponCode(code) {
  if (code) localStorage.setItem("nu_coupon", String(code).trim().toUpperCase());
}
function getSavedCouponCode() {
  return localStorage.getItem("nu_coupon") || "";
}
function clearSavedCouponCode() {
  localStorage.removeItem("nu_coupon");
}

// ---------- API wrapper ----------
async function api(path, { method = "GET", body, isForm = false, auth = true, headers: extraHeaders = {} } = {}) {
  const headers = { ...extraHeaders };
  if (!isForm) headers["Content-Type"] = "application/json";
  if (auth && getToken()) headers["Authorization"] = `Bearer ${getToken()}`;

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });

  let data = {};
  try { data = await res.json(); } catch { /* no body */ }

  if (!res.ok) {
    const err = new Error(data.message || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function money(n) {
  return "₹" + Number(n || 0).toLocaleString("en-IN");
}

function statusPillClass(status) {
  return "pill status-" + String(status).replace(/\s+/g, "-");
}

function waLink(phone, message) {
  const clean = String(phone || STORE_WHATSAPP_NUMBER).replace(/[^\d]/g, "");
  return `https://wa.me/${clean}?text=${encodeURIComponent(message)}`;
}

function qs(sel, root = document) { return root.querySelector(sel); }
function qsa(sel, root = document) { return [...root.querySelectorAll(sel)]; }

// ---------- product pricing & stock helpers ----------
function safeImageUrl(url, fallback = "https://placehold.co/400x520/6e1e32/e8c874?text=Nandini+Unique", opts = {}) {
  if (!url) return fallback;
  let resolved = url;
  if (!/^https?:\/\//i.test(resolved)) {
    resolved = `${API_ORIGIN}${resolved.startsWith("/") ? resolved : `/${resolved}`}`;
  }
  // Automatically optimize Cloudinary delivery URLs for sharp, fast rendering
  if (/^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/v\d+\//i.test(resolved)) {
    const w = opts.width || 900;
    const q = opts.quality || "auto:good";
    resolved = resolved.replace("/image/upload/", `/image/upload/f_auto,q_${q},w_${w},c_limit,dpr_auto/`);
  }
  return resolved;
}

function productImg(p) {
  const img = Array.isArray(p.images) ? p.images[0] : (p.image || "");
  return safeImageUrl(img, "https://placehold.co/300x380/6e1e32/e8c874?text=Nandini+Unique");
}

function originalPriceForSize(product, sizeName) {
  const opt = (product.sizeOptions || []).find((s) => s.size === sizeName);
  const modifier = opt ? Number(opt.priceModifier || 0) : 0;
  return Math.max(0, Number(product.basePrice || 0) + modifier);
}

function priceForSize(product, sizeName) {
  const orig = originalPriceForSize(product, sizeName);
  return Math.round(orig * (1 - (product.discountPercent || 0) / 100));
}

function stockForSize(product, sizeName) {
  const sizes = Array.isArray(product.sizeOptions) ? product.sizeOptions : [];
  if (!sizes.length) return Math.max(0, Number(product.stock || 0));
  const anySizeStocked = sizes.some((s) => Number(s.stock || 0) > 0);
  if (!anySizeStocked && Number(product.stock || 0) > 0) {
    return Math.max(0, Number(product.stock || 0));
  }
  const opt = sizes.find((s) => s.size === sizeName);
  return opt ? Math.max(0, Number(opt.stock || 0)) : 0;
}

function productTotalStock(product) {
  const sizes = Array.isArray(product.sizeOptions) ? product.sizeOptions : [];
  if (!sizes.length) return Math.max(0, Number(product.stock || 0));
  const sum = sizes.reduce((acc, s) => acc + Math.max(0, Number(s.stock || 0)), 0);
  return sum > 0 ? sum : Math.max(0, Number(product.stock || 0));
}

function productIsSoldOut(product) {
  return productTotalStock(product) <= 0;
}

function defaultSizeForProduct(product) {
  const sizes = Array.isArray(product.sizeOptions) ? product.sizeOptions : [];
  if (!sizes.length) return "Free Size";
  const inStockOpt = sizes.find((s) => stockForSize(product, s.size) > 0);
  return (inStockOpt || sizes[0]).size;
}

// ---------- cart (guest-friendly, stored in localStorage) ----------
function getCart() {
  try { return JSON.parse(localStorage.getItem("nu_cart") || "[]"); } catch { return []; }
}
function saveCart(cart) {
  localStorage.setItem("nu_cart", JSON.stringify(cart));
  updateCartBadge();
  renderCartDrawer();
}
function addToCart(item) {
  const cart = getCart();
  const size = item.size || "Free Size";
  const maxQty = Math.min(20, Math.max(1, Number(item.maxStock || 20)));
  const existing = cart.find((c) => c.productId === item.productId && c.size === size);
  if (existing) {
    existing.quantity = Math.min(maxQty, existing.quantity + Number(item.quantity || 1));
    existing.price = item.price;
    if (item.category !== undefined) existing.category = item.category;
    if (item.productType !== undefined) existing.productType = item.productType;
  } else {
    cart.push({
      ...item,
      size,
      quantity: Math.min(maxQty, Math.max(1, Number(item.quantity || 1))),
    });
  }
  saveCart(cart);
}
function updateCartQty(productId, size, quantity) {
  const cart = getCart();
  const it = cart.find((c) => c.productId === productId && c.size === size);
  if (it) it.quantity = Math.min(20, Math.max(1, Number(quantity || 1)));
  saveCart(cart);
}
function removeFromCart(productId, size) {
  saveCart(getCart().filter((c) => !(c.productId === productId && c.size === size)));
}
function cartCount() { return getCart().reduce((sum, c) => sum + c.quantity, 0); }
function updateCartBadge() {
  qsa(".cart-badge").forEach((el) => {
    const n = cartCount();
    el.textContent = n;
    el.style.display = n > 0 ? "inline-block" : "none";
  });
}

// ---------- toast notification ----------
let toastTimer = null;
function showToast(message, { actionLabel = "", href = "", onAction = null } = {}) {
  let bar = qs("#nu-toast");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "nu-toast";
    bar.className = "toast-bar";
    document.body.appendChild(bar);
  }
  bar.innerHTML = `<span>${esc(message)}</span>${
    actionLabel
      ? href
        ? `<a href="${href}">${esc(actionLabel)}</a>`
        : `<button type="button" id="nu-toast-action">${esc(actionLabel)}</button>`
      : ""
  }`;
  if (onAction && qs("#nu-toast-action", bar)) {
    qs("#nu-toast-action", bar).addEventListener("click", () => {
      bar.classList.remove("show");
      onAction();
    });
  }
  bar.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => bar.classList.remove("show"), 3200);
}

// ---------- slide-over cart drawer ----------
function ensureCartDrawer() {
  if (qs("#cart-drawer-backdrop")) return;
  const wrap = document.createElement("div");
  wrap.id = "cart-drawer-backdrop";
  wrap.className = "cart-drawer-backdrop";
  wrap.innerHTML = `
    <div class="cart-drawer" role="dialog" aria-label="Shopping Cart">
      <div class="cart-drawer-head">
        <h3>Your Bag (<span id="cd-count">0</span>)</h3>
        <button type="button" id="cd-close" aria-label="Close cart">✕</button>
      </div>
      <div class="cart-drawer-body" id="cd-body"></div>
      <div class="cart-drawer-foot" id="cd-foot"></div>
    </div>
  `;
  document.body.appendChild(wrap);
  qs("#cd-close").addEventListener("click", closeCartDrawer);
  wrap.addEventListener("click", (e) => { if (e.target === wrap) closeCartDrawer(); });
}

function renderCartDrawer() {
  const backdrop = qs("#cart-drawer-backdrop");
  if (!backdrop) return;
  const cart = getCart();
  const count = cartCount();
  qs("#cd-count").textContent = count;

  const body = qs("#cd-body");
  const foot = qs("#cd-foot");

  if (!cart.length) {
    body.innerHTML = `
      <div class="empty-state" style="padding:40px 12px">
        <div class="icon">🛍️</div>
        <p>Your shopping bag is empty.</p>
        <a href="shop.html" class="btn btn-primary btn-sm">Browse Collection</a>
      </div>`;
    foot.innerHTML = "";
    return;
  }

  const subtotal = cart.reduce((s, c) => s + c.price * c.quantity, 0);
  const remaining = Math.max(0, FREE_SHIPPING_THRESHOLD - subtotal);

  body.innerHTML = `
    ${cart.map((c) => `
      <div class="card" style="padding:12px" data-cd-pid="${esc(c.productId)}" data-cd-size="${esc(c.size)}">
        <div class="row" style="align-items:flex-start; gap:12px">
          <img src="${safeImageUrl(c.image, "https://placehold.co/120x160/6e1e32/e8c874?text=NU")}" class="thumb-sm" style="width:54px;height:70px;flex-shrink:0" onerror="this.onerror=null;this.src='https://placehold.co/120x160/6e1e32/e8c874?text=NU';" />
          <div style="flex:1; min-width:0">
            <a href="product.html?id=${encodeURIComponent(c.productId)}" style="font-weight:600; font-size:.9rem; display:block">${esc(c.name)}</a>
            <p class="muted" style="margin:2px 0 8px; font-size:.78rem">${esc(c.size)} · ${money(c.price)} each</p>
            <div class="row between">
              <div class="qty-stepper">
                <button type="button" class="cd-dec" aria-label="Decrease">−</button>
                <input type="text" readonly value="${c.quantity}" />
                <button type="button" class="cd-inc" aria-label="Increase">+</button>
              </div>
              <div class="row" style="gap:10px">
                <b>${money(c.price * c.quantity)}</b>
                <button type="button" class="btn btn-ghost btn-sm cd-rm" style="padding:4px 8px">✕</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `).join("")}
  `;

  foot.innerHTML = `
    <div class="row between" style="margin-bottom:6px; font-size:.9rem"><span class="muted">Subtotal</span><b>${money(subtotal)}</b></div>
    <div class="row between" style="margin-bottom:12px; font-size:.82rem"><span class="muted">Shipping</span><span>${remaining === 0 ? "Free" : money(STANDARD_SHIPPING_FEE)}</span></div>
    <div class="row" style="gap:8px">
      <a href="cart.html" class="btn btn-outline btn-sm" style="flex:1">View Bag</a>
      <a href="checkout.html" class="btn btn-primary btn-sm" style="flex:2">Checkout →</a>
    </div>
  `;

  qsa("[data-cd-pid]", body).forEach((card) => {
    const pid = card.dataset.cdPid;
    const size = card.dataset.cdSize;
    const item = cart.find((x) => x.productId === pid && x.size === size);
    qs(".cd-dec", card).addEventListener("click", () => {
      if (!item) return;
      if (item.quantity <= 1) removeFromCart(pid, size);
      else updateCartQty(pid, size, item.quantity - 1);
    });
    qs(".cd-inc", card).addEventListener("click", () => {
      if (!item) return;
      updateCartQty(pid, size, item.quantity + 1);
    });
    qs(".cd-rm", card).addEventListener("click", () => removeFromCart(pid, size));
  });
}

function openCartDrawer() {
  ensureCartDrawer();
  renderCartDrawer();
  qs("#cart-drawer-backdrop").classList.add("open");
}

function closeCartDrawer() {
  const b = qs("#cart-drawer-backdrop");
  if (b) b.classList.remove("open");
}

// ---------- shared product card renderer ----------
function renderProductCard(p) {
  const defSize = defaultSizeForProduct(p);
  const price = priceForSize(p, defSize);
  const orig = originalPriceForSize(p, defSize);
  const soldOut = productIsSoldOut(p);
  const totalStock = productTotalStock(p);
  const img = safeImageUrl(p.images && p.images[0], "https://placehold.co/400x520/6e1e32/e8c874?text=Nandini+Unique");
  const singleSize = !p.sizeOptions || p.sizeOptions.length <= 1;

  return `
    <div class="product-card">
      <a href="product.html?id=${encodeURIComponent(p._id)}" class="card-link">
        <div class="thumb">
          ${p.discountPercent ? `<span class="discount-flag">${p.discountPercent}% OFF</span>` : ""}
          ${soldOut ? `<span class="sold-out-flag">Sold Out</span>` : totalStock <= 3 ? `<span class="low-stock-flag">Only ${totalStock} left</span>` : ""}
          <img src="${img}" alt="${esc(p.name)}" loading="lazy" onerror="this.onerror=null;this.src='https://placehold.co/400x520/6e1e32/e8c874?text=Nandini+Unique';" />
        </div>
        <div class="body">
          <span class="cat">${esc(p.productType || "")}${p.category ? " · " + esc(p.category) : ""}</span>
          <h3>${esc(p.name)}</h3>
          ${p.fabric || p.color ? `<span class="meta">${[p.fabric, p.color].filter(Boolean).map(esc).join(" · ")}</span>` : ""}
          <div class="price-row">
            <span class="now">${money(price)}</span>
            ${p.discountPercent ? `<span class="was">${money(orig)}</span>` : ""}
          </div>
        </div>
      </a>
      <div class="card-actions">
        ${soldOut
          ? `<a href="${waLink(STORE_WHATSAPP_NUMBER, `Hi Nandini Unique, is "${p.name}" available for restock?`)}" target="_blank" class="btn btn-outline btn-sm btn-block">💬 Ask About Restock</a>`
          : `${singleSize ? `<button type="button" class="btn btn-primary btn-sm quick-add-btn" data-id="${esc(p._id)}" title="Add straight to bag" style="padding:8px 12px">+ Bag</button>` : ""}
             <button type="button" class="btn btn-gold btn-sm quick-order-btn" data-id="${esc(p._id)}" style="flex:1">🛒 Quick Buy</button>`
        }
      </div>
    </div>`;
}

function wireProductCards(list, root = document) {
  qsa(".quick-order-btn", root).forEach((btn) => btn.addEventListener("click", (e) => {
    e.preventDefault();
    const product = list.find((p) => p._id === btn.dataset.id);
    if (product) openQuickOrder(product);
  }));
  qsa(".quick-add-btn", root).forEach((btn) => btn.addEventListener("click", (e) => {
    e.preventDefault();
    const product = list.find((p) => p._id === btn.dataset.id);
    if (!product) return;
    const size = defaultSizeForProduct(product);
    addToCart({
      productId: product._id,
      name: product.name,
      image: (product.images && product.images[0]) || "",
      size,
      price: priceForSize(product, size),
      quantity: 1,
      category: product.category || "",
      productType: product.productType || "",
      maxStock: stockForSize(product, size),
    });
    showToast(`Added "${product.name}" to bag`, {
      actionLabel: "View Bag / Checkout",
      onAction: openCartDrawer,
    });
  }));
}

// ---------- shared header / footer ----------
function renderHeader(activePage = "") {
  const el = qs("#site-header");
  if (!el) return;
  const user = getUser();
  const initialQ = new URLSearchParams(window.location.search).get("q") || "";
  el.innerHTML = `
    <div class="zari-border"></div>
    <div class="bar container">
      <a href="index.html" class="brand brand-lockup" aria-label="Nandini Unique home page">
        <img class="brand-logo" src="assets/nandini-logo.svg" alt="Nandini Unique logo" />
      </a>
      <button type="button" class="nav-toggle" id="nav-toggle" aria-label="Open menu" aria-expanded="false" aria-controls="main-nav">☰</button>
      <nav class="main-nav" id="main-nav">
        <a href="index.html" class="${activePage === "home" ? "active" : ""}">Home</a>
        <a href="shop.html" class="${activePage === "shop" ? "active" : ""}">Shop</a>
        <a href="offers.html" data-offers-only data-keep-active="${activePage === "offers" ? "true" : "false"}" style="${activePage === "offers" ? "" : "display:none"}" class="${activePage === "offers" ? "active" : ""}">Offers</a>
        <a href="track-order.html" class="${activePage === "track" ? "active" : ""}">Track Order</a>
        <a href="contact.html" class="${activePage === "contact" ? "active" : ""}">Contact Us</a>
      </nav>
      <div class="header-actions">
        <div class="search-box">
          <input type="text" id="global-search" placeholder="Search sarees, silk, dress..." value="${esc(initialQ)}" />
        </div>
        <a href="cart.html" id="header-cart-link" class="icon-link" title="Shopping Bag">🛍️<span class="badge cart-badge" style="display:none">0</span></a>
        ${
          user
            ? `<a href="${user.role === "admin" ? "admin/dashboard.html" : "my-orders.html"}" class="icon-link" title="Account (${esc(user.name)})">👤</a>
               <a href="#" id="logout-link" class="icon-link" title="Log out">⎋</a>`
            : `<a href="login.html" class="icon-link" title="Login">👤</a>`
        }
      </div>
    </div>
  `;
  const search = qs("#global-search");
  if (search) {
    search.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const val = search.value.trim();
        window.location.href = val ? `shop.html?q=${encodeURIComponent(val)}` : "shop.html";
      }
    });
  }
  const cartLink = qs("#header-cart-link");
  if (cartLink && !/\/(cart|checkout)(\.html)?$/.test(window.location.pathname)) {
    cartLink.addEventListener("click", (e) => {
      e.preventDefault();
      openCartDrawer();
    });
  }
  const navToggle = qs("#nav-toggle");
  const mainNav = qs("#main-nav");
  if (navToggle && mainNav) {
    navToggle.addEventListener("click", () => {
      const open = mainNav.classList.toggle("open");
      navToggle.setAttribute("aria-expanded", open ? "true" : "false");
      navToggle.textContent = open ? "✕" : "☰";
    });
  }
  const logout = qs("#logout-link");
  if (logout) logout.addEventListener("click", (e) => { e.preventDefault(); clearSession(); window.location.href = "index.html"; });
  updateCartBadge();
  syncOfferVisibility();
}

let activeOffersPromise = null;
function getActiveOffers() {
  if (!activeOffersPromise) {
    activeOffersPromise = api("/offers", { auth: false })
      .then((res) => (Array.isArray(res?.offers) ? res.offers : []));
  }
  return activeOffersPromise;
}

function syncOfferVisibility() {
  getActiveOffers()
    .then((offers) => {
      const hasOffers = offers.length > 0;
      qsa("[data-offers-only]").forEach((el) => {
        if (hasOffers) el.style.display = "";
        else if (el.dataset.keepActive !== "true") el.style.display = "none";
      });
    })
    .catch(() => { /* optional, keep offers hidden if API unavailable */ });
}

function renderFooter() {
  const el = qs("#site-footer");
  if (!el) return;
  el.innerHTML = `
    <div class="container">
      <div>
        <h4>Nandini Unique</h4>
        <p style="max-width:34ch; opacity:.85; font-size:.88rem;">A saree house dedicated to handpicked weaves — Kanjivaram, Banarasi, cotton and more — brought to you with the same care as a neighbourhood store, now online.</p>
        ${renderSocialLinksHtml()}
      </div>
      <div>
        <h4>Shop</h4>
        <ul class="stack" style="gap:8px">
          <li><a href="shop.html">All Sarees & Dresses</a></li>
          <li data-offers-only style="display:none"><a href="offers.html">Current Offers</a></li>
          <li><a href="track-order.html">Track Your Order</a></li>
        </ul>
      </div>
      <div>
        <h4>Support</h4>
        <ul class="stack" style="gap:8px">
          <li><a href="contact.html">Contact / Raise a Query</a></li>
          <li><a href="my-orders.html">My Orders</a></li>
          <li><a href="${waLink(STORE_WHATSAPP_NUMBER, "Hi Nandini Unique, I have a question about my order.")}" target="_blank">WhatsApp Us</a></li>
        </ul>
      </div>
      <div>
        <h4>Reach Us</h4>
        <ul class="stack" style="gap:8px">
          <li>📞 +${STORE_WHATSAPP_NUMBER}</li>
          <li>✉️ nandiniuniqueboutique@gmail.com</li>
          <li>Mon–Sat, 10am–7pm IST</li>
        </ul>
      </div>
    </div>
    <div class="foot-bottom">© ${new Date().getFullYear()} Nandini Unique. All rights reserved.</div>
  `;
  syncOfferVisibility();
}

function renderWaFloat() {
  if (qs(".wa-float")) return;
  const a = document.createElement("a");
  a.href = waLink(STORE_WHATSAPP_NUMBER, "Hi Nandini Unique, I'd like to know more about your sarees.");
  a.target = "_blank";
  a.className = "wa-float";
  a.title = "Chat with us on WhatsApp";
  a.textContent = "💬";
  document.body.appendChild(a);
}

// ---------- Quick Order modal (order straight from a product photo/card) ----------
function ensureQuickOrderModal() {
  if (qs("#quick-order-modal")) return;
  const div = document.createElement("div");
  div.id = "quick-order-modal";
  div.className = "modal-backdrop";
  div.innerHTML = `
    <div class="modal" style="max-width:520px">
      <button class="close-x" id="qo-close">✕</button>
      <div id="qo-body"></div>
    </div>`;
  document.body.appendChild(div);
  qs("#qo-close").addEventListener("click", () => div.classList.remove("open"));
  div.addEventListener("click", (e) => { if (e.target === div) div.classList.remove("open"); });
}

function openQuickOrder(product) {
  ensureQuickOrderModal();
  const sizes = Array.isArray(product.sizeOptions) && product.sizeOptions.length
    ? product.sizeOptions
    : [{ size: "Free Size", priceModifier: 0, stock: product.stock || 0 }];
  let selectedSize = defaultSizeForProduct(product);
  let qty = 1;

  function renderBody() {
    const avail = stockForSize(product, selectedSize);
    const soldOut = productIsSoldOut(product) || avail <= 0;
    const maxQty = Math.min(10, Math.max(1, avail || 1));
    if (qty > maxQty) qty = maxQty;
    const nowPrice = priceForSize(product, selectedSize);
    const origPrice = originalPriceForSize(product, selectedSize);

    qs("#qo-body").innerHTML = `
      <div class="row" style="align-items:flex-start; gap:16px">
        <img src="${productImg(product)}" style="width:105px;height:136px;object-fit:cover;border-radius:6px;flex-shrink:0" onerror="this.onerror=null;this.src='https://placehold.co/300x380/6e1e32/e8c874?text=Nandini+Unique';" />
        <div style="flex:1; min-width:0">
          <span class="cat">${esc(product.productType || "")}${product.category ? " · " + esc(product.category) : ""}</span>
          <h3 style="margin:4px 0; font-size:1.15rem">${esc(product.name)}</h3>
          <div class="price-row" style="margin-top:4px">
            <span id="qo-price" class="now" style="font-size:1.25rem">${money(nowPrice)}</span>
            ${product.discountPercent ? `<span class="was">${money(origPrice)}</span><span class="pill" style="background:var(--gold);color:var(--maroon-dark)">${product.discountPercent}% OFF</span>` : ""}
          </div>
          ${soldOut
            ? `<p class="error-msg" style="margin:6px 0 0">Currently out of stock</p>`
            : avail <= 3
              ? `<p class="hint" style="color:var(--danger); margin:6px 0 0; font-weight:600">Only ${avail} left in this size</p>`
              : `<p class="hint" style="color:var(--success); margin:6px 0 0">In stock & ready to ship</p>`}
        </div>
      </div>

      <div class="field" style="margin-top:16px">
        <label>Select Size / Option</label>
        <div class="size-pills">
          ${sizes.map((s) => {
            const sAvail = stockForSize(product, s.size);
            const isSel = s.size === selectedSize;
            return `<button type="button" class="size-pill ${isSel ? "selected" : ""}" data-size="${esc(s.size)}" ${sAvail <= 0 ? "disabled" : ""}>
              <span>${esc(s.size)}</span>
              ${s.priceModifier ? `<span class="size-mod">${s.priceModifier > 0 ? "+" : ""}${money(s.priceModifier)}</span>` : ""}
            </button>`;
          }).join("")}
        </div>
      </div>

      ${!soldOut ? `
        <div class="field">
          <label>Quantity</label>
          <div class="qty-stepper">
            <button type="button" id="qo-dec" ${qty <= 1 ? "disabled" : ""}>−</button>
            <input type="text" id="qo-qty" readonly value="${qty}" />
            <button type="button" id="qo-inc" ${qty >= maxQty ? "disabled" : ""}>+</button>
          </div>
        </div>
      ` : ""}

      <p id="qo-msg" class="success-msg" style="display:none">Added to your bag!</p>
      <div class="row" style="margin-top:14px; flex-wrap:wrap">
        ${soldOut
          ? `<a href="${waLink(STORE_WHATSAPP_NUMBER, `Hi Nandini Unique, please notify me when "${product.name}" (${selectedSize}) is back in stock.`)}" target="_blank" class="btn btn-whatsapp btn-block">💬 Ask About Restock on WhatsApp</a>`
          : `<button type="button" class="btn btn-outline" id="qo-add" style="flex:1">Add to Bag</button>
             <button type="button" class="btn btn-gold" id="qo-buy" style="flex:1">Buy Now →</button>`}
      </div>
      ${!soldOut ? `<a href="${waLink(STORE_WHATSAPP_NUMBER, `Hi Nandini Unique, I want to order "${product.name}" (${selectedSize}, Qty: ${qty}) for ${money(nowPrice * qty)}.`)}" target="_blank" class="btn btn-whatsapp btn-sm btn-block" style="margin-top:8px">💬 Or Order Directly on WhatsApp</a>` : ""}
      <a href="product.html?id=${encodeURIComponent(product._id)}" class="hint" style="display:block; margin-top:12px; text-decoration:underline">View full details, photos & description →</a>
    `;

    qsa(".size-pill", qs("#qo-body")).forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedSize = btn.dataset.size;
        qty = 1;
        renderBody();
      });
    });

    if (!soldOut) {
      qs("#qo-dec").addEventListener("click", () => { if (qty > 1) { qty -= 1; renderBody(); } });
      qs("#qo-inc").addEventListener("click", () => { if (qty < maxQty) { qty += 1; renderBody(); } });
      qs("#qo-add").addEventListener("click", () => confirmOrder(false));
      qs("#qo-buy").addEventListener("click", () => confirmOrder(true));
    }
  }

  function confirmOrder(goToCheckout) {
    const avail = stockForSize(product, selectedSize);
    addToCart({
      productId: product._id,
      name: product.name,
      image: (product.images && product.images[0]) || "",
      size: selectedSize,
      price: priceForSize(product, selectedSize),
      quantity: qty,
      category: product.category || "",
      productType: product.productType || "",
      maxStock: avail,
    });
    if (goToCheckout) {
      window.location.href = "checkout.html";
    } else {
      qs("#quick-order-modal").classList.remove("open");
      showToast(`Added "${product.name}" to bag`, {
        actionLabel: "View Bag / Checkout",
        onAction: openCartDrawer,
      });
    }
  }

  renderBody();
  qs("#quick-order-modal").classList.add("open");
}

document.addEventListener("DOMContentLoaded", () => {
  updateCartBadge();
  syncOfferVisibility();
}

let activeOffersPromise = null;
function getActiveOffers() {
  if (!activeOffersPromise) {
    activeOffersPromise = api("/offers", { auth: false })
      .then((res) => (Array.isArray(res?.offers) ? res.offers : []));
  }
  return activeOffersPromise;
}

function syncOfferVisibility() {
  getActiveOffers()
    .then((offers) => {
      const hasOffers = offers.length > 0;
      qsa("[data-offers-only]").forEach((el) => {
        if (hasOffers) el.style.display = "";
        else if (el.dataset.keepActive !== "true") el.style.display = "none";
      });
    })
    .catch(() => { /* optional, keep offers hidden if API unavailable */ });
});
