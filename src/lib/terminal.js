// src/lib/terminal.js — server only. Stripe Terminal settings for the in-person POS.
import { getStripe } from "@/lib/stripe";

// "live" or "test", from the secret key in use (test keys live in .env.local).
export function stripeMode() {
  return (process.env.STRIPE_SECRET_KEY || "").startsWith("sk_live") ? "live" : "test";
}

// The Terminal Location readers (M2, Tap to Pay) connect under. POS_LOCATION_ID wins;
// otherwise the account's first location (live: "AvaSquishi", 197 Northfield Ave).
// In test mode a test location is created once if the account has none.
let cachedLocationId = null;
export async function terminalLocationId() {
  if (process.env.POS_LOCATION_ID) return process.env.POS_LOCATION_ID;
  if (cachedLocationId) return cachedLocationId;
  const stripe = getStripe();
  const list = await stripe.terminal.locations.list({ limit: 10 });
  let loc = list.data.find((l) => /avasquishi/i.test(l.display_name || "")) || list.data[0];
  if (!loc && stripeMode() === "test") {
    loc = await stripe.terminal.locations.create({
      display_name: "AvaSquishi (test)",
      address: { line1: "197 Northfield Ave", city: "Dobbs Ferry", state: "NY", postal_code: "10522", country: "US" },
    });
  }
  cachedLocationId = loc?.id || null;
  return cachedLocationId;
}
