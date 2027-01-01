// GET/DELETE /api/list — reception list, gated by x-admin-key.
import { ADMIN_KEY, loadBookings, saveBookings, sendJson, readJsonBody } from "./_lib.js";

export default async function handler(req, res) {
  if (req.headers["x-admin-key"] !== ADMIN_KEY) {
    return sendJson(res, 401, { ok: false, error: "دسترسی مجاز نیست." });
  }
  if (req.method === "DELETE") {
    let body;
    try { body = await readJsonBody(req); } catch { body = {}; }
    const key = body && body.key;
    if (!key) return sendJson(res, 400, { ok: false, error: "کلید نوبت مشخص نیست." });
    const store = await loadBookings();
    delete store[key];
    await saveBookings(store);
    return sendJson(res, 200, { ok: true });
  }
  if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "روش درخواست معتبر نیست." });
  const store = await loadBookings();
  const bookings = Object.entries(store).map(([key, value]) => ({ key, ...value }));
  bookings.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  return sendJson(res, 200, { ok: true, bookings });
}
