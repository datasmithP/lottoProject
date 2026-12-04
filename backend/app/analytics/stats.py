"""Combinatorial math, chi-square uniformity tests, Z-scores, AC value, and structural metrics."""

from __future__ import annotations

import math
from collections import Counter
from typing import Any, Sequence

import numpy as np
from scipy.stats import chi2, chisquare

TOTAL_COMBINATIONS: int = math.comb(45, 6)  # 8,145,060
RANK1_PROBABILITY: float = 1.0 / TOTAL_COMBINATIONS
EXPECTED_MATCHES_PER_GAME: float = (6.0 * 6.0) / 45.0  # 0.80
THEORETICAL_SUM_MEAN: float = 138.0
THEORETICAL_SUM_STD: float = math.sqrt(897.0)  # 29.949958...

# Exact counts across all C(45, 6) = 8,145,060 combinations (exhaustively verified)
EXACT_AC_COUNTS: dict[int, int] = {
    0: 180,
    1: 858,
    2: 7_873,
    3: 26_292,
    4: 103_461,
    5: 239_998,
    6: 823_318,
    7: 1_148_170,
    8: 2_675_680,
    9: 1_609_174,
    10: 1_510_056,
}

EXACT_SUM_100_175_COUNT: int = 6_431_550  # 78.9626%
EXACT_NO_CONSEC_COUNT: int = math.comb(40, 6)  # 3,838,380 (47.1253%)
EXACT_HAS_CONSEC_COUNT: int = TOTAL_COMBINATIONS - EXACT_NO_CONSEC_COUNT  # 4,306,680 (52.8747%)

EXACT_ODD_COUNTS: dict[int, int] = {
    k: math.comb(23, k) * math.comb(22, 6 - k) for k in range(7)
}
EXACT_LOW_COUNTS: dict[int, int] = {
    k: math.comb(22, k) * math.comb(23, 6 - k) for k in range(7)
}
EXACT_CARRYOVER_COUNTS: dict[int, int] = {
    k: math.comb(6, k) * math.comb(39, 6 - k) for k in range(7)
}

LUCKY_AND_MULT7_SET: frozenset[int] = frozenset({3, 7, 8, 14, 21, 28, 35, 42})


def validate_combination(numbers: Sequence[int]) -> list[int]:
    """Validate and return a sorted list of 6 unique integers in 1..45."""
    if len(numbers) != 6:
        raise ValueError(f"Combination must have exactly 6 numbers, got {len(numbers)}.")
    cleaned = sorted(int(x) for x in numbers)
    if len(set(cleaned)) != 6:
        raise ValueError(f"Combination contains duplicate numbers: {cleaned}")
    if cleaned[0] < 1 or cleaned[-1] > 45:
        raise ValueError(f"All numbers must be between 1 and 45, got {cleaned}")
    return cleaned


def calc_ac_value(numbers: Sequence[int]) -> int:
    """Calculate Arithmetic Complexity (AC) in range 0..10 for 6 sorted distinct numbers."""
    nums = validate_combination(numbers)
    diffs = {nums[j] - nums[i] for i in range(6) for j in range(i + 1, 6)}
    return len(diffs) - 5


def slip_coords(number: int) -> tuple[int, int]:
    """Return (row, col) on the Korean 7x7 Lotto 6/45 slip (1..7 row 0, ..., 43..45 row 6)."""
    if not (1 <= number <= 45):
        raise ValueError(f"Number out of 1..45 range: {number}")
    return (number - 1) // 7, (number - 1) % 7


def analyze_combination_structure(
    numbers: Sequence[int],
    prev_numbers: Sequence[int] | None = None,
) -> dict[str, Any]:
    """Compute full structural anatomy of a 6-number combination."""
    nums = validate_combination(numbers)
    total_sum = sum(nums)
    odd_count = sum(1 for n in nums if n % 2 == 1)
    even_count = 6 - odd_count
    low_count = sum(1 for n in nums if n <= 22)
    high_count = 6 - low_count
    ac_value = calc_ac_value(nums)
    consecutive_pairs = sum(1 for i in range(5) if nums[i + 1] - nums[i] == 1)
    birthday_count = sum(1 for n in nums if n <= 31)
    high_above_31_count = 6 - birthday_count

    prev_set = set(prev_numbers) if prev_numbers else set()
    carryover_count = sum(1 for n in nums if n in prev_set)

    endings = Counter(n % 10 for n in nums)
    ending_digit_max_repeat = max(endings.values())
    lucky_count = sum(1 for n in nums if n in LUCKY_AND_MULT7_SET)

    coords = [slip_coords(n) for n in nums]
    row_counts = Counter(r for r, _ in coords)
    col_counts = Counter(c for _, c in coords)
    diag1_counts = Counter(r - c for r, c in coords)
    diag2_counts = Counter(r + c for r, c in coords)

    max_row = max(row_counts.values())
    max_col = max(col_counts.values())
    max_diag = max(max(diag1_counts.values()), max(diag2_counts.values()))
    max_line = max(max_row, max_col, max_diag)

    # Higher dispersion score (0..1) indicates wider spread across the 7x7 slip
    slip_dispersion = round(
        ((len(row_counts) / 6.0) * 0.45 + (len(col_counts) / 6.0) * 0.45 + (1.0 - (max_line - 1) / 5.0) * 0.10),
        4,
    )

    return {
        "numbers": nums,
        "total_sum": total_sum,
        "sum_in_common_band": 100 <= total_sum <= 175,
        "sum_z_score": round((total_sum - THEORETICAL_SUM_MEAN) / THEORETICAL_SUM_STD, 3),
        "odd_count": odd_count,
        "even_count": even_count,
        "odd_even_label": f"{odd_count}:{even_count}",
        "low_count": low_count,
        "high_count": high_count,
        "low_high_label": f"{low_count}:{high_count}",
        "ac_value": ac_value,
        "ac_theoretical_pct": round(100.0 * EXACT_AC_COUNTS[ac_value] / TOTAL_COMBINATIONS, 2),
        "consecutive_pairs": consecutive_pairs,
        "carryover_count": carryover_count,
        "birthday_count": birthday_count,
        "high_above_31_count": high_above_31_count,
        "birthday_ratio_pct": round(100.0 * birthday_count / 6.0, 1),
        "ending_digit_max_repeat": ending_digit_max_repeat,
        "lucky_mult7_count": lucky_count,
        "slip_coordinates": [
            {"number": n, "row": r, "col": c} for n, (r, c) in zip(nums, coords)
        ],
        "slip_unique_rows": len(row_counts),
        "slip_unique_cols": len(col_counts),
        "slip_max_in_row": max_row,
        "slip_max_in_col": max_col,
        "slip_max_in_diagonal": max_diag,
        "slip_dispersion_score": slip_dispersion,
    }


def chi_square_uniformity_test(draws: list[dict[str, Any]]) -> dict[str, Any]:
    """Perform Chi-Square Goodness-of-Fit test (df=44) on main ball frequencies 1..45."""
    n_draws = len(draws)
    df = 44
    critical_005 = float(chi2.ppf(0.95, df))

    if n_draws == 0:
        return {
            "total_draws": 0,
            "df": df,
            "statistic": 0.0,
            "p_value": 1.0,
            "critical_value_005": round(critical_005, 3),
            "is_consistent_with_uniform": True,
            "expected_per_ball": 0.0,
            "theoretical_rank1_probability": RANK1_PROBABILITY,
            "total_combinations": TOTAL_COMBINATIONS,
            "verdict": "데이터 없음",
        }

    counts = np.zeros(45, dtype=np.float64)
    for d in draws:
        for num in d["numbers"]:
            counts[int(num) - 1] += 1.0

    expected_val = (6.0 * n_draws) / 45.0
    expected = np.full(45, expected_val, dtype=np.float64)
    stat, p_val = chisquare(counts, expected)

    is_uniform = bool(p_val >= 0.05)
    verdict = (
        f"p = {p_val:.4f} (≥ 0.05): 번호별 출현 빈도 차이는 물리적 무작위 추첨의 우연 범위 안에 있습니다."
        if is_uniform
        else f"p = {p_val:.4f} (< 0.05): 표본 구간에서 통계적 편차가 관측되었으나 독립 시행 확률(1/8,145,060)은 변하지 않습니다."
    )

    return {
        "total_draws": n_draws,
        "df": df,
        "statistic": round(float(stat), 4),
        "p_value": round(float(p_val), 4),
        "critical_value_005": round(critical_005, 3),
        "is_consistent_with_uniform": is_uniform,
        "expected_per_ball": round(expected_val, 2),
        "theoretical_rank1_probability": RANK1_PROBABILITY,
        "total_combinations": TOTAL_COMBINATIONS,
        "verdict": verdict,
    }


def compute_ball_statistics(draws: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Compute count, expected frequency, Z-score, and gap (rounds since last seen) for balls 1..45."""
    n_draws = len(draws)
    counts = np.zeros(45, dtype=np.int64)
    last_seen_idx = np.full(45, -1, dtype=np.int64)
    last_seen_round = np.full(45, 0, dtype=np.int64)

    for idx, d in enumerate(draws):
        rno = int(d["round_no"])
        for num in d["numbers"]:
            b = int(num) - 1
            counts[b] += 1
            last_seen_idx[b] = idx
            last_seen_round[b] = rno

    p = 6.0 / 45.0
    expected = n_draws * p
    std = math.sqrt(n_draws * p * (1.0 - p)) if n_draws > 0 else 1.0

    result: list[dict[str, Any]] = []
    for num in range(1, 46):
        b = num - 1
        cnt = int(counts[b])
        z = (cnt - expected) / std if n_draws > 0 and std > 0 else 0.0
        gap = (n_draws - 1 - int(last_seen_idx[b])) if last_seen_idx[b] >= 0 else n_draws
        row, col = slip_coords(num)
        result.append(
            {
                "number": num,
                "count": cnt,
                "expected": round(expected, 2),
                "frequency_pct": round(100.0 * cnt / n_draws, 2) if n_draws > 0 else 0.0,
                "z_score": round(float(z), 3),
                "gap": int(gap),
                "last_seen_round": int(last_seen_round[b]) if last_seen_round[b] > 0 else None,
                "row": row,
                "col": col,
                "is_birthday_zone": num <= 31,
            }
        )
    return result


def compute_filter_distributions(draws: list[dict[str, Any]]) -> dict[str, Any]:
    """Compare exact combinatorial distributions (all 8,145,060 combos) against empirical draw history."""
    n_draws = len(draws)
    ac_emp = Counter()
    odd_emp = Counter()
    carry_emp = Counter()
    consec_has_emp = 0
    sum_band_emp = 0

    prev_nums: list[int] | None = None
    carry_total = 0
    for d in draws:
        nums = sorted(int(x) for x in d["numbers"])
        ac_emp[calc_ac_value(nums)] += 1
        odd_emp[sum(1 for x in nums if x % 2 == 1)] += 1
        if any(nums[i + 1] - nums[i] == 1 for i in range(5)):
            consec_has_emp += 1
        s = sum(nums)
        if 100 <= s <= 175:
            sum_band_emp += 1
        if prev_nums is not None:
            carry_emp[len(set(nums).intersection(prev_nums))] += 1
            carry_total += 1
        prev_nums = nums

    ac_dist = [
        {
            "ac": k,
            "theoretical_pct": round(100.0 * EXACT_AC_COUNTS[k] / TOTAL_COMBINATIONS, 2),
            "empirical_pct": round(100.0 * ac_emp[k] / n_draws, 2) if n_draws > 0 else 0.0,
            "theoretical_count": EXACT_AC_COUNTS[k],
            "empirical_count": ac_emp[k],
        }
        for k in range(11)
    ]

    odd_even_dist = [
        {
            "label": f"{k}:{6 - k}",
            "odd": k,
            "theoretical_pct": round(100.0 * EXACT_ODD_COUNTS[k] / TOTAL_COMBINATIONS, 2),
            "empirical_pct": round(100.0 * odd_emp[k] / n_draws, 2) if n_draws > 0 else 0.0,
        }
        for k in range(7)
    ]

    carryover_dist = [
        {
            "carryover": k,
            "label": f"{k}개",
            "theoretical_pct": round(100.0 * EXACT_CARRYOVER_COUNTS[k] / TOTAL_COMBINATIONS, 2),
            "empirical_pct": round(100.0 * carry_emp[k] / carry_total, 2) if carry_total > 0 else 0.0,
        }
        for k in range(7)
    ]

    return {
        "total_combinations": TOTAL_COMBINATIONS,
        "empirical_draws": n_draws,
        "ac_distribution": ac_dist,
        "odd_even_distribution": odd_even_dist,
        "carryover_distribution": carryover_dist,
        "highlights": {
            "ac_3_to_5_theoretical_pct": round(
                100.0 * sum(EXACT_AC_COUNTS[k] for k in range(3, 6)) / TOTAL_COMBINATIONS, 2
            ),
            "ac_7_to_10_theoretical_pct": round(
                100.0 * sum(EXACT_AC_COUNTS[k] for k in range(7, 11)) / TOTAL_COMBINATIONS, 2
            ),
            "ac_7_to_10_empirical_pct": round(
                100.0 * sum(ac_emp[k] for k in range(7, 11)) / n_draws, 2
            )
            if n_draws > 0
            else 0.0,
            "has_consecutive_theoretical_pct": round(
                100.0 * EXACT_HAS_CONSEC_COUNT / TOTAL_COMBINATIONS, 2
            ),
            "has_consecutive_empirical_pct": round(100.0 * consec_has_emp / n_draws, 2)
            if n_draws > 0
            else 0.0,
            "sum_100_175_theoretical_pct": round(
                100.0 * EXACT_SUM_100_175_COUNT / TOTAL_COMBINATIONS, 2
            ),
            "sum_100_175_empirical_pct": round(100.0 * sum_band_emp / n_draws, 2)
            if n_draws > 0
            else 0.0,
        },
    }


def find_best_historical_match(
    numbers: Sequence[int], draws: list[dict[str, Any]]
) -> dict[str, Any]:
    """Find the closest historical winning draw to a candidate 6-number combination."""
    num_set = set(validate_combination(numbers))
    best_match_count = 0
    best_draw: dict[str, Any] | None = None
    best_matched_numbers: list[int] = []
    overlap_5plus_rounds: list[int] = []

    for d in draws:
        matched = sorted(num_set.intersection(d["numbers"]))
        cnt = len(matched)
        if cnt >= 5:
            overlap_5plus_rounds.append(int(d["round_no"]))
        if cnt > best_match_count or (
            cnt == best_match_count and best_draw is not None and d["round_no"] > best_draw["round_no"]
        ):
            best_match_count = cnt
            best_draw = d
            best_matched_numbers = matched

    return {
        "max_match_count": best_match_count,
        "best_round_no": int(best_draw["round_no"]) if best_draw else None,
        "best_draw_date": str(best_draw["draw_date"]) if best_draw else None,
        "best_draw_numbers": list(best_draw["numbers"]) if best_draw else [],
        "matched_numbers": best_matched_numbers,
        "matched_5_or_more_rounds": overlap_5plus_rounds,
    }
