"""2026 Korean lottery income tax calculator and Farrell et al. (2000) mixed-choice EV model."""

from __future__ import annotations

import math
from typing import Any

from app.analytics.stats import TOTAL_COMBINATIONS

# Exact Lotto 6/45 prize tier probabilities
P_RANK1: float = 1.0 / TOTAL_COMBINATIONS
P_RANK2: float = 6.0 / TOTAL_COMBINATIONS
P_RANK3: float = (math.comb(6, 5) * math.comb(38, 1)) / TOTAL_COMBINATIONS  # 228 / 8,145,060
P_RANK4: float = (math.comb(6, 4) * math.comb(39, 2)) / TOTAL_COMBINATIONS  # 11,115 / 8,145,060
P_RANK5: float = (math.comb(6, 3) * math.comb(39, 3)) / TOTAL_COMBINATIONS  # 182,780 / 8,145,060

RANK4_FIXED_PRIZE: int = 50_000
RANK5_FIXED_PRIZE: int = 5_000
TICKET_PRICE_KRW: int = 1_000

DEFAULT_WEEKLY_SALES_KRW: int = 112_000_000_000
DEFAULT_AUTO_SHARE: float = 0.68


def calc_after_tax(gross_krw: int) -> dict[str, Any]:
    """Calculate 2026 Korean lottery after-tax payout.

    Rules (2026 Income Tax Act):
    - gross_krw <= 2,000,000: tax-exempt (0 KRW tax)
    - 2,000,000 < gross_krw <= 300,000,000: 22% (20% income + 2% local) on (gross_krw - 1,000)
    - gross_krw > 300,000,000: 22% on (300,000,000 - 1,000) + 33% on (gross_krw - 300,000,000)
    """
    gross = max(0, int(round(gross_krw)))
    if gross <= 2_000_000:
        tax = 0
    elif gross <= 300_000_000:
        taxable = gross - TICKET_PRICE_KRW
        tax = int(taxable * 0.22)
    else:
        tax = int((300_000_000 - TICKET_PRICE_KRW) * 0.22 + (gross - 300_000_000) * 0.33)

    net = gross - tax
    eff_rate = (100.0 * tax / gross) if gross > 0 else 0.0
    return {
        "gross_krw": gross,
        "tax_krw": tax,
        "net_krw": net,
        "effective_tax_rate_pct": round(eff_rate, 2),
    }


def _expected_parimutuel_share(pool_krw: float, lam: float) -> float:
    """Expected payout upon winning given Poisson(lam) other co-winners: P * (1 - exp(-lam)) / lam."""
    if lam <= 1e-12:
        return pool_krw
    return pool_krw * (1.0 - math.exp(-lam)) / lam


def calc_combination_ev(
    manual_mult: float,
    weekly_sales_krw: int = DEFAULT_WEEKLY_SALES_KRW,
    auto_share: float = DEFAULT_AUTO_SHARE,
) -> dict[str, Any]:
    """Compute mixed-choice expected payout and EV per 1,000 KRW game.

    Args:
        manual_mult: Relative manual-selection popularity multiplier (1.0 = average manual combo,
                     < 1.0 = unpopular / anti-popularity, > 1.0 = popular / crowded).
        weekly_sales_krw: Weekly total ticket sales in KRW.
        auto_share: Fraction of tickets purchased uniformly at random (Auto ~ 0.68 in Korea).
    """
    clamped_manual_mult = max(0.0, float(manual_mult))
    clamped_auto = min(max(float(auto_share), 0.0), 1.0)
    sales = max(1_000_000_000, int(weekly_sales_krw))

    # Effective popularity multiplier alpha = b * 1 + (1 - b) * manual_mult
    alpha = clamped_auto * 1.0 + (1.0 - clamped_auto) * clamped_manual_mult
    total_games = sales / float(TICKET_PRICE_KRW)

    fixed_ev_per_ticket = P_RANK4 * RANK4_FIXED_PRIZE + P_RANK5 * RANK5_FIXED_PRIZE
    pari_pool = max(0.0, 0.5 * sales - total_games * fixed_ev_per_ticket)

    p1_pool = 0.75 * pari_pool
    p2_pool = 0.125 * pari_pool
    p3_pool = 0.125 * pari_pool

    lambda1 = (total_games * P_RANK1) * alpha
    lambda2 = (total_games * P_RANK2) * alpha
    lambda3 = (total_games * P_RANK3) * alpha

    exp_r1_gross = _expected_parimutuel_share(p1_pool, lambda1)
    exp_r2_gross = _expected_parimutuel_share(p2_pool, lambda2)
    exp_r3_gross = _expected_parimutuel_share(p3_pool, lambda3)

    r1_tax_info = calc_after_tax(round(exp_r1_gross))
    r2_tax_info = calc_after_tax(round(exp_r2_gross))
    r3_tax_info = calc_after_tax(round(exp_r3_gross))

    ev_gross = (
        P_RANK1 * exp_r1_gross
        + P_RANK2 * exp_r2_gross
        + P_RANK3 * exp_r3_gross
        + fixed_ev_per_ticket
    )
    ev_net = (
        P_RANK1 * r1_tax_info["net_krw"]
        + P_RANK2 * r2_tax_info["net_krw"]
        + P_RANK3 * r3_tax_info["net_krw"]
        + fixed_ev_per_ticket
    )

    # Uniform baseline (alpha = 1.0) reference EV
    base_lam1 = total_games * P_RANK1
    base_lam2 = total_games * P_RANK2
    base_lam3 = total_games * P_RANK3
    base_ev_gross = (
        P_RANK1 * _expected_parimutuel_share(p1_pool, base_lam1)
        + P_RANK2 * _expected_parimutuel_share(p2_pool, base_lam2)
        + P_RANK3 * _expected_parimutuel_share(p3_pool, base_lam3)
        + fixed_ev_per_ticket
    )
    ev_vs_uniform_pct = ((ev_gross / base_ev_gross) - 1.0) * 100.0 if base_ev_gross > 0 else 0.0

    return {
        "theoretical_rank1_probability": P_RANK1,
        "theoretical_rank1_odds_label": "1 / 8,145,060",
        "manual_mult": round(clamped_manual_mult, 4),
        "alpha": round(alpha, 4),
        "auto_share": round(clamped_auto, 4),
        "weekly_sales_krw": sales,
        "rank1_pool_krw": round(p1_pool),
        "expected_rank1_cowinners": round(lambda1, 2),
        "expected_rank1_gross_krw": r1_tax_info["gross_krw"],
        "expected_rank1_tax_krw": r1_tax_info["tax_krw"],
        "expected_rank1_net_krw": r1_tax_info["net_krw"],
        "expected_rank2_gross_krw": r2_tax_info["gross_krw"],
        "expected_rank3_gross_krw": r3_tax_info["gross_krw"],
        "ev_gross_per_1000": round(ev_gross, 2),
        "ev_net_per_1000": round(ev_net, 2),
        "uniform_baseline_ev_gross": round(base_ev_gross, 2),
        "ev_vs_uniform_pct": round(ev_vs_uniform_pct, 2),
    }
