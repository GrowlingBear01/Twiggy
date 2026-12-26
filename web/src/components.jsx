import { useEffect, useRef, useState } from "react";

export function HoldButton({ label, holdMs = 850, onConfirm, className = "" }) {
  const [holding, setHolding] = useState(false);
  const timerRef = useRef(null);

  const cancel = () => {
    setHolding(false);
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const start = () => {
    if (timerRef.current) return;
    setHolding(true);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setHolding(false);
      onConfirm();
    }, holdMs);
  };

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  return (
    <button
      type="button"
      className={`hold-btn ${holding ? "holding" : ""} ${className}`}
      onPointerDown={start}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      title="Press and hold to confirm"
    >
      <span className="hold-fill" style={{ transitionDuration: holding ? `${holdMs}ms` : "180ms" }} />
      <span className="hold-label">{holding ? "Keep holding…" : label}</span>
    </button>
  );
}

export function GlidingTabs({ tabs, active, onChange }) {
  const idx = Math.max(0, tabs.findIndex((t) => t.id === active));
  return (
    <div className="glide-tabs" role="tablist">
      <div
        className="glide-pill"
        style={{
          width: `calc((100% - 8px) / ${tabs.length})`,
          transform: `translateX(${idx * 100}%)`,
        }}
      />
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={t.id === active}
          className={t.id === active ? "active" : ""}
          onClick={() => onChange(t.id)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function MenuButton({ items }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e) => { if (!wrapRef.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("pointerdown", onClick);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="menu-wrap" ref={wrapRef}>
      <button type="button" className="menu-trigger" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label="More options">
        ⋯
      </button>
      {open && (
        <div className="menu-pop" role="menu">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={item.danger ? "bad" : ""}
              onClick={() => { setOpen(false); item.onClick(); }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export const ALLERGEN_ITEMS = [
  { id: "dairy", icon: "🥛", label: "dairy" },
  { id: "gluten", icon: "🌾", label: "gluten" },
  { id: "soy", icon: "🫘", label: "soy" },
  { id: "peanut", icon: "🥜", label: "peanut" },
  { id: "tree_nut", icon: "🌰", label: "tree nut" },
  { id: "egg", icon: "🥚", label: "egg" },
  { id: "shellfish", icon: "🦐", label: "shellfish" },
];

export function AllergyStrip({ selected, onToggle }) {
  const ref = useRef(null);
  const dragRef = useRef({ active: false, startX: 0, scrollLeft: 0, moved: false });

  const onPointerDown = (e) => {
    if (!ref.current) return;
    dragRef.current = { active: true, startX: e.clientX, scrollLeft: ref.current.scrollLeft, moved: false };
  };

  const onPointerMove = (e) => {
    if (!dragRef.current.active || !ref.current) return;
    const dx = e.clientX - dragRef.current.startX;
    if (Math.abs(dx) > 5) dragRef.current.moved = true;
    ref.current.scrollLeft = dragRef.current.scrollLeft - dx;
  };

  const onPointerUp = () => { dragRef.current.active = false; };

  return (
    <div
      ref={ref}
      className="allergy-strip"
      role="group"
      aria-label="Allergies"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {ALLERGEN_ITEMS.map((a) => (
        <button
          type="button"
          key={a.id}
          className={selected.includes(a.id) ? "chip on" : "chip"}
          onClick={() => { if (!dragRef.current.moved) onToggle(a.id); }}
        >
          <span aria-hidden="true">{a.icon}</span> {a.label}
        </button>
      ))}
    </div>
  );
}

export function SkeletonCard() {
  return (
    <div className="card skel-card" aria-hidden="true">
      <div className="skel skel-title" />
      <div className="skel skel-line" />
      <div className="skel skel-line short" />
    </div>
  );
}
