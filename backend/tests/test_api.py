"""FastAPI TestClient integration tests covering all 7 REST API endpoints."""

from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.crawler.dhlottery import DhlotteryCrawler
from app.main import create_app


@pytest.fixture()
def api_client(tmp_path: Path) -> TestClient:
    def mock_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("selectPstLt645Info.do") and not dict(request.url.params):
            item = {
                "ltEpsd": 1253,
                "ltRflYmd": "20261205",
                "tm1WnNo": 4,
                "tm2WnNo": 11,
                "tm3WnNo": 23,
                "tm4WnNo": 34,
                "tm5WnNo": 39,
                "tm6WnNo": 44,
                "bnsWnNo": 17,
                "rnk1WnNope": 10,
                "rnk1WnAmt": 2_700_000_000,
                "rnk1SumWnAmt": 27_000_000_000,
                "rnk2WnNope": 80,
                "rnk2WnAmt": 55_000_000,
                "rnk3WnNope": 3000,
                "rnk3WnAmt": 1_500_000,
                "winType1": 7,
                "winType2": 2,
                "winType3": 1,
                "wholEpsdSumNtslAmt": 113_500_000_000,
            }
            return httpx.Response(
                200,
                headers={"content-type": "application/json; charset=utf-8"},
                content=json.dumps({"data": {"list": [item]}}).encode(),
            )
        return httpx.Response(
            200,
            headers={"content-type": "text/html"},
            text="<html>Waiting Room</html>",
        )

    transport = httpx.MockTransport(mock_handler)
    async_client = httpx.AsyncClient(transport=transport)
    crawler = DhlotteryCrawler(
        rate_limit_delay=0.0, max_retries=1, backoff_base=0.0, client=async_client
    )
    app = create_app(db_path=tmp_path / "integration.db", crawler=crawler)
    with TestClient(app) as client:
        yield client


def test_health_endpoint(api_client: TestClient) -> None:
    resp = api_client.get("/api/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["total_draws"] >= 150
    assert data["latest_draw"]["round_no"] == 1252
    assert data["theoretical_rank1_odds"] == "1 / 8,145,060"


def test_stats_overview_endpoint(api_client: TestClient) -> None:
    resp = api_client.get("/api/stats/overview")
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["balls"]) == 45
    assert data["chi_square"]["df"] == 44
    assert data["chi_square"]["p_value"] >= 0.05
    assert len(data["models"]) == 6
    assert len(data["filter_distributions"]["ac_distribution"]) == 11
    assert data["recent_52_summary"]["avg_weekly_sales_krw"] > 50_000_000_000


def test_recommend_preset_and_custom_weights(api_client: TestClient) -> None:
    resp = api_client.post(
        "/api/recommend",
        json={"preset": "ev_anti_popularity", "n_games": 5, "seed": 777},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["strategy_key"] == "ev_anti_popularity"
    assert len(data["games"]) == 5
    assert len(data["ball_weights"]) == 45
    assert data["summary"]["avg_ev_gross_per_1000"] > 500.0

    # Custom blended weights
    resp_custom = api_client.post(
        "/api/recommend",
        json={
            "weights": {
                "bayesian_dirichlet": 0.2,
                "ewma_hot": 0.1,
                "cold_reversion": 0.1,
                "cooccurrence_markov": 0.1,
                "ev_anti_popularity": 0.5,
            },
            "n_games": 5,
            "seed": 777,
        },
    )
    assert resp_custom.status_code == 200
    cdata = resp_custom.json()
    assert cdata["strategy_key"] == "custom"
    assert len(cdata["games"]) == 5


def test_compare_endpoint(api_client: TestClient) -> None:
    resp = api_client.post(
        "/api/compare",
        json={
            "strategy_a": {"preset": "ewma_hot"},
            "strategy_b": {"preset": "ev_anti_popularity"},
            "n_games": 5,
            "seed": 42,
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["ball_comparison"]) == 45
    assert data["strategy_a"]["strategy_key"] == "ewma_hot"
    assert data["strategy_b"]["strategy_key"] == "ev_anti_popularity"
    assert data["comparison_delta"]["ev_gross_diff_b_minus_a"] > 0


def test_analyze_combo_endpoint_and_validation(api_client: TestClient) -> None:
    # Crowded birthday combo (#1128)
    resp = api_client.post("/api/analyze-combo", json={"numbers": [1, 5, 8, 16, 28, 33]})
    assert resp.status_code == 200
    data = resp.json()
    assert data["numbers"] == [1, 5, 8, 16, 28, 33]
    assert data["structure"]["ac_value"] == 10
    assert data["structure"]["birthday_count"] == 5
    assert data["best_historical_match"]["max_match_count"] == 6
    assert data["best_historical_match"]["best_round_no"] == 1128
    assert data["ev"]["theoretical_rank1_odds_label"] == "1 / 8,145,060"

    # Invalid combo rejected with 422
    bad = api_client.post("/api/analyze-combo", json={"numbers": [1, 1, 2, 3, 4, 5]})
    assert bad.status_code == 422


def test_backtest_endpoint_and_caching(api_client: TestClient) -> None:
    resp1 = api_client.get("/api/backtest?start_round=100&games_per_round=5")
    assert resp1.status_code == 200
    d1 = resp1.json()
    assert d1["cached"] is False
    assert d1["leakage_check_passed"] is True
    assert d1["evaluated_rounds"] == 150
    assert len(d1["strategies"]) == 6

    # Second call hits cache immediately
    resp2 = api_client.get("/api/backtest?start_round=100&games_per_round=5")
    assert resp2.status_code == 200
    assert resp2.json()["cached"] is True


def test_sync_endpoint_updates_db_and_invalidates_cache(api_client: TestClient) -> None:
    resp = api_client.post("/api/sync", json={"mode": "latest"})
    assert resp.status_code == 200
    data = resp.json()
    assert data["latest_round"] == 1253
    assert data["upserted_count"] == 1

    health = api_client.get("/api/health").json()
    assert health["latest_draw"]["round_no"] == 1253


def test_simple_pick_endpoint(api_client: TestClient) -> None:
    resp = api_client.post(
        "/api/simple-pick",
        json={
            "exclude_past_overlap": True,
            "exclude_recent_repeat": True,
            "avoid_crowded_patterns": True,
            "balanced_structure": True,
            "seed": 1234,
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    nums = data["game"]["numbers"]
    assert len(nums) == 6
    assert data["game"]["ev"]["theoretical_rank1_odds_label"] == "1 / 8,145,060"
    assert data["game"]["best_historical_match"]["max_match_count"] < 5
    assert all(n not in data["excluded_numbers"] for n in nums)
    assert 100 <= sum(nums) <= 175
    assert data["plain_summary"]["ev_gross_per_1000"] > 540.0
