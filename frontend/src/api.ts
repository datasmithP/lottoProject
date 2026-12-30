import {
  getStaticDatasetMeta,
  localAnalyzeCombo,
  localCompareStrategies,
  localFetchBacktest,
  localFetchOverview,
  localRecommend,
  localSimplePick,
  type StaticDatasetMeta,
} from './engine/localService';
import type {
  AnalyzeComboResponse,
  BacktestResponse,
  CompareResponse,
  FactorWeights,
  OverviewResponse,
  SimplePickResponse,
  SimpleRecipeOptions,
  StrategyResult,
  SyncResponse,
} from './types';

export type DataMode = 'api' | 'static';

const CONFIGURED_MODE = (
  (import.meta.env.VITE_DATA_MODE as string | undefined) ?? 'auto'
).toLowerCase();

const API_BASE = ((import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '').replace(
  /\/+$/,
  '',
);

let activeMode: DataMode = CONFIGURED_MODE === 'static' ? 'static' : 'api';

export function getActiveDataMode(): DataMode {
  return activeMode;
}

export function getStaticDatasetInfo(): StaticDatasetMeta {
  return getStaticDatasetMeta();
}

async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const url = `${API_BASE}${path}`;
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers ?? {}),
    },
    ...options,
  });

  if (!res.ok) {
    let message = `API 요청 실패 (${res.status})`;
    try {
      const errBody = await res.json();
      if (typeof errBody?.detail === 'string') {
        message = errBody.detail;
      } else if (errBody?.detail?.message) {
        message = errBody.detail.message;
      }
    } catch {
      // ignore JSON parse failure on non-JSON error
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export async function fetchOverview(forceReload = false): Promise<OverviewResponse> {
  if (CONFIGURED_MODE === 'static' || activeMode === 'static') {
    activeMode = 'static';
    return localFetchOverview(forceReload);
  }

  try {
    return await apiFetch<OverviewResponse>('/api/stats/overview');
  } catch (err) {
    if (CONFIGURED_MODE === 'api') {
      throw err;
    }
    // Seamless static fallback when no local FastAPI backend is reachable
    activeMode = 'static';
    return localFetchOverview(forceReload);
  }
}

export async function reloadStaticDataset(): Promise<OverviewResponse> {
  activeMode = 'static';
  return localFetchOverview(true);
}

export function triggerSync(mode: 'latest' | 'full'): Promise<SyncResponse> {
  if (activeMode === 'static') {
    return Promise.reject(
      new Error('정적 웹 모드에서는 매주 토요일 자동 갱신으로 당첨 데이터가 업데이트됩니다.'),
    );
  }
  return apiFetch<SyncResponse>('/api/sync', {
    method: 'POST',
    body: JSON.stringify({ mode }),
  });
}

export interface StrategyPayload {
  preset?: string | null;
  weights?: FactorWeights | null;
  apply_structural_filter?: boolean;
}

export function compareStrategiesApi(
  strategyA: StrategyPayload,
  strategyB: StrategyPayload,
  nGames = 5,
): Promise<CompareResponse> {
  if (activeMode === 'static') {
    return localCompareStrategies(strategyA, strategyB, nGames);
  }
  return apiFetch<CompareResponse>('/api/compare', {
    method: 'POST',
    body: JSON.stringify({
      strategy_a: strategyA,
      strategy_b: strategyB,
      n_games: nGames,
    }),
  });
}

export function recommendApi(
  payload: StrategyPayload & { n_games?: number },
): Promise<StrategyResult> {
  if (activeMode === 'static') {
    return localRecommend(payload);
  }
  return apiFetch<StrategyResult>('/api/recommend', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function analyzeComboApi(numbers: number[]): Promise<AnalyzeComboResponse> {
  if (activeMode === 'static') {
    return localAnalyzeCombo(numbers);
  }
  return apiFetch<AnalyzeComboResponse>('/api/analyze-combo', {
    method: 'POST',
    body: JSON.stringify({ numbers }),
  });
}

export function fetchBacktest(startRound = 100, gamesPerRound = 5): Promise<BacktestResponse> {
  if (activeMode === 'static') {
    return localFetchBacktest(startRound, gamesPerRound);
  }
  return apiFetch<BacktestResponse>(
    `/api/backtest?start_round=${encodeURIComponent(startRound)}&games_per_round=${encodeURIComponent(gamesPerRound)}`,
  );
}

export function simplePickApi(
  options: Partial<SimpleRecipeOptions> = {},
): Promise<SimplePickResponse> {
  if (activeMode === 'static') {
    return localSimplePick(options);
  }
  return apiFetch<SimplePickResponse>('/api/simple-pick', {
    method: 'POST',
    body: JSON.stringify(options),
  });
}

export function formatKrwEok(krw: number): string {
  if (!Number.isFinite(krw)) return '-';
  const abs = Math.abs(krw);
  const sign = krw < 0 ? '-' : '';
  if (abs >= 100_000_000) {
    return `${sign}${(abs / 100_000_000).toFixed(2)}억 원`;
  }
  if (abs >= 10_000) {
    return `${sign}${Math.round(abs / 10_000).toLocaleString('ko-KR')}만 원`;
  }
  return `${sign}${Math.round(abs).toLocaleString('ko-KR')}원`;
}

export function formatDateYmd(ymd: string | null | undefined): string {
  if (!ymd || ymd.length < 8) return '-';
  return `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
}

export function formatIsoDateTimeKst(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')} KST`;
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}
