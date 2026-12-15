// src/lib/pricing.js — server only.
// Trusted pricing + stock rows for anything that charges money (web checkout, POS).
// Moved verbatim from api/checkout/route.js on 2026-12-03 so the in-person POS
// prices sales exactly like the website does.
import { createClient } from "@supabase/supabase-js";

const TENANT_ID = process.env.AVASQUISHI_TENANT_ID || "c113bbab-4d77-46c4-a2a8-5f6cbe4bd48f";
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

// Cents helpers (DB stores cents as numeric with ".00")
export const toIntCents = (v) => {
  if (v == null) return 0;
  const n = typeof v === "string" ? parseFloat(v) : Number(v);
  return Number.isFinite(n) ? Math.round(n) : 0;
};

// Server-side unit price in cents: Supabase unit_amount less discount_percent
// (same rounding as the product page and cart).
export function serverUnitCents(invRow) {
  const list = toIntCents(invRow?.unit_amount);
  const pct = Number(invRow?.discount_percent);
  if (Number.isFinite(pct) && pct > 0) return Math.max(0, Math.round(list * (1 - pct / 100)));
  return list;
}

// Fetch inventory rows for oversell clamping.
// Primary: lookup by internal UUID (itemIds → WHERE id IN).
// Fallback: lookup by stripe_product_id for items where UUID was absent in metadata.
// channel: "web" (default — web checkout) or "stall" (POS). Each only sees its own rows.
export async function fetchInventoryRows(keys, { channel = "web" } = {}) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return new Map();
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  const itemIds = Array.from(new Set(keys.itemIds || [])).filter(Boolean);
  const productIds = Array.from(new Set(keys.productIds || [])).filter(Boolean);

  const map = new Map();

  const base = supabase
    .schema("wileypay")
    .from("inventory_items")
    .select("id, tenant_id, name, quantity, unit_amount, discount_percent, active, image_urls, stripe_price_id, stripe_product_id, pink_cents, track_stock, metadata")
    .eq("tenant_id", TENANT_ID)
    .eq("channel", channel);

  if (itemIds.length) {
    const { data, error } = await base.in("id", itemIds);
    if (error) {
      console.error("⚠️ fetchInventoryRows itemIds error:", error.message);
    } else {
      for (const r of data || []) {
        map.set(`id:${r.id}`, r);
        if (r.stripe_product_id) map.set(`prod:${r.stripe_product_id}`, r);
      }
    }
  }

  if (productIds.length) {
    const { data, error } = await base.in("stripe_product_id", productIds);
    if (error) {
      console.error("⚠️ fetchInventoryRows productIds error:", error.message);
    } else {
      for (const r of data || []) {
        map.set(`id:${r.id}`, r);
        if (r.stripe_product_id) map.set(`prod:${r.stripe_product_id}`, r);
      }
    }
  }

  return map;
}
