import { useCallback, useEffect, useRef, useState } from "react";
import { api, getToken, setToken, stream } from "./api.js";
import Auth from "./Auth.jsx";
import { GlidingTabs, HoldButton, MenuButton, SkeletonCard } from "./components.jsx";
import GroupOrder from "./GroupOrder.jsx";
import { OrderRouteFigure, MealFigure, TiffinFigure } from "./HairlineFigures.jsx";
import InsightsView from "./InsightsView.jsx";
import LiveVoice from "./LiveVoice.jsx";
import ProfileDrawer from "./ProfileDrawer.jsx";
import { getInitialTheme, toggleThemeWithRipple } from "./theme.js";
import TwigguMascot from "./TwigguMascot.jsx";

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
    return { period: "morning", label: "Good morning", chips: ["A light breakfast under ₹200", "Masala dosa", "Something quick for breakfast"] };
  }
  if (hour >= 11 && hour < 16) {
    return {
      period: "lunch",
      label: "Lunch time",
      chips: nonVeg
        ? ["Chicken biryani for one", "A light lunch under ₹300", "Something spicy under ₹300"]
        : ["A light veg lunch", "Something spicy under ₹300", "Paneer dish under ₹300"],
    };
  }
  if (hour >= 16 && hour < 19) {
    return { period: "evening", label: "Evening snacks", chips: ["Quick evening snack under ₹200", "Something spicy and light", "A sweet dessert under ₹200"] };
  }
  if (hour >= 19 && hour < 23) {
    return {
      period: "dinner",
      label: "Dinner time",
      chips: nonVeg
        ? ["Chicken biryani for two", "Spicy dinner under ₹350", "Something comforting for dinner"]
        : ["Spicy veg dinner under ₹350", "North Indian dinner under ₹400", "A light dinner under ₹300"],
    };
  }
  return {
    period: "latenight",
    label: "Late-night cravings",
    chips: nonVeg
      ? ["Something spicy under ₹300", "Quick snack under ₹200", "Chicken roll or biryani"]
      : ["Something spicy under ₹300", "Quick snack under ₹200", "A dessert under ₹250"],
  };
}

function WeatherGlyph({ weather, period }) {
  const w = (weather || "").toLowerCase();
  if (/rain|drizzle|shower|storm/.test(w)) {
    return (
      <svg className="wx-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M4.2 10.2h7.4a2.4 2.4 0 0 0 .3-4.78 3.6 3.6 0 0 0-6.8-.9A2.6 2.6 0 0 0 4.2 10.2Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
        <path d="M6 12.2l-.7 1.8M9 12.2l-.7 1.8M11.6 12.2l-.7 1.8" stroke="var(--accent)" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
    );
  }
  if (/cloud|overcast|fog|mist|haze/.test(w)) {
    return (
      <svg className="wx-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M3.8 11.2h8.2a2.5 2.5 0 0 0 .25-4.98 3.7 3.7 0 0 0-7-.85 2.8 2.8 0 0 0-1.45 5.83Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      </svg>
    );
  }
  if (period === "latenight" || period === "dinner") {
    return (
      <svg className="wx-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M10.8 2.9A5.2 5.2 0 1 0 13.1 10.4a4.2 4.2 0 1 1-2.3-7.5Z" stroke="var(--accent)" strokeWidth="1.2" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg className="wx-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="3" stroke="var(--accent)" strokeWidth="1.2" />
      <path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M12.4 3.6l-1 1M4.6 11.4l-1 1" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" />
    </svg>
  );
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
  const [toast, setToast] = useState(null);
  const [theme, setTheme] = useState(getInitialTheme);
  const [historyOpen, setHistoryOpen] = useState(true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [threadId, setThreadId] = useState(() => `t_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  const [history, setHistory] = useState([]);
  const [kitchenBaskets, setKitchenBaskets] = useState({});
  const [serverLoaded, setServerLoaded] = useState(false);
  const end = useRef(null);
  const liveSendRef = useRef(null);
  const hasMessagesRef = useRef(false);
  const toastTimerRef = useRef(null);
  const threadSaveTimerRef = useRef(null);
  const liveActive = liveBarOpen || speak;

  const historyKey = profile?.email ? `twiggy_chats_${profile.email}` : null;
  const basketsKey = profile?.email ? `twiggy_baskets_${profile.email}` : null;

  const saveBaskets = useCallback((updater) => {
    setKitchenBaskets((prev) => (typeof updater === "function" ? updater(prev) : updater));
  }, []);

  // Load saved chat threads & extra kitchen baskets from the server (one-time migration from localStorage).
  useEffect(() => {
    if (!profile?.email) return;
    let cancelled = false;
    (async () => {
      try {
        const [threads, baskets] = await Promise.all([
          api("/threads").catch(() => []),
          api("/baskets").catch(() => ({})),
        ]);
        if (cancelled) return;

        let nextThreads = Array.isArray(threads) ? threads : [];
        let nextBaskets = baskets && typeof baskets === "object" ? baskets : {};

        if (!nextThreads.length && historyKey) {
          try {
            const legacy = JSON.parse(localStorage.getItem(historyKey) || "[]");
            if (Array.isArray(legacy) && legacy.length) {
              nextThreads = legacy.slice(0, 25);
              for (const t of nextThreads) {
                if (!t?.id || !Array.isArray(t.messages) || !t.messages.length) continue;
                api(`/threads/${encodeURIComponent(t.id)}`, {
                  method: "PUT",
                  body: {
                    title: (t.title || "Chat").slice(0, 80),
                    messages: t.messages.slice(-200),
                    restaurant_id: t.restaurantId || null,
                  },
                }).catch(() => {});
              }
              localStorage.removeItem(historyKey);
            }
          } catch { /* ignore */ }
        }

        if (!Object.keys(nextBaskets).length && basketsKey) {
          try {
            const legacy = JSON.parse(localStorage.getItem(basketsKey) || "{}");
            if (legacy && typeof legacy === "object" && Object.keys(legacy).length) {
              nextBaskets = legacy;
              for (const b of Object.values(legacy)) {
                if (!b?.restaurant_id || !Array.isArray(b.items) || !b.items.length) continue;
                api(`/baskets/${encodeURIComponent(b.restaurant_id)}`, {
                  method: "PUT",
                  body: {
                    restaurant_id: b.restaurant_id,
                    restaurant_name: b.restaurant_name || "Kitchen",
                    eta_minutes: b.eta_minutes || 30,
                    total: b.total || 0,
                    items: b.items,
                  },
                }).catch(() => {});
              }
              localStorage.removeItem(basketsKey);
            }
          } catch { /* ignore */ }
        }

        setHistory(nextThreads);
        setKitchenBaskets(nextBaskets);
      } finally {
        if (!cancelled) setServerLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, [profile?.email, historyKey, basketsKey]);

  // Keep the active backend cart mirrored inside kitchenBaskets & synced to Postgres.
  useEffect(() => {
    if (!serverLoaded || !cart?.restaurant_id || !cart.items?.length) return;
    const payload = {
      restaurant_id: cart.restaurant_id,
      restaurant_name: cart.restaurant_name,
      eta_minutes: cart.eta_minutes,
      total: cart.total,
      items: cart.items.map((i) => ({
        dish_id: i.dish_id,
        name: i.name,
        quantity: i.quantity,
        unit_price: i.unit_price,
        line_total: i.line_total,
      })),
    };
    saveBaskets((prev) => ({ ...prev, [cart.restaurant_id]: payload }));
    api(`/baskets/${encodeURIComponent(cart.restaurant_id)}`, { method: "PUT", body: payload }).catch(() => {});
  }, [cart, serverLoaded, saveBaskets]);

  // Persist active chat thread to Postgres (debounced so streaming tokens don't spam the DB).
  useEffect(() => {
    if (!serverLoaded || !messages.length) return;
    const firstUser = messages.find((m) => m.role === "user")?.text?.trim();
    const title = (firstUser || messages[0]?.text || "Chat").slice(0, 44);
    const restaurantId = cart?.restaurant_id || history.find((t) => t.id === threadId)?.restaurantId || null;

    setHistory((prev) => {
      const existing = prev.find((t) => t.id === threadId);
      const entry = {
        id: threadId,
        title,
        messages,
        restaurantId: cart?.restaurant_id || existing?.restaurantId || null,
        updatedAt: Date.now(),
      };
      return existing
        ? [entry, ...prev.filter((t) => t.id !== threadId)]
        : [entry, ...prev].slice(0, 25);
    });

    if (threadSaveTimerRef.current) clearTimeout(threadSaveTimerRef.current);
    threadSaveTimerRef.current = setTimeout(() => {
      api(`/threads/${encodeURIComponent(threadId)}`, {
        method: "PUT",
        body: {
          title,
          messages: messages.slice(-200),
          restaurant_id: restaurantId,
        },
      }).catch(() => {});
    }, 350);
    return () => { if (threadSaveTimerRef.current) clearTimeout(threadSaveTimerRef.current); };
  }, [messages, cart?.restaurant_id, serverLoaded, threadId]);

  const showToast = useCallback((text, action = "orders") => {
    setToast({ id: Date.now(), text, action });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4200);
  }, []);

  useEffect(() => {
    hasMessagesRef.current = messages.length > 0;
  }, [messages.length]);

  useEffect(() => () => { if (toastTimerRef.current) clearTimeout(toastTimerRef.current); }, []);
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
            if (hasMessagesRef.current) {
              setMessages((m) => (m.length > 0 ? [...m, { role: "update", text: `${order.order_id} is now ${label}` }] : m));
            } else {
              showToast(`${order.order_id} is now ${label}`);
            }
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
          if (e.ok && e.name === "place_order") {
            setSideTab("orders");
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
      setSideTab("orders");
      setMessages((m) => [...m, { role: "update", text: `Order ${e.order.order_id} placed with ${e.order.restaurant_name} · ₹${e.order.total}` }]);
    }
  }, []);

  async function startGroupOrder() {
    try {
      const g = await api("/groups", { method: "POST" });
      window.location.href = g.share_path;
    } catch (err) { alert(err.message); }
  }

  // Auto-promote the first saved kitchen if the live cart is empty (e.g. after chat order or reload).
  const promotingRef = useRef(false);
  useEffect(() => {
    if (initialLoading || !cart || cart.items?.length || promotingRef.current) return;
    const next = Object.values(kitchenBaskets).find((b) => b?.items?.length);
    if (!next) return;
    promotingRef.current = true;
    activateBasket(next).finally(() => { promotingRef.current = false; });
  }, [initialLoading, cart?.items?.length, kitchenBaskets]);

  const otherBaskets = Object.values(kitchenBaskets).filter(
    (b) => b?.items?.length && b.restaurant_id !== cart?.restaurant_id
  );
  const totalCartItems =
    (cart?.items?.length || 0) +
    otherBaskets.reduce((sum, b) => sum + b.items.length, 0);

  async function activateBasket(basket) {
    setCartPreview(null);
    setCartCheckoutErr("");
    try {
      await api("/cart", { method: "DELETE" });
      for (let i = 0; i < basket.items.length; i++) {
        await api("/cart/items", {
          method: "POST",
          body: { dish_id: basket.items[i].dish_id, quantity: basket.items[i].quantity, mode: "set", replace_cart: i === 0 },
        });
      }
    } catch (err) {
      setCartCheckoutErr(err.message);
    }
    await refresh();
  }

  function removeBasket(restId) {
    saveBaskets((prev) => {
      const next = { ...prev };
      delete next[restId];
      return next;
    });
    api(`/baskets/${encodeURIComponent(restId)}`, { method: "DELETE" }).catch(() => {});
  }

  async function reset() {
    setCartPreview(null);
    setCartCheckoutErr("");
    setMessages([]);
    setThreadId(`t_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
    setInsightsOpen(false);
    setBlockedCount(0);
    setHiddenUnsafe(0);
    await api("/chat", { method: "DELETE" }).catch(() => {});
    await refresh();
  }

  function openThread(t) {
    if (t.id === threadId && !insightsOpen) return;
    setCartPreview(null);
    setCartCheckoutErr("");
    setThreadId(t.id);
    setMessages(t.messages || []);
    setInsightsOpen(false);
  }

  function deleteThread(e, id) {
    e.stopPropagation();
    setHistory((prev) => prev.filter((t) => t.id !== id));
    api(`/threads/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
    if (id === threadId) {
      setMessages([]);
      setThreadId(`t_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
    }
  }

  async function cancel(id) {
    try { await api(`/orders/${id}/cancel`, { method: "POST" }); } catch (err) { alert(err.message); }
    refresh();
  }

  async function setCartQty(dishId, quantity) {
    const restId = cart?.restaurant_id;
    setCartPreview(null);
    setCartCheckoutErr("");
    try {
      const updated = await api("/cart/items", {
        method: "POST",
        body: { dish_id: dishId, quantity, mode: "set" },
      });
      if (!updated.items?.length && restId) {
        const nextBasket = Object.values(kitchenBaskets).find(
          (b) => b?.items?.length && b.restaurant_id !== restId
        );
        removeBasket(restId);
        if (nextBasket) {
          await activateBasket(nextBasket);
          return;
        }
      }
      setCart(updated);
    } catch (err) { setCartCheckoutErr(err.message); }
  }

  async function emptyCart() {
    const restId = cart?.restaurant_id;
    const nextBasket = Object.values(kitchenBaskets).find(
      (b) => b?.items?.length && b.restaurant_id !== restId
    );
    setCartPreview(null);
    setCartCheckoutErr("");
    try {
      const updated = await api("/cart", { method: "DELETE" });
      if (restId) removeBasket(restId);
      if (nextBasket) {
        await activateBasket(nextBasket);
      } else {
        setCart(updated);
      }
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
    const orderedRestId = cart?.restaurant_id;
    const nextBasket = Object.values(kitchenBaskets).find(
      (b) => b?.items?.length && b.restaurant_id !== orderedRestId
    );
    setCartCheckoutBusy(true);
    setCartCheckoutErr("");
    try {
      const order = await api("/orders", { method: "POST", body: { confirmation_id: cartPreview.confirmation_id } });
      if (orderedRestId) removeBasket(orderedRestId);
      setCartPreview(null);
      if (nextBasket) {
        await activateBasket(nextBasket);
      } else {
        await refresh();
      }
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
    <div className={`layout workspace ${historyOpen ? "" : "is-collapsed"}`}>
      {(mobileNavOpen || mobileCartOpen) && (
        <div
          className="mobile-scrim"
          onClick={() => { setMobileNavOpen(false); setMobileCartOpen(false); }}
          aria-hidden="true"
        />
      )}

      <div className="mobile-topbar">
        <button
          type="button"
          className="mob-icon-btn"
          onClick={() => { setMobileNavOpen(true); setMobileCartOpen(false); }}
          aria-label="Open chat history"
        >
          <svg viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <path d="M3 5h12M3 9h12M3 13h8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
        <div className="mob-brand">
          <span className="brand-dot" aria-hidden="true" />
          <strong>Genie</strong>
        </div>
        <div className="header-spacer" />
        <button
          type="button"
          className="theme-btn"
          onClick={(e) => toggleThemeWithRipple(theme, e, setTheme)}
          aria-label={theme === "dark" ? "Switch to day mode" : "Switch to night mode"}
        >
          {theme === "dark" ? (
            <svg viewBox="0 0 18 18" fill="none" aria-hidden="true">
              <circle cx="9" cy="9" r="3.4" stroke="currentColor" strokeWidth="1.35" />
              <path d="M9 2v1.6M9 14.4V16M2 9h1.6M14.4 9H16M4 4l1.1 1.1M12.9 12.9L14 14M14 4l-1.1 1.1M5.1 12.9L4 14" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
            </svg>
          ) : (
            <svg viewBox="0 0 18 18" fill="none" aria-hidden="true">
              <path d="M12.4 3.2A6 6 0 1 0 14.8 11.8a4.8 4.8 0 1 1-2.4-8.6Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
            </svg>
          )}
        </button>
        <button
          type="button"
          className="mob-cart-btn"
          onClick={() => { setMobileCartOpen(true); setMobileNavOpen(false); }}
          aria-label="Open cart and orders"
        >
          <svg viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <path d="M3.5 6.2h11l-1 8.3h-9l-1-8.3Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
            <path d="M6.5 6.2V5a2.5 2.5 0 0 1 5 0v1.2" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
          </svg>
          {totalCartItems > 0 && <span className="mob-cart-count">{totalCartItems}</span>}
        </button>
      </div>

      <nav className={`history-rail ${historyOpen ? "is-open" : "is-closed"} ${mobileNavOpen ? "mob-open" : ""}`} aria-label="Chat history">
        <div className="hr-top">
          <div className="hr-brand">
            <span className="brand-dot" aria-hidden="true" />
            <span className="hr-brand-text">
              <strong>Genie</strong> <small>by Twiggy</small>
            </span>
          </div>
          <button
            type="button"
            className="hr-toggle hr-close-mob"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close chat history"
          >
            ×
          </button>
          <button
            type="button"
            className="hr-toggle hr-toggle-desk"
            onClick={() => setHistoryOpen((v) => !v)}
            aria-label={historyOpen ? "Collapse chat history" : "Expand chat history"}
            title={historyOpen ? "Collapse sidebar" : "Expand sidebar"}
          >
            <svg viewBox="0 0 18 18" fill="none" aria-hidden="true">
              <rect x="2.5" y="3" width="13" height="12" rx="2.5" stroke="currentColor" strokeWidth="1.35" />
              <path d="M6.8 3.3v11.4" stroke="currentColor" strokeWidth="1.35" />
            </svg>
          </button>
        </div>

        <button type="button" className="hr-new" onClick={() => { reset(); setMobileNavOpen(false); }} title="New chat">
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M8 3.2v9.6M3.2 8h9.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <span className="hr-new-label">New chat</span>
        </button>

        <div className="hr-section">
          <div className="hr-label">Chat History</div>
          <div className="hr-list">
            {history.length ? history.map((t, idx) => (
              <div
                key={t.id}
                role="button"
                tabIndex={0}
                className={`hr-item ${t.id === threadId && !insightsOpen ? "is-active" : ""}`}
                style={{ animationDelay: `${Math.min(idx, 8) * 30}ms` }}
                onClick={() => { openThread(t); setMobileNavOpen(false); }}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { openThread(t); setMobileNavOpen(false); } }}
                title={t.title}
              >
                <span className="hr-item-title">{t.title}</span>
                {t.restaurantId && kitchenBaskets[t.restaurantId]?.items?.length > 0 && (
                  <span
                    className="hr-cart-badge"
                    title={`${kitchenBaskets[t.restaurantId].items.length} item${kitchenBaskets[t.restaurantId].items.length > 1 ? "s" : ""} waiting in cart`}
                  >
                    {kitchenBaskets[t.restaurantId].items.length}
                  </span>
                )}
                <button
                  type="button"
                  className="hr-del"
                  onClick={(e) => deleteThread(e, t.id)}
                  aria-label={`Delete ${t.title}`}
                  title="Delete chat"
                >
                  ×
                </button>
              </div>
            )) : (
              <p className="hr-empty">No past chats yet.</p>
            )}
          </div>
        </div>
      </nav>

      {profileOpen && profile && (
        <ProfileDrawer
          profile={profile}
          onClose={() => setProfileOpen(false)}
          onSaved={(updated, cityChanged) => {
            const changes = [];
            const oldName = [profile.first_name, profile.last_name].filter(Boolean).join(" ");
            const newName = [updated.first_name, updated.last_name].filter(Boolean).join(" ");
            if (oldName !== newName) changes.push(`name: ${newName || "cleared"}`);
            if (profile.city !== updated.city) changes.push(`city: ${updated.city}${cityChanged ? " (cart cleared)" : ""}`);
            if (profile.diet !== updated.diet) changes.push(`diet: ${updated.diet}`);
            const oldAll = [...(profile.allergens || [])].sort().join(",");
            const newAll = [...(updated.allergens || [])].sort().join(",");
            if (oldAll !== newAll) changes.push(`allergies: ${updated.allergens?.length ? updated.allergens.map((a) => a.replace("_", " ")).join(", ") : "none"}`);
            if (profile.budget !== updated.budget) changes.push(`budget: ₹${updated.budget}`);
            if ((profile.address || "") !== (updated.address || "")) changes.push("address updated");
            const note = changes.length ? `Updated · ${changes.join(" · ")}` : "No profile changes";

            setProfile(updated);
            setProfileOpen(false);
            setLiveKey((k) => k + 1); // reconnect LiveVoice with the new profile rules
            api("/weather").then((w) => setWeather(w.summary || "")).catch(() => {});
            refresh();
            if (hasMessagesRef.current) {
              setMessages((m) => (m.length > 0 ? [...m, { role: "update", text: note }] : m));
            } else {
              showToast(note, "profile");
            }
          }}
        />
      )}

      <section className="chat">
        {toast && (
          <button
            type="button"
            className="status-toast"
            onClick={() => {
              const action = toast.action;
              setToast(null);
              if (action === "profile") setProfileOpen(true);
              else setSideTab("orders");
            }}
          >
            <span className="status-toast-dot" aria-hidden="true" />
            {toast.text}
          </button>
        )}
        {insightsOpen ? (
          <InsightsView
            orders={orders}
            stats={stats}
            profile={profile}
            onBack={() => setInsightsOpen(false)}
            onReorder={async (o) => { await reorder(o); setInsightsOpen(false); }}
          />
        ) : (
        <div className="messages" aria-live="polite">
          {!messages.length && (
            <div className="empty-stage">
              <div className="empty">
                <div className="empty-companion">
                  <div className="twiggu-tag">
                    <span className="twiggu-line">Chat with</span>
                    <span className="twiggu-name-row">
                      <TwigguMascot size={62} className="twiggu-mascot-svg" />
                      <span className="twiggu-name">Twiggu</span>
                    </span>
                  </div>
                  <MealFigure period={meal.period} />
                </div>
                <p className="empty-title">
                  {meal.label}{profile?.first_name ? `, ${profile.first_name}` : ""}.
                </p>

                <div className="empty-suggestions">
                  {lastOrder && (
                    <button
                      type="button"
                      className="usual-pill"
                      onClick={() => send(`Order my usual from ${lastOrder.restaurant_name}: ${lastOrder.items.map((i) => `${i.quantity}x ${i.name}`).join(", ")}`)}
                    >
                      <svg className="usual-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path d="M13 8a5 5 0 1 1-1.35-3.42M13 3.2v2.4h-2.4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <span className="usual-label">Your usual</span>
                      <span className="usual-dish">
                        {lastOrder.items[0]?.name}{lastOrder.items.length > 1 ? ` +${lastOrder.items.length - 1}` : ""}
                      </span>
                      <span className="usual-sep" aria-hidden="true">·</span>
                      <span className="usual-rest">{lastOrder.restaurant_name}</span>
                      <svg className="usual-arrow" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path d="M3.2 8h9.6M9.2 4.4L12.8 8l-3.6 3.6" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                  )}
                  <div className="empty-chips">
                    {meal.chips.map((s) => (
                      <button type="button" key={s} className="chip reply-chip" onClick={() => send(s)}>{s}</button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="bot-opening-row">
                <div className="bot-opening">
                  <TwigguMascot size={36} className="bot-opening-svg" />
                  <div className="bot-opening-bubble">What are you in the mood for?</div>
                </div>
              </div>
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
        )}
        {liveActive && !insightsOpen && (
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
        <div className="composer-wrap">
          <form className="composer-shell" onSubmit={(e) => { e.preventDefault(); if (insightsOpen) setInsightsOpen(false); send(input); }}>
            <button
              type="button"
              className={`cmp-icon-btn ${liveBarOpen ? "is-live" : ""}`}
              onClick={toggleMicButton}
              disabled={busy}
              aria-label={liveBarOpen ? "End live voice" : "Start live voice"}
              title={liveBarOpen ? "End live voice" : "Start live voice"}
            >
              {liveBarOpen ? (
                <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <rect x="6" y="6" width="8" height="8" rx="1.6" fill="currentColor" />
                </svg>
              ) : (
                <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <rect x="7" y="3" width="6" height="9" rx="3" stroke="currentColor" strokeWidth="1.4" />
                  <path d="M4.8 9.8a5.2 5.2 0 0 0 10.4 0M10 15v2.2M7.5 17.2h5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                </svg>
              )}
            </button>
            <input
              id="chat-composer"
              name="message"
              className="cmp-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={liveBarOpen && micOn ? "Speak or type…" : "Order in English or Hinglish"}
              aria-label="Message Genie"
              autoComplete="off"
            />
            <button
              type="button"
              className={`cmp-icon-btn cmp-expand cmp-insights ${insightsOpen ? "is-on" : ""}`}
              onClick={() => setInsightsOpen((v) => !v)}
              aria-pressed={insightsOpen}
              aria-label={insightsOpen ? "Close insights" : "Open insights"}
              title={insightsOpen ? "Back to chat" : "Insights"}
            >
              <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path d="M4.5 15.2V10.5M10 15.2V5M15.5 15.2V8" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" />
              </svg>
              <span className="cmp-expand-label">Insights</span>
            </button>
            <button
              type="button"
              className={`cmp-icon-btn cmp-expand cmp-speak ${speak ? "is-on" : ""} ${speaking && !liveBarOpen ? "is-speaking" : ""}`}
              onClick={() => setSpeak((v) => !v)}
              aria-pressed={speak}
              aria-label={speaking && !liveBarOpen ? "Speaking…" : speak ? "Read aloud on" : "Read aloud off"}
            >
              <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path d="M4 7.8h2.8l3.7-3v10.4l-3.7-3H4a1 1 0 0 1-1-1V8.8a1 1 0 0 1 1-1Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                {speak ? (
                  <path d="M13 7.3a3.6 3.6 0 0 1 0 5.4M15.2 5.2a6.4 6.4 0 0 1 0 9.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                ) : (
                  <path d="M13.2 8.2l3.6 3.6M16.8 8.2l-3.6 3.6" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
                )}
              </svg>
              <span className="cmp-expand-label">
                {speaking && !liveBarOpen ? "Speaking…" : "Read aloud"}
              </span>
            </button>
            <button
              type="submit"
              className={`cmp-send ${input.trim() && !busy ? "is-ready" : ""}`}
              disabled={busy || !input.trim()}
              aria-label="Send message"
              title="Send"
            >
              {busy ? (
                <span className="spinner" aria-label="Sending" />
              ) : (
                <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <path d="M10 15.2V4.8M10 4.8l-4.5 4.5M10 4.8l4.5 4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </button>
          </form>
        </div>
      </section>

      <aside className={mobileCartOpen ? "mob-open" : ""}>
        <div className="rail-utility">
          <button
            type="button"
            className="mob-aside-close"
            onClick={() => setMobileCartOpen(false)}
            aria-label="Close cart panel"
          >
            ×
          </button>
          {(profile?.city || weather) && (
            <span className="wx-pill" title={[profile?.city, weather].filter(Boolean).join(" · ")}>
              <WeatherGlyph weather={weather} period={meal.period} />
              <span>{[profile?.city, weather ? weather.split(",")[0].trim() : ""].filter(Boolean).join(" · ")}</span>
            </span>
          )}
          <div className="header-spacer" />
          <button
            type="button"
            className="theme-btn rail-theme-btn"
            onClick={(e) => toggleThemeWithRipple(theme, e, setTheme)}
            aria-label={theme === "dark" ? "Switch to day mode" : "Switch to night mode"}
            title={theme === "dark" ? "Day mode" : "Night mode"}
          >
            {theme === "dark" ? (
              <svg viewBox="0 0 18 18" fill="none" aria-hidden="true">
                <circle cx="9" cy="9" r="3.4" stroke="currentColor" strokeWidth="1.35" />
                <path d="M9 2v1.6M9 14.4V16M2 9h1.6M14.4 9H16M4 4l1.1 1.1M12.9 12.9L14 14M14 4l-1.1 1.1M5.1 12.9L4 14" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
              </svg>
            ) : (
              <svg viewBox="0 0 18 18" fill="none" aria-hidden="true">
                <path d="M12.4 3.2A6 6 0 1 0 14.8 11.8a4.8 4.8 0 1 1-2.4-8.6Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
              </svg>
            )}
          </button>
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
        </div>

        <GlidingTabs
          active={sideTab}
          onChange={setSideTab}
          tabs={[
            { id: "cart", label: totalCartItems ? `Cart (${totalCartItems})` : "Cart" },
            { id: "orders", label: orders.length ? `Orders (${orders.length})` : "Orders" },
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
                </>) : (
                  <div className="empty-cart">
                    <TiffinFigure />
                    <p className="muted">Nothing in your cart yet.</p>
                  </div>
                )}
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
              {otherBaskets.map((b) => (
                <div className="card saved-kitchen-card" key={b.restaurant_id}>
                  <div className="drawer-head cart-head">
                    <h2>{b.restaurant_name}</h2>
                    <button
                      type="button"
                      className="saved-kitchen-del"
                      onClick={() => removeBasket(b.restaurant_id)}
                      aria-label={`Remove ${b.restaurant_name} basket`}
                      title="Remove basket"
                    >
                      ×
                    </button>
                  </div>
                  <p className="muted">Saved from another chat · about {b.eta_minutes} min</p>
                  {b.items.map((i) => (
                    <div className="line cart-line" key={i.dish_id}>
                      <span className="cart-name">{i.quantity} × {i.name}</span>
                      <span className="cart-price">₹{i.line_total}</span>
                    </div>
                  ))}
                  <div className="line total"><span>Total</span><span>₹{b.total}</span></div>
                  <div className="cart-actions">
                    <button type="button" onClick={() => activateBasket(b)}>
                      Switch &amp; order · ₹{b.total}
                    </button>
                  </div>
                </div>
              ))}
            </>
          ) : (
            orders.length ? orders.slice(0, 5).map((o) => (
              <div className="card" key={o.order_id}>
                <h2>{o.order_id}</h2>
                <p className="muted">{o.restaurant_name} · ₹{o.total}</p>
                {o.status === "CANCELLED" ? <p className="bad">Cancelled</p> : (
                  <>
                    <OrderRouteFigure stageIndex={Math.max(0, STAGES.indexOf(o.status))} totalStages={STAGES.length} />
                    <ol className="stages">
                      {STAGES.map((s, i) => <li key={s} className={i <= STAGES.indexOf(o.status) ? "on" : ""}>{s.replaceAll("_", " ").toLowerCase()}</li>)}
                    </ol>
                  </>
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
          )}
        </div>
      </aside>
    </div>
  );
}
