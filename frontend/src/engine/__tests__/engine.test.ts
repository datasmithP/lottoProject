import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { DrawRecord } from '../../types';
import { runWalkForwardBacktest } from '../backtest';
import { buildOverviewFromDraws, normalizeRawDraws } from '../localService';
import { PopularityModel } from '../popularity';
import {
  ALL_MODEL_KEYS,
  compareStrategies,
  computeFactorVectors,
  generateRecommendations,
} from '../recommender';
import { computeRecentRepeatNumbers, generateSimpleRecipePick } from '../simpleRecipe';
import {
  analyzeCombinationStructure,
  calcAcValue,
  chiSquareUniformityTest,
  comb,
  computeBallStatistics,
  computeFilterDistributions,
  EXACT_AC_COUNTS,
  EXACT_HAS_CONSEC_COUNT,
  EXACT_NO_CONSEC_COUNT,
  EXACT_ODD_COUNTS,
  RANK1_PROBABILITY,
  slipCoords,
  TOTAL_COMBINATIONS,
} from '../stats';
import {
  calcAfterTax,
  calcCombinationEv,
  DEFAULT_AUTO_SHARE,
  DEFAULT_WEEKLY_SALES_KRW,
} from '../taxEv';

function loadDrawsFile(relFromRepoRoot: string): DrawRecord[] {
  const fullPath = resolve(__dirname, '../../../../', relFromRepoRoot);
  const raw = JSON.parse(readFileSync(fullPath, 'utf-8')) as {
    draws: Array<Omit<DrawRecord, 'numbers'> & { numbers?: number[] }>;
  };
  return normalizeRawDraws(raw.draws);
}

const seedDraws = loadDrawsFile('backend/data/sample_draws.json');
const fullDraws = loadDrawsFile('frontend/public/data/draws.json');
// Frozen 1..1252 slice for exact Python (scipy/sklearn) golden numerical parity across weekly updates
const goldenDraws1252 = fullDraws.filter((d) => d.round_no <= 1252);

describe('Combinatorial math & AC value invariants', () => {
  it('matches exact C(45,6) and exhaustive combinatorial identities', () => {
    expect(TOTAL_COMBINATIONS).toBe(8_145_060);
    expect(comb(45, 6)).toBe(8_145_060);
    expect(RANK1_PROBABILITY).toBeCloseTo(1 / 8_145_060, 15);

    const acTotal = Object.values(EXACT_AC_COUNTS).reduce((a, b) => a + b, 0);
    expect(acTotal).toBe(TOTAL_COMBINATIONS);
    const ac3To5 = EXACT_AC_COUNTS[3] + EXACT_AC_COUNTS[4] + EXACT_AC_COUNTS[5];
    const ac7To10 =
      EXACT_AC_COUNTS[7] + EXACT_AC_COUNTS[8] + EXACT_AC_COUNTS[9] + EXACT_AC_COUNTS[10];
    expect(ac3To5).toBe(369_751);
    expect(ac7To10).toBe(6_943_080);
    expect(EXACT_AC_COUNTS[8]).toBe(2_675_680);
    expect((100 * ac3To5) / TOTAL_COMBINATIONS).toBeCloseTo(4.54, 2);
    expect((100 * ac7To10) / TOTAL_COMBINATIONS).toBeCloseTo(85.24, 2);

    expect(EXACT_NO_CONSEC_COUNT).toBe(3_838_380);
    expect(EXACT_HAS_CONSEC_COUNT).toBe(4_306_680);
    expect(EXACT_NO_CONSEC_COUNT + EXACT_HAS_CONSEC_COUNT).toBe(TOTAL_COMBINATIONS);

    const oddTotal = Object.values(EXACT_ODD_COUNTS).reduce((a, b) => a + b, 0);
    expect(oddTotal).toBe(TOTAL_COMBINATIONS);
  });

  it('computes exact AC values and validates inputs', () => {
    expect(calcAcValue([1, 2, 3, 4, 5, 6])).toBe(0);
    expect(calcAcValue([5, 10, 15, 20, 25, 30])).toBe(0);
    expect(calcAcValue([1, 5, 8, 16, 28, 33])).toBe(10);
    expect(calcAcValue([33, 1, 28, 8, 16, 5])).toBe(10);
    expect(calcAcValue([1, 2, 3, 4, 5, 10])).toBe(4);

    expect(() => calcAcValue([1, 2, 3, 4, 5])).toThrow();
    expect(() => calcAcValue([1, 1, 2, 3, 4, 5])).toThrow();
    expect(() => calcAcValue([0, 2, 3, 4, 5, 6])).toThrow();
  });

  it('computes 7x7 slip coordinates and combination structure', () => {
    expect(slipCoords(1)).toEqual([0, 0]);
    expect(slipCoords(7)).toEqual([0, 6]);
    expect(slipCoords(8)).toEqual([1, 0]);
    expect(slipCoords(45)).toEqual([6, 2]);

    const anatomy = analyzeCombinationStructure(
      [1, 5, 8, 16, 28, 33],
      [5, 10, 16, 22, 30, 44],
    );
    expect(anatomy.total_sum).toBe(91);
    expect(anatomy.sum_in_common_band).toBe(false);
    expect(anatomy.odd_count).toBe(3);
    expect(anatomy.even_count).toBe(3);
    expect(anatomy.birthday_count).toBe(5);
    expect(anatomy.high_above_31_count).toBe(1);
    expect(anatomy.ac_value).toBe(10);
    expect(anatomy.carryover_count).toBe(2);
    expect(anatomy.consecutive_pairs).toBe(0);
  });
});

describe('2026 Korean tax law & Farrell (2000) mixed-choice EV', () => {
  it('matches exact 2026 tax brackets including Round #1128 benchmark', () => {
    const exempt = calcAfterTax(2_000_000);
    expect(exempt.tax_krw).toBe(0);
    expect(exempt.net_krw).toBe(2_000_000);

    const mid = calcAfterTax(50_000_000);
    const expectedMidTax = Math.trunc((50_000_000 - 1_000) * 0.22);
    expect(mid.tax_krw).toBe(expectedMidTax);
    expect(mid.net_krw).toBe(50_000_000 - expectedMidTax);

    // AGENTS.md mandatory invariant: Round #1128 gross 419,930,000 -> net 314,353,320
    const r1128 = calcAfterTax(419_930_000);
    expect(r1128.net_krw).toBe(314_353_320);
    expect(r1128.tax_krw).toBe(105_576_680);
  });

  it('matches uniform baseline EV 500.0 and >=5x anti-popular net defense', () => {
    const uniform = calcCombinationEv(1.0, DEFAULT_WEEKLY_SALES_KRW, DEFAULT_AUTO_SHARE);
    expect(uniform.alpha).toBe(1.0);
    expect(uniform.ev_gross_per_1000).toBeCloseTo(500.0, 1);

    const anti = calcCombinationEv(0.2, DEFAULT_WEEKLY_SALES_KRW, DEFAULT_AUTO_SHARE);
    expect(anti.alpha).toBeLessThan(1.0);
    expect(anti.ev_gross_per_1000).toBeGreaterThan(580.0);
    expect(anti.expected_rank1_net_krw).toBeGreaterThan(uniform.expected_rank1_net_krw);

    const crowded = calcCombinationEv(12.0, DEFAULT_WEEKLY_SALES_KRW, DEFAULT_AUTO_SHARE);
    expect(crowded.alpha).toBeGreaterThan(4.0);
    expect(crowded.ev_gross_per_1000).toBeLessThan(270.0);
    expect(anti.expected_rank1_net_krw / crowded.expected_rank1_net_krw).toBeGreaterThanOrEqual(5.0);
  });
});

describe('Cross-language numerical parity with Python (scipy & scikit-learn) on 1..1,252 golden slice', () => {
  it('matches scipy.stats.chisquare (df=44) exactly on rounds 1..1,252', () => {
    expect(goldenDraws1252.length).toBe(1252);
    const chi2 = chiSquareUniformityTest(goldenDraws1252);
    expect(chi2.df).toBe(44);
    expect(chi2.total_draws).toBe(1252);
    expect(chi2.statistic).toBeCloseTo(29.1781, 4);
    expect(chi2.p_value).toBeCloseTo(0.9582, 4);
    expect(chi2.critical_value_005).toBeCloseTo(60.481, 3);
    expect(chi2.is_consistent_with_uniform).toBe(true);
    expect(chi2.expected_per_ball).toBe(166.93);

    const balls = computeBallStatistics(goldenDraws1252);
    expect(balls.length).toBe(45);
    expect(balls.reduce((s, b) => s + b.count, 0)).toBe(6 * goldenDraws1252.length);

    const dist = computeFilterDistributions(goldenDraws1252);
    expect(dist.ac_distribution.length).toBe(11);
    expect(dist.odd_even_distribution.length).toBe(7);
    expect(dist.carryover_distribution.length).toBe(7);
  });

  it('matches sklearn.linear_model.Ridge(alpha=12.0) coefficients and popularity scores exactly', () => {
    const pm = new PopularityModel().fit(goldenDraws1252);
    const summary = pm.modelSummary();
    expect(summary.ridge_fitted).toBe(true);
    expect(summary.train_samples).toBe(988);
    expect(summary.empirical_auto_share).toBeCloseTo(0.6632, 4);
    expect(summary.empirical_weekly_sales_krw).toBe(121375667654);

    // Exact Python sklearn.linear_model.Ridge golden coefficients
    expect(summary.coefficients.birthday_count).toBeCloseTo(0.0363, 4);
    expect(summary.coefficients.high_above_31_count).toBeCloseTo(-0.0363, 4);
    expect(summary.coefficients.low_ac_flag).toBeCloseTo(0.309, 4);
    expect(summary.coefficients.ac_value).toBeCloseTo(0.0136, 4);
    expect(summary.coefficients.slip_max_line).toBeCloseTo(-0.0069, 4);
    expect(summary.coefficients.ending_digit_max_repeat).toBeCloseTo(0.0825, 4);
    expect(summary.coefficients.lucky_mult7_count).toBeCloseTo(-0.0115, 4);
    expect(summary.coefficients.zero_consecutive_flag).toBeCloseTo(0.2206, 4);
    expect(summary.coefficients.recent5_max_overlap).toBeCloseTo(0.0127, 4);

    // Exact Python PopularityModel combination scores
    const crowded = pm.scoreCombination([1, 2, 3, 4, 5, 6]);
    const r1128 = pm.scoreCombination([1, 5, 8, 16, 28, 33]);
    const unpop = pm.scoreCombination([19, 27, 34, 35, 41, 44]);

    expect(crowded.manual_mult).toBeCloseTo(4.6632, 3);
    expect(crowded.ridge_mult).toBeCloseTo(0.806, 3);
    expect(r1128.manual_mult).toBeCloseTo(1.5333, 3);
    expect(r1128.ridge_mult).toBeCloseTo(0.8788, 3);
    expect(unpop.manual_mult).toBeCloseTo(0.4392, 3);
    expect(unpop.ridge_mult).toBeCloseTo(0.5473, 3);
    expect(crowded.manual_mult).toBeGreaterThan(r1128.manual_mult);
    expect(r1128.manual_mult).toBeGreaterThan(unpop.manual_mult);
  });

  it('matches Python 6-factor ball weight vectors to 5+ decimal places', () => {
    const pm = new PopularityModel().fit(goldenDraws1252);
    const vecs = computeFactorVectors(goldenDraws1252, pm);
    for (const k of ALL_MODEL_KEYS) {
      const mean = vecs[k].reduce((s, v) => s + v, 0) / 45;
      expect(mean).toBeCloseTo(1.0, 6);
    }
    expect(vecs.bayesian_dirichlet[0]).toBeCloseTo(1.027104, 5);
    expect(vecs.bayesian_dirichlet[44]).toBeCloseTo(1.053852, 5);
    expect(vecs.ewma_hot[0]).toBeCloseTo(1.06902, 5);
    expect(vecs.ewma_hot[44]).toBeCloseTo(0.969663, 5);
    expect(vecs.cold_reversion[0]).toBeCloseTo(0.791893, 5);
    expect(vecs.cold_reversion[44]).toBeCloseTo(0.638894, 5);
    expect(vecs.cooccurrence_markov[0]).toBeCloseTo(1.102269, 5);
    expect(vecs.cooccurrence_markov[44]).toBeCloseTo(1.049008, 5);
    expect(vecs.ev_anti_popularity[0]).toBeCloseTo(0.766516, 5);
    expect(vecs.ev_anti_popularity[44]).toBeCloseTo(1.32224, 5);
  });
});

describe('Recommender, Strategy Comparison, Overview, and Strict Walk-Forward Backtest', () => {
  it('generates valid recommendations for all 6 models and EV beats uniform while avoiding >=5 historical overlap', () => {
    const pm = new PopularityModel().fit(seedDraws);
    for (const preset of ALL_MODEL_KEYS) {
      const res = generateRecommendations(seedDraws, {
        preset,
        nGames: 5,
        nCandidates: 2_000,
        seed: 12345,
        popularityModel: pm,
      });
      expect(res.games.length).toBe(5);
      expect(res.ball_weights.length).toBe(45);
      for (const g of res.games) {
        expect(g.numbers.length).toBe(6);
        expect(g.ev.theoretical_rank1_odds_label).toBe('1 / 8,145,060');
      }
    }

    const evRes = generateRecommendations(seedDraws, {
      preset: 'ev_anti_popularity',
      nGames: 5,
      nCandidates: 10_000,
      seed: 99,
      popularityModel: pm,
    });
    const uniRes = generateRecommendations(seedDraws, {
      preset: 'uniform_baseline',
      nGames: 5,
      seed: 99,
      popularityModel: pm,
    });
    expect(evRes.rejection_sampling_applied).toBe(true);
    expect(evRes.summary.avg_alpha).toBeLessThan(uniRes.summary.avg_alpha);
    expect(evRes.summary.avg_ev_gross_per_1000).toBeGreaterThan(
      uniRes.summary.avg_ev_gross_per_1000,
    );
    expect(evRes.summary.avg_expected_rank1_net_krw).toBeGreaterThan(
      uniRes.summary.avg_expected_rank1_net_krw,
    );

    const histSets = seedDraws.map((d) => new Set(d.numbers));
    for (const g of evRes.games) {
      for (const hs of histSets) {
        const ov = g.numbers.filter((x) => hs.has(x)).length;
        expect(ov).toBeLessThan(5);
      }
    }

    const cmp = compareStrategies(
      seedDraws,
      { preset: 'ewma_hot' },
      { preset: 'ev_anti_popularity' },
      { nGames: 5, nCandidates: 2_000, seed: 42 },
    );
    expect(cmp.ball_comparison.length).toBe(45);
    expect(cmp.comparison_delta.ev_gross_diff_b_minus_a).toBeGreaterThan(0);
    expect(cmp.comparison_delta.alpha_diff_b_minus_a).toBeLessThan(0);
  });

  it('builds complete OverviewResponse from live draws.json including landmark rounds', () => {
    const overview = buildOverviewFromDraws(fullDraws);
    expect(overview.total_draws).toBeGreaterThanOrEqual(1252);
    expect(overview.first_round).toBe(1);
    expect(overview.latest_draw?.round_no).toBeGreaterThanOrEqual(1252);
    expect(overview.notable_rounds.map((r) => r.round_no)).toEqual([1019, 1128, 1208]);
    expect(overview.models.length).toBe(6);
  });

  it('runs strict expanding-window walk-forward backtest with zero future data leakage', () => {
    const auditLog: Array<[number, number]> = [];
    const bt = runWalkForwardBacktest(seedDraws, {
      startRound: 100,
      gamesPerRound: 5,
      seed: 2026,
      evCandidatesPerRound: 120,
      auditCallback: (targetRound, maxTrainRound) => {
        expect(maxTrainRound).toBeLessThan(targetRound);
        auditLog.push([targetRound, maxTrainRound]);
      },
    });

    expect(bt.leakage_check_passed).toBe(true);
    expect(bt.evaluated_rounds).toBe(150);
    expect(auditLog.length).toBe(150);
    expect(bt.strategies.length).toBe(6);

    const byKey = Object.fromEntries(bt.strategies.map((s) => [s.key, s]));
    for (const s of bt.strategies) {
      expect(s.total_games).toBe(150 * 5);
      expect(s.avg_matches).toBeGreaterThanOrEqual(0.55);
      expect(s.avg_matches).toBeLessThanOrEqual(1.05);
    }
    expect(byKey.ev_anti_popularity.avg_alpha).toBeLessThan(byKey.uniform_baseline.avg_alpha);
    expect(byKey.ev_anti_popularity.avg_ev_gross_per_1000).toBeGreaterThan(
      byKey.uniform_baseline.avg_ev_gross_per_1000,
    );
  });

  it('runs full live-dataset walk-forward backtest (101..latest) cleanly with zero leakage', () => {
    const latestRound = fullDraws[fullDraws.length - 1].round_no;
    const bt = runWalkForwardBacktest(fullDraws, {
      startRound: 100,
      gamesPerRound: 5,
      seed: 20260101,
    });
    expect(bt.leakage_check_passed).toBe(true);
    expect(bt.first_evaluated_round).toBe(101);
    expect(bt.last_evaluated_round).toBe(latestRound);
    expect(bt.evaluated_rounds).toBe(fullDraws.length - 100);
    const byKey = Object.fromEntries(bt.strategies.map((s) => [s.key, s]));
    expect(byKey.ev_anti_popularity.avg_ev_gross_per_1000).toBeGreaterThan(
      byKey.uniform_baseline.avg_ev_gross_per_1000,
    );
  });

  it('generates Simple 1-Combo Recipe pick respecting all active filters', () => {
    const { consecutiveStreak, recent3Repeats } = computeRecentRepeatNumbers(fullDraws);
    expect(consecutiveStreak.every((n) => recent3Repeats.includes(n))).toBe(true);
    // Verify round 1255 & 1256 streak (#23) when latest is 1256
    if (fullDraws[fullDraws.length - 1].round_no === 1256) {
      expect(consecutiveStreak).toContain(23);
    }

    const pick = generateSimpleRecipePick(
      fullDraws,
      {
        exclude_past_overlap: true,
        exclude_recent_repeat: true,
        avoid_crowded_patterns: true,
        balanced_structure: true,
      },
      { seed: 20261230 },
    );
    const nums = pick.game.numbers;
    expect(nums.length).toBe(6);
    expect(pick.game.ev.theoretical_rank1_odds_label).toBe('1 / 8,145,060');

    // Excludes recent consecutive/repeat numbers
    for (const ex of pick.excluded_numbers) {
      expect(nums).not.toContain(ex);
    }
    // Excludes all historical >=5 overlap (including exact 6-number past winners)
    expect(pick.game.best_historical_match.max_match_count).toBeLessThan(5);
    // Balanced sum 100..175 & odd 2..4
    const totalSum = nums.reduce((a, b) => a + b, 0);
    const oddCnt = nums.filter((n) => n % 2 === 1).length;
    expect(totalSum).toBeGreaterThanOrEqual(100);
    expect(totalSum).toBeLessThanOrEqual(175);
    expect(oddCnt).toBeGreaterThanOrEqual(2);
    expect(oddCnt).toBeLessThanOrEqual(4);
    // EV meaningfully above 500 uniform baseline
    expect(pick.plain_summary.ev_gross_per_1000).toBeGreaterThan(540);
    expect(pick.plain_summary.defense_multiple).toBeGreaterThanOrEqual(4.0);
  });
});
