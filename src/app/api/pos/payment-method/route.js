// POST /api/pos/payment-method — relabel a stall sale as cash or Venmo.
// Body: { order_id, method: "cash"|"venmo" }. Only cash/Venmo stall sales; stock is untouched.
// Owner-only.
import { NextResponse } from "next/server";
import { requireAdmin, TENANT_ID } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export async function POST(req) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  const orderId = typeof body?.order_id === "string" ? body.order_id : "";
  const method = body?.method;
  if (!/^[0-9a-f-]{36}$/i.test(orderId) || !["cash", "venmo"].includes(method)) {
    return NextResponse.json({ error: "order_id and method (cash or venmo) required" }, { status: 400 });
  }
  const { data, error } = await auth.supabase.schema("wileypay").rpc("set_order_payment_method", {
    p_tenant_id: TENANT_ID,
    p_order_id: orderId,
    p_method: method,
  });
  if (error) {
    const known = /only cash or venmo/.test(error.message);
    if (!known) console.error("payment-method error:", error.message);
    return NextResponse.json({ error: known ? error.message : "Couldn't change the payment type" }, { status: known ? 409 : 500 });
  }
  return NextResponse.json({ orderId, method: data }, { headers: { "Cache-Control": "no-store" } });
}
