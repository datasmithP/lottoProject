import type {
  AnalyzeComboResponse,
  BacktestResponse,
  CompareResponse,
  FactorWeights,
  OverviewResponse,
  StrategyResult,
  SyncResponse,
} from './types';

async function apiFetch<T>(url: string, options?: RequestInit): Promise<T> {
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

export function fetchOverview(): Promise<OverviewResponse> {
  return apiFetch<OverviewResponse>('/api/stats/overview');
}

export function triggerSync(mode: 'latest' | 'full'): Promise<SyncResponse> {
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
  return apiFetch<StrategyResult>('/api/recommend', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function analyzeComboApi(numbers: number[]): Promise<AnalyzeComboResponse> {
  return apiFetch<AnalyzeComboResponse>('/api/analyze-combo', {
    method: 'POST',
    body: JSON.stringify({ numbers }),
  });
}

export function fetchBacktest(startRound = 100, gamesPerRound = 5): Promise<BacktestResponse> {
  return apiFetch<BacktestResponse>(
    `/api/backtest?start_round=${encodeURIComponent(startRound)}&games_per_round=${encodeURIComponent(gamesPerRound)}`,
  );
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
