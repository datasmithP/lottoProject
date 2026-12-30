/**
 * 2026 Korean lottery income tax calculator and Farrell et al. (2000) mixed-choice EV model.
 * Faithful 1:1 TypeScript port of backend/app/analytics/tax_ev.py.
 */

import type { EvResult } from '../types';
import { roundTo } from './rng';
import { comb, TOTAL_COMBINATIONS } from './stats';

export const P_RANK1 = 1.0 / TOTAL_COMBINATIONS;
export const P_RANK2 = 6.0 / TOTAL_COMBINATIONS;
export const P_RANK3 = (comb(6, 5) * comb(38, 1)) / TOTAL_COMBINATIONS; // 228 / 8,145,060
export const P_RANK4 = (comb(6, 4) * comb(39, 2)) / TOTAL_COMBINATIONS; // 11,115 / 8,145,060
export const P_RANK5 = (comb(6, 3) * comb(39, 3)) / TOTAL_COMBINATIONS; // 182,780 / 8,145,060

export const RANK4_FIXED_PRIZE = 50_000;
export const RANK5_FIXED_PRIZE = 5_000;
export const TICKET_PRICE_KRW = 1_000;

export const DEFAULT_WEEKLY_SALES_KRW = 112_000_000_000;
export const DEFAULT_AUTO_SHARE = 0.68;

export interface AfterTaxResult {
  gross_krw: number;
  tax_krw: number;
  net_krw: number;
  effective_tax_rate_pct: number;
}

/**
 * Calculate 2026 Korean lottery after-tax payout.
 * - gross <= 2,000,000: tax-exempt (0 KRW)
 * - 2,000,000 < gross <= 300,000,000: 22% on (gross - 1,000)
 * - gross > 300,000,000: 22% on (300,000,000 - 1,000) + 33% on (gross - 300,000,000)
 */
export function calcAfterTax(grossKrw: number): AfterTaxResult {
  const gross = Math.max(0, Math.round(grossKrw));
  let tax: number;
  if (gross <= 2_000_000) {
    tax = 0;
  } else if (gross <= 300_000_000) {
    const taxable = gross - TICKET_PRICE_KRW;
    tax = Math.trunc(taxable * 0.22);
  } else {
    tax = Math.trunc((300_000_000 - TICKET_PRICE_KRW) * 0.22 + (gross - 300_000_000) * 0.33);
  }

  const net = gross - tax;
  const effRate = gross > 0 ? (100.0 * tax) / gross : 0.0;
  return {
    gross_krw: gross,
    tax_krw: tax,
    net_krw: net,
    effective_tax_rate_pct: roundTo(effRate, 2),
  };
}

function expectedParimutuelShare(poolKrw: number, lam: number): number {
  if (lam <= 1e-12) return poolKrw;
  return (poolKrw * (1.0 - Math.exp(-lam))) / lam;
}

export function calcCombinationEv(
  manualMult: number,
  weeklySalesKrw = DEFAULT_WEEKLY_SALES_KRW,
  autoShare = DEFAULT_AUTO_SHARE,
): EvResult {
  const clampedManualMult = Math.max(0.0, manualMult);
  const clampedAuto = Math.min(Math.max(autoShare, 0.0), 1.0);
  const sales = Math.max(1_000_000_000, Math.trunc(weeklySalesKrw));

  const alpha = clampedAuto * 1.0 + (1.0 - clampedAuto) * clampedManualMult;
  const totalGames = sales / TICKET_PRICE_KRW;

  const fixedEvPerTicket = P_RANK4 * RANK4_FIXED_PRIZE + P_RANK5 * RANK5_FIXED_PRIZE;
  const pariPool = Math.max(0.0, 0.5 * sales - totalGames * fixedEvPerTicket);

  const p1Pool = 0.75 * pariPool;
  const p2Pool = 0.125 * pariPool;
  const p3Pool = 0.125 * pariPool;

  const lambda1 = totalGames * P_RANK1 * alpha;
  const lambda2 = totalGames * P_RANK2 * alpha;
  const lambda3 = totalGames * P_RANK3 * alpha;

  const expR1Gross = expectedParimutuelShare(p1Pool, lambda1);
  const expR2Gross = expectedParimutuelShare(p2Pool, lambda2);
  const expR3Gross = expectedParimutuelShare(p3Pool, lambda3);

  const r1Tax = calcAfterTax(Math.round(expR1Gross));
  const r2Tax = calcAfterTax(Math.round(expR2Gross));
  const r3Tax = calcAfterTax(Math.round(expR3Gross));

  const evGross =
    P_RANK1 * expR1Gross + P_RANK2 * expR2Gross + P_RANK3 * expR3Gross + fixedEvPerTicket;
  const evNet =
    P_RANK1 * r1Tax.net_krw + P_RANK2 * r2Tax.net_krw + P_RANK3 * r3Tax.net_krw + fixedEvPerTicket;

  const baseLam1 = totalGames * P_RANK1;
  const baseLam2 = totalGames * P_RANK2;
  const baseLam3 = totalGames * P_RANK3;
  const baseEvGross =
    P_RANK1 * expectedParimutuelShare(p1Pool, baseLam1) +
    P_RANK2 * expectedParimutuelShare(p2Pool, baseLam2) +
    P_RANK3 * expectedParimutuelShare(p3Pool, baseLam3) +
    fixedEvPerTicket;

  const evVsUniformPct = baseEvGross > 0 ? (evGross / baseEvGross - 1.0) * 100.0 : 0.0;

  return {
    theoretical_rank1_probability: P_RANK1,
    theoretical_rank1_odds_label: '1 / 8,145,060',
    manual_mult: roundTo(clampedManualMult, 4),
    alpha: roundTo(alpha, 4),
    auto_share: roundTo(clampedAuto, 4),
    weekly_sales_krw: sales,
    rank1_pool_krw: Math.round(p1Pool),
    expected_rank1_cowinners: roundTo(lambda1, 2),
    expected_rank1_gross_krw: r1Tax.gross_krw,
    expected_rank1_tax_krw: r1Tax.tax_krw,
    expected_rank1_net_krw: r1Tax.net_krw,
    expected_rank2_gross_krw: r2Tax.gross_krw,
    expected_rank3_gross_krw: r3Tax.gross_krw,
    ev_gross_per_1000: roundTo(evGross, 2),
    ev_net_per_1000: roundTo(evNet, 2),
    uniform_baseline_ev_gross: roundTo(baseEvGross, 2),
    ev_vs_uniform_pct: roundTo(evVsUniformPct, 2),
  };
}
