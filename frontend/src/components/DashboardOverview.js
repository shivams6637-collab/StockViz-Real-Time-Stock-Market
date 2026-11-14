import React, { useEffect, useState } from "react";
import { api } from "../services/Api";

const money = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value))
  ? Number(value).toLocaleString("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 })
  : "—";
const percent = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value))
  ? `${Number(value) > 0 ? "+" : ""}${Number(value).toFixed(2)}%`
  : "—";

const shortcuts = [
  ["Indicators", "Explore trend, momentum and volatility."],
  ["Paper Trading", "Manage simulated positions and P/L."],
  ["Screener", "Filter the supported NSE stock universe."],
  ["Price Alerts", "Track target levels with one-time alerts."],
  ["Heatmap", "Scan daily performance by company and sector."],
  ["News", "Read headlines from the external provider."],
];

export default function DashboardOverview({ onNavigate }) {
  const [indices, setIndices] = useState(null);
  const [portfolio, setPortfolio] = useState(null);
  const [errors, setErrors] = useState([]);

  useEffect(() => {
    let active = true;
    const loadSummary = async () => {
      const [marketResult, portfolioResult] = await Promise.allSettled([
        fetch(`http://${window.location.hostname}:8001/api/market-indices`).then((response) => {
          if (!response.ok) throw new Error("Market indices unavailable");
          return response.json();
        }),
        api.getPortfolio(),
      ]);
      if (!active) return;
      const messages = [];
      if (marketResult.status === "fulfilled") setIndices(marketResult.value);
      else messages.push("Market indices unavailable");
      if (portfolioResult.status === "fulfilled") setPortfolio(portfolioResult.value);
      else messages.push("Portfolio summary unavailable");
      setErrors(messages);
    };
    loadSummary();
    window.addEventListener("stockviz:portfolio-updated", loadSummary);
    return () => {
      active = false;
      window.removeEventListener("stockviz:portfolio-updated", loadSummary);
    };
  }, []);

  return (
    <section className="sv-dashboard-overview">
      <div className="sv-dashboard-welcome">
        <div><span className="sv-section-kicker">MARKET OVERVIEW</span><h1>Your trading desk</h1><p>Market data and simulated account summary at a glance.</p></div>
        <span className="sv-demo-badge">Market data may be delayed</span>
      </div>
      {errors.map((error) => <p className="sv-feature-note" role="status" key={error}>{error}</p>)}
      <div className="sv-feature-grid sv-feature-grid-four">
        {[
          ["NIFTY 50", Number(indices?.nifty?.value) > 0 ? Number(indices.nifty.value).toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "Unavailable", Number(indices?.nifty?.value) > 0 ? percent(indices.nifty.change) : "—"],
          ["SENSEX", Number(indices?.sensex?.value) > 0 ? Number(indices.sensex.value).toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "Unavailable", Number(indices?.sensex?.value) > 0 ? percent(indices.sensex.change) : "—"],
          ["Virtual cash", money(portfolio?.cash_balance), "Paper account"],
          ["Portfolio value", portfolio ? money(portfolio.total_value) : "Unavailable", portfolio?.valuation_complete === false ? "Partial quotes" : "Simulated"],
        ].map(([label, value, note]) => <article className="sv-feature-card sv-metric-card" key={label}>
          <span>{label}</span><strong>{value}</strong><small>{note}</small>
        </article>)}
      </div>
      <div className="sv-dashboard-shortcuts">
        {shortcuts.map(([title, detail]) => <button type="button" className="sv-shortcut-card" key={title} onClick={() => onNavigate(title)}>
          <strong>{title}</strong><span>{detail}</span><small>Open module →</small>
        </button>)}
      </div>
    </section>
  );
}
