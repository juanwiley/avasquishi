// POST /api/pos/refund — refund a sale (in-person or web) from the POS app.
// Body: { payment_intent_id, items?: [{ id: "<inventory uuid>", qty }] }
//   - no items → full refund; the webhook restocks every unit not yet restocked.
//   - items    → refunds those units at the price paid and puts them in
//                refund.metadata.restock_items; the webhook restocks exactly those.
// Stock is never changed here — only the stripe-webhook (charge.refunded) does that.
import { NextResponse } from "next/server";
import { requireAdmin, TENANT_ID } from "@/lib/admin-auth";
import { getStripe } from "@/lib/stripe";

export const dynamic = "force-dynamic";

export async function POST(req) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;
  const { supabase } = auth;

  const body = await req.json().catch(() => ({}));
  const piId = typeof body?.payment_intent_id === "string" ? body.payment_intent_id : "";
  if (!piId.startsWith("pi_")) return NextResponse.json({ error: "payment_intent_id required" }, { status: 400 });

  const { data: order, error: ordErr } = await supabase
    .schema("wileypay")
    .from("orders")
    .select("id, status, order_items ( item_id, qty, effective_price_cents )")
    .eq("tenant_id", TENANT_ID)
    .eq("payment_intent_id", piId)
    .maybeSingle();
  if (ordErr) return NextResponse.json({ error: `orders: ${ordErr.message}` }, { status: 500 });
  if (!order) return NextResponse.json({ error: "No recorded order for this payment" }, { status: 404 });
  if (order.status === "refunded") return NextResponse.json({ error: "Already fully refunded" }, { status: 409 });

  const params = { payment_intent: piId, metadata: { source: "avasquishi-pos", by: auth.email } };

  const items = Array.isArray(body?.items) ? body.items : [];
  if (items.length) {
    const byItem = new Map((order.order_items || []).map((oi) => [oi.item_id, oi]));
    const wanted = new Map();
    for (const it of items) {
      const qty = Number(it?.qty);
      const oi = byItem.get(it?.id);
      if (!oi || !Number.isInteger(qty) || qty <= 0) {
        return NextResponse.json({ error: "Each refund item must be on the order with a qty above 0" }, { status: 400 });
      }
      wanted.set(oi.item_id, (wanted.get(oi.item_id) || 0) + qty);
    }
    // Units already refunded (restocked by the webhook; note = "order <id>").
    const { data: prior, error: priorErr } = await supabase
      .schema("wileypay")
      .from("inventory_ledger")
      .select("item_id, change")
      .eq("ref_type", "refund")
      .eq("note", `order ${order.id}`);
    if (priorErr) return NextResponse.json({ error: `ledger: ${priorErr.message}` }, { status: 500 });
    const already = new Map();
    for (const p of prior || []) already.set(p.item_id, (already.get(p.item_id) || 0) + Number(p.change));

    let amount = 0;
    for (const [id, qty] of wanted) {
      const oi = byItem.get(id);
      if (qty > oi.qty - (already.get(id) || 0)) {
        return NextResponse.json({ error: "Refund qty is more than is left to refund" }, { status: 400 });
      }
      amount += qty * oi.effective_price_cents;
    }
    params.amount = amount;
    params.metadata.restock_items = [...wanted].map(([id, q]) => `${id}:${q}`).join(",");
  }

  try {
    const refund = await getStripe().refunds.create(params);
    return NextResponse.json({ id: refund.id, status: refund.status, amount: refund.amount });
  } catch (err) {
    console.error("❌ POS refund error:", err);
    return NextResponse.json({ error: err?.raw?.message || err?.message || "Refund failed" }, { status: 500 });
  }
}
