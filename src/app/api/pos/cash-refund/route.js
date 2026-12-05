// POST /api/pos/cash-refund — refund a cash sale: puts the stock back. Stripe is never
// involved; hand the cash back yourself.
// Body: { order_id, items?: [{ id, qty }] } — no items → refund everything left.
// wileypay.refund_cash_sale() restocks with the same restock function card refunds use
// and writes the same ledger shape (ref_type 'refund', note 'order <id>'). Owner-only.
import { NextResponse } from "next/server";
import { requireAdmin, TENANT_ID } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export async function POST(req) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  const orderId = typeof body?.order_id === "string" ? body.order_id : "";
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) return NextResponse.json({ error: "order_id required" }, { status: 400 });

  let items = null;
  if (Array.isArray(body?.items) && body.items.length) {
    items = [];
    for (const it of body.items) {
      const qty = Number(it?.qty);
      if (typeof it?.id !== "string" || !Number.isInteger(qty) || qty <= 0) {
        return NextResponse.json({ error: "Each refund item needs an id and a qty above 0" }, { status: 400 });
      }
      items.push({ id: it.id, qty });
    }
  }

  const { data, error } = await auth.supabase.schema("wileypay").rpc("refund_cash_sale", {
    p_tenant_id: TENANT_ID,
    p_order_id: orderId,
    p_items: items,
    p_actor: auth.email,
  });
  if (error) {
    const known = /not a cash sale|already fully refunded|more than is left|nothing to refund/.test(error.message);
    if (!known) console.error("❌ cash refund error:", error.message);
    return NextResponse.json({ error: known ? error.message : "Couldn't refund" }, { status: known ? 400 : 500 });
  }
  return NextResponse.json({ restocked: data });
}
