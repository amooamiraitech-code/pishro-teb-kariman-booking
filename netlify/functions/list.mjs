import { getStore } from "@netlify/blobs";

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8" },
});

export default async (req) => {
  const adminKey = process.env.ADMIN_KEY;
  if (!adminKey || req.headers.get("x-admin-key") !== adminKey) {
    return json(401, { ok: false, error: "دسترسی مجاز نیست." });
  }
  const store = getStore("bookings");
  if (req.method === "DELETE") {
    const { key } = await req.json().catch(() => ({}));
    if (!key) return json(400, { ok: false, error: "کلید نوبت مشخص نیست." });
    await store.delete(key);
    return json(200, { ok: true });
  }
  if (req.method !== "GET") return json(405, { ok: false, error: "روش درخواست معتبر نیست." });
  const { blobs } = await store.list();
  const bookings = [];
  for (const { key } of blobs) {
    const value = await store.get(key, { type: "json" });
    if (value) bookings.push({ key, ...value });
  }
  bookings.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  return json(200, { ok: true, bookings });
};
