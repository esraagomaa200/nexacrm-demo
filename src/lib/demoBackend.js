// In-browser demo backend for the static NexaCRM build.
// -----------------------------------------------------------------------------
// Mirrors the real Express + SQLite API in backend/server.js (same routes, same
// response shapes, same business rules) but keeps everything in localStorage so
// the app can run on GitHub Pages with no server. Seeded from demoSeed.json,
// which was exported from the project's real crm.db (16 products, 10 customers,
// 8 orders, 1 demo user).
//
// The AI assistant route (/chat) is a small rule-based helper here: it answers
// from the same live demo data instead of calling Gemini. The UI labels it as an
// offline demo assistant so it is never mistaken for the real AI.

import seed from "./demoSeed.json";

const DB_KEY = "nexacrm_demo_db_v1";
const DB_VERSION = 1;

export const DEMO_EMAIL = seed.user.email;
export const DEMO_PASSWORD = "demo1234";

const ORDER_STATUSES = ["Processing", "Delivered", "Cancelled"];
const ORDER_CHANNELS = ["Direct", "Organic Search", "Social Media", "Paid Ads", "Referral"];
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

let dbCache = null;

// ---------- persistence ----------

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createEmptyDb() {
  const users = [
    {
      id: seed.user.id,
      name: seed.user.name,
      email: seed.user.email,
      password: DEMO_PASSWORD,
      birthDate: seed.user.birth_date || "",
      created_at: seed.user.created_at || "2026-12-25 23:52:46",
    },
  ];
  return {
    v: DB_VERSION,
    products: clone(seed.products),
    customers: clone(seed.customers),
    orders: clone(seed.orders),
    users,
    sessions: {},
    nextProductId: Math.max(0, ...seed.products.map((p) => p.id)) + 1,
    nextCustomerId: Math.max(0, ...seed.customers.map((c) => c.id)) + 1,
    nextUserId: Math.max(...users.map((u) => u.id)) + 1,
  };
}

function loadDb() {
  if (dbCache) return dbCache;
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        parsed.v === DB_VERSION &&
        Array.isArray(parsed.products) &&
        Array.isArray(parsed.customers) &&
        Array.isArray(parsed.orders) &&
        Array.isArray(parsed.users)
      ) {
        dbCache = parsed;
        return dbCache;
      }
    }
  } catch {
    /* corrupted / unavailable storage -> reseed */
  }
  dbCache = createEmptyDb();
  saveDb();
  return dbCache;
}

function saveDb() {
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(dbCache));
  } catch {
    /* storage full or unavailable: keep working in memory only */
  }
}

/** Wipe local demo changes and reseed from the exported SQLite data. */
export function resetDemoData() {
  dbCache = null;
  try {
    localStorage.removeItem(DB_KEY);
    localStorage.removeItem("crm_auth_token");
  } catch {
    /* ignore */
  }
}

// ---------- small helpers ----------

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fail(status, message) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;

function numberOf(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function newToken() {
  const bytes = new Uint8Array(32);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function publicUser(row) {
  return { id: row.id, name: row.name, email: row.email, birthDate: row.birthDate || "" };
}

function nowSqlite() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function formatDay(isoDatetime) {
  if (!isoDatetime) return "";
  const d = new Date(String(isoDatetime).replace(" ", "T"));
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function fmtMoney(n) {
  return "$" + (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function applyFilters(rows, query, fields) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return rows;
  return rows.filter((row) => fields.some((f) => String(row[f] ?? "").toLowerCase().includes(q)));
}

function pickQuery(query, key) {
  const value = query.get(key);
  return value === null ? undefined : value;
}

// ---------- derived data (same rules as server.js) ----------

function customerOrderStats(name) {
  const rows = db().orders.filter((o) => o.customer === name);
  if (rows.length === 0) return null;
  const valid = rows.filter((o) => o.status !== "Cancelled");
  const ltv = valid.reduce((sum, o) => sum + (Number(o.price) || 0), 0);
  const latest = rows
    .map((o) => o.created_at)
    .sort()
    .pop();
  return { orders: valid.length, ltv: round2(ltv), lastOrder: formatDay(latest) || "—" };
}

function toCustomer(row) {
  if (!row) return row;
  const live = customerOrderStats(row.name);
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    segment: row.segment,
    location: row.location,
    orders: live ? live.orders : row.orders_count,
    ltv: live ? live.ltv : row.ltv,
    lastOrder: live ? live.lastOrder : row.last_order || "—",
    joined: row.joined,
  };
}

function db() {
  return loadDb();
}

// ---------- dashboard & analytics ----------

function computeDashboard() {
  const { orders, customers, products } = db();
  const valid = orders.filter((o) => o.status !== "Cancelled");
  const totalRevenue = valid.reduce((s, o) => s + (Number(o.price) || 0), 0);
  const activeOrders = orders.filter((o) => o.status === "Processing").length;

  const recentOrders = [...orders]
    .reverse()
    .slice(0, 6)
    .map((o) => ({
      id: o.id,
      customer: o.customer,
      email: (customers.find((c) => c.name === o.customer) || {}).email || null,
      product: o.product,
      amount: o.price,
      status: o.status,
      date: String(o.created_at || "").slice(0, 10),
    }));

  const counts = new Map();
  valid.forEach((o) => counts.set(o.product, (counts.get(o.product) || 0) + 1));
  const topProducts = Array.from(counts, ([name, units]) => ({ name, units }))
    .sort((a, b) => b.units - a.units || a.name.localeCompare(b.name))
    .slice(0, 5);

  const totalsByYm = {};
  valid.forEach((o) => {
    const ym = String(o.created_at || "").slice(0, 7);
    totalsByYm[ym] = (totalsByYm[ym] || 0) + (Number(o.price) || 0);
  });
  const months = Object.keys(totalsByYm).sort();
  const latest = months.length ? months[months.length - 1] : new Date().toISOString().slice(0, 7);
  const [endY, endM] = latest.split("-").map(Number);
  const revenueTrend = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(endY, endM - 1 - i, 1);
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    revenueTrend.push({ month: MONTH_LABELS[d.getMonth()], value: totalsByYm[ym] || 0 });
  }
  const last = revenueTrend[revenueTrend.length - 1].value;
  const prev = revenueTrend[revenueTrend.length - 2].value;
  const revenueDelta = prev > 0 ? +(((last - prev) / prev) * 100).toFixed(1) : null;

  return {
    stats: {
      totalRevenue: round2(totalRevenue),
      activeOrders,
      totalCustomers: customers.length,
      totalProducts: products.length,
      lowStock: products.filter((p) => p.stock <= 10).length,
      revenueDelta,
    },
    recentOrders,
    topProducts,
    revenueTrend,
  };
}

function computeAnalytics() {
  const { orders, customers, products } = db();
  const totalRevenue = orders
    .filter((o) => o.status !== "Cancelled")
    .reduce((s, o) => s + (Number(o.price) || 0), 0);
  const totalOrders = orders.length;
  const deliveredOrders = orders.filter((o) => o.status === "Delivered").length;
  const avgOrderValue = totalOrders > 0 ? round2(totalRevenue / totalOrders) : 0;
  const deliveredRate = totalOrders > 0 ? round1((deliveredOrders / totalOrders) * 100) : 0;

  // Monthly revenue (non-cancelled), last 12 months ending at latest order month
  const totalsByYm = {};
  const ordersByYm = {};
  orders
    .filter((o) => o.status !== "Cancelled")
    .forEach((o) => {
      const ym = String(o.created_at || "").slice(0, 7);
      totalsByYm[ym] = (totalsByYm[ym] || 0) + (Number(o.price) || 0);
      ordersByYm[ym] = (ordersByYm[ym] || 0) + 1;
    });
  const months = Object.keys(totalsByYm).sort();
  const latest = months.length ? months[months.length - 1] : new Date().toISOString().slice(0, 7);
  const [endY, endM] = latest.split("-").map(Number);
  const revenueByMonth = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(endY, endM - 1 - i, 1);
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    revenueByMonth.push({
      ym,
      year: d.getFullYear(),
      month: MONTH_LABELS[d.getMonth()],
      value: totalsByYm[ym] || 0,
      orders: ordersByYm[ym] || 0,
    });
  }

  const pctChange = (recent, prior) => (prior > 0 ? +(((recent - prior) / prior) * 100).toFixed(1) : null);
  const recentRev = revenueByMonth.slice(6).reduce((s, m) => s + m.value, 0);
  const priorRev = revenueByMonth.slice(0, 6).reduce((s, m) => s + m.value, 0);
  const recentOrd = revenueByMonth.slice(6).reduce((s, m) => s + m.orders, 0);
  const priorOrd = revenueByMonth.slice(0, 6).reduce((s, m) => s + m.orders, 0);
  const recentAvg = recentOrd > 0 ? recentRev / recentOrd : 0;
  const priorAvg = priorOrd > 0 ? priorRev / priorOrd : 0;
  const deltas = {
    revenue: pctChange(recentRev, priorRev),
    orders: pctChange(recentOrd, priorOrd),
    avg: pctChange(recentAvg, priorAvg),
  };

  // Orders + revenue per day, last 7 days ending at the latest order day
  const dayKeys = orders.map((o) => String(o.created_at || "").slice(0, 10)).filter(Boolean).sort();
  const anchorDay = dayKeys.length ? dayKeys[dayKeys.length - 1] : new Date().toISOString().slice(0, 10);
  const daily = {};
  orders.forEach((o) => {
    const day = String(o.created_at || "").slice(0, 10);
    if (!daily[day]) daily[day] = { orders: 0, revenue: 0 };
    daily[day].orders += 1;
    if (o.status !== "Cancelled") daily[day].revenue += Number(o.price) || 0;
  });
  const ordersByDay = [];
  const anchor = new Date(`${anchorDay}T12:00:00`);
  for (let i = 6; i >= 0; i--) {
    const d = new Date(anchor);
    d.setDate(d.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    ordersByDay.push({
      day: WEEKDAYS[d.getDay()],
      orders: daily[key]?.orders || 0,
      revenue: round2(daily[key]?.revenue || 0),
    });
  }

  const channelCounts = {};
  orders.forEach((o) => {
    const name = o.channel || "Direct";
    channelCounts[name] = (channelCounts[name] || 0) + 1;
  });
  const channelTotal = orders.length || 1;
  const salesChannels = Object.entries(channelCounts)
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value)
    .map((c) => ({ ...c, pct: Math.round((c.value / channelTotal) * 100) }));

  const statusCounts = {};
  orders.forEach((o) => {
    statusCounts[o.status] = (statusCounts[o.status] || 0) + 1;
  });
  const ordersByStatus = Object.entries(statusCounts).map(([name, value]) => ({ name, value }));

  const categoryMap = {};
  orders
    .filter((o) => o.status !== "Cancelled")
    .forEach((o) => {
      const product = products.find((p) => p.name === o.product);
      if (!product) return;
      if (!categoryMap[product.category]) categoryMap[product.category] = { name: product.category, revenue: 0, units: 0 };
      categoryMap[product.category].revenue += Number(o.price) || 0;
      categoryMap[product.category].units += 1;
    });
  const revenueByCategory = Object.values(categoryMap).sort((a, b) => b.revenue - a.revenue);

  const segmentCounts = {};
  customers.forEach((c) => {
    segmentCounts[c.segment] = (segmentCounts[c.segment] || 0) + 1;
  });
  const customersBySegment = Object.entries(segmentCounts)
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);

  const topCustomers = customers
    .map(toCustomer)
    .sort((a, b) => b.ltv - a.ltv)
    .slice(0, 5);

  return {
    kpis: {
      totalRevenue: round2(totalRevenue),
      totalOrders,
      avgOrderValue,
      deliveredRate,
    },
    deltas,
    revenueByMonth,
    ordersByDay,
    salesChannels,
    ordersByStatus,
    revenueByCategory,
    customersBySegment,
    topCustomers,
  };
}

// ---------- offline demo assistant (rule-based, uses live demo data) ----------

function chatSnapshot() {
  const { products, customers, orders } = db();
  const valid = orders.filter((o) => o.status !== "Cancelled");
  const totalRevenue = round2(valid.reduce((s, o) => s + (Number(o.price) || 0), 0));

  const statusCounts = {};
  orders.forEach((o) => (statusCounts[o.status] = (statusCounts[o.status] || 0) + 1));

  const productCounts = new Map();
  valid.forEach((o) => productCounts.set(o.product, (productCounts.get(o.product) || 0) + 1));
  const topProducts = Array.from(productCounts, ([name, units]) => ({ name, units }))
    .sort((a, b) => b.units - a.units || a.name.localeCompare(b.name))
    .slice(0, 3);

  const lowStock = products
    .filter((p) => p.stock <= 10)
    .sort((a, b) => a.stock - b.stock)
    .slice(0, 5);

  const customersMapped = customers.map(toCustomer);
  const topCustomers = [...customersMapped].sort((a, b) => b.ltv - a.ltv).slice(0, 3);

  const segments = {};
  customers.forEach((c) => (segments[c.segment] = (segments[c.segment] || 0) + 1));

  const channels = {};
  orders.forEach((o) => {
    const c = o.channel || "Direct";
    channels[c] = (channels[c] || 0) + 1;
  });

  const categoryRevenue = {};
  valid.forEach((o) => {
    const p = products.find((x) => x.name === o.product);
    if (!p) return;
    categoryRevenue[p.category] = (categoryRevenue[p.category] || 0) + (Number(o.price) || 0);
  });

  return {
    totalRevenue,
    totalOrders: orders.length,
    validOrders: valid.length,
    aov: orders.length ? round2(totalRevenue / orders.length) : 0,
    statusCounts,
    lowStock,
    outOfStock: products.filter((p) => p.stock === 0).length,
    lowStockCount: products.filter((p) => p.stock <= 10).length,
    productCount: products.length,
    customerCount: customers.length,
    topProducts,
    topCustomers,
    segments,
    channels,
    categoryRevenue,
    productNames: products.map((p) => p.name),
    customerNames: customers.map((c) => c.name),
    orderIds: orders.map((o) => o.id),
  };
}

function chatReply(message) {
  const text = String(message || "").trim();
  const lower = text.toLowerCase();
  const arabic = /[\u0600-\u06FF]/.test(text);
  const has = (...words) => words.some((w) => lower.includes(w));
  const s = chatSnapshot();
  const status = s.statusCounts;
  const lowText = s.lowStock.length
    ? s.lowStock.map((p) => `${p.name} (${p.stock} left)`).join(", ")
    : "none";
  const topText = s.topProducts.length
    ? s.topProducts.map((p) => `${p.name} (${p.units} order${p.units === 1 ? "" : "s"})`).join(", ")
    : "no orders yet";
  const custText = s.topCustomers
    .map((c) => `${c.name} (LTV ${fmtMoney(c.ltv)})`)
    .join(", ");
  const catText = Object.entries(s.categoryRevenue)
    .sort((a, b) => b[1] - a[1])
    .map(([name, value]) => `${name} ${fmtMoney(value)}`)
    .join(", ");
  const chanText = Object.entries(s.channels)
    .sort((a, b) => b[1] - a[1])
    .map(([name, value]) => `${name} ${value}`)
    .join(", ");

  if (has("help", "what can you", "capabilities") || (arabic && has("مساعدة", "بتعمل ايه", "بتعمل إيه", "ساعدني"))) {
    return arabic
      ? "أنا مساعد ديمو بسيط (بدون ذكاء اصطناعي) بجاوب من بيانات NexaCRM المحلية. جرّب تسألني عن: الإيرادات، الأوردرات، المخزون الناقص، العملاء، أكثر المنتجات مبيعًا، التصنيفات، أو قنوات البيع."
      : "I'm a lightweight demo assistant (rule-based, no AI model) that answers from the live demo data. Try asking about revenue, orders, low stock, customers, top products, categories or sales channels.";
  }

  if (
    lower.trim().length <= 24 &&
    has("hi", "hello", "hey", "salam", "مرحبا", "أهلا", "اهلا", "السلام", "سلام", "ازيك", "إزيك")
  ) {
    return arabic
      ? "أهلًا بيك! أنا مساعد الديمو. اسألني عن الإيرادات أو الأوردرات أو المخزون أو العملاء."
      : "Hi! I'm the demo assistant. Ask me about revenue, orders, stock, customers or top products.";
  }

  if (has("revenue", "sales", "income", "earn", "إيراد", "ايراد", "مبيعات", "دخل", "بعنا")) {
    return arabic
      ? `إجمالي الإيرادات (بدون الأوردرات الملغية) ${fmtMoney(s.totalRevenue)} من ${s.validOrders} أوردرات صالحة. متوسط قيمة الأوردر ${fmtMoney(s.aov)}.`
      : `Total revenue (non-cancelled orders) is ${fmtMoney(s.totalRevenue)} from ${s.validOrders} valid orders. Average order value is ${fmtMoney(s.aov)}.`;
  }

  if (has("stock", "inventory", "low", "out of", "restock", "مخزون", "ناقص", "نواقص", "مخزن")) {
    return arabic
      ? `عندك ${s.productCount} منتج. ${s.lowStockCount} منتجات مخزونها ≤ 10${s.outOfStock ? ` (منها ${s.outOfStock} خلصوا)` : ""}: ${lowText}.`
      : `You have ${s.productCount} products. ${s.lowStockCount} ${s.lowStockCount === 1 ? "product is" : "products are"} low on stock (≤ 10 units)${s.outOfStock ? `, including ${s.outOfStock} out of stock` : ""}: ${lowText}.`;
  }

  if (has("order", "processing", "delivered", "cancelled", "canceled", "أوردر", "اوردر", "طلبات", "طلب")) {
    return arabic
      ? `عدد الأوردرات ${s.totalOrders}: ${Object.entries(status).map(([k, v]) => `${k} ${v}`).join(", ")}.`
      : `There are ${s.totalOrders} orders: ${Object.entries(status).map(([k, v]) => `${k} ${v}`).join(", ")}.`;
  }

  if (has("customer", "client", "ltv", "segment", "vip", "عميل", "عملاء", "زباين")) {
    return arabic
      ? `عندك ${s.customerCount} عميل (${Object.entries(s.segments).map(([k, v]) => `${k}: ${v}`).join(", ")}). أعلى LTV: ${custText}.`
      : `You have ${s.customerCount} customers (${Object.entries(s.segments).map(([k, v]) => `${k}: ${v}`).join(", ")}). Top by LTV: ${custText}.`;
  }

  if (has("top", "best", "sell", "popular", "أكثر", "اكتر", "الأكثر", "مبيع")) {
    return arabic ? `أكثر المنتجات مبيعًا: ${topText}.` : `Top-selling products (by units): ${topText}.`;
  }

  if (has("category", "categories", "تصنيف", "فئة", "فئات")) {
    return arabic
      ? `الإيرادات حسب التصنيف: ${catText || "لا توجد بيانات"}.`
      : `Revenue by category: ${catText || "no data yet"}.`;
  }

  if (has("channel", "traffic", "source", "قناة", "قنوات", "مصدر")) {
    return arabic ? `الأوردرات حسب القناة: ${chanText}.` : `Orders by channel: ${chanText}.`;
  }

  if (has("average", "avg", "متوسط")) {
    return arabic
      ? `متوسط قيمة الأوردر ${fmtMoney(s.aov)} (${s.totalOrders} أوردرات، إيرادات ${fmtMoney(s.totalRevenue)}).`
      : `Average order value is ${fmtMoney(s.aov)} across ${s.totalOrders} orders (valid revenue ${fmtMoney(s.totalRevenue)}).`;
  }

  if (has("product", "منتج", "منتجات")) {
    return arabic
      ? `عندك ${s.productCount} منتج في الكتالوج. أقل حاجة للمخزون: ${lowText}.`
      : `You have ${s.productCount} products in the catalog. Lowest stock: ${lowText}.`;
  }

  // Fallback: quick snapshot + guidance
  return arabic
    ? `ملخص سريع: ${fmtMoney(s.totalRevenue)} إيرادات من ${s.totalOrders} أوردرات، ${s.customerCount} عميل، ${s.productCount} منتج، و${s.lowStockCount} منتجات مخزونها منخفض.\nأنا مساعد ديمو بسيط (قواعد ثابتة)؛ اسألني عن الإيرادات أو المخزون أو الأوردرات أو العملاء أو التصنيفات.`
    : `Quick snapshot: ${fmtMoney(s.totalRevenue)} revenue from ${s.totalOrders} orders, ${s.customerCount} customers, ${s.productCount} products, and ${s.lowStockCount} low-stock items.\nI'm a rule-based demo assistant; ask me about revenue, stock, orders, customers, categories or sales channels.`;
}

// ---------- request router ----------

function handle(method, path, query, body, token) {
  const data = db();
  const parts = path.split("/").filter(Boolean).map((p) => decodeURIComponent(p));
  const [root, id, sub] = parts;

  // health / stats
  if (root === "health" && method === "GET") return { ok: true, service: "crm-backend-demo" };
  if (root === "stats" && method === "GET") {
    return {
      products: data.products.length,
      customers: data.customers.length,
      orders: data.orders.length,
      lowStock: data.products.filter((p) => p.stock <= 10).length,
    };
  }

  // auth
  if (root === "auth") {
    if (id === "register" && method === "POST") {
      const { name, email, password } = body || {};
      if (!name?.trim() || !email?.trim() || !password) fail(400, "Name, email and password are required");
      if (!EMAIL_REGEX.test(email.trim())) fail(400, "Enter a valid email address");
      if (password.length < 6) fail(400, "Password must be at least 6 characters");
      const normalized = email.trim().toLowerCase();
      if (data.users.some((u) => u.email === normalized)) fail(409, "An account with this email already exists");
      const user = {
        id: data.nextUserId++,
        name: name.trim(),
        email: normalized,
        password,
        birthDate: "",
        created_at: nowSqlite(),
      };
      data.users.push(user);
      const session = newToken();
      data.sessions[session] = user.id;
      saveDb();
      return { token: session, user: publicUser(user) };
    }

    if (id === "login" && method === "POST") {
      const { email, password } = body || {};
      if (!email?.trim() || !password) fail(400, "Email and password are required");
      const normalized = email.trim().toLowerCase();
      const user = data.users.find((u) => u.email === normalized);
      if (!user || user.password !== password) fail(401, "Invalid email or password");
      const session = newToken();
      data.sessions[session] = user.id;
      saveDb();
      return { token: session, user: publicUser(user) };
    }

    if (id === "logout" && method === "POST") {
      if (token) delete data.sessions[token];
      saveDb();
      return { ok: true };
    }

    if (id === "me") {
      const userId = token ? data.sessions[token] : null;
      const user = data.users.find((u) => u.id === userId);
      if (!user) fail(401, "Not authenticated");
      if (method === "GET") return { user: publicUser(user) };
      if (method === "PUT") {
        const { name, email, birthDate } = body || {};
        if (!name?.trim() || !email?.trim()) fail(400, "Name and email are required");
        if (!EMAIL_REGEX.test(email.trim())) fail(400, "Enter a valid email address");
        const normalized = email.trim().toLowerCase();
        if (data.users.some((u) => u.email === normalized && u.id !== user.id)) fail(409, "Email already in use");
        user.name = name.trim();
        user.email = normalized;
        user.birthDate = birthDate || "";
        saveDb();
        return { user: publicUser(user) };
      }
    }
  }

  // dashboard / analytics
  if (root === "dashboard" && method === "GET") return computeDashboard();
  if (root === "analytics" && method === "GET") return computeAnalytics();

  // chat
  if (root === "chat" && method === "POST") {
    const { message } = body || {};
    if (!message || !String(message).trim()) fail(400, "message is required");
    return { reply: chatReply(message) };
  }

  // products
  if (root === "products") {
    if (!id) {
      if (method === "GET") {
        let rows = [...data.products].sort((a, b) => b.id - a.id);
        rows = applyFilters(rows, pickQuery(query, "search"), ["name", "sku"]);
        const category = pickQuery(query, "category");
        if (category && category !== "All") rows = rows.filter((p) => p.category === category);
        return rows;
      }
      if (method === "POST") {
        const { name, sku, category, price, stock, image } = body || {};
        if (!name || !sku || !category) fail(400, "name, sku and category are required");
        if (data.products.some((p) => p.sku === sku)) fail(409, "SKU already exists");
        const product = {
          id: data.nextProductId++,
          name,
          sku,
          category,
          price: numberOf(price),
          stock: numberOf(stock),
          image: image || "",
        };
        data.products.push(product);
        saveDb();
        return product;
      }
    }
    if (id === "categories" && method === "GET") {
      return Array.from(new Set(data.products.map((p) => p.category))).sort();
    }
    if (id && !sub) {
      const index = data.products.findIndex((p) => String(p.id) === String(id));
      const existing = index >= 0 ? data.products[index] : null;
      if (method === "GET") {
        if (!existing) fail(404, "Product not found");
        return existing;
      }
      if (method === "PUT" || method === "PATCH") {
        if (!existing) fail(404, "Product not found");
        const { name, sku, category, price, stock, image } = body || {};
        if (sku && data.products.some((p) => p.sku === sku && p.id !== existing.id)) fail(409, "SKU already exists");
        const updated = {
          ...existing,
          name: name ?? existing.name,
          sku: sku ?? existing.sku,
          category: category ?? existing.category,
          price: price !== undefined ? numberOf(price) : existing.price,
          stock: stock !== undefined ? numberOf(stock) : existing.stock,
          image: image ?? existing.image,
        };
        data.products[index] = updated;
        saveDb();
        return updated;
      }
      if (method === "DELETE") {
        if (!existing) fail(404, "Product not found");
        data.products.splice(index, 1);
        saveDb();
        return { ok: true };
      }
    }
  }

  // customers
  if (root === "customers") {
    if (!id) {
      if (method === "GET") {
        let rows = [...data.customers].sort((a, b) => b.id - a.id).map(toCustomer);
        rows = applyFilters(rows, pickQuery(query, "search"), ["name", "email"]);
        const segment = pickQuery(query, "segment");
        if (segment && segment !== "all") rows = rows.filter((c) => c.segment === segment);
        return rows;
      }
      if (method === "POST") {
        const { name, email, segment, location } = body || {};
        if (!name?.trim() || !email?.trim()) fail(400, "Name and email are required");
        if (data.customers.some((c) => c.email === email.trim())) fail(409, "Email already exists");
        const row = {
          id: data.nextCustomerId++,
          name: name.trim(),
          email: email.trim(),
          segment: segment || "new",
          location: location?.trim() || "",
          orders_count: 0,
          ltv: 0,
          last_order: "",
          joined: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
        };
        data.customers.push(row);
        saveDb();
        return toCustomer(row);
      }
    }
    if (id && !sub) {
      const index = data.customers.findIndex((c) => String(c.id) === String(id));
      const existing = index >= 0 ? data.customers[index] : null;
      if (method === "GET") {
        if (!existing) fail(404, "Customer not found");
        return toCustomer(existing);
      }
      if (method === "PUT" || method === "PATCH") {
        if (!existing) fail(404, "Customer not found");
        const { name, email, segment, location } = body || {};
        if (email && data.customers.some((c) => c.email === email && c.id !== existing.id)) fail(409, "Email already exists");
        const updated = {
          ...existing,
          name: name ?? existing.name,
          email: email ?? existing.email,
          segment: segment ?? existing.segment,
          location: location ?? existing.location,
        };
        data.customers[index] = updated;
        saveDb();
        return toCustomer(updated);
      }
      if (method === "DELETE") {
        if (!existing) fail(404, "Customer not found");
        data.customers.splice(index, 1);
        saveDb();
        return { ok: true };
      }
    }
  }

  // orders
  if (root === "orders") {
    if (!id) {
      if (method === "GET") {
        let rows = [...data.orders].reverse();
        rows = applyFilters(rows, pickQuery(query, "search"), ["customer", "product", "id"]);
        const status = pickQuery(query, "status");
        if (status && status !== "All") rows = rows.filter((o) => o.status === status);
        return rows;
      }
      if (method === "POST") {
        const { customer, product, price, status, channel } = body || {};
        if (!customer?.trim() || !product?.trim()) fail(400, "customer and product are required");
        if (status && !ORDER_STATUSES.includes(status)) fail(400, "Invalid status");
        if (channel && !ORDER_CHANNELS.includes(channel)) fail(400, "Invalid channel");
        let orderId = null;
        for (let i = 0; i < 20; i++) {
          const candidate = "#ORD-" + Math.floor(100 + Math.random() * 900);
          if (!data.orders.some((o) => o.id === candidate)) {
            orderId = candidate;
            break;
          }
        }
        if (!orderId) orderId = "#ORD-" + Date.now();
        const order = {
          id: orderId,
          customer: customer.trim(),
          product: product.trim(),
          price: numberOf(price),
          status: status || "Processing",
          channel: channel || "Direct",
          created_at: nowSqlite(),
        };
        data.orders.push(order);
        saveDb();
        return order;
      }
    }
    if (id) {
      const index = data.orders.findIndex((o) => String(o.id) === String(id));
      const existing = index >= 0 ? data.orders[index] : null;
      if (method === "GET") {
        if (!existing) fail(404, "Order not found");
        return existing;
      }
      if (method === "PATCH" || method === "PUT") {
        if (!existing) fail(404, "Order not found");
        const { customer, product, price, status, channel } = body || {};
        if (status && !ORDER_STATUSES.includes(status)) fail(400, "Invalid status");
        if (channel && !ORDER_CHANNELS.includes(channel)) fail(400, "Invalid channel");
        const updated = {
          ...existing,
          customer: customer ?? existing.customer,
          product: product ?? existing.product,
          price: price !== undefined ? numberOf(price) : existing.price,
          status: status ?? existing.status,
          channel: channel ?? existing.channel ?? "Direct",
        };
        data.orders[index] = updated;
        saveDb();
        return updated;
      }
      if (method === "DELETE") {
        if (!existing) fail(404, "Order not found");
        data.orders.splice(index, 1);
        saveDb();
        return { ok: true };
      }
    }
  }

  fail(404, "Not found");
}

/**
 * Drop-in replacement for the `request()` function in api.js when VITE_DEMO=true.
 * Resolves with the same JSON payloads (or error messages) as the Express backend.
 */
export async function demoRequest(path, options = {}, token) {
  await wait(70);
  const method = String(options.method || "GET").toUpperCase();
  const url = new URL(String(path || "/"), "http://demo.local");
  let body = {};
  if (options.body) {
    try {
      body = typeof options.body === "string" ? JSON.parse(options.body) : options.body;
    } catch {
      body = {};
    }
  }
  return handle(method, url.pathname, url.searchParams, body, token);
}
