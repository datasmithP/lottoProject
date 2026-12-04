"""Mathematical invariant tests for stats.py and tax_ev.py."""

from __future__ import annotations

import json
import math

import pytest

from app.analytics.stats import (
    EXACT_AC_COUNTS,
    EXACT_HAS_CONSEC_COUNT,
    EXACT_NO_CONSEC_COUNT,
    EXACT_ODD_COUNTS,
    RANK1_PROBABILITY,
    TOTAL_COMBINATIONS,
    analyze_combination_structure,
    calc_ac_value,
    chi_square_uniformity_test,
    compute_ball_statistics,
    compute_filter_distributions,
    slip_coords,
)
from app.analytics.tax_ev import (
    DEFAULT_AUTO_SHARE,
    DEFAULT_WEEKLY_SALES_KRW,
    calc_after_tax,
    calc_combination_ev,
)
from app.db import DEFAULT_SEED_PATH


def test_total_combinations_and_exact_combinatorial_identities() -> None:
    assert TOTAL_COMBINATIONS == 8_145_060
    assert TOTAL_COMBINATIONS == math.comb(45, 6)
    assert math.isclose(RANK1_PROBABILITY, 1.0 / 8_145_060, rel_tol=1e-12)

    # Exact AC distribution sums to all 8,145,060 combinations
    assert sum(EXACT_AC_COUNTS.values()) == TOTAL_COMBINATIONS
    ac_3_5 = sum(EXACT_AC_COUNTS[k] for k in range(3, 6))
    ac_7_10 = sum(EXACT_AC_COUNTS[k] for k in range(7, 11))
    assert ac_3_5 == 369_751
    assert ac_7_10 == 6_943_080
    assert EXACT_AC_COUNTS[8] == 2_675_680
    assert math.isclose(100.0 * ac_3_5 / TOTAL_COMBINATIONS, 4.54, abs_tol=0.01)
    assert math.isclose(100.0 * ac_7_10 / TOTAL_COMBINATIONS, 85.24, abs_tol=0.01)

    # Exact consecutive numbers identity
    assert EXACT_NO_CONSEC_COUNT == 3_838_380
    assert EXACT_HAS_CONSEC_COUNT == 4_306_680
    assert EXACT_NO_CONSEC_COUNT + EXACT_HAS_CONSEC_COUNT == TOTAL_COMBINATIONS

    # Exact odd/even counts sum to total
    assert sum(EXACT_ODD_COUNTS.values()) == TOTAL_COMBINATIONS


def test_calc_ac_value_exact_cases() -> None:
    # Pure arithmetic progression has 5 unique differences -> AC = 5 - 5 = 0
    assert calc_ac_value([1, 2, 3, 4, 5, 6]) == 0
    assert calc_ac_value([5, 10, 15, 20, 25, 30]) == 0

    # Round #1128: [1, 5, 8, 16, 28, 33] -> all 15 pairwise diffs unique -> AC = 10
    assert calc_ac_value([1, 5, 8, 16, 28, 33]) == 10

    # Unsorted input is validated & sorted cleanly
    assert calc_ac_value([33, 1, 28, 8, 16, 5]) == 10

    # Intermediate known case: [1, 2, 3, 4, 5, 10]
    # Diffs: 1,2,3,4,9, 1,2,3,8, 1,2,7, 1,6, 5 -> unique {1,2,3,4,5,6,7,8,9} = 9 -> AC = 4
    assert calc_ac_value([1, 2, 3, 4, 5, 10]) == 4

    with pytest.raises(ValueError):
        calc_ac_value([1, 2, 3, 4, 5])
    with pytest.raises(ValueError):
        calc_ac_value([1, 1, 2, 3, 4, 5])
    with pytest.raises(ValueError):
        calc_ac_value([0, 2, 3, 4, 5, 6])


def test_slip_coordinates_and_combination_anatomy() -> None:
    assert slip_coords(1) == (0, 0)
    assert slip_coords(7) == (0, 6)
    assert slip_coords(8) == (1, 0)
    assert slip_coords(45) == (6, 2)

    anatomy = analyze_combination_structure([1, 5, 8, 16, 28, 33], prev_numbers=[5, 10, 16, 22, 30, 44])
    assert anatomy["total_sum"] == 91
    assert anatomy["sum_in_common_band"] is False
    assert anatomy["odd_count"] == 3
    assert anatomy["even_count"] == 3
    assert anatomy["birthday_count"] == 5
    assert anatomy["high_above_31_count"] == 1
    assert anatomy["ac_value"] == 10
    assert anatomy["carryover_count"] == 2
    assert anatomy["consecutive_pairs"] == 0


def test_2026_after_tax_calculator_exact_benchmarks() -> None:
    # Bracket 1: <= 2,000,000 tax-exempt
    t_exempt = calc_after_tax(2_000_000)
    assert t_exempt["tax_krw"] == 0
    assert t_exempt["net_krw"] == 2_000_000

    # Bracket 2: 2,000,000 < gross <= 300,000,000 -> 22% on (gross - 1,000)
    t_mid = calc_after_tax(50_000_000)
    expected_mid_tax = int((50_000_000 - 1_000) * 0.22)
    assert t_mid["tax_krw"] == expected_mid_tax
    assert t_mid["net_krw"] == 50_000_000 - expected_mid_tax

    # Bracket 3: Round #1128 benchmark (419,930,000 -> net 314,353,320 KRW)
    t_1128 = calc_after_tax(419_930_000)
    assert t_1128["net_krw"] == 314_353_320
    assert t_1128["tax_krw"] == 105_576_680


def test_mixed_choice_ev_model_accuracy() -> None:
    # Uniform random baseline (manual_mult = 1.0 -> alpha = 1.0) MUST have EV ≈ 500.00 KRW
    ev_uniform = calc_combination_ev(
        manual_mult=1.0,
        weekly_sales_krw=DEFAULT_WEEKLY_SALES_KRW,
        auto_share=DEFAULT_AUTO_SHARE,
    )
    assert ev_uniform["alpha"] == 1.0
    assert math.isclose(ev_uniform["ev_gross_per_1000"], 500.0, abs_tol=0.1)
    assert math.isclose(ev_uniform["rank1_pool_krw"], 26_843_453_000, rel_tol=0.01)

    # Anti-popular combo (manual_mult = 0.20) improves EV meaningfully (~+18~25%)
    ev_anti = calc_combination_ev(
        manual_mult=0.20,
        weekly_sales_krw=DEFAULT_WEEKLY_SALES_KRW,
        auto_share=DEFAULT_AUTO_SHARE,
    )
    assert ev_anti["alpha"] < 1.0
    assert ev_anti["ev_gross_per_1000"] > 580.0
    assert ev_anti["expected_rank1_net_krw"] > ev_uniform["expected_rank1_net_krw"]

    # Super-popular crowded combo (manual_mult = 12.0) crushes expected net rank-1 payout
    ev_crowded = calc_combination_ev(
        manual_mult=12.0,
        weekly_sales_krw=DEFAULT_WEEKLY_SALES_KRW,
        auto_share=DEFAULT_AUTO_SHARE,
    )
    assert ev_crowded["alpha"] > 4.0
    assert ev_crowded["ev_gross_per_1000"] < 270.0
    # Defense ratio >= 5x between anti-popular and crowded net rank-1 payout
    assert ev_anti["expected_rank1_net_krw"] / ev_crowded["expected_rank1_net_krw"] >= 5.0


def test_chi_square_and_distributions_on_seed_data() -> None:
    raw = json.loads(DEFAULT_SEED_PATH.read_text(encoding="utf-8"))
    draws = raw["draws"]
    for d in draws:
        d["numbers"] = [d["n1"], d["n2"], d["n3"], d["n4"], d["n5"], d["n6"]]

    chi_res = chi_square_uniformity_test(draws)
    assert chi_res["df"] == 44
    assert chi_res["total_draws"] == len(draws)
    assert 60.4 <= chi_res["critical_value_005"] <= 60.6
    assert chi_res["p_value"] >= 0.05
    assert chi_res["is_consistent_with_uniform"] is True

    balls = compute_ball_statistics(draws)
    assert len(balls) == 45
    assert sum(b["count"] for b in balls) == 6 * len(draws)

    dist = compute_filter_distributions(draws)
    assert len(dist["ac_distribution"]) == 11
    assert len(dist["odd_even_distribution"]) == 7
    assert len(dist["carryover_distribution"]) == 7
