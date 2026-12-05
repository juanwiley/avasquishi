// GET /api/pos/catalog — the stall's products for the in-person POS app, with live
// STALL stock. Owner-only.
// Since 2026-12-05 the stall has its own rows (channel = 'stall'): own names, prices,
// pink prices and counts. The website's rows (channel = 'web') are never returned here.
// Also returns mode (live/test) and the Terminal locationId readers connect under.
import { NextResponse } from "next/server";
import { requireAdmin, TENANT_ID } from "@/lib/admin-auth";
import { serverUnitCents } from "@/lib/pricing";
import { stripeMode, terminalLocationId } from "@/lib/terminal";

export const dynamic = "force-dynamic";

export async function GET(req) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  const { data, error } = await auth.supabase
    .schema("wileypay")
    .from("inventory_items")
    .select("id, name, unit_amount, discount_percent, pink_cents, quantity, track_stock, image_urls, category")
    .eq("tenant_id", TENANT_ID)
    .eq("channel", "stall")
    .eq("active", true);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const products = (data || [])
    .map((r) => {
      const tracked = r.track_stock !== false;
      const stock = tracked ? Math.max(0, Number(r.quantity) || 0) : null;
      return {
        id: r.id,
        name: r.name,
        priceCents: serverUnitCents(r),
        pinkCents: r.pink_cents > 0 ? Number(r.pink_cents) : null,
        tracked,
        stock,
        soldOut: tracked && stock <= 0,
        image: r.image_urls?.[0] || null,
        category: r.category || "Other",
      };
    })
    .sort((a, b) => a.priceCents - b.priceCents || a.name.localeCompare(b.name));

  let locationId = null;
  try {
    locationId = await terminalLocationId();
  } catch (err) {
    console.error("terminal location lookup failed:", err?.message || err);
  }

  return NextResponse.json(
    { products, mode: stripeMode(), locationId, seller: auth.email },
    { headers: { "Cache-Control": "no-store" } },
  );
}
