import { useMemo } from "react";

// Dedicated editorial Insights view rendered in place of the center chat canvas.
// Uses only real orders data from the backend (zero fabricated metrics).
export default function InsightsView({ orders, stats, profile, onBack, onReorder }) {
  const breakdown = useMemo(() => {
    const active = orders.filter((o) => o.status !== "CANCELLED");
    const byRest = {};
    const byDish = {};
    for (const o of active) {
      byRest[o.restaurant_name] = (byRest[o.restaurant_name] || 0) + o.total;
      for (const it of o.items || []) {
        byDish[it.name] = (byDish[it.name] || 0) + (it.quantity || 1);
      }
    }
    const restaurants = Object.entries(byRest)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
    const maxRest = restaurants[0]?.[1] || 1;
    const dishes = Object.entries(byDish)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
    const avgOrder = active.length ? Math.round(stats.spent / active.length) : 0;
    const budget = profile?.budget || 500;
    const budgetPct = avgOrder ? Math.min(100, Math.round((avgOrder / budget) * 100)) : 0;
    return { restaurants, maxRest, dishes, avgOrder, budget, budgetPct, recent: active.slice(0, 5) };
  }, [orders, stats.spent, profile?.budget]);

  return (
    <div className="ins-view">
      <div className="ins-head">
        <div>
          <span className="ins-kicker">Spending &amp; Habits</span>
          <h2>Your Insights</h2>
        </div>
        <button type="button" className="ins-back" onClick={onBack}>
          <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M10 3.5L5.5 8 10 12.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Back to chat
        </button>
      </div>

      {!stats.count ? (
        <div className="ins-empty">
          <p className="ins-empty-title">No order insights yet.</p>
          <p className="muted">Place your first order with Twiggu to see spend breakdowns, favorite kitchens, and top dishes.</p>
          <button type="button" className="primary" onClick={onBack}>Start ordering</button>
        </div>
      ) : (
        <div className="ins-body">
          <div className="ins-kpis">
            <div className="ins-kpi">
              <span className="muted">Total spent</span>
              <strong>₹{stats.spent}</strong>
            </div>
            <div className="ins-kpi">
              <span className="muted">Orders</span>
              <strong>{stats.count}</strong>
            </div>
            <div className="ins-kpi">
              <span className="muted">Avg order</span>
              <strong>₹{breakdown.avgOrder}</strong>
            </div>
            <div className="ins-kpi">
              <span className="muted">Avg ETA</span>
              <strong>{stats.avgEta} min</strong>
            </div>
          </div>

          <div className="ins-grid">
            <div className="ins-card">
              <h3>Spend by kitchen</h3>
              <div className="ins-bars">
                {breakdown.restaurants.map(([name, amt]) => (
                  <div className="ins-bar-row" key={name}>
                    <div className="ins-bar-meta">
                      <span>{name}</span>
                      <strong>₹{amt}</strong>
                    </div>
                    <div className="ins-bar-track">
                      <div className="ins-bar-fill" style={{ width: `${Math.max(8, Math.round((amt / breakdown.maxRest) * 100))}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="ins-card">
              <h3>Most ordered dishes</h3>
              <div className="ins-dishes">
                {breakdown.dishes.map(([dish, qty]) => (
                  <div className="ins-dish-row" key={dish}>
                    <span>{dish}</span>
                    <span className="ins-pill">{qty}×</span>
                  </div>
                ))}
              </div>
              <div className="ins-budget-note">
                <div className="ins-bar-meta">
                  <span className="muted">Avg order vs ₹{breakdown.budget} cap</span>
                  <span>{breakdown.budgetPct}%</span>
                </div>
                <div className="ins-bar-track">
                  <div
                    className={`ins-bar-fill ${breakdown.avgOrder > breakdown.budget ? "over" : ""}`}
                    style={{ width: `${breakdown.budgetPct}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="ins-card">
            <h3>Recent orders</h3>
            <div className="ins-recent">
              {breakdown.recent.map((o) => (
                <div className="ins-recent-row" key={o.order_id}>
                  <div>
                    <strong>{o.restaurant_name}</strong>
                    <span className="muted"> · {o.order_id} · ₹{o.total}</span>
                  </div>
                  <button type="button" className="upsell-add" onClick={() => onReorder(o)}>Reorder</button>
                </div>
              ))}
            </div>
            {stats.cancelled > 0 && (
              <p className="muted" style={{ marginTop: 10 }}>
                {stats.cancelled} cancelled order{stats.cancelled > 1 ? "s" : ""} excluded from totals.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
