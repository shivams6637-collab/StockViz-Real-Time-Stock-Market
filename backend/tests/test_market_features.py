import asyncio
import os
import unittest
from unittest.mock import Mock, patch

os.environ.setdefault("JWT_SECRET", "test-only-stockviz-secret")

from api.alerts import evaluate_alert
from api.market_features import _metrics_cache, _metrics_cache_lock, catalog_item, get_daily_metrics
from api.news import _fetch_news
from api.trading import calculate_realized_profit_loss
from indicators.technical_analysis import TechnicalAnalysis
import numpy as np
import pandas as pd


class MarketFeatureTests(unittest.TestCase):
    def test_news_feed_accepts_valid_empty_provider_response(self):
        response = Mock()
        response.json.return_value = {"news": []}
        with patch("api.news.requests.get", return_value=response):
            self.assertEqual(_fetch_news("^NSEI"), [])
        response.raise_for_status.assert_called_once_with()

    def test_news_feed_rejects_malformed_provider_response(self):
        response = Mock()
        response.json.return_value = {"quotes": []}
        with patch("api.news.requests.get", return_value=response):
            with self.assertRaisesRegex(ValueError, "unexpected news response"):
                _fetch_news("^NSEI")

    def test_daily_return_uses_previous_daily_close(self):
        symbol = "UNITTEST.NS"
        with _metrics_cache_lock:
            _metrics_cache.pop(symbol, None)
        history = [
            {"time": 1_800_000_000_000, "close": 100.0},
            {"time": 1_800_086_400_000, "close": 105.0},
        ]
        with patch("api.market_features._fetch_daily_history", return_value=history):
            quote = asyncio.run(get_daily_metrics(symbol))
        self.assertTrue(quote["available"])
        self.assertEqual(quote["price"], 105.0)
        self.assertAlmostEqual(quote["change_percent"], 5.0)
        self.assertEqual(quote["as_of"], history[-1]["time"])

    def test_catalog_accepts_supported_nse_symbol_and_legacy_bse_alias(self):
        catalog = [("RELIANCE.NS", "Reliance Industries", "Energy")]
        self.assertEqual(catalog_item("RELIANCE.NS", catalog), catalog[0])
        self.assertEqual(catalog_item("RELIANCE.BSE", catalog), catalog[0])
        self.assertIsNone(catalog_item("UNKNOWN.NS", catalog))

    def test_alert_thresholds_trigger_only_on_configured_side(self):
        self.assertTrue(evaluate_alert({"direction": "ABOVE", "target_price": 100}, 100))
        self.assertFalse(evaluate_alert({"direction": "ABOVE", "target_price": 100}, 99))
        self.assertTrue(evaluate_alert({"direction": "BELOW", "target_price": 100}, 100))
        self.assertFalse(evaluate_alert({"direction": "OTHER", "target_price": 100}, 100))

    def test_realized_profit_loss_uses_weighted_average_cost(self):
        trades = [
            {"symbol": "TST.NS", "side": "BUY", "quantity": 10, "price": 100},
            {"symbol": "TST.NS", "side": "BUY", "quantity": 10, "price": 120},
            {"symbol": "TST.NS", "side": "SELL", "quantity": 5, "price": 130},
        ]
        self.assertEqual(calculate_realized_profit_loss(trades), 100.0)

    def test_existing_talib_calculator_returns_required_series(self):
        close = np.linspace(100.0, 150.0, 80)
        frame = pd.DataFrame(
            {
                "Open": close - 0.5,
                "High": close + 1,
                "Low": close - 1,
                "Close": close,
                "Volume": np.full(80, 1000, dtype=np.int64),
            }
        )
        values = TechnicalAnalysis.calculate_indicators(frame)
        self.assertIsNotNone(values)
        for field in ("RSI", "MACD", "SMA_20", "EMA_20", "BB_Upper", "BB_Lower"):
            self.assertEqual(len(values[field]), len(frame))
            self.assertTrue(np.isfinite(values[field][-1]))


if __name__ == "__main__":
    unittest.main()
