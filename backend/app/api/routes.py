"""FastAPI REST API routes (7 endpoints) for Lotto 6/45 Science & EV Optimizer."""

from __future__ import annotations

from typing import Any, Literal

import httpx
import numpy as np
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field, field_validator

from app.analytics.backtest import run_walk_forward_backtest
from app.analytics.popularity import PopularityModel
from app.analytics.recommender import (
    ALL_MODEL_KEYS,
    FACTOR_KEYS,
    MODEL_CATALOG,
    compare_strategies,
    generate_recommendations,
    generate_simple_recipe_pick,
)
from app.analytics.stats import (
    TOTAL_COMBINATIONS,
    analyze_combination_structure,
    chi_square_uniformity_test,
    compute_ball_statistics,
    compute_filter_distributions,
    find_best_historical_match,
    validate_combination,
)
from app.analytics.tax_ev import (
    DEFAULT_AUTO_SHARE,
    DEFAULT_WEEKLY_SALES_KRW,
    calc_after_tax,
    calc_combination_ev,
)
from app.crawler.dhlottery import BlockedHtmlResponseError, DhlotteryAPIError, DhlotteryCrawler
from app.db import LottoDatabase

router = APIRouter(prefix="/api", tags=["lotto"])


class WeightsInput(BaseModel):
    bayesian_dirichlet: float = Field(0.0, ge=0.0, le=10.0)
    ewma_hot: float = Field(0.0, ge=0.0, le=10.0)
    cold_reversion: float = Field(0.0, ge=0.0, le=10.0)
    cooccurrence_markov: float = Field(0.0, ge=0.0, le=10.0)
    ev_anti_popularity: float = Field(0.0, ge=0.0, le=10.0)

    def to_dict(self) -> dict[str, float]:
        return {k: float(getattr(self, k)) for k in FACTOR_KEYS}


class SyncRequest(BaseModel):
    mode: Literal["latest", "full"] = "latest"


class RecommendRequest(BaseModel):
    preset: str | None = Field(default="ev_anti_popularity")
    weights: WeightsInput | None = None
    n_games: int = Field(default=5, ge=1, le=20)
    apply_structural_filter: bool = False
    seed: int | None = None


class StrategyConfig(BaseModel):
    preset: str | None = Field(default=None)
    weights: WeightsInput | None = None
    apply_structural_filter: bool = False

    def to_dict(self) -> dict[str, Any]:
        return {
            "preset": self.preset,
            "weights": self.weights.to_dict() if self.weights is not None else None,
            "apply_structural_filter": self.apply_structural_filter,
        }


class CompareRequest(BaseModel):
    strategy_a: StrategyConfig = Field(default_factory=lambda: StrategyConfig(preset="ewma_hot"))
    strategy_b: StrategyConfig = Field(
        default_factory=lambda: StrategyConfig(preset="ev_anti_popularity")
    )
    n_games: int = Field(default=5, ge=1, le=20)
    seed: int | None = None


class SimplePickRequest(BaseModel):
    exclude_past_overlap: bool = True
    exclude_recent_repeat: bool = True
    avoid_crowded_patterns: bool = True
    balanced_structure: bool = True
    seed: int | None = None


class AnalyzeComboRequest(BaseModel):
    numbers: list[int] = Field(..., min_length=6, max_length=6)
    weekly_sales_krw: int | None = Field(default=None, ge=1_000_000_000)
    auto_share: float | None = Field(default=None, ge=0.0, le=1.0)

    @field_validator("numbers")
    @classmethod
    def check_numbers(cls, value: list[int]) -> list[int]:
        return validate_combination(value)


def _get_db(request: Request) -> LottoDatabase:
    return request.app.state.db


def _get_crawler(request: Request) -> DhlotteryCrawler:
    return request.app.state.crawler


def _get_cached_popularity_model(request: Request, draws: list[dict[str, Any]]) -> PopularityModel:
    latest_round = int(draws[-1]["round_no"]) if draws else 0
    cache_key = (latest_round, len(draws))
    cache: dict[tuple[int, int], PopularityModel] = request.app.state.popularity_cache
    if cache_key not in cache:
        cache.clear()
        cache[cache_key] = PopularityModel().fit(draws)
    return cache[cache_key]


@router.get("/health")
def get_health(request: Request) -> dict[str, Any]:
    db = _get_db(request)
    latest = db.get_latest_draw()
    return {
        "status": "ok",
        "total_draws": db.count_draws(),
        "data_sources": db.count_by_source(),
        "latest_draw": latest,
        "theoretical_rank1_odds": "1 / 8,145,060",
        "total_combinations": TOTAL_COMBINATIONS,
    }


@router.post("/sync")
async def trigger_sync(payload: SyncRequest, request: Request) -> dict[str, Any]:
    db = _get_db(request)
    crawler = _get_crawler(request)
    try:
        result = await crawler.sync_draws(db, mode=payload.mode)
    except BlockedHtmlResponseError as exc:
        raise HTTPException(
            status_code=503,
            detail={
                "error": "dhlottery_waiting_room_blocked",
                "message": "동행복권 접속 대기열/HTML 차단 응답이 감지되었습니다. 잠시 후 다시 시도해 주세요.",
                "detail": str(exc),
            },
        ) from exc
    except (DhlotteryAPIError, httpx.HTTPError) as exc:
        raise HTTPException(
            status_code=502,
            detail={
                "error": "dhlottery_sync_failed",
                "message": "동행복권 API 연결에 실패했습니다. 오프라인 시드 데이터로 대시보드를 계속 이용할 수 있습니다.",
                "detail": str(exc),
            },
        ) from exc

    # Clear cached models & backtest results after DB update
    request.app.state.popularity_cache.clear()
    request.app.state.backtest_cache.clear()
    return result


@router.get("/stats/overview")
def get_stats_overview(request: Request) -> dict[str, Any]:
    db = _get_db(request)
    draws = db.get_all_draws()
    latest = draws[-1] if draws else None
    pop_model = _get_cached_popularity_model(request, draws)

    chi2 = chi_square_uniformity_test(draws)
    balls = compute_ball_statistics(draws)
    ev_scores = pop_model.ball_ev_scores()
    for b in balls:
        b["ev_score"] = round(float(ev_scores[b["number"] - 1]), 4)

    distributions = compute_filter_distributions(draws)

    recent_52 = draws[-52:] if draws else []
    sales_52 = [int(d["total_sales"]) for d in recent_52 if int(d.get("total_sales", 0)) > 0]
    r1_prizes_52 = [int(d["rank1_prize"]) for d in recent_52 if int(d.get("rank1_prize", 0)) > 0]
    r1_winners_52 = [int(d["rank1_winners"]) for d in recent_52 if int(d.get("rank1_winners", 0)) > 0]

    total_auto = sum(int(d.get("auto_winners", 0)) for d in draws)
    total_manual = sum(int(d.get("manual_winners", 0)) for d in draws)
    total_semi = sum(int(d.get("semi_auto_winners", 0)) for d in draws)
    total_typed = total_auto + total_manual + total_semi

    avg_sales = int(round(float(np.mean(sales_52)))) if sales_52 else DEFAULT_WEEKLY_SALES_KRW
    avg_r1_prize = int(round(float(np.mean(r1_prizes_52)))) if r1_prizes_52 else 2_100_000_000
    median_r1_prize = int(round(float(np.median(r1_prizes_52)))) if r1_prizes_52 else 2_100_000_000

    # Landmark comparison rounds if present
    notable_rounds = []
    for rno in (1019, 1128, 1208):
        d = db.get_draw(rno)
        if d is not None:
            notable_rounds.append(
                {
                    "round_no": d["round_no"],
                    "draw_date": d["draw_date"],
                    "numbers": d["numbers"],
                    "rank1_winners": d["rank1_winners"],
                    "auto_winners": d["auto_winners"],
                    "manual_winners": d["manual_winners"],
                    "rank1_prize": d["rank1_prize"],
                    "rank1_net_prize": calc_after_tax(d["rank1_prize"])["net_krw"],
                }
            )

    return {
        "total_draws": len(draws),
        "first_round": int(draws[0]["round_no"]) if draws else None,
        "latest_draw": latest,
        "data_sources": db.count_by_source(),
        "chi_square": chi2,
        "balls": balls,
        "recent_52_summary": {
            "rounds_count": len(recent_52),
            "avg_weekly_sales_krw": avg_sales,
            "avg_rank1_prize_krw": avg_r1_prize,
            "avg_rank1_net_krw": calc_after_tax(avg_r1_prize)["net_krw"],
            "median_rank1_prize_krw": median_r1_prize,
            "avg_rank1_winners": round(float(np.mean(r1_winners_52)), 2) if r1_winners_52 else 0.0,
        },
        "win_type_ratio": {
            "auto_winners": total_auto,
            "manual_winners": total_manual,
            "semi_auto_winners": total_semi,
            "auto_pct": round(100.0 * total_auto / total_typed, 2) if total_typed > 0 else 68.0,
            "manual_pct": round(100.0 * total_manual / total_typed, 2) if total_typed > 0 else 27.0,
            "semi_auto_pct": round(100.0 * total_semi / total_typed, 2) if total_typed > 0 else 5.0,
        },
        "popularity_model": pop_model.model_summary(),
        "filter_distributions": distributions,
        "notable_rounds": notable_rounds,
        "models": [MODEL_CATALOG[k] for k in ALL_MODEL_KEYS],
    }


@router.post("/recommend")
def post_recommend(payload: RecommendRequest, request: Request) -> dict[str, Any]:
    db = _get_db(request)
    draws = db.get_all_draws()
    pop_model = _get_cached_popularity_model(request, draws)

    return generate_recommendations(
        draws,
        preset=payload.preset,
        custom_weights=payload.weights.to_dict() if payload.weights is not None else None,
        n_games=payload.n_games,
        apply_structural_filter=payload.apply_structural_filter,
        seed=payload.seed,
        popularity_model=pop_model,
    )


@router.post("/compare")
def post_compare(payload: CompareRequest, request: Request) -> dict[str, Any]:
    db = _get_db(request)
    draws = db.get_all_draws()
    return compare_strategies(
        draws,
        strategy_a=payload.strategy_a.to_dict(),
        strategy_b=payload.strategy_b.to_dict(),
        n_games=payload.n_games,
        seed=payload.seed,
    )


@router.post("/simple-pick")
def post_simple_pick(payload: SimplePickRequest, request: Request) -> dict[str, Any]:
    db = _get_db(request)
    draws = db.get_all_draws()
    pop_model = _get_cached_popularity_model(request, draws)
    return generate_simple_recipe_pick(
        draws,
        exclude_past_overlap=payload.exclude_past_overlap,
        exclude_recent_repeat=payload.exclude_recent_repeat,
        avoid_crowded_patterns=payload.avoid_crowded_patterns,
        balanced_structure=payload.balanced_structure,
        seed=payload.seed,
        popularity_model=pop_model,
    )


@router.post("/analyze-combo")
def post_analyze_combo(payload: AnalyzeComboRequest, request: Request) -> dict[str, Any]:
    db = _get_db(request)
    draws = db.get_all_draws()
    pop_model = _get_cached_popularity_model(request, draws)

    prev_numbers = draws[-1]["numbers"] if draws else None
    structure = analyze_combination_structure(payload.numbers, prev_numbers=prev_numbers)
    popularity = pop_model.score_combination(payload.numbers)

    sales = payload.weekly_sales_krw or pop_model.empirical_weekly_sales or DEFAULT_WEEKLY_SALES_KRW
    auto_share = payload.auto_share if payload.auto_share is not None else (pop_model.empirical_auto_share or DEFAULT_AUTO_SHARE)

    ev = calc_combination_ev(
        manual_mult=popularity["manual_mult"],
        weekly_sales_krw=sales,
        auto_share=auto_share,
    )
    best_match = find_best_historical_match(payload.numbers, draws)

    return {
        "numbers": structure["numbers"],
        "theoretical_rank1_odds": "1 / 8,145,060",
        "structure": structure,
        "popularity": popularity,
        "ev": ev,
        "best_historical_match": best_match,
    }


@router.get("/backtest")
def get_backtest(
    request: Request,
    start_round: int = Query(default=100, ge=10, le=1200),
    games_per_round: int = Query(default=5, ge=1, le=20),
) -> dict[str, Any]:
    db = _get_db(request)
    draws = db.get_all_draws()
    latest_round = int(draws[-1]["round_no"]) if draws else 0
    cache_key = (latest_round, len(draws), start_round, games_per_round)

    cache: dict[tuple[int, int, int, int], dict[str, Any]] = request.app.state.backtest_cache
    if cache_key in cache:
        result = dict(cache[cache_key])
        result["cached"] = True
        return result

    computed = run_walk_forward_backtest(
        draws,
        start_round=start_round,
        games_per_round=games_per_round,
    )
    cache[cache_key] = computed
    result = dict(computed)
    result["cached"] = False
    return result
