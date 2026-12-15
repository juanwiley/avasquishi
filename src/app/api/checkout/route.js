// apps/avasquishi/src/app/api/checkout/route.js
// - All line items sent as price_data — no catalog Stripe price ID references
// - Price comes from Supabase (unit_amount less discount_percent), never from the
//   client: the cart lives in localStorage, so its unit_amount can be edited.
//   Lines with no matching inventory row can't be priced and are dropped.
// - Oversell clamp: lookup by inventory_item_id (UUID) first, stripe_product_id as fallback
// - Shipping via inline shipping_rate_data from @/lib/shipping (flat rate under the free-shipping threshold)

import { NextResponse } from "next/server";
import { getStripe } from "@/lib/stripe";
import { quoteShipping, cartWeightOz } from "@/lib/shipping";
import { fetchInventoryRows, serverUnitCents } from "@/lib/pricing";

function originFromRequest(req) {
  const env = process.env.NEXT_PUBLIC_SITE_URL;
  if (env && /^https?:\/\//i.test(env)) return env.replace(/\/+$/, "");
  const proto = req.headers.get("x-forwarded-proto") || "http";
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  return `${proto}://${host}`;
}

// Build a lookup key to locate inventory rows for oversell clamp.
// All items are price_data — reads inventory_item_id (UUID) first,
// stripe_product_id as fallback.
function resolveLookupKey(raw) {
  const md = raw?.price_data?.product_data?.metadata || {};
  if (md.inventory_item_id) return { key: `id:${String(md.inventory_item_id)}` };
  if (md.stripe_product_id) return { key: `prod:${String(md.stripe_product_id)}` };
  return { key: undefined };
}

export async function POST(req) {
  try {
    const body = await req.json().catch(() => ({}));
    const incoming = Array.isArray(body?.items) ? body.items : [];
    const allowPromotionCodes = !!body?.allowPromotionCodes;
    if (!incoming.length) return NextResponse.json({ error: "Cart is empty" }, { status: 400 });

    const stripe = await getStripe();
    const urlBase = originFromRequest(req);

    // 1) Gather keys for a single inventory fetch.
    // inventory_item_id is primary; stripe_product_id used only when UUID is absent.
    const itemIds = [];
    const productIds = [];
    for (const raw of incoming) {
      const md = raw?.price_data?.product_data?.metadata || {};
      if (md.inventory_item_id) {
        itemIds.push(String(md.inventory_item_id));
      } else if (md.stripe_product_id) {
        productIds.push(String(md.stripe_product_id));
      }
    }
    const invMap = await fetchInventoryRows({ itemIds, productIds });

    // 2) Clamp quantities; compute shipping threshold subtotal
    const line_items = [];
    let subtotalForShipping = 0;
    const weightLines = [];
    let contactOnly = null;
    const clampNotes = [];

    for (const raw of incoming) {
      const requestedQty = Math.max(1, Number(raw?.quantity ?? 1));
      const { key } = resolveLookupKey(raw);
      const invRow = key ? invMap.get(key) : undefined;
      const stock = invRow && typeof invRow.quantity === "number" ? invRow.quantity : null;

      // No inventory row (or inactive) → no trusted price → drop the line.
      if (!invRow || invRow.active === false) {
        clampNotes.push(`Unpriceable/inactive: ${key || "no key"}`);
        continue;
      }

      // Oversize items (e.g. RMS Jumbo XL) can't be bought online: contact us for a quote.
      const md = invRow.metadata || {};
      if (md.contact_for_shipping === true || md.contact_for_shipping === "true") {
        contactOnly = invRow.name || key;
        continue;
      }

      let finalQty = requestedQty;
      if (stock != null) {
        if (stock <= 0) {
          finalQty = 0;
          clampNotes.push(`OOS: ${invRow?.name || key}`);
        } else if (requestedQty > stock) {
          finalQty = stock;
          clampNotes.push(`Clamped ${invRow?.name || key} ${requestedQty} → ${finalQty}`);
        }
      }

      if (finalQty > 0) {
        const unitCents = serverUnitCents(invRow);
        if (unitCents <= 0) {
          clampNotes.push(`Zero price: ${invRow.name || key}`);
          continue;
        }

        // Metadata comes from the inventory row, so reconciliation keys are trusted too.
        const productMetadata = { source: "avasquishi-cart", inventory_item_id: String(invRow.id) };
        if (invRow.stripe_product_id) productMetadata.stripe_product_id = String(invRow.stripe_product_id);

        const dbImage = Array.isArray(invRow.image_urls) && invRow.image_urls[0] ? invRow.image_urls[0] : null;
        const clientImages = raw?.price_data?.product_data?.images;

        line_items.push({
          price_data: {
            currency: "usd",
            unit_amount: unitCents,
            tax_behavior: "inclusive", // store prices include sales tax
            product_data: {
              name: String(invRow.name || raw?.price_data?.product_data?.name || "Item"),
              images: dbImage ? [dbImage] : Array.isArray(clientImages) ? clientImages : undefined,
              metadata: productMetadata,
            },
          },
          quantity: finalQty,
        });

        subtotalForShipping += unitCents * finalQty;
        weightLines.push({ weightOz: Number(md.weight_oz), qty: finalQty });
      }
    }

    if (contactOnly) {
      return NextResponse.json(
        { error: `${contactOnly} ships by quote. Please contact us at support@avasquishi.com.` },
        { status: 400 },
      );
    }
    if (line_items.length === 0) {
      return NextResponse.json({ error: "No valid line items to process" }, { status: 400 });
    }
    if (clampNotes.length) console.warn("⚠️ Oversell clamp:", clampNotes);

    // 3) Shipping via inline shipping_rate_data — not added to line_items
    const shippingQuote = quoteShipping({
      subtotalCents: subtotalForShipping,
      weightOz: cartWeightOz(weightLines),
    });
    if (shippingQuote.tooHeavy) {
      return NextResponse.json(
        { error: "This order is too large for online shipping. Please contact us at support@avasquishi.com for a quote." },
        { status: 400 },
      );
    }
    const shippingOption = {
      shipping_rate_data: {
        display_name: shippingQuote.label,
        type: "fixed_amount",
        fixed_amount: { amount: shippingQuote.amount, currency: "usd" },
        tax_behavior: "inclusive",
      },
    };

    // 4) Create checkout session
    const sessionParams = {
      mode: "payment",
      line_items,
      shipping_options: [shippingOption],
      allow_promotion_codes: allowPromotionCodes,
      success_url: `${urlBase}/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${urlBase}/cancel`,
      metadata: { source: "avasquishi-cart" },
      automatic_tax: process.env.NODE_ENV === "production" ? { enabled: true } : { enabled: false },
      shipping_address_collection: { allowed_countries: ["US"] },
    };

    console.log("➡️ Creating checkout with line_items:", JSON.stringify(line_items, null, 2));
    console.log("➡️ Shipping option:", JSON.stringify(shippingOption, null, 2));
    const session = await stripe.checkout.sessions.create(sessionParams);
    return NextResponse.json({ url: session.url }, { status: 200 });
  } catch (err) {
    const msg = err?.raw?.message || err?.message || "Unable to create checkout session";
    console.error("❌ Checkout session error:", err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
