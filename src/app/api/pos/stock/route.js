// POST /api/pos/stock — set the stall count for one item (POS "Stock" tab: +/− then Update).
// Body: { id: "<stall inventory uuid>", quantity: 3 }. Owner-only.
// Stall rows only (the DB function refuses web rows and uncounted items like scoops),
// so the website's stock can't be changed from here. Each change is written to
// inventory_ledger as reason 'adjustment' with who made it.
import { NextResponse } from "next/server";
import { requireAdmin, TENANT_ID } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export async function POST(req) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  const id = typeof body?.id === "string" ? body.id.trim() : "";
  const quantity = Number(body?.quantity);
  if (!id || !Number.isInteger(quantity) || quantity < 0 || quantity > 9999) {
    return NextResponse.json({ error: "Need an item id and a count from 0 to 9999" }, { status: 400 });
  }

  const { data, error } = await auth.supabase.schema("wileypay").rpc("set_stall_stock", {
    p_id: id,
    p_tenant_id: TENANT_ID,
    p_quantity: quantity,
    p_actor: auth.email,
  });
  if (error) {
    const known = /not a counted stall item|quantity must be/.test(error.message);
    return NextResponse.json({ error: known ? error.message : "Couldn't save the count" }, { status: known ? 400 : 500 });
  }
  return NextResponse.json({ id, quantity: data }, { headers: { "Cache-Control": "no-store" } });
}
