import React from 'react';
import { RefreshCw, ShieldCheck, AlertTriangle, Database, Plus } from 'lucide-react';
import type { OverviewResponse, SyncResponse } from '../types';
import { formatDateYmd, formatKrwEok } from '../api';
import { LottoBall } from './LottoBall';

interface RandomnessBannerProps {
  overview: OverviewResponse;
  syncing: boolean;
  syncStatus: { type: 'success' | 'error'; message: string; detail?: SyncResponse } | null;
  onSync: (mode: 'latest' | 'full') => void;
}

export const RandomnessBanner: React.FC<RandomnessBannerProps> = ({
  overview,
  syncing,
  syncStatus,
  onSync,
}) => {
  const { latest_draw: latest, chi_square: chi2, total_draws, data_sources } = overview;
  const apiCount = data_sources.api ?? 0;
  const seedCount = data_sources.seed ?? 0;

  return (
    <header className="border-b border-slate-800 bg-slate-950/95 backdrop-blur sticky top-0 z-30">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 space-y-3">
        {/* Top Row: Brand + Latest Draw + Sync Controls */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                2026 API · Game-Theory EV Lab
              </span>
              <span className="text-xs text-slate-400 flex items-center gap-1">
                <Database className="w-3.5 h-3.5 text-sky-400" />
                누적 {total_draws.toLocaleString()}회차 (
                {apiCount > 0 ? `API ${apiCount}` : `오프라인 시드 ${seedCount}`}
                {apiCount > 0 && seedCount > 0 ? ` · 시드 ${seedCount}` : ''})
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white mt-1">
              Lotto 6/45 Science &amp; EV Optimizer
            </h1>
          </div>

          {/* Latest draw display + sync buttons */}
          <div className="flex flex-wrap items-center gap-3">
            {latest && (
              <div className="flex items-center gap-2.5 bg-slate-900 border border-slate-800 rounded-xl px-3.5 py-2">
                <div className="text-right pr-2 border-r border-slate-800">
                  <div className="text-xs font-semibold text-sky-400">
                    제{latest.round_no}회
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono">
                    {formatDateYmd(latest.draw_date)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {latest.numbers.map((n) => (
                    <LottoBall key={n} number={n} size="sm" />
                  ))}
                  <Plus className="w-3.5 h-3.5 text-slate-500 mx-0.5" />
                  <LottoBall number={latest.bonus} size="sm" isBonus />
                </div>
                <div className="hidden sm:block pl-2 border-l border-slate-800 text-[11px] text-slate-400">
                  <div>1등 {latest.rank1_winners}명</div>
                  <div className="text-slate-200 font-medium">
                    {formatKrwEok(latest.rank1_prize)}
                  </div>
                </div>
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={syncing}
                onClick={() => onSync('latest')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white transition-colors shadow-sm"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                최신 회차 동기화
              </button>
              <button
                type="button"
                disabled={syncing}
                onClick={() => onSync('full')}
                title="1차 selectPstLt645Info.do?srchLtEpsd=all 시도 후 실패 시 selectPstLt645InfoNew.do 폴백 수행"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 border border-slate-700 transition-colors"
              >
                전 회차 동기화
              </button>
            </div>
          </div>
        </div>

        {/* Permanent Scientific Transparency & Chi-Square Randomness Banner */}
        <div className="rounded-xl bg-slate-900/90 border border-slate-800 px-4 py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="flex items-start sm:items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
            <p className="text-xs text-slate-300 leading-relaxed">
              <span className="font-semibold text-white">확률 현실 점검:</span>{' '}
              모든 조합의 이론적 1등 당첨 확률은{' '}
              <span className="font-mono font-bold text-amber-300">
                1 / 8,145,060 (0.00001228%)
              </span>
              으로 동일합니다. 본 도구는 당첨 확률을 과장하지 않으며, 공동 당첨(패리뮤추얼) 회피를 통한{' '}
              <span className="text-emerald-300 font-semibold">세후 기대 실수령액·EV 최적화</span>만
              다룹니다.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={[
                'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-mono border',
                chi2.is_consistent_with_uniform
                  ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                  : 'bg-amber-500/10 text-amber-300 border-amber-500/30',
              ].join(' ')}
              title={chi2.verdict}
            >
              χ² = {chi2.statistic.toFixed(2)} (임계 {chi2.critical_value_005.toFixed(1)}) · p ={' '}
              {chi2.p_value.toFixed(4)}
            </span>
          </div>
        </div>

        {/* Sync Feedback Toast */}
        {syncStatus && (
          <div
            className={[
              'rounded-lg px-3.5 py-2 text-xs flex items-center gap-2 border',
              syncStatus.type === 'success'
                ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-200'
                : 'bg-amber-950/60 border-amber-700/60 text-amber-200',
            ].join(' ')}
          >
            {syncStatus.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
            ) : (
              <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-400" />
            )}
            <span>{syncStatus.message}</span>
          </div>
        )}
      </div>
    </header>
  );
};
