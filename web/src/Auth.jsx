import { useEffect, useState } from "react";
import { api, setToken } from "./api.js";

const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"];

export default function Auth({ onDone }) {
  const [signup, setSignup] = useState(true);
  const [cities, setCities] = useState([]);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ email: "", password: "", city: "Bengaluru", diet: "veg", allergens: [], budget: 500, address: "" });

  useEffect(() => { api("/cities").then(setCities).catch(() => {}); }, []);
  const field = (name) => ({ value: form[name], onChange: (e) => setForm({ ...form, [name]: e.target.value }) });
  const toggle = (a) => setForm({ ...form, allergens: form.allergens.includes(a) ? form.allergens.filter((x) => x !== a) : [...form.allergens, a] });

  async function submit(e) {
    e.preventDefault();
    setError("");
    try {
      const body = signup
        ? { ...form, budget: Number(form.budget), address: form.address || null }
        : { email: form.email, password: form.password };
      const data = await api(signup ? "/auth/signup" : "/auth/login", { method: "POST", body });
      setToken(data.token);
      onDone();
    } catch (err) { setError(err.message); }
  }

  return (
    <main className="auth">
      <form onSubmit={submit}>
        <h1>Genie <small>by Twiggy</small></h1>
        <p>Say what you feel like eating. Your diet and allergies are checked on every dish.</p>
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
          <label>Delivery address<input placeholder="Defaults to the city centre" {...field("address")} /></label>
          <label>Usual budget (₹)<input type="number" min="1" required {...field("budget")} /></label>
          <fieldset>
            <legend>Allergies</legend>
            {ALLERGENS.map((a) => (
              <button type="button" key={a} className={form.allergens.includes(a) ? "chip on" : "chip"} onClick={() => toggle(a)}>
                {a.replace("_", " ")}
              </button>
            ))}
          </fieldset>
        </>)}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary">{signup ? "Create account" : "Log in"}</button>
        <button type="button" className="link" onClick={() => setSignup(!signup)}>
          {signup ? "I already have an account" : "Create a new account"}
        </button>
      </form>
    </main>
  );
}
