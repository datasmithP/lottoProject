"""Manual-selection popularity model combining conscious-selection heuristics and Ridge regression on winType2."""

from __future__ import annotations

import math
from typing import Any, Sequence

import numpy as np
from sklearn.linear_model import Ridge

from app.analytics.stats import (
    LUCKY_AND_MULT7_SET,
    TOTAL_COMBINATIONS,
    analyze_combination_structure,
    validate_combination,
)

MIN_MANUAL_MULT = 0.15
MAX_MANUAL_MULT = 12.0

LUCKY_MASK = np.zeros(46, dtype=np.bool_)
for _n in LUCKY_AND_MULT7_SET:
    LUCKY_MASK[_n] = True

# Precompute 7x7 slip coordinates for 1..45
_BALL_ROWS = np.array([(i - 1) // 7 for i in range(1, 46)], dtype=np.int32)
_BALL_COLS = np.array([(i - 1) % 7 for i in range(1, 46)], dtype=np.int32)


def _vectorized_features(
    combos: np.ndarray,
    recent_5_mask: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """Extract structural features & heuristic log-multipliers for an (N, 6) sorted int array.

    Returns:
        features: shape (N, 9) float64 array for Ridge regression
        heuristic_mult: shape (N,) float64 array of heuristic manual_mult values
    """
    n = combos.shape[0]
    if n == 0:
        return np.zeros((0, 9), dtype=np.float64), np.zeros((0,), dtype=np.float64)

    birthday_cnt = (combos <= 31).sum(axis=1).astype(np.float64)
    high_cnt = (combos >= 32).sum(axis=1).astype(np.float64)
    consec_pairs = (np.diff(combos, axis=1) == 1).sum(axis=1).astype(np.float64)

    # Vectorized AC calculation across all 15 pairwise differences
    diffs = np.empty((n, 15), dtype=np.int16)
    col_idx = 0
    for i in range(6):
        for j in range(i + 1, 6):
            diffs[:, col_idx] = combos[:, j] - combos[:, i]
            col_idx += 1
    diffs.sort(axis=1)
    unique_diffs = 1 + (np.diff(diffs, axis=1) > 0).sum(axis=1)
    ac_vals = (unique_diffs - 5).astype(np.float64)

    # 7x7 slip row/col/diagonal max line occupancy
    idx0 = combos - 1
    rows = _BALL_ROWS[idx0]
    cols = _BALL_COLS[idx0]
    diag1 = rows - cols
    diag2 = rows + cols

    max_row = (rows[:, :, None] == rows[:, None, :]).sum(axis=2).max(axis=1).astype(np.float64)
    max_col = (cols[:, :, None] == cols[:, None, :]).sum(axis=2).max(axis=1).astype(np.float64)
    max_d1 = (diag1[:, :, None] == diag1[:, None, :]).sum(axis=2).max(axis=1).astype(np.float64)
    max_d2 = (diag2[:, :, None] == diag2[:, None, :]).sum(axis=2).max(axis=1).astype(np.float64)
    max_line = np.maximum(np.maximum(max_row, max_col), np.maximum(max_d1, max_d2))

    # Ending digit max repeat
    endings = combos % 10
    max_ending = (endings[:, :, None] == endings[:, None, :]).sum(axis=2).max(axis=1).astype(np.float64)

    # Lucky / multiples of 7 count
    lucky_cnt = LUCKY_MASK[combos].sum(axis=1).astype(np.float64)

    # Overlap with recent 5 draws (max single-draw overlap)
    if recent_5_mask.shape[0] > 0:
        # recent_5_mask shape: (K, 46) bool
        # overlaps shape: (N, K)
        overlaps = recent_5_mask[:, combos].sum(axis=2).T  # (N, K)
        max_recent_overlap = overlaps.max(axis=1).astype(np.float64)
    else:
        max_recent_overlap = np.zeros(n, dtype=np.float64)

    # Heuristic multiplier built from conscious-selection literature (Farrell 2000, Henze 1997)
    h = np.ones(n, dtype=np.float64)

    # (1) & (2) Birthday crowding (<=31) vs High numbers (32..45)
    h *= np.where(
        birthday_cnt >= 6,
        2.60,
        np.where(
            birthday_cnt == 5,
            1.65,
            np.where(
                birthday_cnt == 4,
                1.08,
                np.where(
                    birthday_cnt == 3,
                    0.76,
                    np.where(birthday_cnt == 2, 0.48, 0.30),
                ),
            ),
        ),
    )

    # (3) Low AC value penalty (simple arithmetic patterns are popular manually)
    h *= np.where(
        ac_vals <= 3,
        2.35,
        np.where(
            ac_vals <= 5,
            1.60,
            np.where(ac_vals == 6, 1.12, 0.84),
        ),
    )

    # (4) 7x7 slip straight-line / diagonal clustering
    h *= np.where(
        max_line >= 5,
        2.60,
        np.where(max_line == 4, 1.95, np.where(max_line == 3, 1.18, 0.86)),
    )

    # (5) Recent 5 draw mimicry ("memory adherence")
    h *= np.where(max_recent_overlap >= 4, 2.15, np.where(max_recent_overlap >= 3, 1.55, 1.0))

    # (6) Repeated ending digits & multiples of 7 / lucky numbers (3, 7, 8)
    h *= np.where(max_ending >= 4, 1.80, np.where(max_ending == 3, 1.38, 1.0))
    h *= np.where(lucky_cnt >= 4, 1.65, np.where(lucky_cnt == 3, 1.30, np.where(lucky_cnt == 0, 0.90, 1.0)))

    # (7) Consecutive pairs paradox: humans avoid consecutives -> 0 consec slightly popular, 1 pair bonus
    h *= np.where(
        consec_pairs == 0,
        1.12,
        np.where(consec_pairs == 1, 0.82, np.where(consec_pairs == 2, 0.96, 1.35)),
    )

    features = np.column_stack(
        [
            birthday_cnt,
            high_cnt,
            (ac_vals <= 5).astype(np.float64),
            ac_vals,
            max_line,
            max_ending,
            lucky_cnt,
            (consec_pairs == 0).astype(np.float64),
            max_recent_overlap,
        ]
    )
    return features, np.clip(h, MIN_MANUAL_MULT, MAX_MANUAL_MULT)


class PopularityModel:
    """Blends conscious-selection heuristics with Ridge regression trained on winType2 (manual winners)."""

    FEATURE_NAMES = [
        "birthday_count",
        "high_above_31_count",
        "low_ac_flag",
        "ac_value",
        "slip_max_line",
        "ending_digit_max_repeat",
        "lucky_mult7_count",
        "zero_consecutive_flag",
        "recent5_max_overlap",
    ]

    def __init__(self, ridge_alpha: float = 12.0) -> None:
        self.ridge_alpha = ridge_alpha
        self._ridge: Ridge | None = None
        self._is_fitted: bool = False
        self._train_sample_count: int = 0
        self._recent_5_mask: np.ndarray = np.zeros((0, 46), dtype=np.bool_)
        self._recent_5_draws: list[list[int]] = []
        self._empirical_auto_share: float = 0.68
        self._empirical_weekly_sales: int = 112_000_000_000

    @property
    def is_fitted(self) -> bool:
        return self._is_fitted

    @property
    def empirical_auto_share(self) -> float:
        return self._empirical_auto_share

    @property
    def empirical_weekly_sales(self) -> int:
        return self._empirical_weekly_sales

    def fit(self, draws: list[dict[str, Any]]) -> "PopularityModel":
        """Fit Ridge regression on historical draws using winType2 (manual_winners) concentration."""
        if not draws:
            self._is_fitted = False
            self._recent_5_mask = np.zeros((0, 46), dtype=np.bool_)
            self._recent_5_draws = []
            return self

        # Track recent 5 draws for memory-mimicry feature on future predictions
        recent_slice = draws[-5:]
        mask = np.zeros((len(recent_slice), 46), dtype=np.bool_)
        self._recent_5_draws = []
        for idx, d in enumerate(recent_slice):
            nums = sorted(int(x) for x in d["numbers"])
            self._recent_5_draws.append(nums)
            for n in nums:
                mask[idx, n] = True
        self._recent_5_mask = mask

        # Estimate empirical auto share & recent 52-week average sales
        recent_52 = draws[-52:]
        sales_vals = [int(d.get("total_sales", 0)) for d in recent_52 if int(d.get("total_sales", 0)) > 0]
        if sales_vals:
            self._empirical_weekly_sales = int(round(float(np.mean(sales_vals))))

        total_auto = sum(int(d.get("auto_winners", 0)) for d in draws)
        total_manual = sum(int(d.get("manual_winners", 0)) for d in draws)
        total_semi = sum(int(d.get("semi_auto_winners", 0)) for d in draws)
        denom_types = total_auto + total_manual + total_semi
        if denom_types >= 20:
            self._empirical_auto_share = float(np.clip(total_auto / denom_types, 0.45, 0.85))
        else:
            self._empirical_auto_share = 0.68

        # Build training matrix strictly from past draws (for each draw t, recent_5 is t-5..t-1)
        x_rows: list[np.ndarray] = []
        y_vals: list[float] = []

        for idx, d in enumerate(draws):
            sales = int(d.get("total_sales", 0))
            auto_w = int(d.get("auto_winners", 0))
            man_w = int(d.get("manual_winners", 0))
            semi_w = int(d.get("semi_auto_winners", 0))
            if sales <= 0 or (auto_w + man_w + semi_w) <= 0:
                continue

            prev_5 = draws[max(0, idx - 5) : idx]
            p_mask = np.zeros((len(prev_5), 46), dtype=np.bool_)
            for p_i, pd in enumerate(prev_5):
                for num in pd["numbers"]:
                    p_mask[p_i, int(num)] = True

            arr = np.array([sorted(int(x) for x in d["numbers"])], dtype=np.int32)
            feats, _ = _vectorized_features(arr, p_mask)

            # Expected manual winners under uniform selection
            total_games = sales / 1000.0
            manual_share = max(0.05, 1.0 - self._empirical_auto_share)
            expected_manual = max(0.25, (total_games / TOTAL_COMBINATIONS) * manual_share)
            # Smoothed log relative manual concentration
            observed_manual = man_w + 0.5 * semi_w
            rel_ratio = (observed_manual + 0.5) / (expected_manual + 0.5)
            x_rows.append(feats[0])
            y_vals.append(math.log(max(0.15, min(12.0, rel_ratio))))

        self._train_sample_count = len(x_rows)
        if len(x_rows) >= 20:
            X = np.vstack(x_rows)
            y = np.array(y_vals, dtype=np.float64)
            model = Ridge(alpha=self.ridge_alpha)
            model.fit(X, y)
            self._ridge = model
            self._is_fitted = True
        else:
            self._ridge = None
            self._is_fitted = False

        return self

    def score_batch(self, combos: np.ndarray) -> np.ndarray:
        """Return calibrated manual_mult array of shape (N,) in [0.15, 12.0]."""
        features, heuristic_mult = _vectorized_features(combos, self._recent_5_mask)
        if not self._is_fitted or self._ridge is None or combos.shape[0] == 0:
            return heuristic_mult

        pred_log_mult = np.clip(self._ridge.predict(features), math.log(0.2), math.log(8.0))
        ridge_mult = np.exp(pred_log_mult)
        # Geometric blend: 65% conscious-selection structural heuristic + 35% Ridge winType2 calibration
        blended = np.exp(0.65 * np.log(heuristic_mult) + 0.35 * np.log(ridge_mult))
        return np.clip(blended, MIN_MANUAL_MULT, MAX_MANUAL_MULT)

    def score_combination(self, numbers: Sequence[int]) -> dict[str, Any]:
        """Score a single combination and return detailed popularity diagnostics."""
        nums = validate_combination(numbers)
        arr = np.array([nums], dtype=np.int32)
        features, heuristic_arr = _vectorized_features(arr, self._recent_5_mask)
        blended_mult = float(self.score_batch(arr)[0])
        heuristic_mult = float(heuristic_arr[0])

        ridge_mult = None
        if self._is_fitted and self._ridge is not None:
            ridge_mult = round(
                float(np.exp(np.clip(self._ridge.predict(features)[0], math.log(0.2), math.log(8.0)))),
                4,
            )

        struct = analyze_combination_structure(
            nums, prev_numbers=self._recent_5_draws[-1] if self._recent_5_draws else None
        )
        max_recent_overlap = int(features[0, 8])

        factors: list[dict[str, Any]] = []
        if struct["birthday_count"] >= 5:
            factors.append(
                {
                    "tag": "생일 구간 과밀",
                    "direction": "popular_penalty",
                    "detail": f"31 이하 숫자가 {struct['birthday_count']}개 포함되어 수동 선택 집중 위험이 높습니다.",
                }
            )
        elif struct["high_above_31_count"] >= 3:
            factors.append(
                {
                    "tag": "고번호(32~45) 우대",
                    "direction": "anti_popular_bonus",
                    "detail": f"32 이상 고번호 {struct['high_above_31_count']}개로 생일 편향을 효과적으로 회피합니다.",
                }
            )

        if struct["ac_value"] <= 5:
            factors.append(
                {
                    "tag": "낮은 AC값 패턴",
                    "direction": "popular_penalty",
                    "detail": f"AC={struct['ac_value']} (전체 조합의 4.5% 구간)으로 규칙적 배열 선호층과 겹칠 가능성이 높습니다.",
                }
            )
        elif struct["ac_value"] >= 7:
            factors.append(
                {
                    "tag": "높은 복잡도(AC≥7)",
                    "direction": "anti_popular_bonus",
                    "detail": f"AC={struct['ac_value']}로 규칙적 수동 패턴을 회피합니다.",
                }
            )

        max_line = max(
            struct["slip_max_in_row"],
            struct["slip_max_in_col"],
            struct["slip_max_in_diagonal"],
        )
        if max_line >= 4:
            factors.append(
                {
                    "tag": "용지 직선/대각 집중",
                    "direction": "popular_penalty",
                    "detail": f"7×7 용지 단일 행·열·대각선에 {max_line}개가 집중되어 있습니다.",
                }
            )

        if max_recent_overlap >= 3:
            factors.append(
                {
                    "tag": "최근 당첨번호 모방 구간",
                    "direction": "popular_penalty",
                    "detail": f"최근 5회차 1등 번호 중 한 회차와 {max_recent_overlap}개 중복됩니다.",
                }
            )

        if struct["ending_digit_max_repeat"] >= 3:
            factors.append(
                {
                    "tag": "끝수 중복 과밀",
                    "direction": "popular_penalty",
                    "detail": f"동일 끝수가 {struct['ending_digit_max_repeat']}개 중복되었습니다.",
                }
            )

        if struct["consecutive_pairs"] == 1:
            factors.append(
                {
                    "tag": "자연 연속번호 1쌍 포함",
                    "direction": "anti_popular_bonus",
                    "detail": "수동 구매자가 기피하는 연번 1쌍을 자연스럽게 포함해 경쟁을 낮춥니다.",
                }
            )
        elif struct["consecutive_pairs"] == 0:
            factors.append(
                {
                    "tag": "연속번호 미포함",
                    "direction": "neutral",
                    "detail": "수동 선택자의 연번 기피 심리와 겹쳐 소폭 인기 구간에 위치합니다.",
                }
            )

        if blended_mult <= 0.55:
            tier = "매우 비인기 (EV 최적화)"
        elif blended_mult <= 0.90:
            tier = "비인기 (EV 유리)"
        elif blended_mult <= 1.35:
            tier = "중립 (평균 수준)"
        elif blended_mult <= 2.50:
            tier = "인기 조합 (분배 주의)"
        else:
            tier = "초인기 과밀 (공동당첨 위험)"

        return {
            "manual_mult": round(blended_mult, 4),
            "heuristic_mult": round(heuristic_mult, 4),
            "ridge_mult": ridge_mult,
            "ridge_fitted": self._is_fitted,
            "ridge_samples": self._train_sample_count,
            "popularity_tier": tier,
            "recent5_max_overlap": max_recent_overlap,
            "factors": factors,
        }

    def ball_ev_scores(self) -> np.ndarray:
        """Compute per-ball (1..45) anti-popularity EV affinity score normalized to mean 1.0."""
        scores = np.ones(45, dtype=np.float64)
        for num in range(1, 46):
            idx = num - 1
            # Strong structural advantage for 32..45 outside calendar/birthday range
            if num >= 32:
                scores[idx] *= 1.38
            elif num <= 12:
                # Months 1..12 are doubly chosen (both day and month)
                scores[idx] *= 0.80
            else:
                scores[idx] *= 0.94

            # Avoid culturally favored lucky numbers / multiples of 7
            if num in LUCKY_AND_MULT7_SET:
                scores[idx] *= 0.86

            # Mild penalty for appearing in the most recent 5 draws (memory adherence)
            if self._recent_5_mask.shape[0] > 0:
                recent_hits = int(self._recent_5_mask[:, num].sum())
                if recent_hits > 0:
                    scores[idx] *= max(0.75, 1.0 - 0.08 * recent_hits)

        return scores / np.mean(scores)

    def model_summary(self) -> dict[str, Any]:
        """Return Ridge model diagnostics and coefficients."""
        coeffs = {}
        if self._is_fitted and self._ridge is not None:
            coeffs = {
                name: round(float(c), 4)
                for name, c in zip(self.FEATURE_NAMES, self._ridge.coef_)
            }
        return {
            "ridge_fitted": self._is_fitted,
            "train_samples": self._train_sample_count,
            "empirical_auto_share": round(self._empirical_auto_share, 4),
            "empirical_weekly_sales_krw": self._empirical_weekly_sales,
            "coefficients": coeffs,
        }
