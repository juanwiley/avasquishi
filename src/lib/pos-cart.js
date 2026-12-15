// src/lib/pos-cart.js — server only. Turns a POS cart into priced, stock-checked lines.
// Shared by card sales (/api/pos/payment-intent) and cash sales (/api/pos/cash-sale)
// so both charge exactly the same prices and refuse the same things.
//
// items: [{ id: "<stall inventory uuid>", qty }], pink: follow-us "pink price".
// Returns { lines } or { status, error, problems? }.
// - Stall rows only (channel = 'stall'); web rows are "not for sale" here.
// - pink → each item with pink_cents sells at that price; others stay full price.
// - track_stock = false items (scoops, $1 bin) are never out of stock.
import { fetchInventoryRows, serverUnitCents } from "@/lib/pricing";

const MAX_LINES = 100;

export async function buildStallLines(rawItems, pink) {
  const raw = Array.isArray(rawItems) ? rawItems : [];
  const wanted = new Map();
  for (const it of raw) {
    const id = typeof it?.id === "string" ? it.id.trim() : "";
    const qty = Number(it?.qty);
    if (!id || !Number.isInteger(qty) || qty <= 0) {
      return { status: 400, error: "Each item needs an id and a whole-number qty above 0" };
    }
    wanted.set(id, (wanted.get(id) || 0) + qty);
  }
  if (!wanted.size) return { status: 400, error: "Cart is empty" };
  if (wanted.size > MAX_LINES) return { status: 400, error: "Too many different items in one sale" };

  const invMap = await fetchInventoryRows({ itemIds: [...wanted.keys()] }, { channel: "stall" });

  const lines = [];
  const problems = [];
  for (const [id, qty] of wanted) {
    const row = invMap.get(`id:${id}`);
    if (!row || row.active === false) {
      problems.push({ id, name: row?.name || null, reason: "not for sale" });
      continue;
    }
    const stock = typeof row.quantity === "number" ? row.quantity : Number(row.quantity);
    if (row.track_stock !== false && (!Number.isFinite(stock) || stock < qty)) {
      problems.push({ id, name: row.name, reason: stock > 0 ? "not enough stock" : "sold out", stock: Math.max(0, stock || 0), requested: qty });
      continue;
    }
    const unitCents = pink === true && row.pink_cents > 0 ? Number(row.pink_cents) : serverUnitCents(row);
    if (unitCents <= 0) {
      problems.push({ id, name: row.name, reason: "no price" });
      continue;
    }
    lines.push({ id, name: row.name, qty, unitCents, lineCents: unitCents * qty });
  }

  if (problems.length) return { status: 409, error: "Some items can't be sold", problems };
  return { lines };
}
