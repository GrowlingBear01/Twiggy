import { useEffect, useRef, useState } from "react";
import { api, setToken } from "./api.js";
import ClocheFigure from "./ClocheFigure.jsx";
import "./editorial-auth.css";

const ALLERGENS = [
  { id: "dairy", label: "Dairy" },
  { id: "gluten", label: "Gluten" },
  { id: "soy", label: "Soy" },
  { id: "peanut", label: "Peanut" },
  { id: "tree_nut", label: "Tree nut" },
  { id: "egg", label: "Egg" },
  { id: "shellfish", label: "Shellfish" },
];

export default function Auth({ onDone }) {
  const [mode, setMode] = useState("signup");
  const signup = mode === "signup";
  const [cities, setCities] = useState(["Bengaluru"]);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({
    first_name: "",
    last_name: "",
    email: "",
    password: "",
    city: "Bengaluru",
    diet: "veg",
    allergens: [],
    budget: "500",
    address: "",
  });

  const stripRef = useRef(null);
  const dragRef = useRef({ active: false, startX: 0, scrollLeft: 0, moved: false });

  useEffect(() => {
    api("/cities").then((list) => { if (list?.length) setCities(list); }).catch(() => {});
  }, []);

  const field = (name) => ({
    value: form[name],
    onChange: (e) => setForm((f) => ({ ...f, [name]: e.target.value })),
  });

  const toggleAllergen = (id) => {
    if (dragRef.current.moved) return;
    setForm((f) => ({
      ...f,
      allergens: f.allergens.includes(id) ? f.allergens.filter((x) => x !== id) : [...f.allergens, id],
    }));
  };

  async function submit(e) {
    e.preventDefault();
    if (submitting) return;
    setError("");
    setSubmitting(true);
    try {
      const body = signup
        ? {
            ...form,
            first_name: form.first_name.trim(),
            last_name: form.last_name.trim(),
            budget: Number(form.budget) || 500,
            address: form.address.trim() || null,
          }
        : { email: form.email, password: form.password };
      const data = await api(signup ? "/auth/signup" : "/auth/login", { method: "POST", body });
      setToken(data.token);
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="ed-auth">
      <section className="ed-hero">
        <div className="ed-wordmark">
          Genie <span>by Twiggy</span>
        </div>

        <div className="ed-hero-body">
          <h1 className="ed-headline">Dinner, checked in code.</h1>
          <p className="ed-sub">
            Order in English or Hinglish. Diet, allergens, and spending caps are enforced before a dish reaches your cart.
          </p>
          <ClocheFigure />
        </div>

        <div className="ed-facts">
          <div><strong>6 cities</strong><span>Bengaluru to Pune</span></div>
          <div><strong>120 kitchens</strong><span>Live open checks</span></div>
          <div><strong>3,000 dishes</strong><span>Allergen tagged</span></div>
        </div>
      </section>

      <section className="ed-panel">
        <form className="ed-form" onSubmit={submit}>
          <div className="ed-form-head">
            <h2>{signup ? "Start ordering safely" : "Welcome back"}</h2>
            <p>{signup ? "Set your rules once; Genie remembers every time." : "Sign in to pick up where you left off."}</p>
          </div>

          <div className="ed-tabs" role="tablist" aria-label="Authentication mode">
            <span className="ed-tab-indicator" style={{ transform: signup ? "translateX(0)" : "translateX(100%)" }} />
            <button type="button" role="tab" aria-selected={signup} className={signup ? "is-active" : ""} onClick={() => { setMode("signup"); setError(""); }}>
              Create account
            </button>
            <button type="button" role="tab" aria-selected={!signup} className={!signup ? "is-active" : ""} onClick={() => { setMode("login"); setError(""); }}>
              Log in
            </button>
          </div>

          {signup && (
            <div className="ed-row">
              <div className="ed-field">
                <label htmlFor="auth-first">First name</label>
                <input id="auth-first" name="first_name" required maxLength={50} autoComplete="given-name" placeholder="Ranjeet" {...field("first_name")} />
              </div>
              <div className="ed-field">
                <label htmlFor="auth-last">Surname</label>
                <input id="auth-last" name="last_name" required maxLength={50} autoComplete="family-name" placeholder="Singh" {...field("last_name")} />
              </div>
            </div>
          )}

          <div className="ed-field">
            <label htmlFor="auth-email">Email</label>
            <input id="auth-email" name="email" type="email" required autoComplete="email" placeholder="you@example.com" {...field("email")} />
          </div>

          <div className="ed-field">
            <label htmlFor="auth-pass">Password</label>
            <input id="auth-pass" name="password" type="password" required minLength={8} autoComplete={signup ? "new-password" : "current-password"} placeholder="At least 8 characters" {...field("password")} />
          </div>

          {signup && (
            <>
              <div className="ed-row">
                <div className="ed-field">
                  <label htmlFor="auth-city">City</label>
                  <select id="auth-city" name="city" {...field("city")}>
                    {cities.map((c) => <option key={c}>{c}</option>)}
                  </select>
                </div>
                <div className="ed-field">
                  <label htmlFor="auth-diet">Diet</label>
                  <select id="auth-diet" name="diet" {...field("diet")}>
                    <option value="veg">Vegetarian</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-veg</option>
                  </select>
                </div>
              </div>

              <div className="ed-row ed-row-addr">
                <div className="ed-field">
                  <label htmlFor="auth-address">Delivery address</label>
                  <input id="auth-address" name="address" autoComplete="street-address" placeholder="City centre" {...field("address")} />
                </div>
                <div className="ed-field">
                  <label htmlFor="auth-budget">Usual budget (₹)</label>
                  <input id="auth-budget" name="budget" type="number" min="1" required {...field("budget")} />
                </div>
              </div>

              <fieldset className="ed-fieldset">
                <legend className="ed-legend">Allergies</legend>
                <div
                  ref={stripRef}
                  className="ed-pills"
                  onPointerDown={(e) => {
                    dragRef.current = { active: true, startX: e.clientX, scrollLeft: stripRef.current.scrollLeft, moved: false };
                  }}
                  onPointerMove={(e) => {
                    if (!dragRef.current.active) return;
                    const dx = e.clientX - dragRef.current.startX;
                    if (Math.abs(dx) > 5) dragRef.current.moved = true;
                    stripRef.current.scrollLeft = dragRef.current.scrollLeft - dx;
                  }}
                  onPointerUp={() => { dragRef.current.active = false; }}
                  onPointerLeave={() => { dragRef.current.active = false; }}
                >
                  {ALLERGENS.map((a) => {
                    const selected = form.allergens.includes(a.id);
                    return (
                      <button
                        key={a.id}
                        type="button"
                        aria-pressed={selected}
                        className={`ed-pill ${selected ? "is-selected" : ""}`}
                        onClick={() => toggleAllergen(a.id)}
                      >
                        {a.label}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            </>
          )}

          {error && <p className="ed-error" role="alert">{error}</p>}

          <button type="submit" className="ed-submit" disabled={submitting}>
            {submitting ? <span className="ed-spinner" aria-label="Submitting" /> : signup ? "Create account" : "Log in"}
          </button>
        </form>
      </section>
    </main>
  );
}
