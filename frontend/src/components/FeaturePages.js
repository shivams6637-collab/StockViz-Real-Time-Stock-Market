import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../services/Api";
import { ChartTypes, StockChart } from "./ChartTypeSelector";

const DURATIONS = [
  ["1m", "1m"], ["5m", "5m"], ["15m", "15m"], ["30m", "30m"],
  ["1h", "1h"], ["4h", "4h"], ["1D", "1d"], ["1W", "1w"], ["1M", "1mo"], ["1Y", "1y"],
];
const STOCKS_FALLBACK = [];

const money = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value))
  ? Number(value).toLocaleString("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 })
  : "—";
const percent = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value))
  ? `${Number(value) > 0 ? "+" : ""}${Number(value).toFixed(2)}%`
  : "—";
const timestamp = (value) => value
  ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })
  : "—";

function useCatalog() {
  const [stocks, setStocks] = useState(STOCKS_FALLBACK);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api.getStocks()
      .then((result) => {
        if (active) setStocks(Array.isArray(result) ? result : []);
      })
      .catch((err) => {
        if (active) setError(err.message || "Supported stock catalog is unavailable.");
      });
    return () => { active = false; };
  }, []);
  return { stocks, error };
}

function PageShell({ eyebrow = "STOCKVIZ ANALYTICS", title, description, children }) {
  return (
    <main className="sv-feature-page">
      <header className="sv-feature-header">
        <div>
          <span className="sv-section-kicker">{eyebrow}</span>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
      </header>
      {children}
    </main>
  );
}

function Panel({ title, aside, children, className = "" }) {
  return (
    <section className={`sv-feature-card ${className}`}>
      {(title || aside) && (
        <div className="sv-feature-card-heading">
          {title && <h2>{title}</h2>}
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

function Field({ label, children }) {
  return (
    <label className="sv-feature-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function DataStamp({ source, time }) {
  return (
    <p className="sv-data-stamp">
      Source: {source || "—"} <span aria-hidden="true">·</span> Data time: {timestamp(time)}
    </p>
  );
}

function ErrorState({ children }) {
  return children ? <div className="sv-feature-error" role="alert">{children}</div> : null;
}

function EmptyState({ children }) {
  return <div className="sv-feature-empty">{children}</div>;
}

function useLoad(loader, dependencies) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    loader()
      .then((result) => { if (active) setData(result); })
      .catch((err) => { if (active) setError(err.message || "Unable to load data."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
    // Callers provide stable request inputs; revision is the explicit refresh signal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...dependencies, revision]);

  return { data, error, loading, refresh, setData };
}

export function TechnicalIndicatorsPage() {
  const { stocks } = useCatalog();
  const [symbol, setSymbol] = useState("RELIANCE.NS");
  const [duration, setDuration] = useState("1d");
  const [enabled, setEnabled] = useState(["SMA_20", "EMA_20", "BB_Upper", "BB_Middle", "BB_Lower"]);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    Promise.all([api.getStockData(symbol, duration), api.getIndicators(symbol, duration)])
      .then(([stock, indicators]) => {
        if (!active) return;
        const values = new Map((indicators.points || []).map((point) => [Number(point.time), point]));
        const history = (stock.historical || []).map((point) => ({
          ...point,
          time: Number(point.time),
          price: Number(point.close ?? point.price),
          close: Number(point.close ?? point.price),
          ...(values.get(Number(point.time)) || {}),
        }));
        setResult({ symbol, source: indicators.source, asOf: indicators.as_of, history });
      })
      .catch((err) => {
        if (active) setError(err.message || "Historical data or indicators are unavailable.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [symbol, duration]);

  const toggles = [
    ["SMA_20", "SMA 20"], ["EMA_20", "EMA 20"], ["SMA_50", "SMA 50"],
    ["BB_Upper", "Bollinger Bands"],
  ];
  const indicatorKeys = enabled.flatMap((key) => key === "BB_Upper"
    ? ["BB_Upper", "BB_Middle", "BB_Lower"]
    : [key]);
  const lineColors = { SMA_20: "#f5b942", EMA_20: "#b28dff", SMA_50: "#fb7185", BB_Upper: "#35c9a5", BB_Middle: "#94a3b8", BB_Lower: "#35c9a5" };

  return (
    <PageShell title="Technical indicators" description="Overlay trend and volatility tools on actual historical price candles.">
      <div className="sv-feature-toolbar">
        <Field label="Instrument">
          <select value={symbol} onChange={(event) => setSymbol(event.target.value)}>
            {stocks.map(([ticker, name]) => <option key={ticker} value={ticker}>{name} · {ticker}</option>)}
          </select>
        </Field>
        <Field label="Interval">
          <select value={duration} onChange={(event) => setDuration(event.target.value)}>
            {DURATIONS.map(([label, value]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </Field>
      </div>
      <ErrorState>{error}</ErrorState>
      {loading ? <EmptyState>Loading historical candles and indicator series…</EmptyState> : (
        <>
          <Panel title={`${symbol} · Price and overlays`} aside={<span className="sv-demo-badge">Historical market data</span>}>
            <div className="sv-indicator-toolbar">
              <span>OVERLAYS</span>
              {toggles.map(([key, label]) => (
                <button
                  type="button"
                  key={key}
                  className={enabled.includes(key) ? "is-active" : ""}
                  aria-pressed={enabled.includes(key)}
                  onClick={() => setEnabled((current) => current.includes(key)
                    ? current.filter((value) => value !== key)
                    : [...current, key])}
                >
                  {label}
                </button>
              ))}
            </div>
            {result?.history?.length ? (
              <StockChart
                data={result.history}
                chartType={ChartTypes.LINE.value}
                indicatorKeys={indicatorKeys}
                formatDate={(value) => new Date(Number(value)).toLocaleDateString("en-IN")}
                formatPrice={money}
              />
            ) : <EmptyState>No historical candles are available for this instrument.</EmptyState>}
            <DataStamp source={result?.source} time={result?.asOf} />
          </Panel>
          <div className="sv-feature-grid sv-feature-grid-two">
            <Panel title="Relative Strength Index">
              <div className="sv-indicator-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={result?.history || []}>
                    <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 5" />
                    <XAxis dataKey="time" tickFormatter={(value) => new Date(Number(value)).toLocaleDateString("en-IN")} minTickGap={45} />
                    <YAxis domain={[0, 100]} />
                    <Tooltip labelFormatter={(value) => timestamp(Number(value))} />
                    <ReferenceLine y={70} stroke="#fb7185" strokeDasharray="4 4" />
                    <ReferenceLine y={30} stroke="#35c9a5" strokeDasharray="4 4" />
                    <Line dataKey="RSI" name="RSI (14)" stroke="#b28dff" dot={false} connectNulls={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <p className="sv-feature-note">RSI 14 · Values are omitted until the history has enough observations.</p>
            </Panel>
            <Panel title="MACD">
              <div className="sv-indicator-chart">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={result?.history || []}>
                    <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 5" />
                    <XAxis dataKey="time" tickFormatter={(value) => new Date(Number(value)).toLocaleDateString("en-IN")} minTickGap={45} />
                    <YAxis />
                    <Tooltip labelFormatter={(value) => timestamp(Number(value))} />
                    <ReferenceLine y={0} stroke="var(--border)" />
                    <Line dataKey="MACD" stroke="#38bdf8" dot={false} connectNulls={false} />
                    <Line dataKey="MACD_Signal" name="Signal" stroke="#f5b942" dot={false} connectNulls={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <p className="sv-feature-note">MACD 12/26/9 · Signal line is calculated from the same historical data.</p>
            </Panel>
          </div>
          <Panel title="Indicator values">
            {result?.history?.length ? (
              <div className="sv-table-scroll">
                <table className="sv-feature-table">
                  <thead><tr><th>Time</th><th>Close</th><th>RSI</th><th>MACD</th><th>SMA 20</th><th>EMA 20</th><th>BB Upper</th><th>BB Lower</th></tr></thead>
                  <tbody>{result.history.slice(-12).reverse().map((row) => (
                    <tr key={row.time}>
                      <td>{timestamp(row.time)}</td><td>{money(row.close)}</td><td>{row.RSI == null ? "—" : row.RSI.toFixed(2)}</td>
                      <td>{row.MACD == null ? "—" : row.MACD.toFixed(2)}</td><td>{row.SMA_20 == null ? "—" : money(row.SMA_20)}</td>
                      <td>{row.EMA_20 == null ? "—" : money(row.EMA_20)}</td><td>{row.BB_Upper == null ? "—" : money(row.BB_Upper)}</td>
                      <td>{row.BB_Lower == null ? "—" : money(row.BB_Lower)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            ) : <EmptyState>No indicator values are available.</EmptyState>}
          </Panel>
          <p className="sv-feature-note">Line colors: {enabled.map((key) => <span key={key} style={{ color: lineColors[key] }}>{key.replace("_", " ")} · </span>)}
            Indicator calculations use TA-Lib on provider history; this is analytical information, not investment advice.</p>
        </>
      )}
    </PageShell>
  );
}

export function PaperTradingPage() {
  const { stocks } = useCatalog();
  const [portfolio, setPortfolio] = useState(null);
  const [trades, setTrades] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [symbol, setSymbol] = useState("RELIANCE.NS");
  const [side, setSide] = useState("BUY");
  const [quantity, setQuantity] = useState("1");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [nextPortfolio, nextTrades] = await Promise.all([api.getPortfolio(), api.getTrades()]);
      setPortfolio(nextPortfolio);
      setTrades(nextTrades);
    } catch (err) {
      setError(err.message || "Unable to load paper portfolio.");
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const order = await api.placeOrder({ symbol, side, quantity: Number(quantity) });
      setMessage(`${order.side} ${order.quantity} ${order.symbol} at ${money(order.price)} · simulated`);
      await refresh();
    } catch (err) {
      setError(err.message || "Paper order could not be placed.");
    } finally { setBusy(false); }
  };
  const cards = [
    ["Cash balance", money(portfolio?.cash_balance)],
    ["Holdings value", money(portfolio?.market_value)],
    ["Portfolio value", money(portfolio?.total_value)],
    ["Unrealized P/L", portfolio?.unrealized_pnl == null ? "Incomplete quote data" : money(portfolio.unrealized_pnl)],
    ["Realized P/L", money(portfolio?.realized_pnl)],
  ];

  return (
    <PageShell eyebrow="SIMULATED ACCOUNT" title="Paper trading" description="Practice with virtual funds and provider-backed prices. No real orders or money are involved.">
      <div className="sv-feature-grid sv-feature-grid-five">
        {cards.map(([label, value]) => <div className="sv-feature-card sv-metric-card" key={label}><span>{label}</span><strong>{value}</strong></div>)}
      </div>
      {portfolio && <DataStamp source={portfolio.source} time={portfolio.positions?.reduce((latest, item) => Math.max(latest, Number(item.as_of) || 0), 0)} />}
      {portfolio && !portfolio.valuation_complete && <p className="sv-feature-note">Some holdings could not be priced. Portfolio P/L is withheld until all held instruments have data.</p>}
      <ErrorState>{error}</ErrorState>
      {message && <div className="sv-feature-success" role="status">{message}</div>}
      <div className="sv-feature-grid sv-feature-grid-two">
        <Panel title="Place simulated order" aside={<span className="sv-demo-badge">DEMO ONLY</span>}>
          <form className="sv-feature-form" onSubmit={submit}>
            <Field label="Instrument"><select value={symbol} onChange={(event) => setSymbol(event.target.value)}>{stocks.map(([ticker, name]) => <option key={ticker} value={ticker}>{name} · {ticker}</option>)}</select></Field>
            <Field label="Side"><select value={side} onChange={(event) => setSide(event.target.value)}><option value="BUY">Buy</option><option value="SELL">Sell</option></select></Field>
            <Field label="Quantity"><input type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} required /></Field>
            <p className="sv-feature-note">Execution price is validated from the backend market-data feed and shown on the order record.</p>
            <button type="submit" className="sv-primary-button" disabled={busy || loading}>{busy ? "Placing…" : `Place ${side} paper order`}</button>
          </form>
        </Panel>
        <Panel title="Open holdings" aside={<button type="button" className="sv-secondary-button" onClick={refresh}>Refresh</button>}>
          {loading ? <EmptyState>Loading portfolio…</EmptyState> : portfolio?.positions?.length ? (
            <div className="sv-table-scroll"><table className="sv-feature-table">
              <thead><tr><th>Symbol</th><th>Qty</th><th>Avg cost</th><th>Last price</th><th>Market value</th><th>P/L</th></tr></thead>
              <tbody>{portfolio.positions.map((position) => <tr key={position.symbol}>
                <td>{position.symbol}</td><td>{position.quantity}</td><td>{money(position.average_price)}</td><td>{money(position.price)}</td>
                <td>{money(position.market_value)}</td><td>{money(position.unrealized_pnl)}</td>
              </tr>)}</tbody>
            </table></div>
          ) : <EmptyState>No holdings yet. Place a simulated buy order to get started.</EmptyState>}
        </Panel>
      </div>
      <Panel title="Trade history" aside={<span className="sv-demo-badge">SIMULATED</span>}>
        {loading ? <EmptyState>Loading trades…</EmptyState> : trades.length ? (
          <div className="sv-table-scroll"><table className="sv-feature-table">
            <thead><tr><th>Time</th><th>Instrument</th><th>Side</th><th>Quantity</th><th>Price</th><th>Total</th><th>Realized P/L</th><th>Mode</th></tr></thead>
            <tbody>{trades.map((trade) => <tr key={trade.id}><td>{timestamp(trade.created_at)}</td><td>{trade.symbol}</td><td>{trade.side}</td><td>{trade.quantity}</td><td>{money(trade.price)}</td><td>{money(trade.total)}</td><td>{trade.side === "SELL" ? money(trade.realized_pnl) : "—"}</td><td>Paper</td></tr>)}</tbody>
          </table></div>
        ) : <EmptyState>No simulated trades yet.</EmptyState>}
      </Panel>
    </PageShell>
  );
}

export function ScreenerPage() {
  const { stocks, error: catalogError } = useCatalog();
  const [filters, setFilters] = useState({ query: "", industry: "", min_price: "", max_price: "", min_change: "", max_change: "" });
  const [selected, setSelected] = useState([]);
  const [comparison, setComparison] = useState(null);
  const [compareError, setCompareError] = useState("");
  const [runFilters, setRunFilters] = useState({});
  const { data, error, loading, refresh } = useLoad(() => api.getScreener(runFilters), [JSON.stringify(runFilters)]);
  const sectors = useMemo(() => [...new Set(stocks.map((item) => item[2]).filter(Boolean))].sort(), [stocks]);
  const submit = (event) => {
    event.preventDefault();
    setRunFilters(Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== "")));
  };
  const toggle = (symbol) => setSelected((current) => current.includes(symbol)
    ? current.filter((item) => item !== symbol)
    : current.length < 10 ? [...current, symbol] : current);
  const compare = async () => {
    setCompareError("");
    try { setComparison(await api.compareStocks(selected)); }
    catch (err) { setCompareError(err.message || "Comparison is unavailable."); }
  };

  return (
    <PageShell title="Stock screener" description="Search and filter the supported NSE universe using provider-backed daily prices and returns.">
      <Panel title="Screen the market">
        <form className="sv-feature-filter-form" onSubmit={submit}>
          <Field label="Company or ticker"><input value={filters.query} onChange={(event) => setFilters({ ...filters, query: event.target.value })} placeholder="Search name or symbol" /></Field>
          <Field label="Industry"><select value={filters.industry} onChange={(event) => setFilters({ ...filters, industry: event.target.value })}><option value="">All industries</option>{sectors.map((sector) => <option key={sector}>{sector}</option>)}</select></Field>
          <Field label="Min price (₹)"><input type="number" min="0" value={filters.min_price} onChange={(event) => setFilters({ ...filters, min_price: event.target.value })} /></Field>
          <Field label="Max price (₹)"><input type="number" min="0" value={filters.max_price} onChange={(event) => setFilters({ ...filters, max_price: event.target.value })} /></Field>
          <Field label="Min daily change (%)"><input type="number" step="0.1" value={filters.min_change} onChange={(event) => setFilters({ ...filters, min_change: event.target.value })} /></Field>
          <Field label="Max daily change (%)"><input type="number" step="0.1" value={filters.max_change} onChange={(event) => setFilters({ ...filters, max_change: event.target.value })} /></Field>
          <button type="submit" className="sv-primary-button">Run screener</button>
        </form>
        <p className="sv-feature-note">{data?.universe || "Catalog symbols only; unavailable quotes are excluded."} · Daily change uses daily provider candles.</p>
        <ErrorState>{catalogError || error}</ErrorState>
      </Panel>
      <Panel title={`Results${data ? ` · ${data.count}` : ""}`} aside={<button type="button" className="sv-secondary-button" onClick={refresh}>Refresh</button>}>
        {loading ? <EmptyState>Loading provider-backed screening data…</EmptyState> : data?.results?.length ? (
          <>
            <div className="sv-table-scroll"><table className="sv-feature-table">
              <thead><tr><th>Select</th><th>Company</th><th>Symbol</th><th>Industry</th><th>Price</th><th>Daily change</th><th>Data time</th></tr></thead>
              <tbody>{data.results.map((row) => <tr key={row.symbol}>
                <td><input aria-label={`Compare ${row.symbol}`} type="checkbox" checked={selected.includes(row.symbol)} onChange={() => toggle(row.symbol)} /></td>
                <td>{row.name}</td><td>{row.symbol}</td><td>{row.industry}</td><td>{money(row.price)}</td>
                <td className={row.change_percent >= 0 ? "sv-positive" : "sv-negative"}>{percent(row.change_percent)}</td><td>{timestamp(row.as_of)}</td>
              </tr>)}</tbody>
            </table></div>
            <div className="sv-feature-actions"><span>{selected.length}/10 selected</span><button type="button" className="sv-primary-button" disabled={!selected.length} onClick={compare}>Compare selected</button></div>
          </>
        ) : <EmptyState>{error || "No provider-backed results match these filters."}</EmptyState>}
        <ErrorState>{compareError}</ErrorState>
      </Panel>
      {comparison && <Panel title="Comparison">
        <div className="sv-table-scroll"><table className="sv-feature-table">
          <thead><tr><th>Company</th><th>Symbol</th><th>Industry</th><th>Price</th><th>Daily change</th><th>Data time</th></tr></thead>
          <tbody>{comparison.results.map((row) => <tr key={row.symbol}><td>{row.name}</td><td>{row.symbol}</td><td>{row.industry}</td><td>{money(row.price)}</td><td>{percent(row.change_percent)}</td><td>{timestamp(row.as_of)}</td></tr>)}</tbody>
        </table></div>
      </Panel>}
    </PageShell>
  );
}

export function PriceAlertsPage() {
  const { stocks } = useCatalog();
  const [symbol, setSymbol] = useState("RELIANCE.NS");
  const [direction, setDirection] = useState("ABOVE");
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const { data: alerts, error, loading, refresh, setData } = useLoad(() => api.getAlerts(), []);
  const [actionError, setActionError] = useState("");
  useEffect(() => {
    const interval = setInterval(refresh, 30000);
    return () => clearInterval(interval);
  }, [refresh]);
  const create = async (event) => {
    event.preventDefault();
    setBusy(true);
    setActionError("");
    try {
      const alert = await api.createAlert({ symbol, direction, target_price: Number(target) });
      setData((current) => [alert, ...(current || [])]);
      setTarget("");
    } catch (err) { setActionError(err.message || "Unable to create alert."); }
    finally { setBusy(false); }
  };
  const cancel = async (alert) => {
    setActionError("");
    try {
      await api.cancelAlert(alert.id);
      setData((current) => current.map((item) => item.id === alert.id ? { ...item, status: "CANCELLED" } : item));
    } catch (err) { setActionError(err.message || "Unable to cancel alert."); }
  };
  const markRead = async (alert) => {
    try {
      await api.markAlertRead(alert.id);
      setData((current) => current.map((item) => item.id === alert.id ? { ...item, read_at: new Date().toISOString() } : item));
    } catch (err) { setActionError(err.message || "Unable to update alert."); }
  };

  return (
    <PageShell title="Price alerts" description="Set a target and receive a persisted, one-time trigger when fresh provider data meets it.">
      <Panel title="Create alert">
        <form className="sv-feature-filter-form" onSubmit={create}>
          <Field label="Instrument"><select value={symbol} onChange={(event) => setSymbol(event.target.value)}>{stocks.map(([ticker, name]) => <option key={ticker} value={ticker}>{name} · {ticker}</option>)}</select></Field>
          <Field label="Condition"><select value={direction} onChange={(event) => setDirection(event.target.value)}><option value="ABOVE">At or above</option><option value="BELOW">At or below</option></select></Field>
          <Field label="Target price (₹)"><input type="number" min="0.01" step="0.01" value={target} onChange={(event) => setTarget(event.target.value)} required /></Field>
          <button type="submit" className="sv-primary-button" disabled={busy}>{busy ? "Saving…" : "Create alert"}</button>
        </form>
        <p className="sv-feature-note">Checks run on the backend at a bounded interval. A trigger is recorded once per alert; stale or missing quotes are not used.</p>
        <ErrorState>{actionError || error}</ErrorState>
      </Panel>
      <Panel title="Alert history" aside={<button type="button" className="sv-secondary-button" onClick={refresh}>Refresh</button>}>
        {loading ? <EmptyState>Loading alerts…</EmptyState> : alerts?.length ? (
          <div className="sv-table-scroll"><table className="sv-feature-table">
            <thead><tr><th>Instrument</th><th>Condition</th><th>Target</th><th>Status</th><th>Triggered price</th><th>Triggered at</th><th>Quote data</th><th>Actions</th></tr></thead>
            <tbody>{alerts.map((alert) => <tr key={alert.id}>
              <td>{alert.symbol}</td><td>{alert.direction === "ABOVE" ? "≥" : "≤"}</td><td>{money(alert.target_price)}</td>
              <td><span className={`sv-status-chip status-${String(alert.status).toLowerCase()}`}>{alert.status}</span></td>
              <td>{money(alert.trigger_price)}</td><td>{timestamp(alert.triggered_at)}</td>
              <td>{timestamp(alert.quote_as_of)}<small className="sv-table-subtext">{alert.source || "—"}</small></td>
              <td className="sv-row-actions">
                {alert.status === "ACTIVE" && <button type="button" className="sv-text-button" onClick={() => cancel(alert)}>Cancel</button>}
                {alert.status === "TRIGGERED" && !alert.read_at && <button type="button" className="sv-text-button" onClick={() => markRead(alert)}>Mark read</button>}
              </td>
            </tr>)}</tbody>
          </table></div>
        ) : <EmptyState>No price alerts configured.</EmptyState>}
      </Panel>
    </PageShell>
  );
}

export function MarketHeatmapPage() {
  const { data, error, loading, refresh } = useLoad(() => api.getHeatmap(), []);
  const tiles = data?.tiles || [];
  return (
    <PageShell title="Market heatmap" description="Daily constituent returns grouped by the supported catalog sectors. Tile color reflects provider data, not a market-cap index.">
      <Panel title="Sector performance" aside={<button type="button" className="sv-secondary-button" onClick={refresh}>Refresh</button>}>
        <ErrorState>{error}</ErrorState>
        {loading ? <EmptyState>Loading daily market data…</EmptyState> : data?.sectors?.length ? (
          <>
            <div className="sv-sector-grid">{data.sectors.map((sector) => <article key={sector.industry} className={`sv-sector-tile ${sector.change_percent >= 0 ? "is-up" : "is-down"}`}>
              <span>{sector.industry}</span><strong>{percent(sector.change_percent)}</strong><small>{sector.constituents} available constituents</small>
            </article>)}</div>
            <p className="sv-feature-note">{data.method}. Sectors without usable daily data are omitted; this is not market-cap weighted.</p>
          </>
        ) : <EmptyState>No sector performance data is currently available.</EmptyState>}
      </Panel>
      <Panel title="Company performance" aside={<span className="sv-data-stamp">{data?.available ?? 0} / {tiles.length} quotes available</span>}>
        {loading ? <EmptyState>Loading stock tiles…</EmptyState> : tiles.some((tile) => tile.available) ? (
          <div className="sv-heatmap-grid">{tiles.filter((tile) => tile.available).map((tile) => <article key={tile.symbol} className={`sv-heatmap-tile ${(tile.change_percent ?? 0) >= 0 ? "is-up" : "is-down"}`}>
            <span>{tile.symbol.replace(/\.NS$/, "")}</span><small>{tile.name}</small><strong>{money(tile.price)}</strong><b>{percent(tile.change_percent)}</b>
          </article>)}</div>
        ) : <EmptyState>Market data is unavailable from the provider right now.</EmptyState>}
        <DataStamp source={data?.source} time={data?.as_of} />
      </Panel>
    </PageShell>
  );
}

export function FinancialNewsPage() {
  const { stocks } = useCatalog();
  const [symbol, setSymbol] = useState("");
  const { data, error, loading, refresh } = useLoad(() => api.getNews(symbol), [symbol]);
  return (
    <PageShell title="Financial news" description="Company-specific and market headlines from the configured external news feed. No generated or sample stories are shown.">
      <div className="sv-feature-toolbar">
        <Field label="Coverage"><select value={symbol} onChange={(event) => setSymbol(event.target.value)}><option value="">General market</option>{stocks.map(([ticker, name]) => <option key={ticker} value={ticker}>{name} · {ticker}</option>)}</select></Field>
        <button type="button" className="sv-secondary-button" onClick={refresh}>Refresh headlines</button>
      </div>
      <ErrorState>{error}</ErrorState>
      <Panel title={symbol || "Market headlines"} aside={<span className="sv-demo-badge">{data?.source || "Provider news"}</span>}>
        {loading ? <EmptyState>Checking provider news…</EmptyState> : data?.items?.length ? (
          <div className="sv-news-list">{data.items.map((item, index) => <article className="sv-news-item" key={`${item.url || item.title}-${index}`}>
            <div className="sv-news-meta"><span>{item.source || "Source unavailable"}</span><time>{timestamp(item.published_at)}</time></div>
            <h2>{item.title}</h2>
            {item.url && <a href={item.url} target="_blank" rel="noreferrer">Read original article <span aria-hidden="true">↗</span></a>}
          </article>)}</div>
        ) : <EmptyState>{data?.message || "No provider headlines are available."}</EmptyState>}
        <DataStamp source={data?.source} time={data?.checked_at} />
      </Panel>
    </PageShell>
  );
}
