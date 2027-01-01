// POST /api/book — Vercel serverless booking endpoint.
import { loadBookings, saveBookings, validateBooking, notify, sendJson, readJsonBody } from "./_lib.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "روش درخواست معتبر نیست." });
  let b;
  try { b = await readJsonBody(req); }
  catch { return sendJson(res, 400, { ok: false, error: "اطلاعات ارسالی معتبر نیست." }); }

  const { booking, key, status, error } = validateBooking(b);
  if (error) return sendJson(res, status, { ok: false, error });

  const store = await loadBookings();
  if (store[key]) {
    return sendJson(res, 409, { ok: false, error: "این نوبت قبلاً رزرو شده است. روز دیگری را انتخاب کنید." });
  }
  store[key] = booking;
  await saveBookings(store);
  await notify(booking); // email BOOKING-HASTEIKARIMAN is the primary record
  return sendJson(res, 200, {
    ok: true,
    booking: { scanName: booking.scanName, dateFa: booking.dateFa, time: booking.time },
  });
}
