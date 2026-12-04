import React from 'react';
import { Microscope, Shield, TrendingUp } from 'lucide-react';
import type { RecommendedGame } from '../types';
import { formatKrwEok } from '../api';
import { LottoBall } from './LottoBall';

interface RecommendationCardsProps {
  title: string;
  accentColor: 'sky' | 'emerald';
  games: RecommendedGame[];
  onInspectCombo: (numbers: number[]) => void;
}

export const RecommendationCards: React.FC<RecommendationCardsProps> = ({
  title,
  accentColor,
  games,
  onInspectCombo,
}) => {
  const borderAccent =
    accentColor === 'emerald' ? 'border-emerald-500/30' : 'border-sky-500/30';
  const titleAccent = accentColor === 'emerald' ? 'text-emerald-300' : 'text-sky-300';

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className={`text-sm font-bold ${titleAccent}`}>{title}</h3>
        <span className="text-[11px] text-slate-400">추천 {games.length}게임 · 카드별 확률 vs EV 대조</span>
      </div>

      <div className="space-y-3">
        {games.map((game) => {
          const evDiff = game.ev.ev_vs_uniform_pct;
          const evProgress = Math.min(100, Math.max(8, (game.ev.ev_gross_per_1000 / 700) * 100));
          const isHighEv = game.ev.ev_gross_per_1000 >= 550;
          const isLowEv = game.ev.ev_gross_per_1000 < 470;

          return (
            <div
              key={game.game_index}
              className={`rounded-xl bg-slate-900/90 border ${borderAccent} p-3.5 space-y-3 hover:bg-slate-900 transition-colors`}
            >
              {/* Balls + Inspect button */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono text-slate-400 w-7">#{game.game_index}</span>
                  <div className="flex items-center gap-1.5">
                    {game.numbers.map((num) => (
                      <LottoBall key={num} number={num} size="md" />
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onInspectCombo(game.numbers)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors"
                >
                  <Microscope className="w-3.5 h-3.5 text-sky-400" />
                  진단기로 분석
                </button>
              </div>

              {/* Dual Reality Check vs EV Meter */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {/* Left Meter: Reality Check (Fixed Odds) */}
                <div className="rounded-lg bg-slate-950/80 border border-slate-800 p-2.5 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
                    <Shield className="w-3.5 h-3.5 text-amber-400" />
                    진짜 당첨 확률 (고정)
                  </div>
                  <div className="text-sm font-mono font-bold text-amber-300">
                    {game.ev.theoretical_rank1_odds_label}
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[10px] text-slate-400">
                    <span className="px-1.5 py-0.5 rounded bg-slate-800/80">
                      총합 {game.structure.total_sum}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-800/80">
                      AC {game.structure.ac_value}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-800/80">
                      홀짝 {game.structure.odd_even_label}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-800/80">
                      생일≤31 {game.structure.birthday_count}개
                    </span>
                  </div>
                </div>

                {/* Right Meter: Expected Payout & EV */}
                <div className="rounded-lg bg-slate-950/80 border border-slate-800 p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="flex items-center gap-1 font-semibold text-slate-300">
                      <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
                      예상 보상 (2026 세법)
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">
                      α={game.ev.alpha.toFixed(2)} · 공동 {game.ev.expected_rank1_cowinners.toFixed(1)}명
                    </span>
                  </div>

                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-bold text-white">
                      세후 {formatKrwEok(game.ev.expected_rank1_net_krw)}
                    </span>
                    <span
                      className={[
                        'text-xs font-mono font-bold',
                        isHighEv
                          ? 'text-emerald-400'
                          : isLowEv
                            ? 'text-rose-400'
                            : 'text-sky-300',
                      ].join(' ')}
                    >
                      EV {game.ev.ev_gross_per_1000.toFixed(1)}원 ({evDiff >= 0 ? '+' : ''}
                      {evDiff.toFixed(1)}%)
                    </span>
                  </div>

                  {/* EV progress bar with 500원 uniform baseline tick */}
                  <div className="relative h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={[
                        'h-full rounded-full transition-all',
                        isHighEv
                          ? 'bg-emerald-400'
                          : isLowEv
                            ? 'bg-rose-400'
                            : 'bg-sky-400',
                      ].join(' ')}
                      style={{ width: `${evProgress}%` }}
                    />
                    <div
                      className="absolute top-0 bottom-0 w-0.5 bg-amber-300/90"
                      style={{ left: `${(500 / 700) * 100}%` }}
                      title="균등 무작위 기준선 500원"
                    />
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
