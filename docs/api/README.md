# API Reference

StockViz uses FastAPI for its backend.

When the backend is running locally on port `8001`, the interactive API documentation is normally available at:

- Swagger UI: `http://127.0.0.1:8001/docs`
- OpenAPI schema: `http://127.0.0.1:8001/openapi.json`

## API Modules

- `backend/api/main.py` — market-data and application routes.
- `backend/api/auth.py` — authentication routes.
- `backend/api/trading.py` — trading-related routes.
- `backend/api/analytics.py` — indicators, screener, comparison and heatmap routes.
- `backend/api/alerts.py` — authenticated price-alert routes and monitor.
- `backend/api/news.py` — provider-backed financial news.

## HTTP and WebSocket

The application uses HTTP requests and WebSocket connections. Check the running OpenAPI schema and source code for exact endpoint paths, request parameters, authentication requirements, and response structures.

Do not assume every endpoint is available without authentication. This document does not claim an exhaustive endpoint list.

## Market-analysis routes

| Method | Route | Authentication | Purpose |
|---|---|---|---|
| GET | `/api/indicators/{symbol}?duration=1d` | Not required | Historical RSI, MACD, SMA/EMA and Bollinger series aligned to candle timestamps |
| GET | `/api/screener` | Not required | Filter supported NSE catalog by query, industry, price and daily change |
| GET | `/api/compare?symbols=RELIANCE.NS,TCS.NS` | Not required | Compare up to ten supported symbols |
| GET | `/api/heatmap` | Not required | Company and equal-weighted sector daily returns |
| GET | `/api/news?symbol=TCS.NS` | Not required | Provider headlines for a supported company; omit `symbol` for market headlines |

These endpoints return provider provenance and timestamps where available. Unavailable quotes are omitted or explicitly marked unavailable; daily return means latest daily candle versus the previous daily candle, not an intraday bar-to-bar move. The heatmap is not market-cap weighted.

## Authenticated account routes

- `GET /api/trading/portfolio` — virtual cash, holdings and provider-priced valuation/P&L.
- `GET /api/trading/trades` — completed simulated orders.
- `POST /api/trading/orders` — simulated order; the backend selects a supported symbol and obtains its execution price from the existing market-data feed.
- `GET /api/alerts`, `POST /api/alerts`, `DELETE /api/alerts/{alert_id}`, `POST /api/alerts/{alert_id}/read` — create, inspect, cancel and acknowledge user-owned price alerts.

Price alerts are checked by the FastAPI process at a bounded interval. A MongoDB conditional update moves an alert from active to triggered once; stale provider candles are not used to trigger it. The worker requires the API process and MongoDB to be running.
