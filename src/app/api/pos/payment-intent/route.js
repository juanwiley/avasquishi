// POST /api/pos/payment-intent — start an in-person sale.
// Body: { items: [{ id: "<inventory uuid>", qty: 2 }, ...], pink: true|false }
//
// - Stall stock only (channel = 'stall' rows, 2026-12-05). Online stock is never touched.
// - pink: the follow-us "pink price" — each item with a pink_cents sells at that price;
//   items without one (scoops, $1 bin) stay at full price.
// - track_stock = false items (scoops, bins) are never out of stock.
//
// - Owner-only (requireAdmin).
// - Prices and stock come from Supabase via lib/pricing — the same code the web
//   checkout uses. The app sends only ids and quantities.
// - Out of stock / not enough stock / inactive → 409 with the problem lines; nothing
//   is charged. (Web checkout clamps; at the table the seller needs to know instead.)
// - Stock is NOT touched here. The stripe-webhook decrements it on
//   payment_intent.succeeded, keyed by metadata.source = "avasquishi-pos" and the cart
//   packed into pos_items_N ("inventory_item_id:qty:unit_cents", comma-joined, ≤500
//   chars per key as Stripe requires). Keep this format in sync with parsePosItems()
//   in supabase/functions/stripe-webhook/index.ts.
// - No offline mode (decided 2026-12-03): the app must reach this route to sell.
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getStripe } from "@/lib/stripe";
import { buildStallLines } from "@/lib/pos-cart";

export const dynamic = "force-dynamic";

const POS_SOURCE = "avasquishi-pos";
const META_VALUE_MAX = 500;

function packItems(lines) {
  const chunks = [];
  let cur = "";
  for (const l of lines) {
    const entry = `${l.id}:${l.qty}:${l.unitCents}`;
    if (cur && cur.length + 1 + entry.length > META_VALUE_MAX) {
      chunks.push(cur);
      cur = entry;
    } else {
      cur = cur ? `${cur},${entry}` : entry;
    }
  }
  if (cur) chunks.push(cur);
  return Object.fromEntries(chunks.map((c, i) => [`pos_items_${i}`, c]));
}

export async function POST(req) {
  const auth = await requireAdmin(req);
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => ({}));
  const pink = body?.pink === true;
  const cart = await buildStallLines(body?.items, pink);
  if (cart.error) {
    return NextResponse.json({ error: cart.error, ...(cart.problems ? { problems: cart.problems } : {}) }, { status: cart.status });
  }
  const { lines } = cart;

  const amount = lines.reduce((n, l) => n + l.lineCents, 0);

  try {
    const pi = await getStripe().paymentIntents.create({
      amount,
      currency: "usd",
      payment_method_types: ["card_present"],
      capture_method: "automatic",
      description: `AvaSquishi in-person sale (${lines.reduce((n, l) => n + l.qty, 0)} items)`,
      metadata: { source: POS_SOURCE, seller: auth.email, ...(pink ? { pink_price: "yes" } : {}), ...packItems(lines) },
    });
    return NextResponse.json(
      { id: pi.id, client_secret: pi.client_secret, amount, currency: "usd", lines },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("❌ POS payment intent error:", err);
    return NextResponse.json({ error: err?.raw?.message || err?.message || "Could not start the sale" }, { status: 500 });
  }
}
