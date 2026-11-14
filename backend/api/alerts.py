import asyncio
import logging
from datetime import datetime, timezone

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from pymongo.errors import DuplicateKeyError

from database.mongo_db import db

from .auth import current_user
from .market_features import catalog_item


router = APIRouter(prefix="/api/alerts", tags=["Price Alerts"])
POLL_SECONDS = 60
MAX_QUOTE_AGE_SECONDS = 15 * 60


class AlertRequest(BaseModel):
    symbol: str = Field(min_length=1, max_length=30)
    direction: str = Field(pattern="^(ABOVE|BELOW)$")
    target_price: float = Field(gt=0, le=100000000)


def _alert_collection():
    return db["price_alerts"]


@router.get("")
def list_alerts(user: dict = Depends(current_user)):
    alerts = list(
        _alert_collection()
        .find({"account_id": user["id"]})
        .sort("created_at", -1)
        .limit(200)
    )
    for alert in alerts:
        alert["id"] = str(alert.pop("_id"))
    return alerts


@router.post("", status_code=201)
def create_alert(
    request: AlertRequest,
    http_request: Request,
    user: dict = Depends(current_user),
):
    catalog = http_request.app.state.stock_catalog
    item = catalog_item(request.symbol, catalog)
    if not item:
        raise HTTPException(status_code=404, detail="Symbol is not in the supported NSE stock catalog")
    alert = {
        "account_id": user["id"],
        "symbol": item[0],
        "direction": request.direction,
        "target_price": round(request.target_price, 2),
        "status": "ACTIVE",
        "created_at": datetime.now(timezone.utc),
        "triggered_at": None,
        "trigger_price": None,
        "read_at": None,
    }
    try:
        result = _alert_collection().insert_one(alert)
    except DuplicateKeyError:
        raise HTTPException(
            status_code=409,
            detail="An active alert already exists for this symbol, direction and target.",
        )
    alert["id"] = str(result.inserted_id)
    alert.pop("_id", None)
    return alert


@router.delete("/{alert_id}")
def cancel_alert(alert_id: str, user: dict = Depends(current_user)):
    if not ObjectId.is_valid(alert_id):
        raise HTTPException(status_code=404, detail="Alert not found")
    result = _alert_collection().update_one(
        {"_id": ObjectId(alert_id), "account_id": user["id"], "status": "ACTIVE"},
        {"$set": {"status": "CANCELLED", "cancelled_at": datetime.now(timezone.utc)}},
    )
    if result.modified_count != 1:
        raise HTTPException(status_code=404, detail="Active alert not found")
    return {"id": alert_id, "status": "CANCELLED"}


@router.post("/{alert_id}/read")
def mark_alert_read(alert_id: str, user: dict = Depends(current_user)):
    if not ObjectId.is_valid(alert_id):
        raise HTTPException(status_code=404, detail="Alert not found")
    result = _alert_collection().update_one(
        {"_id": ObjectId(alert_id), "account_id": user["id"]},
        {"$set": {"read_at": datetime.now(timezone.utc)}},
    )
    if result.matched_count != 1:
        raise HTTPException(status_code=404, detail="Alert not found")
    return {"id": alert_id, "read": True}


def evaluate_alert(alert: dict, price: float) -> bool:
    if alert.get("direction") == "ABOVE":
        return price >= alert["target_price"]
    if alert.get("direction") == "BELOW":
        return price <= alert["target_price"]
    return False


async def check_active_alerts(app):
    alerts = list(_alert_collection().find({"status": "ACTIVE"}))
    alerts_by_symbol: dict[str, list[dict]] = {}
    for alert in alerts:
        alerts_by_symbol.setdefault(alert["symbol"], []).append(alert)
    manager = app.state.stock_manager
    now = datetime.now(timezone.utc)
    for symbol, symbol_alerts in alerts_by_symbol.items():
        try:
            data = await manager.get_stock_data(symbol, "1d")
            price = float(data.get("price") or 0)
            latest = data.get("latestCandleTime")
            age = (now.timestamp() - float(latest) / 1000) if latest else float("inf")
            if price <= 0 or age < -60 or age > MAX_QUOTE_AGE_SECONDS:
                continue
            for alert in symbol_alerts:
                if not evaluate_alert(alert, price):
                    continue
                _alert_collection().update_one(
                    {"_id": alert["_id"], "status": "ACTIVE"},
                    {
                        "$set": {
                            "status": "TRIGGERED",
                            "trigger_price": price,
                            "triggered_at": now,
                            "source": data.get("dataSource", "Yahoo Finance"),
                            "quote_as_of": datetime.fromtimestamp(
                                float(latest) / 1000, timezone.utc
                            ),
                            "read_at": None,
                        }
                    },
                )
        except Exception:
            logging.exception("Price-alert check failed for %s", symbol)


async def alert_monitor(app, stop_event: asyncio.Event):
    while not stop_event.is_set():
        try:
            await check_active_alerts(app)
        except Exception:
            logging.exception("Price-alert monitor iteration failed")
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=POLL_SECONDS)
        except asyncio.TimeoutError:
            pass
