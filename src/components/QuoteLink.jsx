"use client";
// "Contact for shipping quote" mailto link that records a PostHog event on click.
import { track } from "@/lib/analytics";

export default function QuoteLink({ href, productId, name, priceCents, children }) {
  return (
    <a
      className="btn-primary"
      href={href}
      onClick={() => track("quote_requested", { product_id: productId, name, price_cents: priceCents })}
    >
      {children}
    </a>
  );
}
