// Shared booking logic for Vercel serverless functions.
// Validation/holidays mirror server.mjs (ArvanCloud version).
// Storage: Vercel Blob when BLOB_READ_WRITE_TOKEN is set, otherwise
// in-memory (per-instance, best effort). The BOOKING-HASTEIKARIMAN email
// is the primary durable record; Muse forwards it to Telegram.

export const ADMIN_KEY = process.env.ADMIN_KEY || "Paziresh1405";

export const SCANS = {
  heart: { name: "اسکن قلب", slots: ["07:00"] },
  bone: { name: "اسکن استخوان", slots: ["10:00", "11:00"] },
  thyroid: { name: "اسکن تیروئید", slots: ["07:00"] },
  parathyroid: { name: "اسکن پاراتیروئید", slots: ["07:00"] },
  dmsa: { name: "اسکن کلیه DMSA", slots: ["07:00"] },
  dtpa: { name: "اسکن کلیه DTPA", slots: ["07:00"] },
  lung: { name: "اسکن ریه (پرفیوژن)", slots: ["07:00"] },
};

export const HOLIDAYS = {
  1405: ["1/1","1/2","1/3","1/4","1/12","1/13","1/25","3/6","3/14","3/15","4/3","4/4","5/13","5/21","5/22","5/30","6/8","8/22","10/2","10/14","10/16","11/4","11/22","12/9","12/19","12/20","12/29"],
  1406: ["1/1","1/2","1/3","1/4","1/12","1/13","1/14","2/26","3/3","3/14","3/15","3/23","3/24","5/2","5/10","5/11","5/19","5/28","8/11","9/21","10/3","10/5","10/23","11/22","11/28","12/8","12/9","12/29"],
  1407: ["1/1","1/2","1/3","1/4","1/12","1/13","2/15","2/23","3/12","3/13","3/14","3/15","4/22","4/30","4/31","5/8","5/17","7/30","9/10","9/22","9/24","10/12","11/17","11/22","11/27","11/28","12/29"],
};

export const INSURANCE = ["تأمین اجتماعی","بیمه سلامت","نیروهای مسلح","کمیته امداد","سایر بیمه‌ها","آزاد"];

export function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

export async function readJsonBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string" && req.body) return JSON.parse(req.body);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024) throw new Error("body too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function validNationalCode(code) {
  if (!/^\d{10}$/.test(code) || /^(\d)\1{9}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(code[i]) * (10 - i);
  const r = sum % 11;
  return Number(code[9]) === (r < 2 ? r : 11 - r);
}

const faNum = (v) => Number(String(v).replace(/[۰-۹]/g, (d) => "۰۱۲۳۴۵۶۷۸۹".indexOf(d)));

// Returns { booking, key } or { status, error }.
export function validateBooking(b) {
  const scan = SCANS[b && b.scan];
  if (!scan) return { status: 400, error: "نوع اسکن معتبر نیست." };
  if (!scan.slots.includes(b.time)) return { status: 400, error: "ساعت نوبت معتبر نیست." };
  const date = new Date(b.date + "T12:00:00Z");
  if (isNaN(date)) return { status: 400, error: "تاریخ نوبت معتبر نیست." };
  const dow = date.getUTCDay(); // 0 Sun .. 6 Sat; open Sun-Wed
  if (dow > 3) return { status: 400, error: "مرکز در این روز تعطیل است." };
  const parts = new Intl.DateTimeFormat("fa-IR-u-ca-persian", { year: "numeric", month: "numeric", day: "numeric", timeZone: "UTC" }).formatToParts(date);
  const jy = faNum(parts.find((p) => p.type === "year").value);
  const jm = faNum(parts.find((p) => p.type === "month").value);
  const jd = faNum(parts.find((p) => p.type === "day").value);
  if (jm === 1 && jd <= 14) return { status: 400, error: "مرکز از ۱ تا ۱۴ فروردین تعطیل است." };
  if ((HOLIDAYS[jy] || []).includes(jm + "/" + jd)) return { status: 400, error: "این روز تعطیل رسمی است و مرکز بسته است." };

  const familyName = String(b.familyName || "").trim();
  const mobile = String(b.mobile || "").replace(/\D/g, "");
  const nationalCode = String(b.nationalCode || "").replace(/\D/g, "");
  const trackingCode = String(b.trackingCode || "").trim();
  const insurance = INSURANCE.includes(b.insurance) ? b.insurance : "آزاد";
  const address = String(b.address || "").trim().slice(0, 300);
  if (familyName.length < 2) return { status: 400, error: "نام خانوادگی را وارد کنید." };
  if (!/^09\d{9}$/.test(mobile)) return { status: 400, error: "شماره موبایل معتبر نیست." };
  if (!validNationalCode(nationalCode)) return { status: 400, error: "کد ملی معتبر نیست." };
  if (!trackingCode) return { status: 400, error: "کد رهگیری را وارد کنید." };

  const booking = {
    scan: b.scan, scanName: scan.name, date: b.date, dateFa: String(b.dateFa || b.date),
    time: b.time, familyName, mobile, nationalCode, trackingCode, insurance, address,
    createdAt: new Date().toISOString(),
  };
  return { booking, key: `${b.scan}|${b.date}|${b.time}` };
}

// ---------- storage ----------
const BLOB_PATH = "bookings/bookings.json";
const memory = globalThis.__ptkBookings || (globalThis.__ptkBookings = {});

async function blobClient() {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return null;
  try {
    return await import("@vercel/blob");
  } catch {
    return null;
  }
}

export async function loadBookings() {
  const blob = await blobClient();
  if (!blob) return { ...memory };
  try {
    const { blobs } = await blob.list({ prefix: BLOB_PATH, limit: 1 });
    const found = blobs.find((x) => x.pathname === BLOB_PATH);
    if (!found) return {};
    const res = await fetch(found.url, { cache: "no-store" });
    if (!res.ok) return {};
    const data = await res.json();
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return { ...memory };
  }
}

export async function saveBookings(store) {
  Object.keys(memory).forEach((k) => delete memory[k]);
  Object.assign(memory, store);
  const blob = await blobClient();
  if (!blob) return false;
  try {
    await blob.put(BLOB_PATH, JSON.stringify(store), {
      access: "public",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
      cacheControlMaxAge: 0,
    });
    return true;
  } catch {
    return false;
  }
}

// ---------- notifications ----------
export async function notify(booking) {
  const { familyName, mobile, nationalCode, trackingCode, insurance, address } = booking;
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
  // Email is the primary record: try both FormSubmit routes.
  try {
    await fetch("https://formsubmit.co/ajax/amooamiraitech@gmail.com", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ _subject: subject, message: emailText }),
      signal: AbortSignal.timeout(8000),
    });
  } catch { /* fallback below */ }
  try {
    const fd = new URLSearchParams({ _subject: subject, message: emailText, _template: "table" });
    await fetch("https://formsubmit.co/amooamiraitech@gmail.com", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: fd.toString(),
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
  } catch { /* booking response still succeeds; list/cron remain backup */ }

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
    } catch { /* optional */ }
  }
}
