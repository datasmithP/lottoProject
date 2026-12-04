import React, { useCallback, useEffect, useState } from 'react';
import { Sliders, Grid3X3, FlaskConical } from 'lucide-react';
import type { OverviewResponse, SyncResponse } from './types';
import { fetchOverview, triggerSync } from './api';
import { RandomnessBanner } from './components/RandomnessBanner';
import { WeightStudio } from './components/WeightStudio';
import { BallHeatmap } from './components/BallHeatmap';
import { FilterAnatomy } from './components/FilterAnatomy';
import { BacktestPanel } from './components/BacktestPanel';

type ActiveTab = 'studio' | 'anatomy' | 'backtest';

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('studio');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [syncing, setSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<{
    type: 'success' | 'error';
    message: string;
    detail?: SyncResponse;
  } | null>(null);

  const [selectedNumbers, setSelectedNumbers] = useState<number[]>([9, 18, 29, 36, 41, 44]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchOverview();
      setOverview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '백엔드 API에 연결할 수 없습니다.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleSync = async (mode: 'latest' | 'full') => {
    setSyncing(true);
    setSyncStatus(null);
    try {
      const res = await triggerSync(mode);
      const fallbackNote = res.fallback_triggered
        ? ' (selectPstLt645InfoNew.do 폴백 적용)'
        : '';
      setSyncStatus({
        type: 'success',
        message: `동기화 완료: ${res.upserted_count}개 회차 갱신 · 최신 제${res.latest_round}회 · DB 누적 ${res.total_draws_in_db}회${fallbackNote}`,
        detail: res,
      });
      await loadOverview();
    } catch (err) {
      setSyncStatus({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : '동행복권 API 동기화에 실패했습니다. 오프라인 시드 데이터를 유지합니다.',
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleToggleNumber = (num: number) => {
    setSelectedNumbers((prev) => {
      if (prev.includes(num)) {
        return prev.filter((x) => x !== num);
      }
      if (prev.length >= 6) {
        return [...prev.slice(1), num].sort((a, b) => a - b);
      }
      return [...prev, num].sort((a, b) => a - b);
    });
  };

  const handleInspectCombo = (numbers: number[]) => {
    setSelectedNumbers([...numbers].sort((a, b) => a - b));
    setActiveTab('anatomy');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (loading && !overview) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="text-base font-bold text-white">Lotto 6/45 Science &amp; EV Optimizer</div>
          <div className="text-xs text-slate-400">통계 엔진과 시드 데이터를 불러오는 중입니다...</div>
        </div>
      </div>
    );
  }

  if (error || !overview) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center p-6">
        <div className="max-w-md rounded-2xl bg-slate-900 border border-rose-800/60 p-6 space-y-3 text-center">
          <div className="text-sm font-bold text-rose-300">백엔드 서버 연결 오류</div>
          <div className="text-xs text-slate-400">{error ?? '알 수 없는 오류'}</div>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="px-4 py-2 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white"
          >
            다시 시도
          </button>
        </div>
      </div>
    );
  }

  const tabs: Array<{ id: ActiveTab; label: string; icon: React.ReactNode }> = [
    {
      id: 'studio',
      label: '가중치 비교 & 추천 스튜디오',
      icon: <Sliders className="w-4 h-4" />,
    },
    {
      id: 'anatomy',
      label: '45개 번호 해부 & 내 번호 진단기',
      icon: <Grid3X3 className="w-4 h-4" />,
    },
    {
      id: 'backtest',
      label: '전 회차 워크포워드 백테스트 & 필터 진실',
      icon: <FlaskConical className="w-4 h-4" />,
    },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <RandomnessBanner
        overview={overview}
        syncing={syncing}
        syncStatus={syncStatus}
        onSync={(mode) => void handleSync(mode)}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Primary Navigation Tabs */}
        <nav
          aria-label="대시보드 탭"
          className="flex flex-wrap gap-2 border-b border-slate-800 pb-3"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={[
                  'inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-all border',
                  active
                    ? 'bg-sky-500/15 border-sky-400/60 text-sky-200 shadow-sm'
                    : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700',
                ].join(' ')}
              >
                {tab.icon}
                {tab.label}
              </button>
            );
          })}
        </nav>

        {/* Tab Views */}
        {activeTab === 'studio' && (
          <WeightStudio models={overview.models} onInspectCombo={handleInspectCombo} />
        )}

        {activeTab === 'anatomy' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            <div className="xl:col-span-6">
              <BallHeatmap
                balls={overview.balls}
                selectedNumbers={selectedNumbers}
                onToggleNumber={handleToggleNumber}
                onSetNumbers={setSelectedNumbers}
              />
            </div>
            <div className="xl:col-span-6">
              <FilterAnatomy selectedNumbers={selectedNumbers} />
            </div>
          </div>
        )}

        {activeTab === 'backtest' && (
          <BacktestPanel
            filterDistributions={overview.filter_distributions}
            notableRounds={overview.notable_rounds}
          />
        )}
      </main>

      <footer className="border-t border-slate-900 py-4 text-center text-[11px] text-slate-500">
        Lotto 6/45 Science &amp; EV Optimizer · 모든 조합의 당첨 확률은 1/8,145,060으로 동일하며,
        복권은 오락 목적으로만 이용하시기 바랍니다.
      </footer>
    </div>
  );
}

export default App;
