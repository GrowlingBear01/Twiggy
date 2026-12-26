import { useEffect, useRef, useState } from "react";

// Pointer-reactive 1px Hairline isometric dining cloche.
// Follows Hairline rules: single stroke weight, opaque ground plates, dim inner creases,
// one accent highlight stroke, damped spring (k=100, c=18), sleeps when settled, zero SVG text.
function ellipsePath(cx, cy, rx, ry) {
  return `M ${(cx - rx).toFixed(2)} ${cy.toFixed(2)} A ${rx} ${ry} 0 1 0 ${(cx + rx).toFixed(2)} ${cy.toFixed(2)} A ${rx} ${ry} 0 1 0 ${(cx - rx).toFixed(2)} ${cy.toFixed(2)} Z`;
}

function domePath(cx, cy, rx, ry, h) {
  // Lower rim arc (front half) + rounded dome arch
  const lx = cx - rx;
  const rxp = cx + rx;
  const topY = cy - h;
  return [
    `M ${lx.toFixed(2)} ${cy.toFixed(2)}`,
    `C ${lx.toFixed(2)} ${(cy - h * 0.86).toFixed(2)}, ${(cx - rx * 0.44).toFixed(2)} ${topY.toFixed(2)}, ${cx.toFixed(2)} ${topY.toFixed(2)}`,
    `C ${(cx + rx * 0.44).toFixed(2)} ${topY.toFixed(2)}, ${rxp.toFixed(2)} ${(cy - h * 0.86).toFixed(2)}, ${rxp.toFixed(2)} ${cy.toFixed(2)}`,
    `A ${rx} ${ry} 0 0 1 ${lx.toFixed(2)} ${cy.toFixed(2)} Z`,
  ].join(" ");
}

function arcFront(cx, cy, rx, ry) {
  return `M ${(cx - rx).toFixed(2)} ${cy.toFixed(2)} A ${rx} ${ry} 0 0 0 ${(cx + rx).toFixed(2)} ${cy.toFixed(2)}`;
}

export default function ClocheFigure({ light = false, compact = false, showReadout = true }) {
  const stageRef = useRef(null);
  const lidRef = useRef(null);
  const domeRef = useRef(null);
  const steamRef = useRef(null);
  const knobRef = useRef(null);
  const readoutRef = useRef(null);
  const [label, setLabel] = useState("rest");

  useEffect(() => {
    const stage = stageRef.current;
    const lid = lidRef.current;
    const dome = domeRef.current;
    const steam = steamRef.current;
    const knob = knobRef.current;
    if (!stage || !lid || !dome || !steam || !knob) return;

    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const s = { x: 18, v: 0, t: 18 }; // rest is lifted slightly (rule 05: rest is designed)
    const tx = { x: 0, v: 0, t: 0 };
    let raf = 0;
    let last = 0;
    let active = false;

    const draw = () => {
      const lift = -s.x;
      lid.setAttribute("transform", `translate(${tx.x.toFixed(2)}, ${lift.toFixed(2)})`);
      dome.classList.toggle("hl-hi", active);
      knob.classList.toggle("hl-hi", active);
      const opacity = Math.max(0, Math.min(1, (s.x - 10) / 36));
      steam.setAttribute("opacity", opacity.toFixed(3));
      steam.setAttribute("transform", `translate(${(tx.x * 0.4).toFixed(2)}, ${(-s.x * 0.2).toFixed(2)})`);
    };

    const tick = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
      last = now;
      if (reduced) {
        s.x = s.t;
        s.v = 0;
        tx.x = tx.t;
        tx.v = 0;
      } else {
        // Damped spring k=100, c=18, m=1
        const f = 100 * (s.t - s.x) - 18 * s.v;
        s.v += f * dt;
        s.x += s.v * dt;
        const fx = 100 * (tx.t - tx.x) - 18 * tx.v;
        tx.v += fx * dt;
        tx.x += tx.v * dt;
      }
      draw();
      const settled = Math.abs(s.t - s.x) < 0.08 && Math.abs(s.v) < 0.08 && Math.abs(tx.t - tx.x) < 0.08 && Math.abs(tx.v) < 0.08;
      if (!settled) {
        raf = requestAnimationFrame(tick);
      } else {
        raf = 0;
        s.x = s.t;
        tx.x = tx.t;
        draw();
      }
    };

    const wake = () => {
      if (!raf) {
        last = performance.now();
        raf = requestAnimationFrame(tick);
      }
    };

    const onMove = (e) => {
      const r = stage.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const nx = ((e.clientX - r.left) / r.width) * 2 - 1; // -1..1
      const ny = ((e.clientY - r.top) / r.height) * 2 - 1;
      const dist = Math.hypot(nx, ny);
      const reach = Math.max(0, Math.min(1, 1 - dist * 0.55));
      active = reach > 0.12;
      s.t = 18 + reach * 34; // lift clamped between 18 and 52
      tx.t = Math.max(-10, Math.min(10, nx * 8));
      const nextLabel = reach > 0.62 ? "cloche · open" : reach > 0.25 ? "verified · safe" : "platter";
      setLabel(nextLabel);
      if (readoutRef.current) readoutRef.current.textContent = nextLabel;
      wake();
    };

    const onLeave = () => {
      active = false;
      s.t = 18;
      tx.t = 0;
      setLabel("rest");
      if (readoutRef.current) readoutRef.current.textContent = "rest";
      wake();
    };

    draw();
    stage.addEventListener("pointermove", onMove);
    stage.addEventListener("pointerleave", onLeave);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      stage.removeEventListener("pointermove", onMove);
      stage.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  return (
    <div className={`hl-stage ${light ? "hl-light" : ""} ${compact ? "hl-compact" : ""}`} ref={stageRef} aria-hidden="true">
      <svg className="hl-svg" viewBox="0 0 400 280" fill="none">
        {/* Resting guide ring on ground plane */}
        <path className="hl-dash" d={ellipsePath(200, 212, 132, 38)} />

        {/* Back-to-front platter base solid */}
        <path className="hl-plate" d={ellipsePath(200, 210, 118, 34)} />
        <path className="hl-plate" d={ellipsePath(200, 198, 122, 35)} />
        <path className="hl-crease" d={arcFront(200, 198, 104, 29)} />

        {/* Inner serving dish (revealed cleanly as cloche lifts) */}
        <path className="hl-plate" d={ellipsePath(200, 188, 66, 20)} />
        <path className="hl-plate" d={domePath(200, 184, 62, 18, 30)} />
        <path className="hl-crease" d={ellipsePath(200, 166, 48, 13)} />
        <circle className="hl-dot-hi" cx="200" cy="164" r="2.6" />
        <circle className="hl-dot" cx="182" cy="169" r="1.8" />
        <circle className="hl-dot" cx="218" cy="169" r="1.8" />

        {/* Steam wisps (only appear as lid lifts) */}
        <g ref={steamRef} className="hl-steam" opacity="0.2">
          <path className="hl-crease" d="M 184 152 C 180 140, 188 134, 184 122" />
          <path className="hl-crease" d="M 200 148 C 196 135, 204 128, 200 114" />
          <path className="hl-crease" d="M 216 152 C 212 140, 220 134, 216 122" />
        </g>

        {/* Moving cloche lid group */}
        <g ref={lidRef}>
          <path ref={domeRef} className="hl-plate hl-dome" d={domePath(200, 188, 92, 26, 86)} />
          <path className="hl-crease" d={arcFront(200, 188, 84, 22)} />
          <path className="hl-crease" d="M 136 164 C 142 128, 168 110, 194 106" />
          <circle ref={knobRef} className="hl-plate" cx="200" cy="95" r="8" />
          <path className="hl-crease" d="M 192 103 A 10 3.5 0 0 0 208 103" />
        </g>
      </svg>
      {showReadout && <div className="hl-read" ref={readoutRef}>{label}</div>}
    </div>
  );
}
