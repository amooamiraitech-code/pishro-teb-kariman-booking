import { getStore } from "@netlify/blobs";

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

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8" },
});

function validNationalCode(code) {
  if (!/^\d{10}$/.test(code) || /^(\d)\1{9}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(code[i]) * (10 - i);
  const r = sum % 11;
  return Number(code[9]) === (r < 2 ? r : 11 - r);
}

export default async (req) => {
  if (req.method !== "POST") return json(405, { ok: false, error: "روش درخواست معتبر نیست." });
  let b;
  try { b = await req.json(); } catch { return json(400, { ok: false, error: "اطلاعات ارسالی معتبر نیست." }); }

  const scan = SCANS[b.scan];
  if (!scan) return json(400, { ok: false, error: "نوع اسکن معتبر نیست." });
  if (!scan.slots.includes(b.time)) return json(400, { ok: false, error: "ساعت نوبت معتبر نیست." });
  const date = new Date(b.date + "T12:00:00Z");
  if (isNaN(date)) return json(400, { ok: false, error: "تاریخ نوبت معتبر نیست." });
  const dow = date.getUTCDay(); // 0 Sun .. 6 Sat; open Sun-Wed
  if (dow > 3) return json(400, { ok: false, error: "مرکز در این روز تعطیل است." });
  // Farvardin 1-14 check via Jalali calendar
  const parts = new Intl.DateTimeFormat("fa-IR-u-ca-persian", { year:"numeric", month: "numeric", day: "numeric", timeZone: "UTC" }).formatToParts(date);
  const jy = Number(parts.find(p => p.type === "year").value.replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
  const jm = Number(parts.find(p => p.type === "month").value.replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
  const jd = Number(parts.find(p => p.type === "day").value.replace(/[۰-۹]/g, d => "۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
  if (jm === 1 && jd <= 14) return json(400, { ok: false, error: "مرکز از ۱ تا ۱۴ فروردین تعطیل است." });
  if ((HOLIDAYS[jy]||[]).includes(jm + "/" + jd)) return json(400, { ok: false, error: "این روز تعطیل رسمی است و مرکز بسته است." });

  const familyName = String(b.familyName || "").trim();
  const mobile = String(b.mobile || "").replace(/\D/g, "");
  const nationalCode = String(b.nationalCode || "").replace(/\D/g, "");
  const trackingCode = String(b.trackingCode || "").trim();
  const insurance = INSURANCE.includes(b.insurance) ? b.insurance : "آزاد";
  const address = String(b.address || "").trim().slice(0, 300);
  if (familyName.length < 2) return json(400, { ok: false, error: "نام خانوادگی را وارد کنید." });
  if (!/^09\d{9}$/.test(mobile)) return json(400, { ok: false, error: "شماره موبایل معتبر نیست." });
  if (!validNationalCode(nationalCode)) return json(400, { ok: false, error: "کد ملی معتبر نیست." });
  if (!trackingCode) return json(400, { ok: false, error: "کد رهگیری را وارد کنید." });

  const booking = {
    scan: b.scan, scanName: scan.name, date: b.date, dateFa: String(b.dateFa || b.date),
    time: b.time, familyName, mobile, nationalCode, trackingCode, insurance, address,
    createdAt: new Date().toISOString(),
  };
  const key = `${b.scan}|${b.date}|${b.time}`;
  const store = getStore("bookings");
  const existing = await store.get(key, { type: "json" });
  if (existing) return json(409, { ok: false, error: "این نوبت قبلاً رزرو شده است. روز دیگری را انتخاب کنید." });
  await store.setJSON(key, booking);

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
  try {
    await fetch("https://formsubmit.co/ajax/amooamiraitech@gmail.com", {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ _subject: `BOOKING-HASTEIKARIMAN ${booking.scanName} ${booking.dateFa} ${booking.time}`, message: emailText }),
    });
  } catch { /* booking already stored */ }
  try {
    const fd = new URLSearchParams({ _subject: `BOOKING-HASTEIKARIMAN ${booking.scanName} ${booking.dateFa} ${booking.time}`, message: emailText, _template: "table" });
    await fetch("https://formsubmit.co/amooamiraitech@gmail.com", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: fd.toString(), redirect: "manual" });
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
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text }),
      });
    } catch { /* booking already stored */ }
  }
  return json(200, { ok: true, booking: { scanName: booking.scanName, dateFa: booking.dateFa, time: booking.time } });
};
