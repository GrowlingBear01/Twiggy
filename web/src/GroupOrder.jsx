import { useCallback, useEffect, useState } from "react";
import { api, getToken } from "./api.js";

const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"];

function getMemberToken() {
  try {
    let t = localStorage.getItem("twiggy_member_token");
    if (!t) {
      t = "m_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem("twiggy_member_token", t);
    }
    return t;
  } catch {
    return "m_" + Math.random().toString(36).slice(2);
  }
}

async function groupFetch(path, { method = "GET", body, memberToken } = {}) {
  const token = getToken();
  const res = await fetch(`/api/groups${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(memberToken && { "x-member-token": memberToken }),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || data.message || res.statusText);
  return data;
}

export default function GroupOrder({ code }) {
  const [memberToken] = useState(getMemberToken);
  const [group, setGroup] = useState(null);
  const [restaurants, setRestaurants] = useState([]);
  const [selectedRest, setSelectedRest] = useState("");
  const [menu, setMenu] = useState(null);
  const [name, setName] = useState(() => { try { return localStorage.getItem("twiggy_member_name") || ""; } catch { return ""; } });
  const [diet, setDiet] = useState("veg");
  const [allergens, setAllergens] = useState([]);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [splitCopied, setSplitCopied] = useState(false);
  const [upiId, setUpiId] = useState("");
  const [warnText, setWarnText] = useState("");

  const loadGroup = useCallback(async () => {
    try {
      const g = await groupFetch(`/${code}`, { memberToken });
      setGroup(g);
      setError("");
      if (g.restaurant_id) setSelectedRest(g.restaurant_id);
      const rs = await groupFetch(`/${code}/restaurants`);
      setRestaurants(rs);
      if (!g.restaurant_id && !selectedRest && rs.length) setSelectedRest(rs[0].restaurant_id);
    } catch (err) {
      setError(err.message);
    }
  }, [code, memberToken, selectedRest]);

  useEffect(() => {
    loadGroup();
    const id = setInterval(loadGroup, 3000);
    return () => clearInterval(id);
  }, [code]);

  useEffect(() => {
    if (!selectedRest || !group) return;
    groupFetch(`/${code}/menu?restaurant_id=${encodeURIComponent(selectedRest)}&diet=${diet}&allergens=${encodeURIComponent(allergens.join(","))}`)
      .then(setMenu)
      .catch(() => setMenu(null));
  }, [code, selectedRest, diet, allergens, group?.restaurant_id]);

  const toggleAllergen = (a) => setAllergens((list) => list.includes(a) ? list.filter((x) => x !== a) : [...list, a]);

  async function addDish(dishId) {
    const clean = name.trim();
    if (!clean) { setError("Enter your name first so the host knows who ordered what."); return; }
    try { localStorage.setItem("twiggy_member_name", clean); } catch { /* ignore */ }
    setError("");
    try {
      const g = await groupFetch(`/${code}/items`, {
        method: "POST",
        body: { member_name: clean, member_token: memberToken, dish_id: dishId, quantity: 1, diet, allergens },
      });
      setGroup(g);
      setSelectedRest(g.restaurant_id || selectedRest);
    } catch (err) { setError(err.message); }
  }

  async function removeItem(itemId) {
    try {
      const g = await groupFetch(`/${code}/items/${itemId}`, { method: "DELETE", memberToken });
      setGroup(g);
      if (!g.restaurant_id) {
        const rs = await groupFetch(`/${code}/restaurants`);
        setRestaurants(rs);
      }
    } catch (err) { setError(err.message); }
  }

  async function checkout(ack = false) {
    setError("");
    try {
      const res = await groupFetch(`/${code}/checkout`, { method: "POST", body: { acknowledge_warnings: ack } });
      if (res.status === "needs_acknowledgement") {
        setWarnText(res.warnings.join(" "));
        return;
      }
      setWarnText("");
      setGroup(res.group);
    } catch (err) { setError(err.message); }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* ignore */ }
  }

  async function copySplitSummary() {
    if (!group?.items?.length) return;
    const byPerson = {};
    for (const it of group.items) {
      byPerson[it.member_name] = byPerson[it.member_name] || { total: 0, lines: [] };
      byPerson[it.member_name].total += it.line_total;
      byPerson[it.member_name].lines.push(`${it.quantity}× ${it.name} (₹${it.line_total})`);
    }
    const cleanUpi = upiId.trim();
    const validUpi = /^[\w.-]+@[\w.-]+$/.test(cleanUpi);
    const lines = [
      `Twiggy Group Order #${group.code} — ${group.restaurant_name || group.city}`,
      ...Object.entries(byPerson).map(([who, info]) => {
        const pay = validUpi ? ` | upi://pay?pa=${encodeURIComponent(cleanUpi)}&am=${info.total}&cu=INR&tn=${encodeURIComponent(`Twiggy #${group.code}`)}` : "";
        return `• ${who}: ₹${info.total} (${info.lines.join(", ")})${pay}`;
      }),
      `Total: ₹${group.total}`,
    ];
    const summary = lines.join("\n");
    try {
      await navigator.clipboard.writeText(summary);
      setSplitCopied(true);
      setTimeout(() => setSplitCopied(false), 1800);
    } catch {
      window.prompt("Copy split summary:", summary);
    }
  }

  if (!group) {
    return (
      <main className="group-page">
        <div className="card">
          <h1>Group order</h1>
          {error ? <p className="bad">{error}</p> : <p className="muted">Loading…</p>}
          <a href="/">← Back to Genie</a>
        </div>
      </main>
    );
  }

  return (
    <div className="layout">
      <header>
        <h1>Group Order <small>#{group.code}</small></h1>
        <span className="who">{group.city}{group.restaurant_name ? ` · ${group.restaurant_name}` : ""} · {group.status}</span>
        <button type="button" onClick={copyLink}>{copied ? "Copied!" : "Copy share link"}</button>
        <button type="button" onClick={() => { location.href = "/"; }}>Back to Genie</button>
      </header>

      <section className="chat group-main">
        {group.status !== "OPEN" ? (
          <div className="card">
            <h2>Order {group.status.toLowerCase()}</h2>
            <p className="muted">{group.order_id ? `Placed as ${group.order_id} with ${group.restaurant_name}.` : "This group order is closed."}</p>
          </div>
        ) : (
          <div className="group-controls">
            <div className="card">
              <h2>Your preferences</h2>
              <div className="row">
                <label>Your name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ranjeet" /></label>
                <label>Diet
                  <select value={diet} onChange={(e) => setDiet(e.target.value)}>
                    <option value="veg">Vegetarian</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-veg</option>
                  </select>
                </label>
              </div>
              <fieldset className="group-allergens">
                <legend>Allergies (enforced when you add)</legend>
                {ALLERGENS.map((a) => (
                  <button type="button" key={a} className={allergens.includes(a) ? "chip on" : "chip"} onClick={() => toggleAllergen(a)}>
                    {a.replace("_", " ")}
                  </button>
                ))}
              </fieldset>
            </div>

            <div className="card">
              <div className="drawer-head">
                <h2>{group.restaurant_name || "Pick a restaurant"}</h2>
                {!group.restaurant_id && (
                  <select value={selectedRest} onChange={(e) => setSelectedRest(e.target.value)}>
                    {restaurants.map((r) => <option key={r.restaurant_id} value={r.restaurant_id}>{r.name} ({r.cuisine})</option>)}
                  </select>
                )}
              </div>
              {error && <p className="error" role="alert">{error}</p>}
              {menu && (
                <>
                  <p className="muted">{menu.dishes.length} safe dishes shown ({menu.hidden_unsafe_count} hidden for your diet/allergies)</p>
                  <div className="dish-list">
                    {menu.dishes.map((d) => (
                      <div className="dish-row" key={d.dish_id}>
                        <div>
                          <strong>{d.name}</strong>
                          <div className="muted">{d.veg_type}{d.jain_friendly ? " · jain" : ""} · ₹{d.price}</div>
                        </div>
                        <button type="button" onClick={() => addDish(d.dish_id)}>Add</button>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </section>

      <aside>
        <div className="card">
          <h2>Group cart</h2>
          {group.items.length ? (
            <>
              {group.items.map((i) => (
                <div className="line" key={i.id}>
                  <span>{i.quantity} × {i.name} <small className="muted">({i.member_name})</small></span>
                  <span>
                    ₹{i.line_total}{" "}
                    {i.can_remove && <button type="button" className="link" onClick={() => removeItem(i.id)}>✕</button>}
                  </span>
                </div>
              ))}
              <div className="line total"><span>Total</span><span>₹{group.total}</span></div>
              <div className="subtotals">
                {Object.entries(group.subtotals).map(([who, amt]) => (
                  <div className="muted" key={who}>{who}: ₹{amt}</div>
                ))}
              </div>
              <div className="split-box">
                <input value={upiId} onChange={(e) => setUpiId(e.target.value)} placeholder="Optional UPI ID for pay links (e.g. name@upi)" />
                <button type="button" onClick={copySplitSummary}>{splitCopied ? "Split copied!" : "Copy split summary"}</button>
              </div>
              {group.is_host && group.status === "OPEN" && (
                <>
                  {warnText && <p className="bad">{warnText}</p>}
                  <button type="button" className="primary" onClick={() => checkout(Boolean(warnText))}>
                    {warnText ? `Confirm & place · ₹${group.total}` : `Place group order · ₹${group.total}`}
                  </button>
                </>
              )}
              {!group.is_host && group.status === "OPEN" && (
                <p className="muted">Waiting for the host to place the order.</p>
              )}
            </>
          ) : <p className="muted">No items yet — share the link with friends!</p>}
        </div>
      </aside>
    </div>
  );
}
