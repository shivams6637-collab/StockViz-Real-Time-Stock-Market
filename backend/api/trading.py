
import math
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from . import mongo_trading_db as mongo
from .auth import current_user
from .market_features import catalog_item, get_many_daily_metrics

router = APIRouter(prefix="/api/trading", tags=["Paper Trading"])

STARTING_BALANCE = 100000.0


class OrderRequest(BaseModel):
    symbol: str = Field(min_length=1, max_length=30)
    side: str = Field(min_length=1, max_length=10)
    quantity: int = Field(gt=0, le=100000)
    price: float | None = Field(default=None, gt=0, le=100000000)


class FundAmountRequest(BaseModel):
    amount: float = Field(gt=0, le=1000000)

def funds_collection():
    return mongo.db["funds"]


def ensure_funds(account_id: str):
    funds_collection().update_one(
        {"account_id": account_id},
        {
            "$setOnInsert": {
                "account_id": account_id,
                "balance": STARTING_BALANCE,
                "created_at": datetime.now(timezone.utc),
            }
        },
        upsert=True,
    )
    return funds_collection().find_one({"account_id": account_id})


def clean_doc(doc):
    if not doc:
        return None
    doc.pop("_id", None)
    return doc


def calculate_realized_profit_loss(trades: list[dict]) -> float:
    balances: dict[str, tuple[int, float]] = {}
    realized = 0.0
    for trade in trades:
        symbol = trade.get("symbol")
        quantity = int(trade.get("quantity") or 0)
        price = float(trade.get("price") or 0)
        if not symbol or quantity <= 0 or not math.isfinite(price) or price <= 0:
            continue
        old_quantity, average = balances.get(symbol, (0, 0.0))
        if trade.get("side") == "BUY":
            new_quantity = old_quantity + quantity
            average = round(((old_quantity * average) + (quantity * price)) / new_quantity, 2)
            balances[symbol] = (new_quantity, average)
        elif trade.get("side") == "SELL" and quantity <= old_quantity:
            realized += (price - average) * quantity
            balances[symbol] = (old_quantity - quantity, average)
    return round(realized, 2)


def realized_profit_loss(account_id: str) -> float:
    trades = list(
        mongo.db["orders"]
        .find({"account_id": account_id})
        .sort("created_at", 1)
    )
    return calculate_realized_profit_loss(trades)


@router.get("/funds")
def get_funds(user: dict = Depends(current_user)):
    account_id = user["id"]
    doc = ensure_funds(account_id)

    return {
        "account_type": "paper_trading",
        "currency": "INR",
        "starting_balance": STARTING_BALANCE,
        "balance": round(doc["balance"], 2),
    }


@router.get("/orders")
def get_orders(user: dict = Depends(current_user)):
    account_id = user["id"]

    orders = list(
        mongo.db["orders"]
        .find({"account_id": account_id})
        .sort("created_at", -1)
        .limit(200)
    )
    return [clean_doc(order) for order in orders]


@router.get("/holdings")
def get_holdings(user: dict = Depends(current_user)):
    account_id = user["id"]

    holdings = list(
        mongo.db["holdings"].find({"account_id": account_id})
    )
    return [clean_doc(item) for item in holdings]


@router.get("/positions")
def get_positions(user: dict = Depends(current_user)):
    account_id = user["id"]

    holdings = list(
        mongo.db["holdings"].find({"account_id": account_id})
    )
    return [
        {
            "symbol": item["symbol"],
            "quantity": item["quantity"],
            "average_price": item["average_price"],
            "position_type": "LONG",
        }
        for item in holdings
    ]


@router.get("/portfolio")
async def get_portfolio(user: dict = Depends(current_user)):
    account_id = user["id"]
    funds = ensure_funds(account_id)
    holdings = list(mongo.db["holdings"].find({"account_id": account_id}))
    metrics = await get_many_daily_metrics([item["symbol"] for item in holdings])
    positions = []
    market_value = 0.0
    cost_basis = 0.0
    unpriced = 0
    for holding, metric in zip(holdings, metrics):
        quantity = int(holding["quantity"])
        average_price = float(holding["average_price"])
        basis = quantity * average_price
        cost_basis += basis
        price = metric["price"] if metric["available"] else None
        value = quantity * price if price is not None else None
        if value is None:
            unpriced += 1
        else:
            market_value += value
        positions.append(
            {
                "symbol": holding["symbol"],
                "quantity": quantity,
                "average_price": average_price,
                "price": price,
                "market_value": value,
                "unrealized_pnl": value - basis if value is not None else None,
                "change_percent": metric["change_percent"],
                "source": metric["source"],
                "as_of": metric["as_of"],
                "available": metric["available"],
            }
        )
    cash = round(float(funds["balance"]), 2)
    market_value = round(market_value, 2)
    cost_basis = round(cost_basis, 2)
    return {
        "account_type": "paper_trading",
        "currency": "INR",
        "cash_balance": cash,
        "market_value": market_value,
        "total_value": round(cash + market_value, 2),
        "cost_basis": cost_basis,
        "unrealized_pnl": round(market_value - cost_basis, 2) if unpriced == 0 else None,
        "realized_pnl": realized_profit_loss(account_id),
        "valuation_complete": unpriced == 0,
        "unpriced_positions": unpriced,
        "positions": positions,
        "source": "Yahoo Finance",
    }


@router.get("/trades")
def get_trades(user: dict = Depends(current_user)):
    return get_orders(user)


@router.post("/orders")
async def place_order(
    order: OrderRequest,
    request: Request,
    user: dict = Depends(current_user),
):
    account_id = user["id"]

    if order.price is not None and not math.isfinite(order.price):
        raise HTTPException(status_code=400, detail="Invalid price")

    symbol = order.symbol.strip().upper()
    side = order.side.strip().upper()

    if not symbol:
        raise HTTPException(status_code=400, detail="Symbol is required")
    item = catalog_item(symbol, request.app.state.stock_catalog)
    if not item:
        raise HTTPException(status_code=404, detail="Symbol is not in the supported NSE stock catalog")
    symbol = item[0]

    if side not in ("BUY", "SELL"):
        raise HTTPException(
            status_code=400,
            detail="side must be BUY or SELL",
        )

    quote = await request.app.state.stock_manager.get_stock_data(symbol, "1d")
    price = quote.get("price")
    if (
        not quote.get("historical")
        or not isinstance(price, (int, float))
        or not math.isfinite(price)
        or price <= 0
    ):
        raise HTTPException(
            status_code=503,
            detail="A valid Yahoo Finance price is unavailable; the paper order was not placed.",
        )
    price = float(price)
    total = round(price * order.quantity, 2)
    holdings_col = mongo.db["holdings"]
    funds_col = funds_collection()

    funds = ensure_funds(account_id)
    holding = holdings_col.find_one(
        {"account_id": account_id, "symbol": symbol}
    )

    realized_pnl = 0.0
    if side == "BUY":
        if funds["balance"] < total:
            raise HTTPException(
                status_code=400,
                detail="Insufficient virtual funds",
            )

        old_qty = holding["quantity"] if holding else 0
        old_avg = holding["average_price"] if holding else 0
        new_qty = old_qty + order.quantity
        new_avg = ((old_qty * old_avg) + total) / new_qty

        # Only debit funds if this user's balance is sufficient.
        debit = funds_col.update_one(
            {"account_id": account_id, "balance": {"$gte": total}},
            {"$inc": {"balance": -total}},
        )
        if debit.modified_count != 1:
            raise HTTPException(
                status_code=400,
                detail="Insufficient virtual funds",
            )

        holdings_col.update_one(
            {"account_id": account_id, "symbol": symbol},
            {
                "$set": {
                    "account_id": account_id,
                    "symbol": symbol,
                    "quantity": new_qty,
                    "average_price": round(new_avg, 2),
                    "updated_at": datetime.now(timezone.utc),
                }
            },
            upsert=True,
        )

    else:
        if not holding or holding["quantity"] < order.quantity:
            raise HTTPException(
                status_code=400,
                detail="Not enough shares to sell",
            )

        realized_pnl = round(
            (price - float(holding["average_price"])) * order.quantity,
            2,
        )
        remaining = holding["quantity"] - order.quantity

        if remaining == 0:
            holdings_col.delete_one(
                {
                    "account_id": account_id,
                    "symbol": symbol,
                    "quantity": holding["quantity"],
                }
            )
        else:
            updated = holdings_col.update_one(
                {
                    "account_id": account_id,
                    "symbol": symbol,
                    "quantity": holding["quantity"],
                },
                {
                    "$set": {
                        "quantity": remaining,
                        "updated_at": datetime.now(timezone.utc),
                    }
                },
            )
            if updated.modified_count != 1:
                raise HTTPException(
                    status_code=409,
                    detail="Holding changed. Please retry the order.",
                )

        funds_col.update_one(
            {"account_id": account_id},
            {"$inc": {"balance": total}},
        )

    record = {
        "account_id": account_id,
        "symbol": symbol,
        "side": side,
        "quantity": order.quantity,
        "price": price,
        "total": total,
        "status": "COMPLETED",
        "created_at": datetime.now(timezone.utc).isoformat(),
        "mode": "DEMO",
        "source": quote.get("dataSource", "Yahoo Finance"),
        "price_as_of": quote.get("latestCandleTime"),
        "realized_pnl": realized_pnl,
    }

    result = mongo.db["orders"].insert_one(record)
    record["id"] = str(result.inserted_id)
    record.pop("_id", None)

    return record

@router.post("/funds/add")
def add_demo_funds(
    request: FundAmountRequest,
    user: dict = Depends(current_user),
):
    if not math.isfinite(request.amount):
        raise HTTPException(status_code=400, detail="Invalid amount")

    amount = round(request.amount, 2)
    if amount <= 0:
        raise HTTPException(status_code=400, detail="Amount must be positive")

    account_id = user["id"]
    funds = ensure_funds(account_id)

    funds_collection().update_one(
        {"account_id": account_id},
        {"$inc": {"balance": amount}},
    )

    updated_funds = funds_collection().find_one({"account_id": account_id})
    balance_after = round(updated_funds["balance"], 2)

    transaction = {
        "account_id": account_id,
        "type": "ADD_FUNDS",
        "amount": amount,
        "balance_after": balance_after,
        "mode": "DEMO",
        "status": "COMPLETED",
        "created_at": datetime.now(timezone.utc).isoformat(),
    }

    result = mongo.db["fund_transactions"].insert_one(transaction)

    return {
        "message": "Demo funds added successfully",
        "amount": amount,
        "balance": balance_after,
        "transaction_id": str(result.inserted_id),
        "mode": "DEMO",
    }


@router.post("/funds/withdraw")
def withdraw_demo_funds(
    request: FundAmountRequest,
    user: dict = Depends(current_user),
):
    if not math.isfinite(request.amount):
        raise HTTPException(status_code=400, detail="Invalid amount")

    amount = round(request.amount, 2)
    if amount <= 0:
        raise HTTPException(status_code=400, detail="Amount must be positive")

    account_id = user["id"]
    ensure_funds(account_id)

    result = funds_collection().update_one(
        {
            "account_id": account_id,
            "balance": {"$gte": amount},
        },
        {"$inc": {"balance": -amount}},
    )

    if result.modified_count != 1:
        raise HTTPException(
            status_code=400,
            detail="Insufficient virtual funds",
        )

    updated_funds = funds_collection().find_one({"account_id": account_id})
    balance_after = round(updated_funds["balance"], 2)

    transaction = {
        "account_id": account_id,
        "type": "WITHDRAW",
        "amount": amount,
        "balance_after": balance_after,
        "mode": "DEMO",
        "status": "COMPLETED",
        "created_at": datetime.now(timezone.utc).isoformat(),
    }

    transaction_result = mongo.db["fund_transactions"].insert_one(transaction)

    return {
        "message": "Demo withdrawal successful",
        "amount": amount,
        "balance": balance_after,
        "transaction_id": str(transaction_result.inserted_id),
        "mode": "DEMO",
    }


@router.get("/funds/transactions")
def get_fund_transactions(user: dict = Depends(current_user)):
    account_id = user["id"]

    transactions = list(
        mongo.db["fund_transactions"]
        .find({"account_id": account_id})
        .sort("_id", -1)
        .limit(100)
    )

    for transaction in transactions:
        transaction["id"] = str(transaction.pop("_id"))

    return transactions
