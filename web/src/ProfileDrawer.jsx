import { useEffect, useState } from "react";
import { api } from "./api.js";

const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"];

export default function ProfileDrawer({ profile, onClose, onSaved }) {
  const [cities, setCities] = useState([]);
  const [form, setForm] = useState({
    city: profile.city,
    diet: profile.diet,
    allergens: [...profile.allergens],
    budget: String(profile.budget),
    address: profile.address || "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api("/cities").then(setCities).catch(() => setCities([profile.city]));
  }, [profile.city]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const budgetNum = Number(form.budget);
  const validBudget = Number.isFinite(budgetNum) && budgetNum >= 1;
  const toggleAllergen = (a) => setForm((f) => ({
    ...f,
    allergens: f.allergens.includes(a) ? f.allergens.filter((x) => x !== a) : [...f.allergens, a],
  }));

  async function save(e) {
    e.preventDefault();
    if (!validBudget || saving) return;
    setSaving(true);
    setError("");
    try {
      const payload = {
        city: form.city,
        diet: form.diet,
        allergens: form.allergens,
        budget: Math.round(budgetNum),
        ...(form.address.trim() && { address: form.address.trim() }),
      };
      const updated = await api("/me", { method: "PATCH", body: payload });
      onSaved(updated, form.city !== profile.city);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="drawer" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <div className="drawer-head">
          <h2>Edit profile</h2>
          <button type="button" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="row">
          <label>City
            <select value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })}>
              {cities.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <label>Diet
            <select value={form.diet} onChange={(e) => setForm({ ...form, diet: e.target.value })}>
              <option value="veg">Vegetarian</option>
              <option value="jain">Jain</option>
              <option value="eggetarian">Eggetarian</option>
              <option value="nonveg">Non-veg</option>
            </select>
          </label>
        </div>
        <label>Delivery address
          <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="Leave as-is or enter new address" />
        </label>
        <label>Usual budget (₹)
          <input type="number" min="1" required value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} />
        </label>
        <fieldset>
          <legend>Allergies</legend>
          {ALLERGENS.map((a) => (
            <button type="button" key={a} className={form.allergens.includes(a) ? "chip on" : "chip"} onClick={() => toggleAllergen(a)}>
              {a.replace("_", " ")}
            </button>
          ))}
        </fieldset>
        {form.city !== profile.city && <p className="muted">Changing city clears your current cart.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="drawer-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={saving || !validBudget}>{saving ? "Saving…" : "Save changes"}</button>
        </div>
      </form>
    </div>
  );
}
