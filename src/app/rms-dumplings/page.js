// /rms-dumplings: buying guide + every RMS dumpling version (server component).
// Prices and stock come from the shared catalog, so they match every other page.
// Copy source: ~/avasquishi-products/seo/RMS_PAGE_COPY.md
import Link from "next/link";
import s from "@/app/info.module.css";
import ProductCard from "@/components/ProductCard";
import { getCatalog } from "@/lib/catalog";
import { money } from "@/lib/money";

export const dynamic = "force-dynamic";

const SITE_URL = "https://www.avasquishi.com";
const JUMBO_STRIPE_ID = "prod_VknvUUrKI1OOQq";

export const metadata = {
  title: "RMS Mystery Squishy Dumplings: Editions & Sizes",
  description:
    "Shop RMS Mystery Squishy Dumplings in Dot Cake, Crystal Glitter, Grape Soda and more, plus the RMS Jumbo XL. Kid-run shop in Dobbs Ferry, NY.",
  alternates: { canonical: "/rms-dumplings" },
  openGraph: {
    title: "RMS Mystery Squishy Dumplings | AvaSquishi",
    description: "Pick your color and your size: every RMS dumpling edition plus the Jumbo XL.",
    type: "website",
    url: "/rms-dumplings",
  },
};

const EDITIONS = [
  ["Dot Cake", "The pastel pack with a sprinkle “dot cake” dumpling on the front."],
  ["Crystal Glitter", "The limited-edition “Ultimate Collector's Glitter Dumpling” in a clear holographic pack."],
  ["Grape Soda", "Grape scented, in a purple pack."],
  ["Mushroom Mania", "The red-and-white mushroom pack."],
  ["Metallic Blue", "The blue pack, with slow-rise sugar gum on the label."],
  ["Purple Tie-Dye", "The purple tie-dye pack."],
];

const FAQS = [
  {
    q: "What is an RMS Mystery Squishy Dumpling?",
    a: "A slow-rise squishy toy that comes sealed in a steamer-basket pack. You don't know which dumpling is inside until you open it.",
  },
  {
    q: "What is the difference between the editions?",
    a: "The editions are different packs, such as Dot Cake, Grape Soda, Mushroom Mania, Metallic Blue and Purple Tie-Dye. Crystal Glitter is the limited-edition holographic glitter pack. Each has its own artwork and its own surprise.",
  },
  {
    q: "How big is the RMS Jumbo XL?",
    a: "The packaging says it is 14x the size of the original and “our biggest dumpling yet.” It is big enough that we ship it by quote.",
  },
  {
    q: "Why is the Jumbo XL shipped by quote?",
    a: "USPS prices depend on weight and size, and the Jumbo XL is too large for our standard shipping tiers. Send us your ZIP code and we will tell you the exact cost before you buy.",
  },
  { q: "Do you ship everywhere?", a: "We ship within the United States." },
  {
    q: "Is it for kids?",
    a: "The packs say ages 3+. They contain small parts, so an adult should supervise younger children.",
  },
];

export default async function RmsDumplingsPage() {
  const catalog = await getCatalog();
  const versions = catalog
    .filter((p) => p.group === "rms-mystery-dumpling")
    .sort((a, b) => a.variantOrder - b.variantOrder);
  const jumbo = catalog.find((p) => p.stripeProductId === JUMBO_STRIPE_ID) || null;
  const byVariant = new Map(versions.map((v) => [v.variant, v]));

  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: FAQS.map((f) => ({
        "@type": "Question",
        name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.a },
      })),
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
        { "@type": "ListItem", position: 2, name: "RMS Mystery Squishy Dumplings", item: `${SITE_URL}/rms-dumplings` },
      ],
    },
  ];

  const quoteHref = jumbo?.path || "/contact";

  return (
    <main className={s.page}>
      {jsonLd.map((d, i) => (
        <script
          key={i}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(d).replace(/</g, "\\u003c") }}
        />
      ))}

      <h1 className={s.heading}>RMS Mystery Squishy Dumplings</h1>

      <section className={s.section}>
        <p className={s.body}>
          The RMS Mystery Squishy Dumpling is a slow-rise squishy in a steamer-basket pack, and you
          don&apos;t know which dumpling is inside until you open it. Every pack asks &ldquo;Will you
          find the super rare dumpling?&rdquo; and that is the fun: pick an edition, open it, and see
          what you got.
        </p>
        <p className={s.body}>
          AvaSquishi is a kid-run shop in Dobbs Ferry, NY, and the dumplings are the ones we get asked
          about most. Pick your color, then pick your size.
        </p>
      </section>

      <section className={s.section}>
        <h2 className={s.sectionTitle}>Pick your edition</h2>
        <p className={s.body}>
          Each edition is its own version with its own price and stock. If one is sold out, you will
          see it on its page.
        </p>
        <ul className={s.list}>
          {EDITIONS.map(([name, blurb]) => {
            const v = byVariant.get(name);
            return (
              <li key={name}>
                <strong>{v?.path ? <Link href={v.path} className={s.link}>{name}</Link> : name}</strong>
                {": "}
                {blurb}
                {v ? ` ${money(v.priceCents)}${v.soldOut ? ", sold out." : "."}` : ""}
              </li>
            );
          })}
        </ul>
        {versions.length > 0 && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: "1rem", margin: "1rem 0" }}>
            {versions.map((v) => (
              <ProductCard key={v.id} product={v} />
            ))}
          </div>
        )}
      </section>

      <section className={s.section}>
        <h2 className={s.sectionTitle}>Small or Jumbo XL?</h2>
        <p className={s.body}>
          <strong>Small dumplings</strong> are the classic size: easy to hold, good for gifts and
          stocking stuffers.
        </p>
        <p className={s.body}>
          <strong>The RMS Jumbo XL</strong> is the big one. The box calls it &ldquo;our biggest dumpling
          yet&rdquo; and &ldquo;14x the size of the original,&rdquo; and it is a limited edition. Because
          it is so large, we ship it by quote: tell us your ZIP code and we will email you the exact USPS
          shipping cost before you pay anything.
        </p>
        <div className={s.callout}>
          <p className={s.body}>
            <Link href={quoteHref} className={s.link}>
              Ask for a Jumbo XL shipping quote →
            </Link>
            {jumbo ? ` ${money(jumbo.priceCents)}` : ""}
          </p>
        </div>
      </section>

      <section className={s.section}>
        <h2 className={s.sectionTitle}>Good to know</h2>
        <ul className={s.list}>
          <li><strong>Ages 3+</strong> is printed on the packs, and the dumplings are small parts. Please supervise young children.</li>
          <li><strong>It&apos;s a surprise:</strong> you can&apos;t choose which dumpling is inside a mystery pack.</li>
          <li><strong>Shipping:</strong> USPS Ground Advantage, priced by weight and free on orders of $40 or more. See our <Link href="/shipping" className={s.link}>shipping page</Link>.</li>
          <li><strong>Returns:</strong> unused items in original packaging within 30 days. See our <Link href="/refunds" className={s.link}>refunds page</Link>.</li>
        </ul>
      </section>

      <section className={s.section}>
        <h2 className={s.sectionTitle}>Frequently asked questions</h2>
        {FAQS.map((f) => (
          <div key={f.q}>
            <h3 className={s.body} style={{ fontWeight: 700 }}>{f.q}</h3>
            <p className={s.body}>{f.a}</p>
          </div>
        ))}
      </section>
    </main>
  );
}
