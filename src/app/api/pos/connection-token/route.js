// POST /api/pos/connection-token — Stripe Terminal SDK connection token (M2 / Tap to Pay).
// Owner-only: a connection token lets the app talk to readers on this Stripe account.
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getStripe } from "@/lib/stripe";

export const dynamic = "force-dynamic";

export async function POST(req) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;
  try {
    const token = await getStripe().terminal.connectionTokens.create();
    return NextResponse.json({ secret: token.secret }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("❌ connection token error:", err);
    return NextResponse.json({ error: err?.raw?.message || err?.message || "Connection token failed" }, { status: 500 });
  }
}
