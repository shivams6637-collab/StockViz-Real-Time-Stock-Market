import asyncio
import logging
from datetime import datetime, timezone
from typing import Any

import requests
from fastapi import APIRouter, HTTPException, Query, Request

from .market_features import catalog_item


router = APIRouter(prefix="/api/news", tags=["Financial News"])


def _fetch_news(symbol: str) -> list[dict[str, Any]]:
    response = requests.get(
        "https://query1.finance.yahoo.com/v1/finance/search",
        params={"q": symbol},
        headers={"User-Agent": "Mozilla/5.0"},
        timeout=15,
    )
    response.raise_for_status()
    payload = response.json()
    if not isinstance(payload, dict) or not isinstance(payload.get("news"), list):
        raise ValueError("Yahoo Finance returned an unexpected news response")

    entries = payload["news"]
    news = []
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        content = entry.get("content")
        if not isinstance(content, dict):
            content = entry
        title = content.get("title")
        if not title:
            continue
        provider = content.get("provider")
        provider = provider if isinstance(provider, dict) else {}
        canonical = content.get("canonicalUrl")
        canonical = canonical if isinstance(canonical, dict) else {}
        click_through = content.get("clickThroughUrl")
        click_through = click_through if isinstance(click_through, dict) else {}
        published = content.get("pubDate")
        if not published:
            published = entry.get("providerPublishTime")
            if published:
                published = datetime.fromtimestamp(published, timezone.utc).isoformat()
        news.append(
            {
                "title": title,
                "source": provider.get("displayName") or entry.get("publisher"),
                "published_at": published,
                "url": canonical.get("url") or click_through.get("url") or entry.get("link"),
            }
        )
    return news


@router.get("")
async def get_news(request: Request, symbol: str | None = Query(default=None, max_length=30)):
    if symbol:
        catalog = request.app.state.stock_catalog
        item = catalog_item(symbol, catalog)
        if not item:
            raise HTTPException(status_code=404, detail="Symbol is not in the supported NSE stock catalog")
        query_symbol = item[0]
    else:
        query_symbol = "^NSEI"

    try:
        stories = await asyncio.to_thread(_fetch_news, query_symbol)
    except Exception as exc:
        logging.warning("Yahoo Finance news unavailable for %s: %s", query_symbol, exc)
        return {
            "available": False,
            "symbol": query_symbol if symbol else None,
            "source": "Yahoo Finance",
            "checked_at": datetime.now(timezone.utc).isoformat(),
            "items": [],
            "message": "News provider is temporarily unavailable.",
        }

    return {
        "available": bool(stories),
        "symbol": query_symbol if symbol else None,
        "source": "Yahoo Finance",
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "items": stories,
        "message": None if stories else "No news stories are currently available from the provider.",
    }
