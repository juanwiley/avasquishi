// src/lib/shipping.js
// Single source of truth for shipping. Used by the cart (display), the product
// page, and /api/checkout (the amount Stripe actually charges).
//
// Model: cart weight -> USPS Ground Advantage-style weight tier. Item weights are
// ESTIMATES stored per product in Supabase (inventory_items.metadata.weight_oz,
// listing weight + ~15% for packaging); the checkout always recomputes them
// server-side, never from the browser.
//
// Rates: derived from official USPS Notice 123 (pe.usps.com/text/dmm300/Notice123.htm, effective
// 2026-10-04), "USPS Ground Advantage, Commercial-Parcels", ZONE 6 column (a
// middle-of-the-country assumption: the zone isn't known until the customer enters
// an address at Stripe), rounded to whole dollars with an $8.00 minimum to stay near
// market for single dumplings (rounds to within about $0.20 of USPS cost). Update WEIGHT_TIERS when USPS changes prices or if you
// buy labels at retail rates / a different zone; nothing else needs to change.

export const FREE_SHIPPING_THRESHOLD_CENTS = 4000; // free at $40+ (carts within the tier table)
export const DEFAULT_ITEM_OZ = 6; // used when a product has no weight_oz yet
export const PACKAGING_OZ = 3; // box/mailer + tape, once per order

// [max cart weight in oz, rate in cents, label]. Heavier than the last tier = no online quote.
export const WEIGHT_TIERS = [
  [15.999, 800, "Under 1 lb"],
  [16, 1000, "1 lb"],
  [32, 1200, "Over 1 lb, up to 2 lb"],
  [48, 1400, "Over 2 lb, up to 3 lb"],
  [64, 1600, "Over 3 lb, up to 4 lb"],
  [80, 1700, "Over 4 lb, up to 5 lb"],
];
export const MAX_ONLINE_OZ = WEIGHT_TIERS[WEIGHT_TIERS.length - 1][0];
export const LOWEST_RATE_CENTS = WEIGHT_TIERS[0][1];

// Estimated packed weight (oz) of a cart: sum(item oz x qty) + packaging.
// lines: [{ weightOz, qty }]
export function cartWeightOz(lines = []) {
  const items = lines.reduce((sum, l) => {
    const w = Number(l?.weightOz);
    const oz = Number.isFinite(w) && w > 0 ? w : DEFAULT_ITEM_OZ;
    return sum + oz * Math.max(1, Number(l?.qty) || 1);
  }, 0);
  return items > 0 ? items + PACKAGING_OZ : 0;
}

// Returns { label, amount, tooHeavy } where amount is in cents.
export function quoteShipping({ subtotalCents, weightOz }) {
  const oz = Number(weightOz) || 0;
  if (oz > MAX_ONLINE_OZ) return { label: "Contact us for a shipping quote", amount: 0, tooHeavy: true };
  if (Number(subtotalCents) >= FREE_SHIPPING_THRESHOLD_CENTS) return { label: "Free Shipping", amount: 0, tooHeavy: false };
  const tier = WEIGHT_TIERS.find(([max]) => oz <= max) || WEIGHT_TIERS[0];
  return { label: "Standard Shipping (USPS Ground Advantage)", amount: tier[1], tooHeavy: false };
}

// Cents still needed to reach free shipping (0 once qualified).
export function centsUntilFreeShipping(itemsSubtotalCents) {
  return Math.max(0, FREE_SHIPPING_THRESHOLD_CENTS - Number(itemsSubtotalCents || 0));
}
