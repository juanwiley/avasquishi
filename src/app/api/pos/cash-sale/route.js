// POST /api/pos/cash-sale — record a cash or Venmo sale at the stall. Stripe is never involved.
// Body: { items: [{ id, qty }], pink: true|false, ref: "<uuid made by the app per sale>", method: "cash"|"venmo" }
// - Same prices and checks as card sales (lib/pos-cart).
// - wileypay.record_cash_sale() writes the order (payment_method 'cash') and decrements
//   stall stock with the same decrement function the card webhook uses, atomically and
//   under a row lock (a race with another sale → 409, nothing recorded).
// - ref makes retries safe: the same ref returns the same order, stock moves once.
// Owner-only.
import { NextResponse } from "next/server";
import { requireAdmin, TENANT_ID } from "@/lib/admin-auth";
import { buildStallLines } from "@/lib/pos-cart";

export const dynamic = "force-dynamic";

export async function POST(req) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  const ref = typeof body?.ref === "string" ? body.ref.trim() : "";
  if (!/^[0-9a-zA-Z_-]{8,80}$/.test(ref)) return NextResponse.json({ error: "ref required" }, { status: 400 });
  const method = body?.method === "venmo" ? "venmo" : "cash";

  // Already recorded (retry after a dropped connection)? Return it; stock moved once.
  const { data: prior } = await auth.supabase
    .schema("wileypay")
    .from("orders")
    .select("id, item_subtotal_cents")
    .eq("tenant_id", TENANT_ID)
    .eq("cash_ref", `cash_${ref}`)
    .maybeSingle();
  if (prior) return NextResponse.json({ orderId: prior.id, amount: prior.item_subtotal_cents, repeat: true });

  const cart = await buildStallLines(body?.items, body?.pink === true);
  if (cart.error) {
    return NextResponse.json({ error: cart.error, ...(cart.problems ? { problems: cart.problems } : {}) }, { status: cart.status });
  }
  const { lines } = cart;
  const amount = lines.reduce((n, l) => n + l.lineCents, 0);

  const { data: orderId, error } = await auth.supabase.schema("wileypay").rpc("record_cash_sale", {
    p_tenant_id: TENANT_ID,
    p_cash_ref: `cash_${ref}`,
    p_lines: lines.map((l) => ({ id: l.id, qty: l.qty, unit_cents: l.unitCents })),
    p_seller: auth.email,
    p_method: method,
  });
  if (error) {
    const stock = /not enough stock|not for sale/.test(error.message);
    if (!stock) console.error("❌ cash sale error:", error.message);
    return NextResponse.json({ error: stock ? error.message : "Couldn't record the sale" }, { status: stock ? 409 : 500 });
  }
  return NextResponse.json({ orderId, amount, lines, method }, { headers: { "Cache-Control": "no-store" } });
}
