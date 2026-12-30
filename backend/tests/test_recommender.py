"""Unit tests for PopularityModel, 6-model Recommender, Strategy Comparison, and Walk-Forward Backtest."""

from __future__ import annotations

import json

import pytest

from app.analytics.backtest import run_walk_forward_backtest
from app.analytics.popularity import PopularityModel
from app.analytics.recommender import (
    ALL_MODEL_KEYS,
    compare_strategies,
    compute_factor_vectors,
    compute_recent_repeat_numbers,
    generate_recommendations,
    generate_simple_recipe_pick,
)
from app.db import DEFAULT_SEED_PATH


@pytest.fixture(scope="module")
def seed_draws() -> list[dict]:
    raw = json.loads(DEFAULT_SEED_PATH.read_text(encoding="utf-8"))
    draws = raw["draws"]
    for d in draws:
        d["numbers"] = [d["n1"], d["n2"], d["n3"], d["n4"], d["n5"], d["n6"]]
    return draws


def test_popularity_model_distinguishes_crowded_vs_unpopular(seed_draws: list[dict]) -> None:
    model = PopularityModel().fit(seed_draws)
    assert model.is_fitted is True

    # Crowded birthday + arithmetic progression + single row on 7x7 slip
    crowded = model.score_combination([1, 2, 3, 4, 5, 6])
    # Crowded Round #1128 birthday-heavy combo
    r1128 = model.score_combination([1, 5, 8, 16, 28, 33])
    # Anti-popular spread with high numbers (32..45), high AC, 1 natural consecutive pair
    unpopular = model.score_combination([19, 27, 34, 35, 41, 44])

    assert crowded["manual_mult"] > r1128["manual_mult"] > unpopular["manual_mult"]
    assert unpopular["manual_mult"] < 0.75
    assert crowded["manual_mult"] > 2.5


def test_all_six_models_generate_valid_recommendations(seed_draws: list[dict]) -> None:
    pop_model = PopularityModel().fit(seed_draws)
    vectors = compute_factor_vectors(seed_draws, popularity_model=pop_model)
    assert set(vectors.keys()) == set(ALL_MODEL_KEYS)
    for k, vec in vectors.items():
        assert vec.shape == (45,)
        assert pytest.approx(float(vec.mean()), abs=1e-6) == 1.0, f"{k} mean != 1.0"

    for preset in ALL_MODEL_KEYS:
        res = generate_recommendations(
            seed_draws,
            preset=preset,
            n_games=5,
            n_candidates=2_000,
            seed=12345,
            popularity_model=pop_model,
        )
        assert len(res["games"]) == 5
        assert len(res["ball_weights"]) == 45
        for g in res["games"]:
            nums = g["numbers"]
            assert len(nums) == 6
            assert nums == sorted(set(nums))
            assert 1 <= nums[0] and nums[-1] <= 45
            assert g["ev"]["theoretical_rank1_odds_label"] == "1 / 8,145,060"


def test_ev_optimizer_beats_uniform_on_expected_payout_and_avoids_past_5plus(
    seed_draws: list[dict],
) -> None:
    pop_model = PopularityModel().fit(seed_draws)
    ev_res = generate_recommendations(
        seed_draws,
        preset="ev_anti_popularity",
        n_games=5,
        n_candidates=10_000,
        seed=99,
        popularity_model=pop_model,
    )
    uni_res = generate_recommendations(
        seed_draws,
        preset="uniform_baseline",
        n_games=5,
        seed=99,
        popularity_model=pop_model,
    )

    assert ev_res["rejection_sampling_applied"] is True
    assert ev_res["summary"]["avg_alpha"] < uni_res["summary"]["avg_alpha"]
    assert ev_res["summary"]["avg_ev_gross_per_1000"] > uni_res["summary"]["avg_ev_gross_per_1000"]
    assert (
        ev_res["summary"]["avg_expected_rank1_net_krw"]
        > uni_res["summary"]["avg_expected_rank1_net_krw"]
    )

    # Rejection sampling must prevent >= 5 overlap with any historical draw
    hist_sets = [set(d["numbers"]) for d in seed_draws]
    for g in ev_res["games"]:
        g_set = set(g["numbers"])
        assert all(len(g_set.intersection(hs)) < 5 for hs in hist_sets)


def test_compare_strategies_returns_consistent_deltas(seed_draws: list[dict]) -> None:
    cmp_res = compare_strategies(
        seed_draws,
        strategy_a={"preset": "ewma_hot"},
        strategy_b={"preset": "ev_anti_popularity"},
        n_games=5,
        n_candidates=2_000,
        seed=42,
    )
    assert len(cmp_res["ball_comparison"]) == 45
    assert cmp_res["comparison_delta"]["ev_gross_diff_b_minus_a"] > 0
    assert cmp_res["comparison_delta"]["alpha_diff_b_minus_a"] < 0


def test_walk_forward_backtest_strict_no_future_leakage(seed_draws: list[dict]) -> None:
    audit_log: list[tuple[int, int]] = []

    def audit_hook(target_round: int, max_train_round: int) -> None:
        assert max_train_round < target_round, (
            f"FUTURE DATA LEAKAGE DETECTED: max_train_round={max_train_round} >= target_round={target_round}"
        )
        audit_log.append((target_round, max_train_round))

    bt = run_walk_forward_backtest(
        seed_draws,
        start_round=100,
        games_per_round=5,
        seed=2026,
        ev_candidates_per_round=120,
        audit_callback=audit_hook,
    )

    assert bt["leakage_check_passed"] is True
    assert bt["evaluated_rounds"] == 150
    assert len(audit_log) == 150
    assert len(bt["strategies"]) == 6

    by_key = {s["key"]: s for s in bt["strategies"]}
    # Every model has theoretical average matches around 0.80 (within random sampling bounds)
    for key, strat in by_key.items():
        assert strat["total_games"] == 150 * 5
        assert 0.55 <= strat["avg_matches"] <= 1.05, f"{key} avg_matches={strat['avg_matches']}"

    # Anti-popularity EV strategy achieves significantly lower crowding alpha and higher EV
    assert by_key["ev_anti_popularity"]["avg_alpha"] < by_key["uniform_baseline"]["avg_alpha"]
    assert (
        by_key["ev_anti_popularity"]["avg_ev_gross_per_1000"]
        > by_key["uniform_baseline"]["avg_ev_gross_per_1000"]
    )


def test_simple_recipe_pick_respects_all_filters(seed_draws: list[dict]) -> None:
    consecutive, recent3 = compute_recent_repeat_numbers(seed_draws)
    assert set(consecutive).issubset(set(recent3))

    pick = generate_simple_recipe_pick(
        seed_draws,
        exclude_past_overlap=True,
        exclude_recent_repeat=True,
        avoid_crowded_patterns=True,
        balanced_structure=True,
        seed=202612,
    )
    nums = pick["game"]["numbers"]
    assert len(nums) == 6
    assert nums == sorted(set(nums))
    assert pick["game"]["ev"]["theoretical_rank1_odds_label"] == "1 / 8,145,060"

    # Must strictly exclude recent repeated/consecutive numbers
    excluded = set(pick["excluded_numbers"])
    assert excluded == set(recent3)
    assert all(n not in excluded for n in nums)

    # Must strictly avoid >=5 overlap with any historical draw
    hist_sets = [set(d["numbers"]) for d in seed_draws]
    assert all(len(set(nums).intersection(hs)) < 5 for hs in hist_sets)
    assert pick["game"]["best_historical_match"]["max_match_count"] < 5

    # Must satisfy balanced structure (sum 100..175, odd 2..4)
    assert 100 <= sum(nums) <= 175
    assert 2 <= sum(1 for n in nums if n % 2 == 1) <= 4

    # Must improve EV over uniform 500 baseline
    assert pick["plain_summary"]["ev_gross_per_1000"] > 540.0
    assert pick["plain_summary"]["defense_multiple"] >= 4.0
