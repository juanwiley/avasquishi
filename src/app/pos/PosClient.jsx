"use client";
// In-person POS screen. Flow per sale:
//   pick items → POST /api/pos/payment-intent (server checks stock + prices)
//   → reader collects + confirms (M2 over Bluetooth, or Tap to Pay on the phone)
//   → wait until the stripe-webhook has recorded the order (GET /api/pos/orders?pi=)
// Stock only ever changes in the webhook. No offline mode (decided 2026-12-03).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import money from "@/lib/money";
import { EV, errText, isPosApp, platform, terminal } from "@/lib/pos-native";
import styles from "./pos.module.css";

const DISPLAY_TEXT = {
  INSERT_CARD: "Insert card",
  INSERT_OR_SWIPE_CARD: "Insert or swipe card",
  SWIPE_CARD: "Swipe card",
  REMOVE_CARD: "Remove card",
  RETRY_CARD: "Try the card again",
  TRY_ANOTHER_READ_METHOD: "Try another way (tap, insert or swipe)",
  TRY_ANOTHER_CARD: "Try another card",
  MULTIPLE_CONTACTLESS_CARDS_DETECTED: "More than one card — present just one",
  CARD_REMOVED_TOO_EARLY: "Card removed too early — try again",
  CHECK_MOBILE_DEVICE: "Check the customer's phone",
};

const SALES_RANGES = [["today", "Today"], ["d30", "Last 30"], ["d90", "Last 90"], ["all", "All Time"]];
const CATEGORY_ORDER = ["Squishies", "Mystery", "Kits & Crafts", "Gifts & Extras", "Scoops & Bins"];

export default function PosClient() {
  // ── auth ───────────────────────────────────────────────────────────
  const [auth, setAuth] = useState({ status: "loading" });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [linkSent, setLinkSent] = useState(false);
  const [authMsg, setAuthMsg] = useState("");
  const [newPw, setNewPw] = useState("");
  const [pwMsg, setPwMsg] = useState("");

  const token = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token || null;
  }, []);

  const api = useCallback(
    async (path, body) => {
      const t = await token();
      const res = await fetch(path, {
        method: body === undefined ? "GET" : "POST",
        headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: "no-store",
      });
      const json = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, json };
    },
    [token],
  );

  // ── catalog ────────────────────────────────────────────────────────
  const [cfg, setCfg] = useState(null); // { products, mode, locationId, seller }
  const loadCatalog = useCallback(async () => {
    const t = await token();
    if (!t) return setAuth({ status: "signed-out" });
    const r = await api("/api/pos/catalog");
    if (r.status === 401) return setAuth({ status: "signed-out" });
    if (r.status === 403) return setAuth({ status: "forbidden", email: r.json.email });
    if (!r.ok) return setAuth({ status: "error", message: r.json.error || `HTTP ${r.status}` });
    setCfg(r.json);
    setAuth({ status: "ok" });
  }, [api, token]);

  useEffect(() => {
    loadCatalog();
    const { data: sub } = supabase.auth.onAuthStateChange((evt) => {
      // Defer: calling supabase.auth inside this callback deadlocks supabase-js.
      if (evt === "SIGNED_IN" || evt === "SIGNED_OUT") setTimeout(loadCatalog, 0);
    });
    return () => sub?.subscription?.unsubscribe();
  }, [loadCatalog]);

  // Sign-in, two ways (2026-12-05): Supabase's built-in mailer ignores custom templates,
  // so the magic-link email can't carry a code, and its link opens in the phone's browser,
  // not the app. So: password sign-in for the app; the email link signs in a browser,
  // where the owner sets that password once (Sales tab → "App password").
  async function signInPassword(e) {
    e.preventDefault();
    setAuthMsg("");
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) setAuthMsg(error.message === "Invalid login credentials" ? "Wrong email or password. No password yet? Set one first (see below)." : error.message);
  }

  async function sendLink(e) {
    e.preventDefault();
    setAuthMsg("");
    if (!email.trim()) return setAuthMsg("Type your email first.");
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      // /account is on Supabase's redirect allow-list (/pos isn't); it stores the session for www.
      options: { shouldCreateUser: false, emailRedirectTo: "https://avasquishi.com/account" },
    });
    if (error) return setAuthMsg(error.message);
    setLinkSent(true);
  }

  async function savePassword(e) {
    e.preventDefault();
    setPwMsg("");
    if (newPw.length < 10) return setPwMsg("Use at least 10 characters.");
    const { error } = await supabase.auth.updateUser({ password: newPw });
    setNewPw("");
    setPwMsg(error ? error.message : "Saved. Use this password to sign in to the POS app.");
  }

  // ── reader (app only) ──────────────────────────────────────────────
  const inApp = typeof window !== "undefined" && isPosApp();
  const [reader, setReader] = useState({ status: "none" }); // none | searching | connecting | connected
  const [readerMsg, setReaderMsg] = useState("");
  const [update, setUpdate] = useState(null); // 0..1 while the M2 installs a software update
  const initDone = useRef(false);
  const [prompt, setPrompt] = useState(""); // what the card holder should do right now

  useEffect(() => {
    if (!inApp || !cfg || initDone.current) return;
    initDone.current = true;
    const T = terminal();
    (async () => {
      try {
        // Listeners first (plugin docs): the SDK asks for a fresh single-use token whenever it needs one.
        await T.addListener(EV.token, async () => {
          try {
            const r = await api("/api/pos/connection-token", {});
            if (!r.ok || typeof r.json.secret !== "string") throw new Error(r.json.error || "No connection token");
            await T.setConnectionToken({ token: r.json.secret });
          } catch (err) {
            setReaderMsg(`Couldn't reach the store server: ${errText(err)}`);
          }
        });
        await T.addListener(EV.display, ({ messageType, message }) => setPrompt(DISPLAY_TEXT[messageType] || message || ""));
        await T.addListener(EV.input, ({ message }) => setPrompt(message || "Tap, insert or swipe card"));
        await T.addListener(EV.battery, ({ level }) => setReader((r) => ({ ...r, battery: level })));
        await T.addListener(EV.updateStart, () => setUpdate(0));
        await T.addListener(EV.updateProgress, ({ progress }) => setUpdate(Number(progress) || 0));
        await T.addListener(EV.updateDone, () => setUpdate(null));
        await T.addListener(EV.reconnecting, () => setReader((r) => ({ ...r, status: "connecting" })));
        await T.addListener(EV.reconnected, () => setReader((r) => ({ ...r, status: "connected" })));
        const lost = () => {
          setReader({ status: "none" });
          setReaderMsg("Reader disconnected. Connect it again.");
        };
        await T.addListener(EV.reconnectFailed, lost);
        await T.addListener(EV.unexpected, lost);
        await T.addListener(EV.disconnected, lost);
        await T.initialize({ isTest: cfg.mode === "test" });
        const { reader: already } = await T.getConnectedReader().catch(() => ({ reader: null }));
        if (already) setReader({ status: "connected", label: already.label || already.serialNumber, battery: already.batteryLevel });
      } catch (err) {
        setReaderMsg(`Reader setup failed: ${errText(err)}`);
      }
    })();
  }, [inApp, cfg, api]);

  async function connect(type) {
    const T = terminal();
    if (!cfg?.locationId) return setReaderMsg("No Stripe Terminal location found for this account.");
    setReaderMsg("");
    setReader({ status: "searching", type });
    try {
      const { readers } = await T.discoverReaders({ type, locationId: cfg.locationId, bluetoothScanWaitTime: 4000 });
      if (!readers?.length) {
        setReader({ status: "none" });
        return setReaderMsg(type === "bluetooth" ? "No M2 found. Turn it on (hold the button) and keep it close." : "Tap to Pay isn't available on this phone.");
      }
      const picked = readers[0];
      setReader({ status: "connecting", type, label: picked.label || picked.serialNumber });
      await T.connectReader({ reader: picked, autoReconnectOnUnexpectedDisconnect: true });
      setReader({ status: "connected", type, label: type === "tap-to-pay" ? "Tap to Pay (this phone)" : picked.label || picked.serialNumber || "M2", battery: picked.batteryLevel });
    } catch (err) {
      setReader({ status: "none" });
      setReaderMsg(errText(err));
    }
  }

  async function disconnect() {
    try {
      await terminal()?.disconnectReader();
    } catch {
      /* already gone */
    }
    setReader({ status: "none" });
  }

  // ── cart ───────────────────────────────────────────────────────────
  const [cart, setCart] = useState({}); // id → qty
  const [pink, setPink] = useState(false); // follow-us "pink price" for this sale
  const products = useMemo(() => cfg?.products || [], [cfg]);
  // Sell-grid order: "price" | "az" | "category" (remembered on this phone).
  const [sortBy, setSortBy] = useState("price");
  useEffect(() => {
    const saved = typeof window !== "undefined" && window.localStorage.getItem("pos.sort");
    if (saved === "az" || saved === "price" || saved === "category") setSortBy(saved);
  }, []);
  const pickSort = (v) => {
    setSortBy(v);
    try { window.localStorage.setItem("pos.sort", v); } catch {}
  };
  const sellGroups = useMemo(() => {
    const byPrice = (a, b) => a.priceCents - b.priceCents || a.name.localeCompare(b.name);
    const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    if (sortBy === "az") return [{ title: null, items: [...products].sort(byName) }];
    if (sortBy === "price") return [{ title: null, items: [...products].sort(byPrice) }];
    const order = CATEGORY_ORDER;
    const map = new Map();
    for (const p of products) {
      if (!map.has(p.category)) map.set(p.category, []);
      map.get(p.category).push(p);
    }
    return [...map.entries()]
      .sort(([a], [b]) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || a.localeCompare(b))
      .map(([title, items]) => ({ title, items: items.sort(byPrice) }));
  }, [products, sortBy]);
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const unitPrice = (p) => (pink && p.pinkCents ? p.pinkCents : p.priceCents);
  const lines = Object.entries(cart)
    .filter(([, q]) => q > 0)
    .map(([id, qty]) => {
      const p = byId.get(id);
      return p ? { ...p, priceCents: unitPrice(p), qty } : null;
    })
    .filter(Boolean);
  const totalCents = lines.reduce((n, l) => n + l.priceCents * l.qty, 0);
  const count = lines.reduce((n, l) => n + l.qty, 0);

  function add(p) {
    setCart((c) => {
      const q = (c[p.id] || 0) + 1;
      return p.tracked && q > p.stock ? c : { ...c, [p.id]: q };
    });
  }
  function dec(id) {
    setCart((c) => ({ ...c, [id]: Math.max(0, (c[id] || 0) - 1) }));
  }

  // ── sale ───────────────────────────────────────────────────────────
  const [sale, setSale] = useState(null); // { phase, piId, amount, message, lines }
  const cancelRequested = useRef(false);

  async function waitRecorded(piId) {
    for (let i = 0; i < 20; i++) {
      const r = await api(`/api/pos/orders?pi=${encodeURIComponent(piId)}`);
      if (r.ok && r.json.orders?.length) return true;
      await new Promise((res) => setTimeout(res, 1500));
    }
    return false;
  }

  async function charge() {
    if (!lines.length) return;
    cancelRequested.current = false;
    setPrompt("");
    setSale({ phase: "creating", amount: totalCents, lines });
    const r = await api("/api/pos/payment-intent", { items: lines.map((l) => ({ id: l.id, qty: l.qty })), pink });
    if (!r.ok) {
      const probs = (r.json.problems || []).map((p) => `${p.name || "Item"}: ${p.reason}${p.stock != null ? ` (${p.stock} left)` : ""}`);
      setSale({ phase: "error", message: [r.json.error || "Couldn't start the sale", ...probs].join("\n") });
      if (r.status === 409) loadCatalog();
      return;
    }
    const { id: piId, client_secret, amount } = r.json;
    setSale({ phase: "collecting", piId, amount, lines });

    try {
      if (inApp) {
        const T = terminal();
        await T.collectPaymentMethod({ paymentIntent: client_secret });
        if (cancelRequested.current) throw new Error("Canceled");
        setSale((s) => ({ ...s, phase: "processing" }));
        setPrompt("");
        await T.confirmPaymentIntent();
      } else if (cfg.mode === "test") {
        const sim = await api("/api/pos/simulate", { payment_intent_id: piId });
        if (!sim.ok) throw new Error(sim.json.error || "Simulator failed");
      } else {
        throw new Error("Card payments need the AvaSquishi POS app.");
      }
    } catch (err) {
      await api("/api/pos/cancel", { payment_intent_id: piId }).catch(() => {});
      setSale({ phase: cancelRequested.current ? "canceled" : "error", message: errText(err) });
      return;
    }

    setSale((s) => ({ ...s, phase: "recording" }));
    const recorded = await waitRecorded(piId);
    setSale((s) => ({ ...s, phase: "done", recorded }));
    setCart({});
    setPink(false);
    loadCatalog();
  }

  // ── cash sale: no Stripe; the server records the order and moves stall stock ──
  function startCash(method = "cash") {
    if (!lines.length) return;
    const ref = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setSale({ phase: "cashConfirm", amount: totalCents, lines, ref, method });
  }
  async function recordCash() {
    const cur = sale;
    setSale({ ...cur, phase: "cashSaving" });
    const r = await api("/api/pos/cash-sale", { items: cur.lines.map((l) => ({ id: l.id, qty: l.qty })), pink, ref: cur.ref, method: cur.method || "cash" });
    if (!r.ok) {
      const probs = (r.json.problems || []).map((p) => `${p.name || "Item"}: ${p.reason}${p.stock != null ? ` (${p.stock} left)` : ""}`);
      setSale({ phase: "error", message: [r.json.error || "Couldn't record the cash sale", ...probs].join("\n") });
      loadCatalog();
      return;
    }
    setSale({ ...cur, phase: "cashDone", amount: r.json.amount });
    setCart({});
    setPink(false);
    loadCatalog();
  }

  async function cancelSale() {
    cancelRequested.current = true;
    try {
      await terminal()?.cancelCollectPaymentMethod();
    } catch {
      /* not collecting */
    }
  }

  // ── sales / refunds ────────────────────────────────────────────────
  const [view, setView] = useState("sell");
  const [orders, setOrders] = useState(null);
  const [busy, setBusy] = useState("");
  const [salesRange, setSalesRange] = useState("today"); // today | d30 | d90 | all
  const loadOrders = useCallback(async () => {
    let url = "/api/pos/orders";
    if (salesRange === "all") {
      url += "?all=1";
    } else {
      const days = salesRange === "d30" ? 30 : salesRange === "d90" ? 90 : 0;
      const start = new Date();
      start.setHours(0, 0, 0, 0); // the phone's own midnight
      start.setDate(start.getDate() - days);
      url += `?since=${encodeURIComponent(start.toISOString())}`;
    }
    const r = await api(url);
    setOrders(r.ok ? r.json.orders : []);
  }, [api, salesRange]);
  useEffect(() => {
    if (view === "sales" && auth.status === "ok") loadOrders();
  }, [view, auth.status, loadOrders]);

  async function refund(order, line) {
    const what = line ? `1 × ${line.name} (${money(line.unitCents)})` : `the whole sale (${money(order.totalCents)})`;
    const cash = order.paymentMethod === "cash" || order.paymentMethod === "venmo";
    const how = order.paymentMethod === "venmo"
      ? "Send the money back in Venmo; the stock is put back."
      : cash ? "Hand the cash back; the stock is put back." : "The money goes back to the card and the stock is put back.";
    if (!window.confirm(`Refund ${what}? ${how}`)) return;
    setBusy(order.id + (line?.id || ""));
    const items = line ? { items: [{ id: line.id, qty: 1 }] } : {};
    const r = cash
      ? await api("/api/pos/cash-refund", { order_id: order.id, ...items })
      : await api("/api/pos/refund", { payment_intent_id: order.paymentIntentId, ...items });
    setBusy("");
    if (!r.ok) return window.alert(r.json.error || "Refund failed");
    setTimeout(() => {
      loadOrders();
      loadCatalog();
    }, 2500);
  }

  async function relabel(order) {
    const to = order.paymentMethod === "venmo" ? "cash" : "venmo";
    if (!window.confirm(`Change this sale to ${to === "venmo" ? "Venmo" : "cash"}? Stock doesn't change.`)) return;
    setBusy("pm" + order.id);
    const r = await api("/api/pos/payment-method", { order_id: order.id, method: to });
    setBusy("");
    if (!r.ok) return window.alert(r.json.error || "Couldn't change it");
    loadOrders();
  }

  // ── stall stock counts (+/− then Update) ───────────────────────────
  const [counts, setCounts] = useState({}); // id → draft count (only while edited)
  const [stockMsg, setStockMsg] = useState({}); // id → "Saved" / error
  function bump(p, d) {
    setStockMsg((m) => ({ ...m, [p.id]: "" }));
    setCounts((c) => ({ ...c, [p.id]: Math.max(0, (c[p.id] ?? p.stock) + d) }));
  }
  async function saveCount(p) {
    const quantity = counts[p.id];
    if (quantity == null) return;
    setBusy("stock" + p.id);
    const r = await api("/api/pos/stock", { id: p.id, quantity });
    setBusy("");
    if (!r.ok) return setStockMsg((m) => ({ ...m, [p.id]: r.json.error || "Couldn't save" }));
    setCounts((c) => {
      const n = { ...c };
      delete n[p.id];
      return n;
    });
    setStockMsg((m) => ({ ...m, [p.id]: "Saved" }));
    loadCatalog();
  }

  // ── render ─────────────────────────────────────────────────────────
  if (auth.status === "loading") return <Shell><p className={styles.center}>Loading…</p></Shell>;

  if (auth.status === "signed-out")
    return (
      <Shell>
        <div className={styles.signin}>
          <h1 className={styles.h1}>AvaSquishi POS</h1>
          <form onSubmit={signInPassword} className={styles.form}>
            <label className={styles.label}>
              Owner email
              <input className={styles.input} type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label className={styles.label}>
              Password
              <input className={styles.input} type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            <button className={styles.primary} type="submit">Sign in</button>
          </form>
          <div className={styles.help}>
            <p style={{ margin: 0 }}>
              <strong>No password yet?</strong> Open <u>avasquishi.com/pos</u> in your phone&apos;s browser (not this app) and tap below to get a sign-in link by email. Open it (it lands on your Account page), go back to <u>avasquishi.com/pos</u>, and set a password in Sales → App password.
            </p>
            <button className={styles.secondary} type="button" onClick={sendLink} disabled={linkSent}>{linkSent ? "Link sent — check your email" : "Email me a sign-in link"}</button>
          </div>
          {authMsg && <p className={styles.muted}>{authMsg}</p>}
        </div>
      </Shell>
    );

  if (auth.status === "forbidden")
    return (
      <Shell>
        <div className={styles.signin}>
          <p>Signed in as <strong>{auth.email}</strong>, which isn&apos;t an owner account.</p>
          <button className={styles.primary} onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </Shell>
    );

  if (auth.status === "error") return <Shell><p className={styles.center}>Error: {auth.message}</p></Shell>;

  return (
    <Shell>
      <header className={styles.top}>
        <div className={styles.tabs}>
          <button className={view === "sell" ? styles.tabOn : styles.tab} onClick={() => setView("sell")}>Sell</button>
          <button className={view === "stock" ? styles.tabOn : styles.tab} onClick={() => setView("stock")}>Stock</button>
          <button className={view === "sales" ? styles.tabOn : styles.tab} onClick={() => setView("sales")}>Sales</button>
        </div>
        {cfg?.mode === "test" && <span className={styles.testBadge}>TEST MODE</span>}
        <ReaderChip inApp={inApp} reader={reader} onConnect={connect} onDisconnect={disconnect} />
      </header>
      {readerMsg && <p className={styles.notice}>{readerMsg}</p>}
      {update != null && <p className={styles.notice}>Updating the reader… {Math.round(update * 100)}% — keep it on and close by.</p>}
      {!inApp && cfg?.mode === "live" && (
        <p className={styles.notice}>Card payments work only inside the AvaSquishi POS app. Here you can take cash and Venmo sales, count stock and refund sales.</p>
      )}

      {view === "stock" ? (
        <main className={styles.sales}>
          <p className={styles.muted} style={{ margin: 0 }}>Stall stock only (the website keeps its own). Tap − or +, then Update.</p>
          {products.filter((p) => p.tracked).map((p) => {
            const draft = counts[p.id];
            const shown = draft ?? p.stock;
            const changed = draft != null && draft !== p.stock;
            return (
              <section key={p.id} className={styles.stockRow}>
                {p.image ? <img src={p.image} alt="" className={styles.thumb} /> : <div className={styles.thumb} />}
                <span className={styles.stockName}>
                  {p.name}
                  {stockMsg[p.id] && <em className={stockMsg[p.id] === "Saved" ? styles.savedMsg : styles.bad}> {stockMsg[p.id]}</em>}
                </span>
                <button className={styles.minus} onClick={() => bump(p, -1)} disabled={shown <= 0} aria-label={`One less ${p.name}`}>−</button>
                <strong className={styles.count}>{shown}</strong>
                <button className={styles.minus} onClick={() => bump(p, 1)} aria-label={`One more ${p.name}`}>+</button>
                <button className={styles.small} disabled={!changed || !!busy} onClick={() => saveCount(p)}>
                  {busy === "stock" + p.id ? "…" : "Update"}
                </button>
              </section>
            );
          })}
          <p className={styles.muted}>Scoops and bins aren&apos;t counted, so they never sell out.</p>
        </main>
      ) : view === "sell" ? (
        <>
          <div className={styles.sortRow} role="group" aria-label="Sort items">
            {[["az", "A–Z"], ["price", "$"], ["category", "Category"]].map(([v, label]) => (
              <button key={v} className={sortBy === v ? styles.sortOn : styles.sort} onClick={() => pickSort(v)} aria-pressed={sortBy === v}>
                {label}
              </button>
            ))}
          </div>
          {sellGroups.map((g) => (
          <section key={g.title || "all"}>
          {g.title && <h2 className={styles.catTitle}>{g.title}</h2>}
          <main className={styles.grid}>
            {g.items.map((p) => {
              const inCart = cart[p.id] || 0;
              const left = p.tracked ? p.stock - inCart : Infinity;
              return (
                <button key={p.id} className={`${styles.product} ${p.soldOut ? styles.soldOut : ""} ${inCart ? styles.inCart : ""}`} disabled={p.soldOut || left <= 0} onClick={() => add(p)}>
                  {p.image ? <img src={p.image} alt="" className={styles.img} loading="lazy" /> : <div className={styles.img} />}
                  <span className={styles.pname}>{p.name}</span>
                  <span className={styles.pmeta}>
                    <strong className={pink && p.pinkCents ? styles.pinkPrice : ""}>{money(unitPrice(p))}</strong>
                    {p.tracked && <span className={p.soldOut ? styles.bad : left <= 2 ? styles.warn : ""}>{p.soldOut ? "Sold out" : `${left} left`}</span>}
                  </span>
                  {inCart > 0 && <span className={styles.qtyBadge}>{inCart}</span>}
                </button>
              );
            })}
          </main>
          </section>
          ))}

          <footer className={styles.cartBar}>
            <label className={pink ? styles.pinkOn : styles.pinkOff}>
              <input type="checkbox" checked={pink} onChange={(e) => setPink(e.target.checked)} />
              <span>Pink price (follows us) · $0.50 off each</span>
            </label>
            {lines.length > 0 && (
              <ul className={styles.cartLines}>
                {lines.map((l) => (
                  <li key={l.id}>
                    <button className={styles.minus} onClick={() => dec(l.id)} aria-label={`Remove one ${l.name}`}>−</button>
                    <span className={styles.cartName}>{l.qty} × {l.name}</span>
                    <span>{money(l.priceCents * l.qty)}</span>
                  </li>
                ))}
              </ul>
            )}
            {!lines.length ? (
              <button className={styles.charge} disabled>Tap items to add them</button>
            ) : (
              <div className={styles.payRow}>
                <button className={styles.cash} onClick={() => startCash("cash")}>Cash {money(totalCents)}</button>
                <button className={styles.venmo} onClick={() => startCash("venmo")}>Venmo {money(totalCents)}</button>
                <button
                  className={styles.charge}
                  disabled={inApp ? reader.status !== "connected" : cfg?.mode !== "test"}
                  onClick={charge}
                >
                  {inApp && reader.status !== "connected"
                    ? "Card: connect reader"
                    : `Card ${money(totalCents)} · ${count} item${count === 1 ? "" : "s"}`}
                </button>
              </div>
            )}
          </footer>
        </>
      ) : (
        <main className={styles.sales}>
          <div className={styles.sortRow} style={{ padding: 0 }} role="group" aria-label="Which sales">
            {SALES_RANGES.map(([v, label]) => (
              <button key={v} className={salesRange === v ? styles.sortOn : styles.sort} onClick={() => { if (v !== salesRange) { setOrders(null); setSalesRange(v); } }} aria-pressed={salesRange === v}>
                {label}
              </button>
            ))}
          </div>
          {orders && <SalesTotal orders={orders} label={SALES_RANGES.find(([v]) => v === salesRange)?.[1] || ""} />}
          {!orders ? (
            <p className={styles.center}>Loading sales…</p>
          ) : !orders.length ? (
            <p className={styles.center}>{salesRange === "today" ? "No sales yet today." : "No sales in this period."}</p>
          ) : (
            orders.map((o) => {
              const left = o.lines.reduce((n, l) => n + l.qty - l.refunded, 0);
              return (
                <section key={o.id} className={styles.order}>
                  <div className={styles.orderHead}>
                    <span>
                      {new Date(o.createdAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                      <span className={styles.tag}>{o.channel === "pos" ? (o.paymentMethod === "cash" ? "cash" : o.paymentMethod === "venmo" ? "venmo" : "in person · card") : "online"}</span>
                      {o.channel === "pos" && (o.paymentMethod === "cash" || o.paymentMethod === "venmo") && (
                        <button className={styles.link} style={{ marginLeft: 8, fontSize: "0.8rem" }} disabled={!!busy} onClick={() => relabel(o)}>
                          {busy === "pm" + o.id ? "…" : o.paymentMethod === "venmo" ? "change to cash" : "change to Venmo"}
                        </button>
                      )}
                      {o.status === "refunded" && <span className={styles.tagBad}>refunded</span>}
                    </span>
                    <strong>{money(o.totalCents)}</strong>
                  </div>
                  <ul className={styles.orderLines}>
                    {o.lines.map((l) => (
                      <li key={l.id}>
                        <span>{l.qty} × {l.name}{l.refunded > 0 && <em className={styles.muted}> ({l.refunded} refunded)</em>}</span>
                        {o.status !== "refunded" && l.qty - l.refunded > 0 && (
                          <button className={styles.small} disabled={!!busy} onClick={() => refund(o, l)}>
                            {busy === o.id + l.id ? "…" : "Refund 1"}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                  {o.status !== "refunded" && left > 0 && (o.paymentIntentId || o.paymentMethod === "cash" || o.paymentMethod === "venmo") && (
                    <button className={styles.refundAll} disabled={!!busy} onClick={() => refund(o, null)}>
                      {busy === o.id ? "Refunding…" : "Refund whole sale"}
                    </button>
                  )}
                </section>
              );
            })
          )}
          <form onSubmit={savePassword} className={styles.order}>
            <strong>App password</strong>
            <span className={styles.muted}>Set or change the password you use to sign in to the POS app.</span>
            <input className={styles.input} type="password" autoComplete="new-password" placeholder="New password (10+ characters)" value={newPw} onChange={(e) => setNewPw(e.target.value)} />
            <button className={styles.secondary} type="submit">Save password</button>
            {pwMsg && <span className={styles.muted}>{pwMsg}</span>}
          </form>
          <p className={styles.muted}>Signed in as {cfg?.seller} · {platform()} · <button className={styles.link} onClick={() => supabase.auth.signOut()}>Sign out</button></p>
        </main>
      )}

      {sale && <SaleOverlay sale={sale} prompt={prompt} inApp={inApp} onCancel={cancelSale} onCash={recordCash} onClose={() => setSale(null)} />}
    </Shell>
  );
}

// Net = item prices sold minus item prices refunded. No Stripe fees, tax or shipping.
// Only completed/refunded orders count (anything else never finished paying).
function SalesTotal({ orders, label }) {
  const t = { gross: 0, refunds: 0, cash: 0, card: 0, venmo: 0, web: 0, sales: 0 };
  for (const o of orders) {
    if (o.status !== "completed" && o.status !== "refunded") continue;
    let g = 0, r = 0;
    for (const l of o.lines) {
      g += l.qty * l.unitCents;
      r += Math.min(l.refunded, l.qty) * l.unitCents;
    }
    t.gross += g;
    t.refunds += r;
    t.sales += 1;
    const k = o.channel !== "pos" ? "web" : o.paymentMethod === "cash" ? "cash" : o.paymentMethod === "venmo" ? "venmo" : "card";
    t[k] += g - r;
  }
  return (
    <section className={styles.totalCard}>
      <div className={styles.orderHead}>
        <span>{label} · {t.sales} sale{t.sales === 1 ? "" : "s"}</span>
        <strong className={styles.totalNet}>{money(t.gross - t.refunds)}</strong>
      </div>
      <span className={styles.muted}>
        Sales {money(t.gross)} − refunds {money(t.refunds)}
      </span>
      <span className={styles.muted}>
        Cash {money(t.cash)} · Card {money(t.card)} · Venmo {money(t.venmo)}{t.web ? ` · Online ${money(t.web)}` : ""}
      </span>
    </section>
  );
}

function Shell({ children }) {
  return <div className={styles.shell}>{children}</div>;
}

function ReaderChip({ inApp, reader, onConnect, onDisconnect }) {
  if (!inApp) return null;
  if (reader.status === "connected")
    return (
      <button className={styles.chipOn} onClick={() => window.confirm("Disconnect the reader?") && onDisconnect()}>
        ● {reader.label}{reader.battery != null ? ` · ${Math.round(Number(reader.battery) * (reader.battery <= 1 ? 100 : 1))}%` : ""}
      </button>
    );
  if (reader.status === "searching" || reader.status === "connecting")
    return <span className={styles.chip}>{reader.status === "searching" ? "Looking for reader…" : `Connecting ${reader.label || ""}…`}</span>;
  return (
    <span className={styles.chipRow}>
      <button className={styles.chip} onClick={() => onConnect("bluetooth")}>Connect M2</button>
      <button className={styles.chip} onClick={() => onConnect("tap-to-pay")}>Tap to Pay</button>
    </span>
  );
}

function SaleOverlay({ sale, prompt, inApp, onCancel, onCash, onClose }) {
  const { phase } = sale;
  return (
    <div className={styles.overlay} role="dialog" aria-live="polite">
      <div className={styles.sheet}>
        {sale.amount != null && <div className={styles.bigAmount}>{money(sale.amount)}</div>}
        {phase === "creating" && <p>Checking stock…</p>}
        {phase === "collecting" && (
          <>
            <p className={styles.promptText}>{prompt || (inApp ? "Tap, insert or swipe the card" : "Paying with the test simulator…")}</p>
            {inApp && <button className={styles.secondary} onClick={onCancel}>Cancel sale</button>}
          </>
        )}
        {phase === "processing" && <p>Processing payment…</p>}
        {phase === "cashConfirm" && (
          <>
            <p className={styles.promptText}>{sale.method === "venmo" ? "Venmo sale: record it once the payment shows up in your Venmo" : "Cash sale: take the cash, then record it"}</p>
            <ul className={styles.orderLines} style={{ textAlign: "left" }}>
              {sale.lines.map((l) => (
                <li key={l.id}><span>{l.qty} × {l.name}</span><span>{money(l.priceCents * l.qty)}</span></li>
              ))}
            </ul>
            <button className={styles.primary} onClick={onCash}>{sale.method === "venmo" ? "Venmo received: record sale" : "Got the cash: record sale"}</button>
            <button className={styles.secondary} onClick={onClose}>Cancel</button>
          </>
        )}
        {phase === "cashSaving" && <p>Recording the sale…</p>}
        {phase === "cashDone" && (
          <>
            <p className={styles.ok}>✓ {sale.method === "venmo" ? "Venmo" : "Cash"} sale recorded</p>
            <p className={styles.muted}>Stall stock updated. Nothing went through Stripe.</p>
            <button className={styles.primary} onClick={onClose}>Next sale</button>
          </>
        )}
        {phase === "recording" && <p>Paid ✓ — updating stock…</p>}
        {phase === "done" && (
          <>
            <p className={styles.ok}>✓ Paid</p>
            {!sale.recorded && <p className={styles.muted}>The payment went through. Stock is taking longer than usual to update; check the Sales tab in a minute.</p>}
            <button className={styles.primary} onClick={onClose}>Next sale</button>
          </>
        )}
        {phase === "canceled" && (
          <>
            <p>Sale canceled. Nothing was charged.</p>
            <button className={styles.primary} onClick={onClose}>Back</button>
          </>
        )}
        {phase === "error" && (
          <>
            <p className={styles.bad} style={{ whiteSpace: "pre-line" }}>{sale.message}</p>
            <button className={styles.primary} onClick={onClose}>Back</button>
          </>
        )}
      </div>
    </div>
  );
}
