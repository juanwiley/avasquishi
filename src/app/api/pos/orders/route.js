// GET /api/pos/orders            — recent sales (POS + web) for the POS refund screen
// GET /api/pos/orders?since=ISO  — every sale since that time (the POS sends local midnight for Today / 30 / 90 days)
// GET /api/pos/orders?all=1      — every sale (All time)
// GET /api/pos/orders?pi=pi_...  — one sale, used to confirm the webhook recorded it
// Cash sales (payment_method 'cash') have no payment_intent_id.
// Owner-only, read-only. "refunded" per line = units already restocked by refunds.
import { NextResponse } from "next/server";
import { requireAdmin, TENANT_ID } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export async function GET(req) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;
  const { supabase } = auth;
  const params = new URL(req.url).searchParams;
  const pi = params.get("pi");
  const sinceRaw = params.get("since");
  const all = params.get("all") === "1";
  const since = sinceRaw && !Number.isNaN(Date.parse(sinceRaw)) ? new Date(sinceRaw).toISOString() : null;

  let q = supabase
    .schema("wileypay")
    .from("orders")
    .select("id, created_at, channel, payment_method, status, payment_intent_id, item_subtotal_cents, total_cents, order_items ( item_id, qty, effective_price_cents )")
    .eq("tenant_id", TENANT_ID)
    .order("created_at", { ascending: false });
  q = pi ? q.eq("payment_intent_id", pi) : since ? q.gte("created_at", since).limit(1000) : all ? q.limit(1000) : q.limit(30);
  const { data: orders, error } = await q;
  if (error) return NextResponse.json({ error: `orders: ${error.message}` }, { status: 500 });

  const itemIds = [...new Set((orders || []).flatMap((o) => (o.order_items || []).map((i) => i.item_id)))];
  const orderIds = (orders || []).map((o) => o.id);

  const [{ data: items }, { data: refunds }] = await Promise.all([
    itemIds.length
      ? supabase.schema("wileypay").from("inventory_items").select("id, name").in("id", itemIds)
      : Promise.resolve({ data: [] }),
    orderIds.length
      ? supabase
          .schema("wileypay")
          .from("inventory_ledger")
          .select("item_id, change, note")
          .eq("ref_type", "refund")
          .in("note", orderIds.map((id) => `order ${id}`))
      : Promise.resolve({ data: [] }),
  ]);
  const names = new Map((items || []).map((i) => [i.id, i.name]));
  const refunded = new Map();
  for (const r of refunds || []) {
    const k = `${r.note.slice(6)}:${r.item_id}`;
    refunded.set(k, (refunded.get(k) || 0) + Number(r.change));
  }

  const out = (orders || []).map((o) => ({
    id: o.id,
    createdAt: o.created_at,
    channel: o.channel,
    paymentMethod: o.payment_method,
    status: o.status,
    paymentIntentId: o.payment_intent_id,
    totalCents: o.total_cents ?? o.item_subtotal_cents,
    lines: (o.order_items || []).map((i) => ({
      id: i.item_id,
      name: names.get(i.item_id) || "Item",
      qty: i.qty,
      unitCents: i.effective_price_cents,
      refunded: refunded.get(`${o.id}:${i.item_id}`) || 0,
    })),
  }));

  return NextResponse.json({ orders: out }, { headers: { "Cache-Control": "no-store" } });
}
