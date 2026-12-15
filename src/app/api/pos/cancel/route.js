// POST /api/pos/cancel — abandon an in-person sale before the card is charged.
// Body: { payment_intent_id }. Owner-only; only cancels POS PaymentIntents.
// Nothing to undo in Supabase: stock only moves when a payment succeeds.
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getStripe } from "@/lib/stripe";

export const dynamic = "force-dynamic";

export async function POST(req) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  const id = typeof body?.payment_intent_id === "string" ? body.payment_intent_id : "";
  if (!id.startsWith("pi_")) return NextResponse.json({ error: "payment_intent_id required" }, { status: 400 });

  try {
    const stripe = getStripe();
    const pi = await stripe.paymentIntents.retrieve(id);
    if (pi.metadata?.source !== "avasquishi-pos") {
      return NextResponse.json({ error: "Not an in-person sale" }, { status: 400 });
    }
    if (pi.status === "succeeded") {
      return NextResponse.json({ error: "Already paid — refund it instead" }, { status: 409 });
    }
    if (pi.status === "canceled") return NextResponse.json({ id, status: "canceled" });
    const canceled = await stripe.paymentIntents.cancel(id);
    return NextResponse.json({ id, status: canceled.status });
  } catch (err) {
    console.error("❌ POS cancel error:", err);
    return NextResponse.json({ error: err?.raw?.message || err?.message || "Cancel failed" }, { status: 500 });
  }
}
