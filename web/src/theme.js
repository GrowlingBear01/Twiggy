import { flushSync } from "react-dom";

const KEY = "twiggy_theme";

export function getInitialTheme() {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch { /* ignore */ }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(KEY, theme); } catch { /* ignore */ }
}

// Guaranteed circular ripple wipe expanding from the exact sun/moon click point.
// Uses native View Transitions API when available, with a smooth DOM radial overlay fallback.
export function toggleThemeWithRipple(current, event, onUpdate) {
  const next = current === "dark" ? "light" : "dark";
  const rect = event?.currentTarget?.getBoundingClientRect?.();
  const x = event?.clientX && event.clientX > 0
    ? event.clientX
    : rect ? rect.left + rect.width / 2 : window.innerWidth - 60;
  const y = event?.clientY && event.clientY > 0
    ? event.clientY
    : rect ? rect.top + rect.height / 2 : 28;
  const endRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y)
  );

  // Subtle icon spin cue on the toggle button itself
  const btn = event?.currentTarget;
  if (btn?.animate) {
    btn.animate(
      [
        { transform: "rotate(0deg) scale(0.85)" },
        { transform: "rotate(180deg) scale(1.12)", offset: 0.6 },
        { transform: "rotate(360deg) scale(1)" },
      ],
      { duration: 480, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
    );
  }

  if (document.startViewTransition) {
    try {
      const transition = document.startViewTransition(() => {
        flushSync(() => {
          applyTheme(next);
          onUpdate(next);
        });
      });

      transition.ready.then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${endRadius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 620,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
            pseudoElement: "::view-transition-new(root)",
          }
        );
      }).catch(() => {});
      return;
    } catch {
      // fall through to DOM overlay wipe below
    }
  }

  // Fallback radial wipe overlay for browsers without View Transitions
  const wave = document.createElement("div");
  wave.style.position = "fixed";
  wave.style.inset = "0";
  wave.style.zIndex = "9999";
  wave.style.pointerEvents = "none";
  wave.style.background = next === "dark" ? "#14100d" : "#faf5ee";
  wave.style.opacity = "0.92";
  wave.style.clipPath = `circle(0px at ${x}px ${y}px)`;
  document.body.appendChild(wave);

  const anim = wave.animate(
    [
      { clipPath: `circle(0px at ${x}px ${y}px)`, opacity: 0.92 },
      { clipPath: `circle(${endRadius}px at ${x}px ${y}px)`, opacity: 0 },
    ],
    { duration: 600, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
  );

  setTimeout(() => {
    applyTheme(next);
    onUpdate(next);
  }, 160);
  anim.onfinish = () => wave.remove();
}
