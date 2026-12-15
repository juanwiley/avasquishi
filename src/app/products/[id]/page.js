// Product page (server component). Renders from the shared catalog model
// (src/lib/catalog.js + src/lib/product.js), so name, price, stock and badges
// match every card and rail on the site.
import Link from "next/link";
import { notFound } from "next/navigation";
import ProductGallery from "@/components/ProductGallery.jsx";
import AddToCartButton from "@/components/AddToCartButton.jsx";
import ProductCard from "@/components/ProductCard";
import QuoteLink from "@/components/QuoteLink";
import TrackEvent from "@/components/TrackEvent";
import { getByStripeProductId, getRelated, getVariants } from "@/lib/catalog";
import { productBadges } from "@/lib/product";
import { FREE_SHIPPING_THRESHOLD_CENTS, LOWEST_RATE_CENTS, cartWeightOz, quoteShipping } from "@/lib/shipping";
import { money } from "@/lib/money";
import styles from "./productDetail.module.css";
import cardStyles from "@/components/ProductCard.module.css";

export const dynamic = "force-dynamic";

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.avasquishi.com").replace(/\/+$/, "");
const FALLBACK_DESC = "Soft, colorful, and squishable — collect them all!";

const BADGE_CLASS = {
  out: cardStyles.badgeOut,
  sale: cardStyles.badgeSale,
  low: cardStyles.badgeLow,
  new: cardStyles.badgeNew,
};

function trimDescription(text = "", max = 155) {
  const t = String(text).replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1).replace(/\s+\S*$/, "") + "…" : t;
}

export async function generateMetadata({ params }) {
  const { id } = await params;
  const p = await getByStripeProductId(id);
  if (!p) return { title: "Product not found" };

  const shown = p.groupName && p.variant ? `${p.groupName} – ${p.variant}` : p.name;
  const desc =
    p.seoDescription ||
    trimDescription(p.description) || `${p.name} squishy toy from AvaSquishi. Ships from Dobbs Ferry, NY.`;
  return {
    title: p.seoTitle || `${shown} – Squishy Toy`,
    description: desc,
    alternates: { canonical: p.path },
    openGraph: {
      title: p.seoTitle || `${shown} | AvaSquishi`,
      description: desc,
      type: "website",
      url: p.path,
      images: p.images[0] ? [p.images[0]] : undefined,
    },
  };
}

export default async function ProductDetailPage({ params }) {
  const { id } = await params;
  const p = await getByStripeProductId(id);
  if (!p) notFound();

  const badges = productBadges(p);
  const related = await getRelated(p);
  const variants = await getVariants(p);
  const pageTitle = p.groupName || p.name;

  // schema.org Product for Google. Ratings get added once real reviews exist.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: p.groupName && p.variant ? `${p.groupName} – ${p.variant}` : p.name,
    description: p.description || undefined,
    image: p.images.length ? p.images : undefined,
    sku: p.id,
    brand: { "@type": "Brand", name: "AvaSquishi" },
    offers: {
      "@type": "Offer",
      url: `${SITE_URL}${p.path}`,
      priceCurrency: "USD",
      price: (p.priceCents / 100).toFixed(2),
      availability: p.soldOut ? "https://schema.org/OutOfStock" : "https://schema.org/InStock",
      itemCondition: "https://schema.org/NewCondition",
      // Contact-only items (Jumbo XL) are quoted by hand, so no fixed shipping rate is advertised.
      ...(p.contactForShipping
        ? {}
        : {
            shippingDetails: {
              "@type": "OfferShippingDetails",
              shippingRate: {
                "@type": "MonetaryAmount",
                value: (quoteShipping({ subtotalCents: p.priceCents, weightOz: cartWeightOz([{ weightOz: p.weightOz, qty: 1 }]) }).amount / 100).toFixed(2),
                currency: "USD",
              },
              shippingDestination: { "@type": "DefinedRegion", addressCountry: "US" },
              // Mirrors /shipping: processed in 3-5 business days, delivered 5-8 business days after shipping.
              deliveryTime: {
                "@type": "ShippingDeliveryTime",
                handlingTime: { "@type": "QuantitativeValue", minValue: 3, maxValue: 5, unitCode: "DAY" },
                transitTime: { "@type": "QuantitativeValue", minValue: 5, maxValue: 8, unitCode: "DAY" },
              },
            },
          }),
      // Mirrors /refunds: 30 days from delivery. Return fees are not stated there, so none is declared.
      hasMerchantReturnPolicy: {
        "@type": "MerchantReturnPolicy",
        applicableCountry: "US",
        returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
        merchantReturnDays: 30,
        returnMethod: "https://schema.org/ReturnByMail",
        url: `${SITE_URL}/refunds`,
      },
    },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />
      <TrackEvent
        event="product_viewed"
        properties={{ product_id: id, name: p.name, price_cents: p.priceCents, in_stock: !p.soldOut }}
      />
      <main className={styles.container}>
        <div className={styles.galleryCol}>
          <ProductGallery images={p.images} name={p.name} alts={p.imageAlts} />
        </div>

        <div className={styles.infoCol}>
          <h1 className={styles.title}>{pageTitle}</h1>

          {variants.length > 1 && (
            <div className={styles.versionBlock} role="group" aria-label="Choose a version">
              <p className={styles.versionLabel}>
                Version: <strong>{p.variant}</strong>
              </p>
              <div className={styles.versionGrid}>
                {variants.map((v) => {
                  const selected = v.id === p.id;
                  return (
                    <Link
                      key={v.id}
                      href={v.path}
                      scroll={false}
                      aria-current={selected ? "true" : undefined}
                      className={`${styles.versionOpt} ${selected ? styles.versionSelected : ""} ${v.soldOut ? styles.versionOut : ""}`}
                    >
                      {v.images[0] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={v.images[0]} alt="" className={styles.versionThumb} loading="lazy" />
                      ) : null}
                      <span className={styles.versionName}>{v.variant}</span>
                      <span className={styles.versionPrice}>{money(v.priceCents)}</span>
                      <span className={styles.versionStock}>
                        {v.soldOut ? "Sold out" : v.lowStock ? `Only ${v.stock} left` : "In stock"}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}

          {badges.length > 0 && (
            <div className={styles.badgeRow}>
              {badges.map((b) => (
                <span key={b.kind} className={`${cardStyles.badge} ${BADGE_CLASS[b.kind]}`}>
                  {b.label}
                </span>
              ))}
            </div>
          )}

          <div className={styles.priceRow}>
            <span className={p.discountPercent ? styles.priceSale : styles.price}>{money(p.priceCents)}</span>
            {p.discountPercent ? <span className={styles.priceStruck}>{money(p.listPriceCents)}</span> : null}
          </div>

          <p className={styles.desc}>{p.blurb || FALLBACK_DESC}</p>
          {p.contents ? (
            <p className={styles.contents}>
              <strong>Contents:</strong> {p.contents}
            </p>
          ) : null}

          <div className={styles.ctaRow}>
            {p.contactForShipping ? (
              <QuoteLink
                href={`mailto:support@avasquishi.com?subject=${encodeURIComponent(`Shipping quote: ${pageTitle}`)}&body=${encodeURIComponent(`Hi! I'd like a shipping quote for ${pageTitle}.\nMy ZIP code: `)}`}
                productId={id}
                name={p.name}
                priceCents={p.priceCents}
              >
                Contact for shipping quote
              </QuoteLink>
            ) : (
              <AddToCartButton product={p} />
            )}
          </div>

          {p.group === "rms-mystery-dumpling" || p.contactForShipping ? (
            <p className={styles.desc}>
              <Link href="/rms-dumplings">RMS dumpling guide: editions and sizes →</Link>
            </p>
          ) : null}

          <ul className={styles.metaList}>
            <li>Kid-approved squish factor</li>
            <li>Ships from Dobbs Ferry, NY</li>
          </ul>

          <div className={styles.policyBox}>
            <p>
              <strong>Shipping:</strong>{" "}
              {p.contactForShipping
                ? "This item is oversized, so it ships by quote. Contact us and we'll send the exact USPS cost. "
                : `USPS Ground Advantage by weight, from ${money(LOWEST_RATE_CENTS)}; free on orders of ${money(FREE_SHIPPING_THRESHOLD_CENTS).replace(".00", "")}+. `}
              US only. Ships in 3–5 business days.{" "}
              <Link href="/shipping">Details</Link>
            </p>
            <p>
              <strong>Returns:</strong> Unused items in original packaging within 30 days of delivery.{" "}
              <Link href="/refunds">Details</Link>
            </p>
          </div>
        </div>
      </main>

      {related.length > 0 && (
        <section className={styles.related} aria-labelledby="related-heading">
          <h2 id="related-heading" className={styles.relatedTitle}>You might also like</h2>
          <div className={styles.relatedGrid}>
            {related.map((r) => (
              <ProductCard key={r.id} product={r} />
            ))}
          </div>
        </section>
      )}
    </>
  );
}
