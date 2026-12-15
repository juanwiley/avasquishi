// src/lib/product.js
// One product model for every screen (cards, product page, rails, cart).
// Price, stock and badge rules live here and nowhere else.
//
// Source of truth is the Supabase inventory row (see CLAUDE.md). There is no
// sale_price column: a sale is `discount_percent` off `unit_amount`.
import { isLowStock, lowStockThreshold } from "@/lib/stock";

export const NEW_DAYS = 14;

// Effective unit price in cents. Same rounding as /api/checkout.
export function effectivePriceCents(row) {
  const list = Math.round(Number(row?.unit_amount ?? 0));
  const pct = Number(row?.discount_percent);
  return Number.isFinite(pct) && pct > 0 ? Math.max(0, Math.round(list * (1 - pct / 100))) : list;
}

// Product copy from Stripe often ends with "...fans.Contents: 2 Big Oreo" (no
// space). Split the prose from the "Contents:" list so it can render on its own line.
export function splitDescription(desc = "") {
  const text = String(desc || "").trim();
  const m = text.match(/^(.*?)\s*Contents:\s*(.+)$/is);
  if (!m) return { text, contents: "" };
  return { text: m[1].trim(), contents: m[2].trim() };
}

// Normalize an inventory row into the shape every screen renders from.
export function toProduct(row) {
  if (!row) return null;
  const stock = Math.max(0, Math.round(Number(row.quantity ?? 0)));
  const pct = Number(row.discount_percent);
  const discountPercent = Number.isFinite(pct) && pct > 0 ? pct : null;
  const created = row.created_at ? new Date(row.created_at).getTime() : NaN;
  const { text: blurb, contents } = splitDescription(row.description);
  return {
    id: row.id, // inventory UUID
    stripeProductId: row.stripe_product_id || null,
    path: row.stripe_product_id ? `/products/${row.stripe_product_id}` : null,
    name: row.name || "",
    // blurb = prose only; contents = what's in the package ("" if none listed);
    // description = both, with the missing space fixed (for meta tags / SEO).
    blurb,
    contents,
    description: contents ? `${blurb} Contents: ${contents}`.trim() : blurb,
    images: Array.isArray(row.image_urls) ? row.image_urls.filter(Boolean) : [],
    active: row.active !== false,
    listPriceCents: Math.round(Number(row.unit_amount ?? 0)),
    priceCents: effectivePriceCents(row),
    discountPercent,
    stock,
    soldOut: stock <= 0,
    lowStock: isLowStock(stock, row.restock_threshold),
    lowThreshold: lowStockThreshold(row.restock_threshold),
    isNew: Number.isFinite(created) && (Date.now() - created) / 86400000 <= NEW_DAYS,
    createdAt: row.created_at || null,
    relatedIds: Array.isArray(row.related_ids) ? row.related_ids.filter(Boolean) : [],
    // Versions: each version is its own row (own stock, price, images, Stripe product).
    // Rows sharing metadata.group form one product with a version picker.
    group: row.metadata?.group || null,
    groupName: row.metadata?.group_name || null,
    variant: row.metadata?.variant || null,
    imageAlts: Array.isArray(row.metadata?.image_alts) ? row.metadata.image_alts : [],
    seoTitle: row.metadata?.seo_title || null,
    seoDescription: row.metadata?.seo_description || null,
    variantOrder: Number(row.metadata?.order ?? 0),
    weightOz: Number(row.metadata?.weight_oz) > 0 ? Number(row.metadata.weight_oz) : null,
    // Too big/heavy for flat online shipping: shown, but bought by contacting us for a quote.
    contactForShipping: row.metadata?.contact_for_shipping === true || row.metadata?.contact_for_shipping === "true",
    sku: row.sku || null,
  };
}

// Collapse versions of the same product into one card for grids and rails.
// The card shows the group name, the cheapest price and a version count; it
// links to the first in-stock version. Stock/cart logic never uses this object.
export function collapseGroups(list = []) {
  const seen = new Map();
  const out = [];
  for (const p of list) {
    if (!p.group) { out.push(p); continue; }
    let g = seen.get(p.group);
    if (!g) {
      g = { members: [] };
      seen.set(p.group, g);
      out.push(g);
    }
    g.members.push(p);
  }
  return out.map((g) => {
    if (!g.members) return g;
    const m = [...g.members].sort((a, b) => a.variantOrder - b.variantOrder);
    const lead = m.find((v) => !v.soldOut) || m[0];
    const inStock = m.filter((v) => !v.soldOut);
    const prices = (inStock.length ? inStock : m).map((v) => v.priceCents);
    return {
      ...lead,
      isGroup: true,
      name: lead.groupName || lead.name,
      blurb: "",
      variants: m,
      versionCount: m.length,
      priceCents: Math.min(...prices),
      priceMaxCents: Math.max(...prices),
      soldOut: inStock.length === 0,
      lowStock: false,
      discountPercent: null,
    };
  });
}

// Badges in display order. Sold out suppresses the others.
export function productBadges(p) {
  if (!p) return [];
  if (p.soldOut) return [{ kind: "out", label: "Sold out" }];
  const out = [];
  if (p.discountPercent) out.push({ kind: "sale", label: `${Math.round(p.discountPercent)}% off` });
  if (p.lowStock) out.push({ kind: "low", label: `Only ${p.stock} left` });
  if (p.isNew) out.push({ kind: "new", label: "New" });
  return out;
}

// What a cart line needs. `stock` caps how many can be added.
export function toCartItem(p) {
  return {
    id: p.stripeProductId || p.id,
    inventory_item_id: p.id,
    stripe_product_id: p.stripeProductId,
    name: p.name,
    description: p.blurb,
    image_url: p.images[0] || "/placeholder.png",
    currency: "usd",
    unit_amount: p.listPriceCents,
    discount_percent: p.discountPercent ?? 0,
    sale_price: 0,
    stock: p.stock,
    weight_oz: p.weightOz,
  };
}
