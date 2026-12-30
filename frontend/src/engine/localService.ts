/**
 * Browser-side static data service mirroring backend/app/api/routes.py.
 * Loads static draws.json and runs all analytics locally with zero backend required.
 */

import type {
  AnalyzeComboResponse,
  BacktestResponse,
  CompareResponse,
  DrawRecord,
  NotableRound,
  OverviewResponse,
  SimplePickResponse,
  SimpleRecipeOptions,
} from '../types';
import { runWalkForwardBacktest } from './backtest';
import { PopularityModel } from './popularity';
import {
  ALL_MODEL_KEYS,
  compareStrategies,
  generateRecommendations,
  MODEL_CATALOG,
  type StrategyConfigInput,
} from './recommender';
import { roundTo } from './rng';
import { generateSimpleRecipePick } from './simpleRecipe';
import {
  analyzeCombinationStructure,
  chiSquareUniformityTest,
  computeBallStatistics,
  computeFilterDistributions,
  findBestHistoricalMatch,
} from './stats';
import {
  calcAfterTax,
  calcCombinationEv,
  DEFAULT_AUTO_SHARE,
  DEFAULT_WEEKLY_SALES_KRW,
} from './taxEv';

export interface StaticDatasetMeta {
  updated_at: string | null;
  first_round: number | null;
  latest_round: number | null;
  rounds_count: number;
}

interface RawStaticDrawsFile {
  updated_at?: string;
  first_round?: number | null;
  latest_round?: number | null;
  rounds_count?: number;
  draws?: Array<Omit<DrawRecord, 'numbers'> & { numbers?: number[] }>;
}

let cachedDraws: DrawRecord[] | null = null;
let cachedMeta: StaticDatasetMeta = {
  updated_at: null,
  first_round: null,
  latest_round: null,
  rounds_count: 0,
};
let cachedPopModel: PopularityModel | null = null;
let cachedOverview: OverviewResponse | null = null;
const backtestCache = new Map<string, BacktestResponse>();

export function normalizeRawDraws(
  rawList: ReadonlyArray<Omit<DrawRecord, 'numbers'> & { numbers?: number[] }>,
): DrawRecord[] {
  return rawList
    .map((d) => {
      const nums =
        Array.isArray(d.numbers) && d.numbers.length === 6
          ? [...d.numbers].sort((a, b) => a - b)
          : [d.n1, d.n2, d.n3, d.n4, d.n5, d.n6].sort((a, b) => a - b);
      return {
        ...d,
        n1: nums[0],
        n2: nums[1],
        n3: nums[2],
        n4: nums[3],
        n5: nums[4],
        n6: nums[5],
        numbers: nums,
      };
    })
    .sort((a, b) => a.round_no - b.round_no);
}

export function getStaticDatasetMeta(): StaticDatasetMeta {
  return cachedMeta;
}

export async function loadStaticDraws(forceReload = false): Promise<DrawRecord[]> {
  if (cachedDraws !== null && !forceReload) {
    return cachedDraws;
  }
  const baseUrl = import.meta.env.BASE_URL || '/';
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const url = forceReload
    ? `${normalizedBase}data/draws.json?t=${Date.now()}`
    : `${normalizedBase}data/draws.json`;

  const res = await fetch(url, { cache: forceReload ? 'no-store' : 'no-cache' });
  if (!res.ok) {
    throw new Error(`정적 당첨 데이터(draws.json)를 불러오지 못했습니다 (${res.status}).`);
  }
  const payload = (await res.json()) as RawStaticDrawsFile;
  const draws = normalizeRawDraws(payload.draws ?? []);
  if (draws.length === 0) {
    throw new Error('정적 당첨 데이터가 비어 있습니다.');
  }

  cachedDraws = draws;
  cachedMeta = {
    updated_at: payload.updated_at ?? null,
    first_round: draws[0].round_no,
    latest_round: draws[draws.length - 1].round_no,
    rounds_count: draws.length,
  };
  cachedPopModel = new PopularityModel().fit(draws);
  cachedOverview = null;
  backtestCache.clear();
  return draws;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function buildOverviewFromDraws(
  draws: readonly DrawRecord[],
  popModel?: PopularityModel,
): OverviewResponse {
  const activePop = popModel ?? new PopularityModel().fit(draws);
  const latest = draws.length > 0 ? draws[draws.length - 1] : null;
  const chi2 = chiSquareUniformityTest(draws);
  const evScores = activePop.ballEvScores();
  const balls = computeBallStatistics(draws, evScores);
  const distributions = computeFilterDistributions(draws);

  const dataSources: Record<string, number> = {};
  for (const d of draws) {
    const src = d.data_source || 'api';
    dataSources[src] = (dataSources[src] ?? 0) + 1;
  }

  const recent52 = draws.slice(-52);
  const sales52 = recent52.map((d) => d.total_sales).filter((v) => v > 0);
  const r1Prizes52 = recent52.map((d) => d.rank1_prize).filter((v) => v > 0);
  const r1Winners52 = recent52.map((d) => d.rank1_winners).filter((v) => v > 0);

  let totalAuto = 0;
  let totalManual = 0;
  let totalSemi = 0;
  for (const d of draws) {
    totalAuto += d.auto_winners || 0;
    totalManual += d.manual_winners || 0;
    totalSemi += d.semi_auto_winners || 0;
  }
  const totalTyped = totalAuto + totalManual + totalSemi;

  const mean = (arr: number[]): number =>
    arr.length > 0 ? arr.reduce((s, v) => s + v, 0) / arr.length : 0;

  const avgSales = sales52.length > 0 ? Math.round(mean(sales52)) : DEFAULT_WEEKLY_SALES_KRW;
  const avgR1Prize = r1Prizes52.length > 0 ? Math.round(mean(r1Prizes52)) : 2_100_000_000;
  const medianR1Prize =
    r1Prizes52.length > 0 ? Math.round(median(r1Prizes52)) : 2_100_000_000;

  const byRound = new Map<number, DrawRecord>();
  for (const d of draws) byRound.set(d.round_no, d);

  const notableRounds: NotableRound[] = [];
  for (const rno of [1019, 1128, 1208]) {
    const d = byRound.get(rno);
    if (d) {
      notableRounds.push({
        round_no: d.round_no,
        draw_date: d.draw_date,
        numbers: [...d.numbers],
        rank1_winners: d.rank1_winners,
        auto_winners: d.auto_winners,
        manual_winners: d.manual_winners,
        rank1_prize: d.rank1_prize,
        rank1_net_prize: calcAfterTax(d.rank1_prize).net_krw,
      });
    }
  }

  return {
    total_draws: draws.length,
    first_round: draws.length > 0 ? draws[0].round_no : null,
    latest_draw: latest,
    data_sources: dataSources,
    chi_square: chi2,
    balls,
    recent_52_summary: {
      rounds_count: recent52.length,
      avg_weekly_sales_krw: avgSales,
      avg_rank1_prize_krw: avgR1Prize,
      avg_rank1_net_krw: calcAfterTax(avgR1Prize).net_krw,
      median_rank1_prize_krw: medianR1Prize,
      avg_rank1_winners: r1Winners52.length > 0 ? roundTo(mean(r1Winners52), 2) : 0.0,
    },
    win_type_ratio: {
      auto_winners: totalAuto,
      manual_winners: totalManual,
      semi_auto_winners: totalSemi,
      auto_pct: totalTyped > 0 ? roundTo((100.0 * totalAuto) / totalTyped, 2) : 68.0,
      manual_pct: totalTyped > 0 ? roundTo((100.0 * totalManual) / totalTyped, 2) : 27.0,
      semi_auto_pct: totalTyped > 0 ? roundTo((100.0 * totalSemi) / totalTyped, 2) : 5.0,
    },
    popularity_model: activePop.modelSummary(),
    filter_distributions: distributions,
    notable_rounds: notableRounds,
    models: ALL_MODEL_KEYS.map((k) => MODEL_CATALOG[k]),
  };
}

export async function localFetchOverview(forceReload = false): Promise<OverviewResponse> {
  const draws = await loadStaticDraws(forceReload);
  if (!cachedOverview || forceReload) {
    cachedOverview = buildOverviewFromDraws(draws, cachedPopModel ?? undefined);
  }
  return cachedOverview;
}

export async function localCompareStrategies(
  strategyA: StrategyConfigInput,
  strategyB: StrategyConfigInput,
  nGames = 5,
): Promise<CompareResponse> {
  const draws = await loadStaticDraws();
  return compareStrategies(draws, strategyA, strategyB, {
    nGames,
    popularityModel: cachedPopModel,
  });
}

export async function localRecommend(
  payload: StrategyConfigInput & { n_games?: number },
) {
  const draws = await loadStaticDraws();
  return generateRecommendations(draws, {
    preset: payload.preset,
    customWeights: payload.weights,
    nGames: payload.n_games ?? 5,
    applyStructuralFilter: Boolean(payload.apply_structural_filter),
    popularityModel: cachedPopModel,
  });
}

export async function localAnalyzeCombo(numbers: number[]): Promise<AnalyzeComboResponse> {
  const draws = await loadStaticDraws();
  const popModel = cachedPopModel ?? new PopularityModel().fit(draws);
  const prevNumbers = draws.length > 0 ? draws[draws.length - 1].numbers : null;
  const structure = analyzeCombinationStructure(numbers, prevNumbers);
  const popularity = popModel.scoreCombination(numbers);
  const sales = popModel.empiricalWeeklySales || DEFAULT_WEEKLY_SALES_KRW;
  const autoShare = popModel.empiricalAutoShare || DEFAULT_AUTO_SHARE;
  const ev = calcCombinationEv(popularity.manual_mult, sales, autoShare);
  const bestMatch = findBestHistoricalMatch(numbers, draws);

  return {
    numbers: structure.numbers,
    theoretical_rank1_odds: '1 / 8,145,060',
    structure,
    popularity,
    ev,
    best_historical_match: bestMatch,
  };
}

export async function localFetchBacktest(
  startRound = 100,
  gamesPerRound = 5,
): Promise<BacktestResponse> {
  const draws = await loadStaticDraws();
  const latestRound = draws.length > 0 ? draws[draws.length - 1].round_no : 0;
  const key = `${latestRound}:${draws.length}:${startRound}:${gamesPerRound}`;

  const hit = backtestCache.get(key);
  if (hit) {
    return { ...hit, cached: true };
  }

  // Yield one tick so loading UI renders cleanly on mobile before computation
  await new Promise<void>((resolve) => {
    window.setTimeout(resolve, 0);
  });

  const computed = runWalkForwardBacktest(draws, {
    startRound,
    gamesPerRound,
  });
  backtestCache.set(key, computed);
  return { ...computed, cached: false };
}

export async function localSimplePick(
  options: Partial<SimpleRecipeOptions> = {},
): Promise<SimplePickResponse> {
  const draws = await loadStaticDraws();
  return generateSimpleRecipePick(draws, options, {
    popularityModel: cachedPopModel,
  });
}
