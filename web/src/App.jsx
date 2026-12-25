import { useCallback, useEffect, useRef, useState } from "react";
import { api, getToken, setToken, stream } from "./api.js";
import Auth from "./Auth.jsx";

const STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export default function App() {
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
  const [listening, setListening] = useState(false);
  const end = useRef(null);

  const refresh = useCallback(async () => {
    try {
      const [c, o] = await Promise.all([api("/cart"), api("/orders")]);
      setCart(c);
      setOrders(o);
    } catch (err) { if (err.status === 401) signOut(); }
  }, [signOut]);

  useEffect(() => { api("/me").then(setProfile).catch(signOut); refresh(); }, []);
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  // Live order tracking: status changes are pushed into the chat.
  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      while (!controller.signal.aborted) {
        try {
          await stream("/orders/stream", (order) => {
            setOrders((all) => [order, ...all.filter((o) => o.order_id !== order.order_id)]
              .sort((a, b) => b.placed_at - a.placed_at));
            setMessages((m) => [...m, { role: "update", text: `${order.order_id} is now ${order.status.replaceAll("_", " ").toLowerCase()}` }]);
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
    setBusy(true);
    setMessages((m) => [...m, { role: "user", text }, { role: "genie", text: "", steps: [] }]);
    const patch = (fn) => setMessages((m) => {
      // order updates may be appended meanwhile, so find the last Genie bubble
      const i = m.findLastIndex((x) => x.role === "genie");
      return m.map((x, j) => (j === i ? fn(x) : x));
    });
    let reply = "";
    try {
      await stream("/chat", (e) => {
        if (e.type === "token") { reply += e.text; patch((x) => ({ ...x, text: x.text + e.text })); }
        if (e.type === "tool_call") patch((x) => ({ ...x, steps: [...x.steps, { name: e.name, args: e.args }] }));
        if (e.type === "tool_result") {
          patch((x) => ({ ...x, steps: x.steps.map((s, i) => (i === x.steps.length - 1 ? { ...s, ok: e.ok, result: e.result } : s)) }));
          refresh();
        }
      }, { body: { message: text } });
    } catch (err) { patch((x) => ({ ...x, text: err.message })); }
    if (speak && reply) speechSynthesis.speak(new SpeechSynthesisUtterance(reply.replace(/[*•⚠️]/g, "")));
    setBusy(false);
    refresh();
  }

  function listen() {
    const r = new Recognition();
    r.lang = "en-IN";
    r.onresult = (e) => send(e.results[0][0].transcript);
    r.onend = () => setListening(false);
    setListening(true);
    r.start();
  }

  async function reset() {
    await api("/chat", { method: "DELETE" });
    setMessages([]);
    refresh();
  }

  async function cancel(id) {
    try { await api(`/orders/${id}/cancel`, { method: "POST" }); } catch (err) { alert(err.message); }
    refresh();
  }

  return (
    <div className="layout">
      <header>
        <h1>Genie <small>by Twiggy</small></h1>
        {profile && <span className="who">{profile.city} · {profile.diet}{profile.allergens.length > 0 && ` · no ${profile.allergens.join(", ")}`}</span>}
        <button onClick={reset}>New chat</button>
        <button onClick={signOut}>Log out</button>
      </header>

      <section className="chat">
        <div className="messages" aria-live="polite">
          {!messages.length && (
            <div className="empty">
              <p>What are you in the mood for?</p>
              {["Something spicy under ₹300", "A light veg lunch", "Chicken biryani for two"].map((s) => (
                <button key={s} className="chip" onClick={() => send(s)}>{s}</button>
              ))}
            </div>
          )}
          {messages.map((m, i) => (
            <div key={i} className={`msg ${m.role}`}>
              {m.steps && <Trace steps={m.steps} />}
              {m.text ? <div className="bubble"><Rich text={m.text.trim()} /></div> : <div className="bubble typing">Thinking…</div>}
            </div>
          ))}
          <div ref={end} />
        </div>
        <form className="composer" onSubmit={(e) => { e.preventDefault(); send(input); }}>
          {Recognition && <button type="button" onClick={listen} disabled={busy} aria-label="Speak your order">{listening ? "●" : "🎤"}</button>}
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Order in English or Hinglish" aria-label="Message Genie" />
          <label className="speak"><input type="checkbox" checked={speak} onChange={(e) => setSpeak(e.target.checked)} /> Read aloud</label>
          <button className="primary" disabled={busy || !input.trim()}>Send</button>
        </form>
      </section>

      <aside>
        <div className="card">
          <h2>Your cart</h2>
          {cart?.items.length ? (<>
            <p className="muted">{cart.restaurant_name} · about {cart.eta_minutes} min</p>
            {cart.items.map((i) => (
              <div className="line" key={i.dish_id}><span>{i.quantity} × {i.name}</span><span>₹{i.line_total}</span></div>
            ))}
            <div className="line total"><span>Total</span><span>₹{cart.total}</span></div>
          </>) : <p className="muted">Empty</p>}
          {cart && (cart.excluded_allergens.length > 0 || cart.max_total) && (
            <p className="muted">
              Enforcing: {cart.diet}{cart.excluded_allergens.length > 0 && `, no ${cart.excluded_allergens.join(", ")}`}{cart.max_total && `, up to ₹${cart.max_total}`}
            </p>
          )}
        </div>
        {orders.slice(0, 3).map((o) => (
          <div className="card" key={o.order_id}>
            <h2>{o.order_id}</h2>
            <p className="muted">{o.restaurant_name} · ₹{o.total}</p>
            {o.status === "CANCELLED" ? <p className="bad">Cancelled</p> : (
              <ol className="stages">
                {STAGES.map((s, i) => <li key={s} className={i <= STAGES.indexOf(o.status) ? "on" : ""}>{s.replaceAll("_", " ").toLowerCase()}</li>)}
              </ol>
            )}
            {["PLACED", "ACCEPTED"].includes(o.status) && <button onClick={() => cancel(o.order_id)}>Cancel order</button>}
          </div>
        ))}
      </aside>
    </div>
  );
}
