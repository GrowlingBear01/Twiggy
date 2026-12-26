import { useEffect, useRef } from "react";
import ClocheFigure from "./ClocheFigure.jsx";

// Shared damped-spring helper (k=100, c=18, m=1) that sleeps when settled.
function useSpringLift(stageRef, draw, { restLift = 4, activeLift = 18, maxTilt = 5 } = {}) {
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const s = { x: restLift, v: 0, t: restLift };
    const tx = { x: 0, v: 0, t: 0 };
    let raf = 0;
    let last = 0;
    let active = false;

    const tick = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
      last = now;
      if (reduced) {
        s.x = s.t; s.v = 0; tx.x = tx.t; tx.v = 0;
      } else {
        s.v += (100 * (s.t - s.x) - 18 * s.v) * dt;
        s.x += s.v * dt;
        tx.v += (100 * (tx.t - tx.x) - 18 * tx.v) * dt;
        tx.x += tx.v * dt;
      }
      draw(s.x, tx.x, active);
      const settled = Math.abs(s.t - s.x) < 0.06 && Math.abs(s.v) < 0.06 && Math.abs(tx.t - tx.x) < 0.06 && Math.abs(tx.v) < 0.06;
      if (!settled) raf = requestAnimationFrame(tick);
      else { raf = 0; s.x = s.t; tx.x = tx.t; draw(s.x, tx.x, active); }
    };

    const wake = () => {
      if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); }
    };

    const onMove = (e) => {
      const r = stage.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const nx = ((e.clientX - r.left) / r.width) * 2 - 1;
      active = true;
      s.t = activeLift;
      tx.t = Math.max(-maxTilt, Math.min(maxTilt, nx * maxTilt));
      wake();
    };
    const onLeave = () => {
      active = false;
      s.t = restLift;
      tx.t = 0;
      wake();
    };

    draw(s.x, tx.x, false);
    stage.addEventListener("pointermove", onMove);
    stage.addEventListener("pointerleave", onLeave);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      stage.removeEventListener("pointermove", onMove);
      stage.removeEventListener("pointerleave", onLeave);
    };
  }, [stageRef, draw, restLift, activeLift, maxTilt]);
}

// Compact 1px Hairline isometric tiffin/bowl (used for empty cart & evening snack hero).
export function TiffinFigure({ hero = false }) {
  const stageRef = useRef(null);
  const lidRef = useRef(null);
  const rimRef = useRef(null);
  const steamRef = useRef(null);

  const drawRef = useRef((lift, tx, active) => {
    lidRef.current?.setAttribute("transform", `translate(${tx.toFixed(2)}, ${(-lift).toFixed(2)})`);
    rimRef.current?.classList.toggle("hl-hi", active);
    if (steamRef.current) {
      steamRef.current.setAttribute("opacity", Math.max(0.15, Math.min(1, (lift - 3) / 14)).toFixed(3));
      steamRef.current.setAttribute("transform", `translate(${(tx * 0.35).toFixed(2)}, ${(-lift * 0.28).toFixed(2)})`);
    }
  });

  useSpringLift(stageRef, drawRef.current, { restLift: 4, activeLift: hero ? 24 : 18, maxTilt: hero ? 7 : 5 });

  return (
    <div className={`${hero ? "hl-hero-mini" : "hl-mini"} hl-light`} ref={stageRef} aria-hidden="true">
      <svg viewBox="0 0 180 120" fill="none" className="hl-svg">
        <ellipse className="hl-dash" cx="90" cy="96" rx="58" ry="15" />
        <ellipse className="hl-plate" cx="90" cy="92" rx="44" ry="12" />
        <path className="hl-plate" d="M 46 74 L 46 92 A 44 12 0 0 0 134 92 L 134 74 Z" />
        <ellipse className="hl-plate" cx="90" cy="74" rx="44" ry="12" />
        <ellipse className="hl-crease" cx="90" cy="74" rx="34" ry="8.5" />
        <g ref={steamRef} opacity="0.2">
          <path className="hl-crease" d="M 78 62 C 75 54, 81 48, 78 40" />
          <path className="hl-crease" d="M 90 60 C 87 50, 93 44, 90 34" />
          <path className="hl-crease" d="M 102 62 C 99 54, 105 48, 102 40" />
        </g>
        <g ref={lidRef}>
          <ellipse ref={rimRef} className="hl-plate" cx="90" cy="58" rx="42" ry="11.5" />
          <path className="hl-crease" d="M 60 58 A 30 7.5 0 0 0 120 58" />
          <path className="hl-plate" d="M 78 50 C 78 42, 102 42, 102 50" />
        </g>
      </svg>
    </div>
  );
}

// Morning (5-11 IST): steaming chai cup on saucer.
export function ChaiCupFigure() {
  const stageRef = useRef(null);
  const cupRef = useRef(null);
  const rimRef = useRef(null);
  const steamRef = useRef(null);

  const drawRef = useRef((lift, tx, active) => {
    cupRef.current?.setAttribute("transform", `translate(${(tx * 0.6).toFixed(2)}, ${(-lift * 0.55).toFixed(2)})`);
    rimRef.current?.classList.toggle("hl-hi", active);
    if (steamRef.current) {
      steamRef.current.setAttribute("opacity", Math.max(0.25, Math.min(1, lift / 16)).toFixed(3));
      steamRef.current.setAttribute("transform", `translate(${(tx * 0.5).toFixed(2)}, ${(-lift * 0.7).toFixed(2)})`);
    }
  });

  useSpringLift(stageRef, drawRef.current, { restLift: 2, activeLift: 18, maxTilt: 6 });

  return (
    <div className="hl-hero-mini hl-light" ref={stageRef} aria-hidden="true">
      <svg viewBox="0 0 220 140" fill="none" className="hl-svg">
        <ellipse className="hl-dash" cx="110" cy="112" rx="74" ry="19" />
        <ellipse className="hl-plate" cx="110" cy="108" rx="58" ry="15" />
        <ellipse className="hl-crease" cx="110" cy="105" rx="40" ry="10" />
        <g ref={cupRef}>
          {/* Handle */}
          <path className="hl-plate" d="M 142 66 C 164 64, 164 92, 138 90" />
          {/* Cup body */}
          <path className="hl-plate" d="M 76 62 L 82 96 A 28 9 0 0 0 138 96 L 144 62 Z" />
          <ellipse ref={rimRef} className="hl-plate" cx="110" cy="62" rx="34" ry="10" />
          <ellipse className="hl-crease" cx="110" cy="63" rx="27" ry="7" />
          <circle className="hl-dot-hi" cx="110" cy="63" r="2.2" />
        </g>
        <g ref={steamRef} opacity="0.35">
          <path className="hl-crease" d="M 96 46 C 91 34, 101 28, 96 16" />
          <path className="hl-crease" d="M 110 44 C 105 31, 115 24, 110 12" />
          <path className="hl-crease" d="M 124 46 C 119 34, 129 28, 124 16" />
        </g>
      </svg>
    </div>
  );
}

// Late-night (23-5 IST): steaming bowl + chopsticks + crescent moon.
export function NightBowlFigure() {
  const stageRef = useRef(null);
  const sticksRef = useRef(null);
  const steamRef = useRef(null);
  const moonRef = useRef(null);

  const drawRef = useRef((lift, tx, active) => {
    sticksRef.current?.setAttribute("transform", `translate(${(tx * 0.5).toFixed(2)}, ${(-lift * 0.5).toFixed(2)})`);
    steamRef.current?.setAttribute("opacity", Math.max(0.28, Math.min(1, lift / 18)).toFixed(3));
    steamRef.current?.setAttribute("transform", `translate(${(tx * 0.35).toFixed(2)}, ${(-lift * 0.55).toFixed(2)})`);
    moonRef.current?.classList.toggle("hl-hi", active);
  });

  useSpringLift(stageRef, drawRef.current, { restLift: 3, activeLift: 20, maxTilt: 6 });

  return (
    <div className="hl-hero-mini hl-light" ref={stageRef} aria-hidden="true">
      <svg viewBox="0 0 220 144" fill="none" className="hl-svg">
        {/* Crescent moon accent */}
        <path
          ref={moonRef}
          className="hl-plate"
          d="M 176 22 A 14 14 0 1 0 190 42 A 11 11 0 1 1 176 22 Z"
        />
        <circle className="hl-dot-hi" cx="158" cy="24" r="2" />
        <circle className="hl-dot" cx="196" cy="18" r="1.4" />

        {/* Ground ring & bowl */}
        <ellipse className="hl-dash" cx="106" cy="116" rx="68" ry="18" />
        <ellipse className="hl-plate" cx="106" cy="110" rx="28" ry="8" />
        <path className="hl-plate" d="M 52 72 C 54 102, 74 112, 106 112 C 138 112, 158 102, 160 72 Z" />
        <ellipse className="hl-plate" cx="106" cy="72" rx="54" ry="15" />
        <ellipse className="hl-crease" cx="106" cy="73" rx="44" ry="11" />
        {/* Noodle wave */}
        <path className="hl-crease" d="M 72 74 C 82 68, 92 78, 104 72 C 116 66, 126 78, 138 73" />

        {/* Chopsticks lift gently on hover */}
        <g ref={sticksRef}>
          <path className="hl-plate" d="M 74 62 L 146 42" />
          <path className="hl-plate" d="M 80 68 L 152 50" />
        </g>

        {/* Steam wisps */}
        <g ref={steamRef} opacity="0.32">
          <path className="hl-crease" d="M 90 54 C 86 43, 94 37, 90 27" />
          <path className="hl-crease" d="M 106 50 C 102 38, 110 31, 106 20" />
          <path className="hl-crease" d="M 122 54 C 118 43, 126 37, 122 27" />
        </g>
      </svg>
    </div>
  );
}

// Dispatches the interactive empty-chat Hairline figure by IST time of day.
export function MealFigure({ period }) {
  if (period === "morning") return <ChaiCupFigure />;
  if (period === "evening") return <TiffinFigure hero />;
  if (period === "latenight") return <NightBowlFigure />;
  return <ClocheFigure light compact showReadout={false} />;
}

// 1px Hairline delivery route indicator for Orders tab.
// A terracotta rider dot springs along the curved path as stageIndex moves 0..4.
export function OrderRouteFigure({ stageIndex = 0, totalStages = 5 }) {
  const dotRef = useRef(null);
  const progressRef = useRef(null);
  const target = Math.max(0, Math.min(1, totalStages > 1 ? stageIndex / (totalStages - 1) : 0));

  useEffect(() => {
    const dot = dotRef.current;
    const path = progressRef.current;
    if (!dot || !path) return;
    const len = path.getTotalLength();
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const s = { x: 0, v: 0, t: target };
    let raf = 0;
    let last = 0;

    const draw = () => {
      const p = path.getPointAtLength(len * Math.max(0, Math.min(1, s.x)));
      dot.setAttribute("cx", p.x.toFixed(2));
      dot.setAttribute("cy", p.y.toFixed(2));
      path.style.strokeDasharray = `${(len * s.x).toFixed(2)} ${len.toFixed(2)}`;
    };

    const tick = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
      last = now;
      if (reduced) { s.x = s.t; s.v = 0; }
      else {
        s.v += (90 * (s.t - s.x) - 16 * s.v) * dt;
        s.x += s.v * dt;
      }
      draw();
      if (Math.abs(s.t - s.x) > 0.004 || Math.abs(s.v) > 0.004) raf = requestAnimationFrame(tick);
      else { s.x = s.t; draw(); }
    };

    last = performance.now();
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);

  const d = "M 18 32 C 74 8, 166 8, 222 32";
  return (
    <div className="hl-route hl-light" aria-hidden="true">
      <svg viewBox="0 0 240 44" fill="none" className="hl-svg">
        <path className="hl-dash" d={d} />
        <path ref={progressRef} className="hl-route-fill" d={d} />
        <circle className="hl-plate" cx="18" cy="32" r="4.5" />
        <circle className="hl-plate" cx="222" cy="32" r="4.5" />
        <circle ref={dotRef} className="hl-dot-hi" cx="18" cy="32" r="5" />
      </svg>
    </div>
  );
}
