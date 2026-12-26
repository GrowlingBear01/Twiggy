import { useCallback, useEffect, useRef, useState } from "react";
import { api, getToken, setToken, stream } from "./api.js";
import Auth from "./Auth.jsx";
import { GlidingTabs, HoldButton, MenuButton, SkeletonCard } from "./components.jsx";
import GroupOrder from "./GroupOrder.jsx";
import LiveVoice from "./LiveVoice.jsx";
import ProfileDrawer from "./ProfileDrawer.jsx";

const GROUP_MATCH = window.location.pathname.match(/^\/group\/([A-Za-z0-9]+)\/?$/);

const STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

const BLOCK_CODES = /ALLERGEN_BLOCKED|DIET_BLOCKED|RESTAURANT_CLOSED|OVER_LIMIT|UNSAFE_ITEM/;

function computeOrderStats(orders) {
  const active = orders.filter((o) => o.status !== "CANCELLED");
  const cancelled = orders.length - active.length;
  if (!active.length) return { count: 0, spent: 0, avgEta: 0, favorite: null, cancelled };
  const spent = active.reduce((s, o) => s + o.total, 0);
  const avgEta = Math.round(active.reduce((s, o) => s + (o.eta_minutes || 0), 0) / active.length);
  const counts = {};
  for (const o of active) counts[o.restaurant_name] = (counts[o.restaurant_name] || 0) + 1;
  let favorite = active[0].restaurant_name;
  for (const o of active) {
    if (counts[o.restaurant_name] > counts[favorite]) favorite = o.restaurant_name;
  }
  return { count: active.length, spent, avgEta, favorite, cancelled };
}

function getMealSuggestions(diet) {
  const istMinutes = (new Date().getUTCHours() * 60 + new Date().getUTCMinutes() + 330) % 1440;
  const hour = Math.floor(istMinutes / 60);
  const nonVeg = diet === "nonveg";
  if (hour >= 5 && hour < 11) {
    return { label: "Good morning", chips: ["A light breakfast under ₹200", "Masala dosa", "Something quick for breakfast"] };
  }
  if (hour >= 11 && hour < 16) {
    return {
      label: "Lunch time",
      chips: nonVeg
        ? ["Chicken biryani for one", "A light lunch under ₹300", "Something spicy under ₹300"]
        : ["A light veg lunch", "Something spicy under ₹300", "Paneer dish under ₹300"],
    };
  }
  if (hour >= 16 && hour < 19) {
    return { label: "Evening snacks", chips: ["Quick evening snack under ₹200", "Something spicy and light", "A sweet dessert under ₹200"] };
  }
  if (hour >= 19 && hour < 23) {
    return {
      label: "Dinner time",
      chips: nonVeg
        ? ["Chicken biryani for two", "Spicy dinner under ₹350", "Something comforting for dinner"]
        : ["Spicy veg dinner under ₹350", "North Indian dinner under ₹400", "A light dinner under ₹300"],
    };
  }
  return {
    label: "Late-night cravings",
    chips: nonVeg
      ? ["Something spicy under ₹300", "Quick snack under ₹200", "Chicken roll or biryani"]
      : ["Something spicy under ₹300", "Quick snack under ₹200", "A dessert under ₹250"],
  };
}

export default function App() {
  if (GROUP_MATCH) return <GroupOrder code={GROUP_MATCH[1].toUpperCase()} />;
  const [signedIn, setSignedIn] = useState(Boolean(getToken()));
  const signOut = () => { setToken(null); setSignedIn(false); };
  return signedIn ? <Chat signOut={signOut} /> : <Auth onDone={() => setSignedIn(true)} />;
}

// Only **bold** is interpreted; everything else is rendered as plain text.
function Rich({ text }) {
  return text.split(/(\*\*[^*]+\*\*)/).map((part, i) =>
    part.startsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : part);
}

function Trace({ steps }) {
  if (!steps.length) return null;
  return (
    <details className="trace" open={steps.some((s) => s.ok === undefined)}>
      <summary>{steps.length} tool call{steps.length > 1 && "s"}: {steps.map((s) => s.name).join(" → ")}</summary>
      {steps.map((s, i) => (
        <div key={i}>
          <span className={s.ok === false ? "bad" : "good"}>{s.ok === undefined ? "…" : s.ok ? "✓" : "✗"}</span>{" "}
          <code>{s.name}({JSON.stringify(s.args)})</code>
          {s.ok === false && <div className="bad">{s.result}</div>}
        </div>
      ))}
    </details>
  );
}

function Chat({ signOut }) {
  const [profile, setProfile] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [cart, setCart] = useState(null);
  const [orders, setOrders] = useState([]);
  const [speak, setSpeak] = useState(false);
  const [liveBarOpen, setLiveBarOpen] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [liveKey, setLiveKey] = useState(0);
  const [weather, setWeather] = useState("");
  const [blockedCount, setBlockedCount] = useState(0);
  const [hiddenUnsafe, setHiddenUnsafe] = useState(0);
  const [sideTab, setSideTab] = useState("cart");
  const [initialLoading, setInitialLoading] = useState(true);
  const [upsellMenu, setUpsellMenu] = useState(null);
  const [reorderingId, setReorderingId] = useState(null);
  const [cartPreview, setCartPreview] = useState(null);
  const [cartCheckoutBusy, setCartCheckoutBusy] = useState(false);
  const [cartCheckoutErr, setCartCheckoutErr] = useState("");
  const end = useRef(null);
  const liveSendRef = useRef(null);
  const liveActive = liveBarOpen || speak;
  const lastOrder = orders.find((o) => o.status !== "CANCELLED");
  const meal = getMealSuggestions(profile?.diet || "veg");
  const stats = computeOrderStats(orders);
  const overLimit = Boolean(cart?.max_total && cart.total > cart.max_total);

  const refresh = useCallback(async () => {
    try {
      const [c, o] = await Promise.all([api("/cart"), api("/orders")]);
      setCart(c);
      setOrders(o);
    } catch (err) { if (err.status === 401) signOut(); }
    finally { setInitialLoading(false); }
  }, [signOut]);

  useEffect(() => { api("/me").then(setProfile).catch(signOut); api("/weather").then((w) => setWeather(w.summary || "")).catch(() => {}); refresh(); }, []);
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  useEffect(() => {
    if (!cart?.restaurant_id) { setUpsellMenu(null); return; }
    api(`/restaurants/${cart.restaurant_id}/menu`)
      .then((res) => setUpsellMenu(res.dishes || []))
      .catch(() => setUpsellMenu(null));
  }, [cart?.restaurant_id]);

  const inCartIds = new Set((cart?.items || []).map((i) => i.dish_id));
  const upsells = (upsellMenu || [])
    .filter((d) => ["side", "dessert", "snack"].includes(d.category) && !inCartIds.has(d.dish_id))
    .filter((d) => !cart?.max_total || (cart.total + d.price) <= cart.max_total)
    .slice(0, 3);

  // Live order tracking: status changes are pushed into the chat and announced if voice is active.
  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      while (!controller.signal.aborted) {
        try {
          await stream("/orders/stream", (order) => {
            const label = order.status.replaceAll("_", " ").toLowerCase();
            setOrders((all) => [order, ...all.filter((o) => o.order_id !== order.order_id)]
              .sort((a, b) => b.placed_at - a.placed_at));
            setMessages((m) => [...m, { role: "update", text: `${order.order_id} is now ${label}` }]);
            // Skip duplicate "placed" announcement since place_order already confirmed it.
            if (liveSendRef.current && order.status !== "PLACED") {
              liveSendRef.current(
                `Briefly announce this live order status update in one warm, short sentence, matching the language the user has been using (English or Hinglish): your order from ${order.restaurant_name} is now ${label}.`,
                { queue: true, orderId: order.order_id }
              );
            }
          }, { signal: controller.signal });
        } catch { /* reconnect below */ }
        await new Promise((r) => setTimeout(r, 3000));
      }
    })();
    return () => controller.abort();
  }, []);

  async function send(text) {
    if (!text.trim() || busy) return;
    setInput("");
    if (liveActive) {
      setMessages((m) => [...m, { role: "user", text: text.trim() }]);
      liveSendRef.current?.(text.trim());
      return;
    }
    setBusy(true);
    setMessages((m) => [...m, { role: "user", text }, { role: "genie", text: "", steps: [] }]);
    const patch = (fn) => setMessages((m) => {
      const i = m.findLastIndex((x) => x.role === "genie");
      return m.map((x, j) => (j === i ? fn(x) : x));
    });
    try {
      await stream("/chat", (e) => {
        if (e.type === "token") patch((x) => ({ ...x, text: x.text + e.text }));
        if (e.type === "tool_call") patch((x) => ({ ...x, steps: [...x.steps, { name: e.name, args: e.args }] }));
        if (e.type === "tool_result") {
          setCartPreview(null);
          if (e.ok === false && BLOCK_CODES.test(String(e.result || ""))) setBlockedCount((c) => c + 1);
          if (e.ok && e.name === "get_menu" && e.result?.hidden_unsafe_count) {
            setHiddenUnsafe((c) => Math.max(c, e.result.hidden_unsafe_count));
          }
          patch((x) => ({ ...x, steps: x.steps.map((s, i) => (i === x.steps.length - 1 ? { ...s, ok: e.ok, result: e.result } : s)) }));
          refresh();
        }
      }, { body: { message: text } });
    } catch (err) { patch((x) => ({ ...x, text: err.message })); }
    setBusy(false);
    refresh();
  }

  function toggleMicButton() {
    if (liveBarOpen) {
      setLiveBarOpen(false);
      setMicOn(false);
    } else {
      setLiveBarOpen(true);
      setMicOn(true);
    }
  }

  const handleLiveEvent = useCallback((e) => {
    if (e.type === "user_transcript") {
      setMessages((m) => {
        const last = m[m.length - 1];
        if (last?.role === "user" && last.live) {
          return m.map((x, i) => (i === m.length - 1 ? { ...x, text: x.text + e.text } : x));
        }
        return [...m, { role: "user", text: e.text, live: true }];
      });
    } else if (e.type === "model_transcript") {
      setMessages((m) => {
        const last = m[m.length - 1];
        if (last?.role === "genie" && last.live) {
          return m.map((x, i) => (i === m.length - 1 ? { ...x, text: x.text + e.text } : x));
        }
        // Fill an empty tool_call placeholder bubble instead of creating a duplicate bubble.
        const emptyIdx = m.findLastIndex((x) => x.role === "genie" && x.live && !x.text);
        if (emptyIdx !== -1) {
          return m.map((x, i) => (i === emptyIdx ? { ...x, text: e.text } : x));
        }
        return [...m, { role: "genie", text: e.text, steps: [], live: true }];
      });
    } else if (e.type === "turn_complete") {
      setMessages((m) => m.map((x) => (x.live ? { ...x, live: false } : x)));
    } else if (e.type === "tool_call") {
      setMessages((m) => {
        const i = m.findLastIndex((x) => x.role === "genie");
        if (i === -1) return [...m, { role: "genie", text: "", steps: [{ name: e.name, args: e.args }], live: true }];
        return m.map((x, j) => (j === i ? { ...x, steps: [...(x.steps || []), { name: e.name, args: e.args }] } : x));
      });
    } else if (e.type === "tool_result") {
      setCartPreview(null);
      if (e.ok === false && BLOCK_CODES.test(String(e.result || ""))) setBlockedCount((c) => c + 1);
      if (e.ok && e.name === "get_menu" && e.result?.hidden_unsafe_count) {
        setHiddenUnsafe((c) => Math.max(c, e.result.hidden_unsafe_count));
      }
      setMessages((m) => {
        const i = m.findLastIndex((x) => x.role === "genie" && x.steps?.length);
        if (i === -1) return m;
        return m.map((x, j) => (j === i ? {
          ...x,
          steps: x.steps.map((s, k) => (k === x.steps.length - 1 ? { ...s, ok: e.ok, result: e.result } : s)),
        } : x));
      });
    } else if (e.type === "order") {
      setMessages((m) => [...m, { role: "update", text: `Order ${e.order.order_id} placed with ${e.order.restaurant_name} · ₹${e.order.total}` }]);
    }
  }, []);

  async function startGroupOrder() {
    try {
      const g = await api("/groups", { method: "POST" });
      window.location.href = g.share_path;
    } catch (err) { alert(err.message); }
  }

  async function reset() {
    await api("/chat", { method: "DELETE" });
    setMessages([]);
    setBlockedCount(0);
    setHiddenUnsafe(0);
    refresh();
  }

  async function cancel(id) {
    try { await api(`/orders/${id}/cancel`, { method: "POST" }); } catch (err) { alert(err.message); }
    refresh();
  }

  async function setCartQty(dishId, quantity) {
    setCartPreview(null);
    setCartCheckoutErr("");
    try {
      const updated = await api("/cart/items", {
        method: "POST",
        body: { dish_id: dishId, quantity, mode: "set" },
      });
      setCart(updated);
    } catch (err) { setCartCheckoutErr(err.message); }
  }

  async function emptyCart() {
    setCartPreview(null);
    setCartCheckoutErr("");
    try {
      const updated = await api("/cart", { method: "DELETE" });
      setCart(updated);
    } catch (err) { setCartCheckoutErr(err.message); }
  }

  async function previewCart(ack = false) {
    if (cartCheckoutBusy) return;
    setCartCheckoutBusy(true);
    setCartCheckoutErr("");
    try {
      const prev = await api("/orders/preview", { method: "POST", body: { acknowledge_warnings: ack } });
      setCartPreview(prev);
    } catch (err) {
      setCartPreview(null);
      setCartCheckoutErr(err.message);
    } finally {
      setCartCheckoutBusy(false);
    }
  }

  async function placeFromCart() {
    if (!cartPreview?.confirmation_id || cartCheckoutBusy) return;
    setCartCheckoutBusy(true);
    setCartCheckoutErr("");
    try {
      const order = await api("/orders", { method: "POST", body: { confirmation_id: cartPreview.confirmation_id } });
      setCartPreview(null);
      await refresh();
      setSideTab("orders");
      setMessages((m) => [...m, { role: "update", text: `Order ${order.order_id} placed with ${order.restaurant_name} · ₹${order.total}` }]);
    } catch (err) {
      setCartPreview(null);
      setCartCheckoutErr(err.message);
    } finally {
      setCartCheckoutBusy(false);
    }
  }

  async function reorder(order) {
    if (reorderingId) return;
    const otherRest = cart?.items?.length && cart.restaurant_name && cart.restaurant_name !== order.restaurant_name;
    if (otherRest && !window.confirm(`Replace your current cart from ${cart.restaurant_name} with ${order.restaurant_name}?`)) {
      return;
    }
    setReorderingId(order.order_id);
    const skipped = [];
    let added = 0;
    try {
      for (let i = 0; i < order.items.length; i++) {
        const it = order.items[i];
        try {
          await api("/cart/items", {
            method: "POST",
            body: { dish_id: it.dish_id, quantity: it.quantity, mode: "set", replace_cart: Boolean(otherRest && i === 0) },
          });
          added += 1;
        } catch (err) {
          if (BLOCK_CODES.test(String(err.message || ""))) setBlockedCount((c) => c + 1);
          skipped.push(`${it.name}: ${err.message}`);
        }
      }
      await refresh();
      if (added > 0) setSideTab("cart");
      if (skipped.length) {
        setMessages((m) => [...m, { role: "update", text: `Reorder note — skipped ${skipped.join("; ")}` }]);
      }
    } finally {
      setReorderingId(null);
    }
  }

  return (
    <div className="layout">
      <header>
        <h1>Genie <small>by Twiggy</small></h1>
        <div className="header-spacer" />
        {profile && (
          <button type="button" className="avatar-btn" onClick={() => setProfileOpen(true)} title={`Account · ${profile.first_name || profile.email}`} aria-label="Account and profile">
            {(profile.first_name || profile.email || "U")[0].toUpperCase()}
          </button>
        )}
        <MenuButton items={[
          { label: "Account & profile", onClick: () => setProfileOpen(true) },
          { label: "Group order", onClick: startGroupOrder },
          { label: "New chat", onClick: reset },
          { label: "Log out", onClick: signOut, danger: true },
        ]} />
      </header>

      {profileOpen && profile && (
        <ProfileDrawer
          profile={profile}
          onClose={() => setProfileOpen(false)}
          onSaved={(updated, cityChanged) => {
            setProfile(updated);
            setProfileOpen(false);
            setLiveKey((k) => k + 1); // reconnect LiveVoice with the new profile rules
            api("/weather").then((w) => setWeather(w.summary || "")).catch(() => {});
            refresh();
            setMessages((m) => [...m, {
              role: "update",
              text: `Profile updated: ${updated.city} · ${updated.diet}${updated.allergens.length ? ` · no ${updated.allergens.join(", ")}` : ""} · ₹${updated.budget}${cityChanged ? " (cart cleared for new city)" : ""}`,
            }]);
          }}
        />
      )}

      <section className="chat">
        <div className="messages" aria-live="polite">
          {!messages.length && (
            <div className="empty">
              <p>{meal.label}{profile?.first_name ? `, ${profile.first_name}` : ""}{weather ? ` · ${weather}` : ""} — what are you in the mood for?</p>
              {lastOrder && (
                <button
                  className="chip on usual"
                  onClick={() => send(`Order my usual from ${lastOrder.restaurant_name}: ${lastOrder.items.map((i) => `${i.quantity}x ${i.name}`).join(", ")}`)}
                >
                  Your usual: {lastOrder.items[0]?.name}{lastOrder.items.length > 1 ? ` +${lastOrder.items.length - 1}` : ""} · {lastOrder.restaurant_name}
                </button>
              )}
              {meal.chips.map((s) => (
                <button key={s} className="chip" onClick={() => send(s)}>{s}</button>
              ))}
            </div>
          )}
          {messages.map((m, i) => (
            <div key={i} className={`msg ${m.role}`}>
              {m.steps && <Trace steps={m.steps} />}
              {m.text ? <div className="bubble"><Rich text={m.text.trim()} /></div> : <div className="bubble typing" aria-label="Thinking"><span className="dots"><i /><i /><i /></span></div>}
            </div>
          ))}
          <div ref={end} />
        </div>
        {liveActive && (
          <LiveVoice
            key={liveKey}
            showBar={liveBarOpen}
            micOn={micOn}
            hasHistory={messages.length > 0}
            onToggleMic={() => setMicOn((v) => !v)}
            onClose={() => { setLiveBarOpen(false); setMicOn(false); }}
            onEvent={handleLiveEvent}
            onRefresh={refresh}
            onSpeaking={setSpeaking}
            sendRef={liveSendRef}
          />
        )}
        <form className="composer" onSubmit={(e) => { e.preventDefault(); send(input); }}>
          <button type="button" className={liveBarOpen ? "primary" : ""} onClick={toggleMicButton} disabled={busy} aria-label={liveBarOpen ? "End live voice" : "Start live voice"}>
            {liveBarOpen ? "■" : "🎤"}
          </button>
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={liveBarOpen && micOn ? "Speak or type…" : "Order in English or Hinglish"} aria-label="Message Genie" />
          <label className="speak">
            <input type="checkbox" checked={speak} onChange={(e) => setSpeak(e.target.checked)} />
            {" "}{speaking && !liveBarOpen ? "Speaking…" : "Read aloud"}
          </label>
          <button className="primary send-btn" disabled={busy || !input.trim()}>
            {busy ? <span className="spinner" aria-label="Sending" /> : "Send"}
          </button>
        </form>
      </section>

      <aside>
        <GlidingTabs
          active={sideTab}
          onChange={setSideTab}
          tabs={[
            { id: "cart", label: cart?.items.length ? `Cart (${cart.items.length})` : "Cart" },
            { id: "orders", label: orders.length ? `Orders (${orders.length})` : "Orders" },
            { id: "insights", label: "Insights" },
          ]}
        />

        <div className="tab-panel" key={sideTab}>
          {initialLoading ? (
            <>
              <SkeletonCard />
              <SkeletonCard />
            </>
          ) : sideTab === "cart" ? (
            <>
              <div className="card">
                <div className="drawer-head cart-head">
                  <h2>Your cart</h2>
                  {cart && (
                    <button
                      type="button"
                      className={`shield-pill ${overLimit ? "danger open" : ""}`}
                      aria-label={overLimit ? `Over your ₹${cart.max_total} limit` : `Guard active: ${cart.diet}`}
                    >
                      <span className="shield-icon" aria-hidden="true">{overLimit ? "⚠" : "🛡"}</span>
                      <span className="shield-text">
                        {overLimit ? (
                          <>Over ₹{cart.max_total} limit (₹{cart.total})</>
                        ) : (
                          <>
                            {cart.diet}{cart.excluded_allergens.length > 0 && `, no ${cart.excluded_allergens.join(", ")}`}{cart.max_total && `, ≤₹${cart.max_total}`}
                            {(blockedCount > 0 || hiddenUnsafe > 0) && (
                              <> · {blockedCount > 0 ? `${blockedCount} blocked` : ""}{blockedCount > 0 && hiddenUnsafe > 0 ? ", " : ""}{hiddenUnsafe > 0 ? `${hiddenUnsafe} hidden` : ""}</>
                            )}
                          </>
                        )}
                      </span>
                    </button>
                  )}
                </div>
                {cart?.items.length ? (<>
                  <p className="muted">{cart.restaurant_name} · about {cart.eta_minutes} min</p>
                  {cart.items.map((i) => (
                    <div className="line cart-line" key={i.dish_id}>
                      <span className="cart-name">{i.name}</span>
                      <span className="qty-stepper">
                        <button type="button" onClick={() => setCartQty(i.dish_id, i.quantity - 1)} aria-label={`Decrease ${i.name}`}>−</button>
                        <span>{i.quantity}</span>
                        <button type="button" onClick={() => setCartQty(i.dish_id, i.quantity + 1)} aria-label={`Increase ${i.name}`}>+</button>
                      </span>
                      <span className="cart-price">₹{i.line_total}</span>
                    </div>
                  ))}
                  <div className="line total"><span>Total</span><span>₹{cart.total}</span></div>
                  {cartCheckoutErr && <p className="bad" role="alert">{cartCheckoutErr}</p>}
                  {cartPreview?.warnings?.length > 0 && (
                    <p className="warn-note">⚠ {cartPreview.warnings.join(" ")}</p>
                  )}
                  <div className="cart-actions">
                    {!cartPreview ? (
                      <button
                        type="button"
                        className="primary"
                        disabled={overLimit || cartCheckoutBusy}
                        onClick={() => previewCart(false)}
                      >
                        {cartCheckoutBusy ? "Checking…" : `Preview & order · ₹${cart.total}`}
                      </button>
                    ) : cartPreview.status === "needs_acknowledgement" ? (
                      <button
                        type="button"
                        className="primary"
                        disabled={cartCheckoutBusy}
                        onClick={() => previewCart(true)}
                      >
                        {cartCheckoutBusy ? "Checking…" : "Accept warning & continue"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={`primary progress-btn ${cartCheckoutBusy ? "busy" : ""}`}
                        disabled={cartCheckoutBusy}
                        onClick={placeFromCart}
                      >
                        {cartCheckoutBusy ? "Placing order…" : `Confirm order · ₹${cartPreview.cart.total}`}
                      </button>
                    )}
                    <HoldButton label="Hold to empty cart" onConfirm={emptyCart} />
                  </div>
                </>) : <p className="muted">Empty</p>}
              </div>
              {upsells.length > 0 && (
                <div className="card">
                  <h2>Complete your meal</h2>
                  <div className="upsell-list">
                    {upsells.map((d) => (
                      <div className="line cart-line" key={d.dish_id}>
                        <span className="cart-name">{d.name} <small className="muted">₹{d.price}</small></span>
                        <button type="button" className="upsell-add" onClick={() => setCartQty(d.dish_id, 1)}>+ Add</button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : sideTab === "orders" ? (
            orders.length ? orders.slice(0, 5).map((o) => (
              <div className="card" key={o.order_id}>
                <h2>{o.order_id}</h2>
                <p className="muted">{o.restaurant_name} · ₹{o.total}</p>
                {o.status === "CANCELLED" ? <p className="bad">Cancelled</p> : (
                  <ol className="stages">
                    {STAGES.map((s, i) => <li key={s} className={i <= STAGES.indexOf(o.status) ? "on" : ""}>{s.replaceAll("_", " ").toLowerCase()}</li>)}
                  </ol>
                )}
                <div className="order-actions">
                  <button type="button" disabled={reorderingId === o.order_id} onClick={() => reorder(o)}>
                    {reorderingId === o.order_id ? "Adding…" : "Reorder"}
                  </button>
                  {["PLACED", "ACCEPTED"].includes(o.status) && (
                    <HoldButton label="Hold to cancel" onConfirm={() => cancel(o.order_id)} />
                  )}
                </div>
              </div>
            )) : (
              <div className="card"><p className="muted">No orders yet.</p></div>
            )
          ) : (
            <div className="card">
              <h2>Your insights</h2>
              {stats.count ? (
                <div className="stats-grid">
                  <div><span className="muted">Spent</span><strong>₹{stats.spent}</strong></div>
                  <div><span className="muted">Orders</span><strong>{stats.count}</strong></div>
                  <div><span className="muted">Avg ETA</span><strong>{stats.avgEta} min</strong></div>
                  <div><span className="muted">Favorite</span><strong>{stats.favorite}</strong></div>
                </div>
              ) : <p className="muted">Place your first order to see insights.</p>}
              {stats.cancelled > 0 && <p className="muted">{stats.cancelled} cancelled order{stats.cancelled > 1 ? "s" : ""} excluded.</p>}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
