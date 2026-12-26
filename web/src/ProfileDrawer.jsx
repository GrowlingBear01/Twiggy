import { useEffect, useState } from "react";
import { api } from "./api.js";
import { AllergyStrip } from "./components.jsx";

export default function ProfileDrawer({ profile, onClose, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [cities, setCities] = useState([]);
  const [form, setForm] = useState({
    first_name: profile.first_name || "",
    last_name: profile.last_name || "",
    city: profile.city,
    diet: profile.diet,
    allergens: [...profile.allergens],
    budget: String(profile.budget),
    address: profile.address || "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!editing) return;
    api("/cities").then(setCities).catch(() => setCities([profile.city]));
  }, [editing, profile.city]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const budgetNum = Number(form.budget);
  const validBudget = Number.isFinite(budgetNum) && budgetNum >= 1;
  const fullName = [profile.first_name, profile.last_name].filter(Boolean).join(" ") || "Not set";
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
        ...(form.first_name.trim() && { first_name: form.first_name.trim() }),
        ...(form.last_name.trim() && { last_name: form.last_name.trim() }),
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
      <div className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <h2>{editing ? "Edit account" : "Account"}</h2>
          <button type="button" onClick={onClose} aria-label="Close">✕</button>
        </div>

        {!editing ? (
          <>
            <div className="account-rows">
              <div><span className="muted">Name</span><strong>{fullName}</strong></div>
              <div><span className="muted">Email</span><strong>{profile.email}</strong></div>
              <div><span className="muted">City</span><strong>{profile.city}</strong></div>
              <div><span className="muted">Diet</span><strong>{profile.diet}</strong></div>
              <div><span className="muted">Allergies</span><strong>{profile.allergens.length ? profile.allergens.map((a) => a.replace("_", " ")).join(", ") : "None"}</strong></div>
              <div><span className="muted">Address</span><strong>{profile.address}</strong></div>
              <div><span className="muted">Usual budget</span><strong>₹{profile.budget}</strong></div>
            </div>
            <div className="drawer-actions">
              <button type="button" onClick={onClose}>Close</button>
              <button type="button" className="primary" onClick={() => setEditing(true)}>Edit profile</button>
            </div>
          </>
        ) : (
          <form className="drawer-form" onSubmit={save}>
            <div className="row">
              <label htmlFor="prof-first">First name
                <input id="prof-first" name="first_name" maxLength={50} autoComplete="given-name" value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} placeholder="First name" />
              </label>
              <label htmlFor="prof-last">Surname
                <input id="prof-last" name="last_name" maxLength={50} autoComplete="family-name" value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} placeholder="Surname" />
              </label>
            </div>
            <div className="row">
              <label htmlFor="prof-city">City
                <select id="prof-city" name="city" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })}>
                  {cities.map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label htmlFor="prof-diet">Diet
                <select id="prof-diet" name="diet" value={form.diet} onChange={(e) => setForm({ ...form, diet: e.target.value })}>
                  <option value="veg">Vegetarian</option>
                  <option value="jain">Jain</option>
                  <option value="eggetarian">Eggetarian</option>
                  <option value="nonveg">Non-veg</option>
                </select>
              </label>
            </div>
            <label htmlFor="prof-address">Delivery address
              <input id="prof-address" name="address" autoComplete="street-address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="Leave as-is or enter new address" />
            </label>
            <label htmlFor="prof-budget">Usual budget (₹)
              <input id="prof-budget" name="budget" type="number" min="1" required value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} />
            </label>
            <fieldset>
              <legend>Allergies</legend>
              <AllergyStrip selected={form.allergens} onToggle={toggleAllergen} />
            </fieldset>
            {form.city !== profile.city && <p className="muted">Changing city clears your current cart.</p>}
            {error && <p className="error" role="alert">{error}</p>}
            <div className="drawer-actions">
              <button type="button" onClick={() => { setEditing(false); setError(""); }}>Cancel</button>
              <button className="primary" disabled={saving || !validBudget}>{saving ? "Saving…" : "Save changes"}</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
