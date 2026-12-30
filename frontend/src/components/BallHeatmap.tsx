import React, { useMemo, useState } from 'react';
import { Grid3X3, Shuffle, RotateCcw } from 'lucide-react';
import type { BallStat } from '../types';

type HeatmapMode = 'count' | 'z_score' | 'gap' | 'ev_score';

interface BallHeatmapProps {
  balls: BallStat[];
  selectedNumbers: number[];
  onToggleNumber: (num: number) => void;
  onSetNumbers: (nums: number[]) => void;
}

const MODE_OPTIONS: Array<{ key: HeatmapMode; label: string; desc: string }> = [
  { key: 'ev_score', label: '비인기 EV 점수', desc: '높을수록 수동 편향 회피에 유리 (32~45 고번호 우세)' },
  { key: 'count', label: '누적 출현 빈도', desc: '전체 회차 누적 출현 횟수 (우연 편차 확인)' },
  { key: 'z_score', label: '편차 (Z-score)', desc: '이론 기댓값 대비 표준편차 (±2.0 이내 정상 무작위)' },
  { key: 'gap', label: '미출현 간격 (Gap)', desc: '마지막 출현 이후 경과 회차 수' },
];

export const BallHeatmap: React.FC<BallHeatmapProps> = ({
  balls,
  selectedNumbers,
  onToggleNumber,
  onSetNumbers,
}) => {
  const [mode, setMode] = useState<HeatmapMode>('ev_score');

  const { minVal, maxVal } = useMemo(() => {
    const vals = balls.map((b) => b[mode]);
    return {
      minVal: Math.min(...vals),
      maxVal: Math.max(...vals),
    };
  }, [balls, mode]);

  const getCellStyle = (ball: BallStat, isSelected: boolean): string => {
    if (isSelected) {
      return 'bg-sky-500 text-slate-950 border-white ring-2 ring-sky-300 shadow-lg scale-[1.03]';
    }
    const val = ball[mode];
    const ratio = maxVal > minVal ? (val - minVal) / (maxVal - minVal) : 0.5;

    if (mode === 'ev_score') {
      if (ratio >= 0.75) return 'bg-emerald-500/35 border-emerald-400/50 text-emerald-100';
      if (ratio >= 0.45) return 'bg-teal-500/20 border-teal-500/30 text-slate-100';
      if (ratio >= 0.2) return 'bg-slate-800/80 border-slate-700 text-slate-300';
      return 'bg-rose-500/20 border-rose-500/30 text-rose-200';
    }

    if (mode === 'z_score') {
      if (val >= 1.2) return 'bg-rose-500/30 border-rose-400/50 text-rose-100';
      if (val <= -1.2) return 'bg-sky-500/30 border-sky-400/50 text-sky-100';
      return 'bg-slate-800/80 border-slate-700 text-slate-200';
    }

    if (ratio >= 0.75) return 'bg-amber-500/30 border-amber-400/50 text-amber-100';
    if (ratio >= 0.45) return 'bg-sky-500/20 border-sky-500/30 text-slate-100';
    return 'bg-slate-900 border-slate-800 text-slate-300';
  };

  const formatMetric = (ball: BallStat): string => {
    switch (mode) {
      case 'count':
        return `${ball.count}회`;
      case 'z_score':
        return `${ball.z_score >= 0 ? '+' : ''}${ball.z_score.toFixed(2)}σ`;
      case 'gap':
        return `${ball.gap}회 전`;
      case 'ev_score':
        return `${ball.ev_score.toFixed(2)}x`;
    }
  };

  const handleRandomPick = () => {
    const pool = Array.from({ length: 45 }, (_, i) => i + 1);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    onSetNumbers(pool.slice(0, 6).sort((a, b) => a - b));
  };

  const currentDesc = MODE_OPTIONS.find((m) => m.key === mode)?.desc ?? '';

  return (
    <div className="rounded-2xl bg-slate-900/85 border border-slate-800 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Grid3X3 className="w-4 h-4 text-sky-400" />
            7×7 로또 용지 히트맵 &amp; 번호 선택기
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">{currentDesc}</p>
        </div>
        <span className="text-xs font-mono px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-sky-300">
          선택 {selectedNumbers.length} / 6
        </span>
      </div>

      {/* Mode Switcher */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
        {MODE_OPTIONS.map((opt) => (
          <button
            key={opt.key}
            type="button"
            onClick={() => setMode(opt.key)}
            className={[
              'px-2.5 py-2 rounded-lg text-xs font-medium border transition-colors',
              mode === opt.key
                ? 'bg-sky-500/20 border-sky-400 text-sky-200 font-semibold'
                : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-slate-200',
            ].join(' ')}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {/* 7x7 Lotto Slip Grid (1..45) */}
      <div className="grid grid-cols-7 gap-1 sm:gap-2">
        {balls.map((ball) => {
          const isSelected = selectedNumbers.includes(ball.number);
          return (
            <button
              key={ball.number}
              type="button"
              onClick={() => onToggleNumber(ball.number)}
              className={[
                'rounded-lg sm:rounded-xl border p-1 sm:p-2 flex flex-col items-center justify-center transition-all cursor-pointer select-none min-w-0',
                getCellStyle(ball, isSelected),
              ].join(' ')}
              title={`${ball.number}번 | 출현 ${ball.count}회 | Z=${ball.z_score} | 미출현 ${ball.gap}회 | EV=${ball.ev_score}`}
            >
              <span className="text-xs sm:text-base font-bold font-mono leading-none">
                {ball.number}
              </span>
              <span
                className={[
                  'text-[9px] sm:text-[10px] font-mono mt-1 leading-none truncate max-w-full',
                  isSelected ? 'text-slate-900 font-semibold' : 'opacity-80',
                ].join(' ')}
              >
                {formatMetric(ball)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Quick Case Loaders */}
      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800">
        <span className="text-[11px] text-slate-400">예시 불러오기:</span>
        <button
          type="button"
          onClick={() => onSetNumbers([1, 5, 8, 16, 28, 33])}
          className="px-2.5 py-1 rounded-lg text-[11px] bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-500/30"
        >
          제1128회 (생일 편중 · 63명 당첨)
        </button>
        <button
          type="button"
          onClick={() => onSetNumbers([9, 18, 29, 36, 41, 44])}
          className="px-2.5 py-1 rounded-lg text-[11px] bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 border border-emerald-500/30"
        >
          제1208회 (비인기 · 6명 50억)
        </button>
        <button
          type="button"
          onClick={handleRandomPick}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
        >
          <Shuffle className="w-3 h-3" />
          무작위 6개
        </button>
        <button
          type="button"
          onClick={() => onSetNumbers([])}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] bg-slate-900 hover:bg-slate-800 text-slate-400 border border-slate-800"
        >
          <RotateCcw className="w-3 h-3" />
          초기화
        </button>
      </div>
    </div>
  );
};
