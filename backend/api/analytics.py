import logging
import math
from typing import Any

import pandas as pd
from fastapi import APIRouter, HTTPException, Query, Request

from indicators.technical_analysis import TechnicalAnalysis

from .market_features import catalog_item, get_many_daily_metrics


router = APIRouter(prefix="/api", tags=["Market Analysis"])
INDICATOR_FIELDS = (
    "SMA_20",
    "EMA_20",
    "SMA_50",
    "RSI",
    "MACD",
    "MACD_Signal",
    "MACD_Hist",
    "BB_Upper",
    "BB_Middle",
    "BB_Lower",
)


def _catalog(request: Request) -> list[tuple[str, str, str]]:
    return request.app.state.stock_catalog


def _resolve_symbol(symbol: str, request: Request) -> tuple[str, str, str]:
    item = catalog_item(symbol, _catalog(request))
    if not item:
        raise HTTPException(status_code=404, detail="Symbol is not in the supported NSE stock catalog")
    return item


@router.get("/indicators/{symbol}")
async def get_indicators(
    symbol: str,
    request: Request,
    duration: str = Query(default="1d", pattern="^(1m|5m|15m|30m|1h|4h|1d|1w|1mo|1y)$"),
):
    item = _resolve_symbol(symbol, request)
    data = await request.app.state.stock_manager.get_stock_data(item[0], duration)
    history = data.get("historical") or []
    if not history:
        raise HTTPException(status_code=503, detail="Historical market data is unavailable for this symbol")

    frame = pd.DataFrame(
        {
            "Open": [point.get("open") for point in history],
            "High": [point.get("high") for point in history],
            "Low": [point.get("low") for point in history],
            "Close": [point.get("close") for point in history],
            "Volume": [point.get("volume", 0) for point in history],
        }
    )
    calculated = TechnicalAnalysis.calculate_indicators(frame)
    if calculated is None:
        logging.error("Indicator calculation failed for %s", item[0])
        raise HTTPException(status_code=500, detail="Unable to calculate technical indicators")

    points = []
    for index, candle in enumerate(history):
        point: dict[str, Any] = {"time": candle.get("time")}
        for field in INDICATOR_FIELDS:
            values = calculated.get(field)
            value = values[index] if values is not None and index < len(values) else None
            try:
                number = float(value)
                point[field] = number if math.isfinite(number) else None
            except (TypeError, ValueError):
                point[field] = None
        points.append(point)

    return {
        "symbol": item[0],
        "duration": duration,
        "source": data.get("dataSource", "Yahoo Finance"),
        "as_of": data.get("latestCandleTime"),
        "periods": {"rsi": 14, "sma": [20, 50], "ema": 20, "bollinger": 20, "macd": [12, 26, 9]},
        "points": points,
    }


@router.get("/screener")
async def screen_stocks(
    request: Request,
    query: str = "",
    industry: str = "",
    min_price: float | None = Query(default=None, ge=0),
    max_price: float | None = Query(default=None, ge=0),
    min_change: float | None = None,
    max_change: float | None = None,
):
    catalog = _catalog(request)
    normalized_query = query.strip().casefold()
    normalized_industry = industry.strip().casefold()
    matches = [
        item for item in catalog
        if (not normalized_query or normalized_query in item[0].casefold() or normalized_query in item[1].casefold())
        and (not normalized_industry or normalized_industry == "all" or normalized_industry in item[2].casefold())
    ]
    metrics = await get_many_daily_metrics([item[0] for item in matches])
    results = []
    for item, metric in zip(matches, metrics):
        price = metric["price"]
        change = metric["change_percent"]
        if not metric["available"]:
            continue
        if min_price is not None and price < min_price:
            continue
        if max_price is not None and price > max_price:
            continue
        if min_change is not None and (change is None or change < min_change):
            continue
        if max_change is not None and (change is None or change > max_change):
            continue
        results.append(
            {
                **metric,
                "name": item[1],
                "industry": item[2],
            }
        )
    return {
        "universe": "Supported NSE symbols from the StockViz catalog",
        "source": "Yahoo Finance",
        "results": results,
        "count": len(results),
        "as_of": max((row["as_of"] for row in results if row["as_of"]), default=None),
    }


@router.get("/compare")
async def compare_stocks(
    request: Request,
    symbols: str = Query(min_length=1, max_length=1000),
):
    requested = list(dict.fromkeys(symbol.strip().upper() for symbol in symbols.split(",") if symbol.strip()))
    if not requested or len(requested) > 10:
        raise HTTPException(status_code=400, detail="Compare between 1 and 10 supported symbols")
    catalog = _catalog(request)
    items = []
    for symbol in requested:
        item = catalog_item(symbol, catalog)
        if not item:
            raise HTTPException(status_code=404, detail=f"Unsupported NSE symbol: {symbol}")
        items.append(item)
    metrics = await get_many_daily_metrics([item[0] for item in items])
    return {
        "source": "Yahoo Finance",
        "results": [{**metric, "name": item[1], "industry": item[2]} for item, metric in zip(items, metrics)],
        "as_of": max((row["as_of"] for row in metrics if row["as_of"]), default=None),
    }


@router.get("/heatmap")
async def market_heatmap(request: Request, limit: int = Query(default=100, ge=1, le=100)):
    catalog = _catalog(request)[:limit]
    metrics = await get_many_daily_metrics([item[0] for item in catalog])
    tiles = []
    sector_totals: dict[str, list[float]] = {}
    for item, metric in zip(catalog, metrics):
        tile = {**metric, "name": item[1], "industry": item[2]}
        tiles.append(tile)
        if metric["available"] and metric["change_percent"] is not None:
            sector_totals.setdefault(item[2], []).append(metric["change_percent"])

    sectors = [
        {
            "industry": {"Technology": "IT", "Automobile": "Auto"}.get(industry, industry),
            "change_percent": sum(changes) / len(changes),
            "constituents": len(changes),
            "method": "Equal-weighted average of available constituent daily returns",
        }
        for industry, changes in sorted(sector_totals.items())
    ]
    return {
        "source": "Yahoo Finance",
        "method": "Equal-weighted; not market-cap weighted",
        "tiles": tiles,
        "sectors": sectors,
        "available": sum(tile["available"] for tile in tiles),
        "as_of": max((tile["as_of"] for tile in tiles if tile["as_of"]), default=None),
    }
