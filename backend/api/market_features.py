import asyncio
import logging
import math
import threading
import time
from typing import Any

import requests


_metrics_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_metrics_cache_lock = threading.Lock()
_METRICS_CACHE_SECONDS = 60


def catalog_item(symbol: str, catalog: list[tuple[str, str, str]]) -> tuple[str, str, str] | None:
    normalized = symbol.strip().upper()
    if normalized.endswith(".BSE"):
        normalized = normalized[:-4] + ".NS"
    return next((item for item in catalog if item[0] == normalized), None)


def _fetch_daily_history(symbol: str) -> list[dict[str, Any]]:
    yahoo_symbol = symbol if symbol.endswith(".NS") else symbol.rsplit(".", 1)[0] + ".NS"
    response = requests.get(
        f"https://query1.finance.yahoo.com/v8/finance/chart/{yahoo_symbol}",
        params={"range": "5d", "interval": "1d"},
        headers={"User-Agent": "Mozilla/5.0"},
        timeout=15,
    )
    response.raise_for_status()
    payload = response.json()
    result = (payload.get("chart", {}).get("result") or [None])[0]
    if not result:
        return []

    regular_market_time = result.get("meta", {}).get("regularMarketTime")
    regular_market_time_ms = int(regular_market_time) * 1000 if regular_market_time else None
    timestamps = result.get("timestamp") or []
    quotes = result.get("indicators", {}).get("quote") or []
    closes = quotes[0].get("close") if quotes else []
    daily = []
    for timestamp, close in zip(timestamps, closes or []):
        if close is None:
            continue
        try:
            value = float(close)
        except (TypeError, ValueError):
            continue
        if math.isfinite(value) and value > 0:
            daily.append({"time": int(timestamp) * 1000, "close": value})
    if daily and regular_market_time_ms:
        daily[-1]["as_of"] = regular_market_time_ms
    return daily


async def get_daily_metrics(symbol: str) -> dict[str, Any]:
    now = time.monotonic()
    with _metrics_cache_lock:
        cached = _metrics_cache.get(symbol)
        if cached and now - cached[0] < _METRICS_CACHE_SECONDS:
            return dict(cached[1])

    try:
        history = await asyncio.to_thread(_fetch_daily_history, symbol)
    except requests.RequestException as exc:
        logging.warning("Daily quote unavailable for %s: %s", symbol, exc)
        return {
            "symbol": symbol,
            "available": False,
            "price": None,
            "change_percent": None,
            "as_of": None,
            "source": "Yahoo Finance",
        }
    except (KeyError, TypeError, ValueError) as exc:
        logging.warning("Invalid daily quote data for %s: %s", symbol, exc)
        return {
            "symbol": symbol,
            "available": False,
            "price": None,
            "change_percent": None,
            "as_of": None,
            "source": "Yahoo Finance",
        }

    if not history:
        result = {
            "symbol": symbol,
            "available": False,
            "price": None,
            "change_percent": None,
            "as_of": None,
            "source": "Yahoo Finance",
        }
    else:
        latest = history[-1]
        previous = history[-2] if len(history) > 1 else None
        change = (
            (latest["close"] - previous["close"]) / previous["close"] * 100
            if previous and previous["close"] > 0
            else None
        )
        result = {
            "symbol": symbol,
            "available": True,
            "price": latest["close"],
            "change_percent": change,
            "as_of": latest.get("as_of", latest["time"]),
            "source": "Yahoo Finance",
        }

    with _metrics_cache_lock:
        _metrics_cache[symbol] = (time.monotonic(), result)
    return dict(result)


async def get_many_daily_metrics(
    symbols: list[str], concurrency: int = 8
) -> list[dict[str, Any]]:
    semaphore = asyncio.Semaphore(concurrency)

    async def load(symbol: str) -> dict[str, Any]:
        async with semaphore:
            return await get_daily_metrics(symbol)

    return await asyncio.gather(*(load(symbol) for symbol in symbols))
