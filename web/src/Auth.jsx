import { useEffect, useState } from "react";
import { api, setToken } from "./api.js";
import { AllergyStrip, GlidingTabs } from "./components.jsx";

export default function Auth({ onDone }) {
  const [mode, setMode] = useState("signup");
  const signup = mode === "signup";
  const [cities, setCities] = useState([]);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({ first_name: "", last_name: "", email: "", password: "", city: "Bengaluru", diet: "veg", allergens: [], budget: 500, address: "" });

  useEffect(() => { api("/cities").then(setCities).catch(() => {}); }, []);
  const field = (name) => ({ value: form[name], onChange: (e) => setForm({ ...form, [name]: e.target.value }) });
  const toggle = (a) => setForm({ ...form, allergens: form.allergens.includes(a) ? form.allergens.filter((x) => x !== a) : [...form.allergens, a] });

  async function submit(e) {
    e.preventDefault();
    if (submitting) return;
    setError("");
    setSubmitting(true);
    try {
      const body = signup
        ? { ...form, first_name: form.first_name.trim(), last_name: form.last_name.trim(), budget: Number(form.budget), address: form.address || null }
        : { email: form.email, password: form.password };
      const data = await api(signup ? "/auth/signup" : "/auth/login", { method: "POST", body });
      setToken(data.token);
      onDone();
    } catch (err) { setError(err.message); }
    finally { setSubmitting(false); }
  }

  return (
    <main className="auth">
      <form onSubmit={submit}>
        <div>
          <h1>Genie <small>by Twiggy</small></h1>
          <p className="muted">Your diet and allergies are checked in code on every dish.</p>
        </div>
        <GlidingTabs
          active={mode}
          onChange={(next) => { setMode(next); setError(""); }}
          tabs={[
            { id: "signup", label: "Create account" },
            { id: "login", label: "Log in" },
          ]}
        />
        {signup && (
          <div className="row">
            <label>First name<input required maxLength={50} placeholder="Ranjeet" {...field("first_name")} /></label>
            <label>Surname<input required maxLength={50} placeholder="Singh" {...field("last_name")} /></label>
          </div>
        )}
        <label>Email<input type="email" required {...field("email")} /></label>
        <label>Password<input type="password" required minLength={8} {...field("password")} /></label>
        {signup && (<>
          <div className="row">
            <label>City<select {...field("city")}>{cities.map((c) => <option key={c}>{c}</option>)}</select></label>
            <label>Diet<select {...field("diet")}>
              <option value="veg">Vegetarian</option><option value="jain">Jain</option>
              <option value="eggetarian">Eggetarian</option><option value="nonveg">Non-veg</option>
            </select></label>
          </div>
          <div className="row">
            <label>Delivery address<input placeholder="City centre" {...field("address")} /></label>
            <label className="budget-col">Usual budget (₹)<input type="number" min="1" required {...field("budget")} /></label>
          </div>
          <fieldset>
            <legend>Allergies</legend>
            <AllergyStrip selected={form.allergens} onToggle={toggle} />
          </fieldset>
        </>)}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary send-btn" disabled={submitting}>
          {submitting ? <span className="spinner" aria-label="Submitting" /> : signup ? "Create account" : "Log in"}
        </button>
      </form>
    </main>
  );
}
