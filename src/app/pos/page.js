// /pos — in-person point of sale (owner only). Runs inside the AvaSquishi POS app,
// which connects the Stripe M2 reader or Tap to Pay. Not linked; hidden from search.
import PosClient from "./PosClient";

export const metadata = {
  title: "POS",
  robots: { index: false, follow: false },
};

export const viewport = { width: "device-width", initialScale: 1, maximumScale: 1, themeColor: "#784476" };

export default function PosPage() {
  return <PosClient />;
}
