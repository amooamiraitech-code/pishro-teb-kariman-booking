// Pishro Teb Kariman booking server — zero dependencies, Node >= 18.
// Serves index.html / admin.html and the booking API for ArvanCloud
// (container / PaaS) deployment. Bookings persist in data/bookings.json
// (mount a persistent volume at ./data in production).
import { createServer } from "node:http";
import { readFile, writeFile, mkdir, rename } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const ADMIN_KEY = process.env.ADMIN_KEY || "Paziresh1405";
const DATA_DIR = path.join(ROOT, "data");
const DATA_FILE = path.join(DATA_DIR, "bookings.json");

const SCANS = {
  heart: { name: "اسکن قلب", slots: ["07:00"] },
  bone: { name: "اسکن استخوان", slots: ["10:00", "11:00"] },
  thyroid: { name: "اسکن تیروئید", slots: ["07:00"] },
  parathyroid: { name: "اسکن پاراتیروئید", slots: ["07:00"] },
  dmsa: { name: "اسکن کلیه DMSA", slots: ["07:00"] },
  dtpa: { name: "اسکن کلیه DTPA", slots: ["07:00"] },
  lung: { name: "اسکن ریه (پرفیوژن)", slots: ["07:00"] },
};

const HOLIDAYS = {
1405:["1/1","1/2","1/3","1/4","1/12","1/13","1/25","3/6","3/14","3/15","4/3","4/4","5/13","5/21","5/22","5/30","6/8","8/22","10/2","10/14","10/16","11/4","11/22","12/9","12/19","12/20","12/29"],
1406:["1/1","1/2","1/3","1/4","1/12","1/13","1/14","2/26","3/3","3/14","3/15","3/23","3/24","5/2","5/10","5/11","5/19","5/28","8/11","9/21","10/3","10/5","10/23","11/22","11/28","12/8","12/9","12/29"],
1407:["1/1","1/2","1/3","1/4","1/12","1/13","2/15","2/23","3/12","3/13","3/14","3/15","4/22","4/30","4/31","5/8","5/17","7/30","9/10","9/22","9/24","10/12","11/17","11/22","11/27","11/28","12/29"]
};
const INSURANCE = ["تأمین اجتماعی","بیمه سلامت","نیروهای مسلح","کمیته امداد","سایر بیمه‌ها","آزاد"];

// ---------- storage ----------
let cache = null;
let writeQueue = Promise.resolve();

async function loadBookings() {
  if (cache) return cache;
  try {
    cache = JSON.parse(await readFile(DATA_FILE, "utf8"));
    if (!cache || typeof cache !== "object" || Array.isArray(cache)) cache = {};
  } catch {
    cache = {};
  }
  return cache;
}

function persist() {
  const snapshot = JSON.stringify(cache, null, 2);
  writeQueue = writeQueue.then(async () => {
    await mkdir(DATA_DIR, { recursive: true });
    const tmp = DATA_FILE + ".tmp";
    await writeFile(tmp, snapshot, "utf8");
    await rename(tmp, DATA_FILE);
  });
  return writeQueue;
}

// Serialize mutations so double-booking checks cannot race.
let mutationQueue = Promise.resolve();
function mutate(fn) {
  const run = mutationQueue.then(fn, fn);
  mutationQueue = run.catch(() => {});
  return run;
}

// ---------- helpers ----------
function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024) throw new Error("body too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function validNationalCode(code) {
  if (!/^\d{10}$/.test(code) || /^(\d)\1{9}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(code[i]) * (10 - i);
  const r = sum % 11;
  return Number(code[9]) === (r < 2 ? r : 11 - r);
}

const faNum = (v) => Number(String(v).replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d)));

// ---------- notifications ----------
async function notify(booking) {
  const { familyName, mobile, nationalCode, trackingCode, insurance, address } = booking;
  // Email every booking to the center mailbox in a fixed format;
  // Muse watches that inbox and forwards each one to Telegram.
  const emailText = [
    "BOOKING-HASTEIKARIMAN",
    `scan: ${booking.scanName}`,
    `date: ${booking.dateFa}`,
    `time: ${booking.time}`,
    `familyName: ${familyName}`,
    `mobile: ${mobile}`,
    `nationalCode: ${nationalCode}`,
    `trackingCode: ${trackingCode}`,
    `insurance: ${insurance}`,
    `address: ${address || "-"}`,
  ].join("\n");
  const subject = `BOOKING-HASTEIKARIMAN ${booking.scanName} ${booking.dateFa} ${booking.time}`;
  try {
    await fetch("https://formsubmit.co/ajax/amooamiraitech@gmail.com", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ _subject: subject, message: emailText }),
      signal: AbortSignal.timeout(8000),
    });
  } catch { /* booking already stored */ }
  try {
    const fd = new URLSearchParams({ _subject: subject, message: emailText, _template: "table" });
    await fetch("https://formsubmit.co/amooamiraitech@gmail.com", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: fd.toString(),
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
  } catch { /* stored booking + cron Telegram forwarding remain the reliable route */ }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (token && chatId) {
    const text = [
      "نوبت جدید — پیشرو طب کریمان",
      `اسکن: ${booking.scanName}`,
      `روز: ${booking.dateFa}`,
      `ساعت: ${booking.time}`,
      `نام خانوادگی: ${familyName}`,
      `موبایل: ${mobile}`,
      `کد ملی: ${nationalCode}`,
      `کد رهگیری: ${trackingCode}`,
      `بیمه: ${insurance}`,
      address ? `آدرس: ${address}` : null,
    ].filter(Boolean).join("\n");
    try {
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text }),
        signal: AbortSignal.timeout(8000),
      });
    } catch { /* booking already stored */ }
  }
}

// ---------- API ----------
async function handleBook(req, res) {
  let b;
  try { b = await readJsonBody(req); }
  catch { return sendJson(res, 400, { ok: false, error: "اطلاعات ارسالی معتبر نیست." }); }

  const scan = SCANS[b.scan];
  if (!scan) return sendJson(res, 400, { ok: false, error: "نوع اسکن معتبر نیست." });
  if (!scan.slots.includes(b.time)) return sendJson(res, 400, { ok: false, error: "ساعت نوبت معتبر نیست." });
  const date = new Date(b.date + "T12:00:00Z");
  if (isNaN(date)) return sendJson(res, 400, { ok: false, error: "تاریخ نوبت معتبر نیست." });
  const dow = date.getUTCDay(); // 0 Sun .. 6 Sat; open Sun-Wed
  if (dow > 3) return sendJson(res, 400, { ok: false, error: "مرکز در این روز تعطیل است." });
  // Farvardin 1-14 + official holidays via Jalali calendar
  const parts = new Intl.DateTimeFormat("fa-IR-u-ca-persian", { year: "numeric", month: "numeric", day: "numeric", timeZone: "UTC" }).formatToParts(date);
  const jy = faNum(parts.find((p) => p.type === "year").value);
  const jm = faNum(parts.find((p) => p.type === "month").value);
  const jd = faNum(parts.find((p) => p.type === "day").value);
  if (jm === 1 && jd <= 14) return sendJson(res, 400, { ok: false, error: "مرکز از ۱ تا ۱۴ فروردین تعطیل است." });
  if ((HOLIDAYS[jy] || []).includes(jm + "/" + jd)) return sendJson(res, 400, { ok: false, error: "این روز تعطیل رسمی است و مرکز بسته است." });

  const familyName = String(b.familyName || "").trim();
  const mobile = String(b.mobile || "").replace(/\D/g, "");
  const nationalCode = String(b.nationalCode || "").replace(/\D/g, "");
  const trackingCode = String(b.trackingCode || "").trim();
  const insurance = INSURANCE.includes(b.insurance) ? b.insurance : "آزاد";
  const address = String(b.address || "").trim().slice(0, 300);
  if (familyName.length < 2) return sendJson(res, 400, { ok: false, error: "نام خانوادگی را وارد کنید." });
  if (!/^09\d{9}$/.test(mobile)) return sendJson(res, 400, { ok: false, error: "شماره موبایل معتبر نیست." });
  if (!validNationalCode(nationalCode)) return sendJson(res, 400, { ok: false, error: "کد ملی معتبر نیست." });
  if (!trackingCode) return sendJson(res, 400, { ok: false, error: "کد رهگیری را وارد کنید." });

  const booking = {
    scan: b.scan, scanName: scan.name, date: b.date, dateFa: String(b.dateFa || b.date),
    time: b.time, familyName, mobile, nationalCode, trackingCode, insurance, address,
    createdAt: new Date().toISOString(),
  };
  const key = `${b.scan}|${b.date}|${b.time}`;

  const result = await mutate(async () => {
    const store = await loadBookings();
    if (store[key]) return { status: 409, body: { ok: false, error: "این نوبت قبلاً رزرو شده است. روز دیگری را انتخاب کنید." } };
    store[key] = booking;
    await persist();
    return { status: 200, body: { ok: true, booking: { scanName: booking.scanName, dateFa: booking.dateFa, time: booking.time } } };
  });

  if (result.status === 200) await notify(booking);
  return sendJson(res, result.status, result.body);
}

async function handleList(req, res) {
  if (req.headers["x-admin-key"] !== ADMIN_KEY) {
    return sendJson(res, 401, { ok: false, error: "دسترسی مجاز نیست." });
  }
  if (req.method === "DELETE") {
    let body;
    try { body = await readJsonBody(req); } catch { body = {}; }
    const key = body && body.key;
    if (!key) return sendJson(res, 400, { ok: false, error: "کلید نوبت مشخص نیست." });
    await mutate(async () => {
      const store = await loadBookings();
      delete store[key];
      await persist();
    });
    return sendJson(res, 200, { ok: true });
  }
  if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "روش درخواست معتبر نیست." });
  const store = await loadBookings();
  const bookings = Object.entries(store).map(([key, value]) => ({ key, ...value }));
  bookings.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  return sendJson(res, 200, { ok: true, bookings });
}

// ---------- static ----------
const STATIC = {
  "/": "index.html",
  "/index.html": "index.html",
  "/admin.html": "admin.html",
  "/admin": "admin.html",
};

async function serveStatic(res, file) {
  try {
    const html = await readFile(path.join(ROOT, file));
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Length": html.length,
      "Cache-Control": "no-cache",
    });
    res.end(html);
  } catch {
    sendJson(res, 404, { ok: false, error: "یافت نشد." });
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    const pathname = decodeURIComponent(url.pathname);
    if (pathname === "/api/book") {
      if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "روش درخواست معتبر نیست." });
      return await handleBook(req, res);
    }
    if (pathname === "/api/list") return await handleList(req, res);
    if (pathname === "/healthz") return sendJson(res, 200, { ok: true });
    if (req.method === "GET" && STATIC[pathname]) return await serveStatic(res, STATIC[pathname]);
    return sendJson(res, 404, { ok: false, error: "یافت نشد." });
  } catch (err) {
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: "خطای سرور. لطفاً دوباره تلاش کنید یا با مرکز تماس بگیرید." });
  }
});

await loadBookings();
if (!existsSync(DATA_DIR)) await mkdir(DATA_DIR, { recursive: true }).catch(() => {});
server.listen(PORT, () => console.log(`pishro-teb-kariman listening on :${PORT}`));
