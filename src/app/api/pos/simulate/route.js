// POST /api/pos/simulate — TEST MODE ONLY. Pays a POS PaymentIntent on Stripe's
// simulated server-driven reader, so /pos can be tried in a browser without an M2.
// Refuses outright when the server runs on a live key.
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getStripe } from "@/lib/stripe";
import { stripeMode, terminalLocationId } from "@/lib/terminal";

export const dynamic = "force-dynamic";

export async function POST(req) {
  if (stripeMode() !== "test") return NextResponse.json({ error: "Not available" }, { status: 404 });
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  const id = typeof body?.payment_intent_id === "string" ? body.payment_intent_id : "";
  if (!id.startsWith("pi_")) return NextResponse.json({ error: "payment_intent_id required" }, { status: 400 });

  try {
    const stripe = getStripe();
    const location = await terminalLocationId();
    const readers = await stripe.terminal.readers.list({ location, limit: 10 });
    let reader = readers.data.find((r) => r.device_type === "simulated_wisepos_e");
    if (!reader) {
      reader = await stripe.terminal.readers.create({ registration_code: "simulated-wpe", location, label: "POS simulator" });
    }
    await stripe.terminal.readers.processPaymentIntent(reader.id, { payment_intent: id });
    await stripe.testHelpers.terminal.readers.presentPaymentMethod(reader.id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err?.raw?.message || err?.message || "Simulation failed" }, { status: 500 });
  }
}
