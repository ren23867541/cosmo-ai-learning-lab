import React, { Component, useMemo, useState } from 'react';
import {
  BookMarked,
  CalendarCheck2,
  FlaskConical,
  PenSquare,
  ShieldCheck,
} from 'lucide-react';
import { CosmoLogo } from './components/CosmoLogo';
import { HomePage } from './pages/HomePage';
import { CorePage } from './pages/CorePage';
import { LabPage } from './pages/LabPage';
import { KnowledgePage } from './pages/KnowledgePage';
import { AccountPage } from './pages/AccountPage';
import { evaluateAllKnowledgeStates } from './lib/mastery';
import { logError } from './lib/errorLog';
import { supabaseStatus } from './lib/supabaseClient';
import { createLocalDataLayer, type WrongProblemPatch } from './lib/dataLayer';
import { AiGateway, SympyServiceAdapter, TaskRouter } from './lib/aiEngine';
import type {
  CreateProblemInput,
  ImportPreviewResult,
  RecordAttemptInput,
} from './lib/storage';
import type { ActiveTab, CosmoStoreData, UserProfile, WrongProblem } from './types/domain';

class AppErrorBoundary extends Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }

  componentDidCatch(error: Error) {
    logError('AppErrorBoundary', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="fallback-screen">
          <div className="panel fallback-card">
            <CosmoLogo />
            <h1>页面渲染出现异常</h1>
            <p className="page-subtitle">
              错误已被记录至本地脱敏日志（{this.state.message || '未知异常'}）。你的错题本地数据不受影响。
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => window.location.reload()}
            >
              重新加载页面
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const NAV_ITEMS: Array<{
  id: ActiveTab;
  label: string;
  shortLabel: string;
  icon: React.FC<{ size?: number }>;
}> = [
  { id: 'home', label: '今日待复练', shortLabel: '复练', icon: CalendarCheck2 },
  { id: 'core', label: 'Core 录题', shortLabel: 'Core', icon: PenSquare },
  { id: 'lab', label: 'Lab 变式', shortLabel: 'Lab', icon: FlaskConical },
  { id: 'knowledge', label: 'Knowledge 档案', shortLabel: '档案', icon: BookMarked },
  { id: 'account', label: '账户与隐私', shortLabel: '账户', icon: ShieldCheck },
];

function CosmoShell() {
  const dataLayer = useMemo(() => createLocalDataLayer(), []);
  const aiGateway = useMemo(() => {
    // VITE_SYMPY_ENDPOINT is a public service URL only (no key/secret).
    // Empty = SymPy service unconfigured -> honest unverified degradation.
    const sympyEndpoint = ((import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env?.VITE_SYMPY_ENDPOINT)?.trim();
    return new AiGateway({
      router: new TaskRouter({
        sympyProvider: new SympyServiceAdapter({ endpoint: sympyEndpoint ?? '' }),
      }),
    });
  }, []);
  const [store, setStore] = useState<CosmoStoreData>(() => dataLayer.getSnapshot());
  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [selectedLabProblemId, setSelectedLabProblemId] = useState<string | null>(
    () => store.wrong_problems[0]?.id ?? null
  );
  const [focusedKnowledgeId, setFocusedKnowledgeId] = useState<string | null>(null);

  const knowledgeStates = useMemo(
    () => evaluateAllKnowledgeStates(store.wrong_problems, store.attempts),
    [store.wrong_problems, store.attempts]
  );

  const dueProblems = useMemo(
    () => dataLayer.problems.listDueForReview(new Date(), 5),
    [dataLayer, store.wrong_problems]
  );

  const handleCreateProblem = (input: CreateProblemInput): WrongProblem => {
    const created = dataLayer.problems.create(input);
    setStore(dataLayer.getSnapshot());
    setSelectedLabProblemId(created.id);
    return created;
  };

  const handlePracticeInLab = (problemId: string) => {
    setSelectedLabProblemId(problemId);
    setActiveTab('lab');
  };

  const handleOpenInKnowledge = (problemId: string) => {
    setFocusedKnowledgeId(problemId);
    setActiveTab('knowledge');
  };

  const handleRecordAttempt = (input: RecordAttemptInput) => {
    const res = dataLayer.attempts.record(input);
    setStore(dataLayer.getSnapshot());
    return { notice: res.notice, attempt: res.attempt };
  };

  const handleDisputeVariant = (variantId: string) => {
    dataLayer.markVariantDisputed(variantId);
    setStore(dataLayer.getSnapshot());
  };

  const handleUpdateProblem = (problemId: string, patch: WrongProblemPatch) => {
    dataLayer.problems.update(problemId, patch);
    setStore(dataLayer.getSnapshot());
  };

  const handleDeleteProblem = (problemId: string) => {
    dataLayer.problems.remove(problemId);
    setStore(dataLayer.getSnapshot());
  };

  const handleDeleteProblemImage = (problemId: string) => {
    dataLayer.problems.deleteImageOnly(problemId);
    setStore(dataLayer.getSnapshot());
  };

  const handleImportConfirm = (preview: ImportPreviewResult) => {
    setStore(dataLayer.importSnapshot(preview));
  };

  const handleUpdateProfile = (patch: Partial<UserProfile>) => {
    dataLayer.updateProfile(patch);
    setStore(dataLayer.getSnapshot());
  };

  const handleResetToDemoSeed = () => {
    const fresh = dataLayer.resetToDemoSeed();
    setStore(fresh);
    setSelectedLabProblemId(fresh.wrong_problems[0]?.id ?? null);
  };

  const handleClearAllProblems = () => {
    setStore(dataLayer.clearAllProblems());
    setSelectedLabProblemId(null);
  };

  return (
    <div className="app-shell">
      {/* Desktop Left Sidebar */}
      <aside className="sidebar" aria-label="主导航">
        <div className="sidebar-brand">
          <CosmoLogo />
          <p className="sidebar-tagline">Understand · Diagnose · Evolve</p>
        </div>

        <nav className="sidebar-nav">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${active ? 'nav-item-active' : ''}`}
                onClick={() => setActiveTab(item.id)}
                aria-current={active ? 'page' : undefined}
                data-testid={`desktop-nav-${item.id}`}
              >
                <Icon size={18} />
                <span>{item.label}</span>
                {item.id === 'home' && dueProblems.length > 0 && (
                  <span className="nav-badge">{dueProblems.length}</span>
                )}
                {item.id === 'knowledge' && (
                  <span className="nav-count">{store.wrong_problems.length}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="mode-pill">
            <span className="mode-dot" />
            <span>{supabaseStatus.isDemoMode ? '本地演示模式' : 'Supabase 模式'}</span>
          </div>
          <p className="sidebar-foot-note">
            Phase 1 底座版 · 零前端 AI 密钥 · 高中数学 16+1 考点
          </p>
        </div>
      </aside>

      {/* Mobile Top Bar */}
      <header className="mobile-topbar">
        <CosmoLogo compact />
        <span className="chip chip-muted">
          {supabaseStatus.isDemoMode ? '演示模式' : 'Supabase'}
        </span>
      </header>

      {/* Main Content */}
      <main className="main-content">
        <div className="content-container">
          {activeTab === 'home' && (
            <HomePage
              dueProblems={dueProblems}
              totalProblemCount={store.wrong_problems.length}
              knowledgeStates={knowledgeStates}
              isDemoMode={supabaseStatus.isDemoMode}
              onGoCore={() => setActiveTab('core')}
              onPracticeInLab={handlePracticeInLab}
              onGoKnowledge={() => setActiveTab('knowledge')}
            />
          )}

          {activeTab === 'core' && (
            <CorePage
              problems={store.wrong_problems}
              aiGateway={aiGateway}
              onCreateProblem={handleCreateProblem}
              onUpdateProblem={handleUpdateProblem}
              onPracticeInLab={handlePracticeInLab}
              onOpenInKnowledge={handleOpenInKnowledge}
            />
          )}

          {activeTab === 'lab' && (
            <LabPage
              problems={store.wrong_problems}
              attempts={store.attempts}
              selectedProblemId={selectedLabProblemId}
              knowledgeStates={knowledgeStates}
              disputedVariantIds={store.disputed_variant_ids}
              aiGateway={aiGateway}
              onSelectProblem={setSelectedLabProblemId}
              onRecordAttempt={handleRecordAttempt}
              onDisputeVariant={handleDisputeVariant}
              onGoCore={() => setActiveTab('core')}
            />
          )}

          {activeTab === 'knowledge' && (
            <KnowledgePage
              store={store}
              knowledgeStates={knowledgeStates}
              focusedProblemId={focusedKnowledgeId}
              onPracticeInLab={handlePracticeInLab}
              onUpdateProblem={handleUpdateProblem}
              onDeleteProblem={handleDeleteProblem}
              onDeleteProblemImage={handleDeleteProblemImage}
              onImportConfirm={handleImportConfirm}
            />
          )}

          {activeTab === 'account' && (
            <AccountPage
              profile={store.profile}
              onUpdateProfile={handleUpdateProfile}
              onResetToDemoSeed={handleResetToDemoSeed}
              onClearAllProblems={handleClearAllProblems}
            />
          )}
        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="mobile-bottom-nav" aria-label="移动端底部导航">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`bottom-nav-item ${active ? 'bottom-nav-active' : ''}`}
              onClick={() => setActiveTab(item.id)}
              aria-current={active ? 'page' : undefined}
              data-testid={`mobile-nav-${item.id}`}
            >
              <Icon size={18} />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export default function App() {
  return (
    <AppErrorBoundary>
      <CosmoShell />
    </AppErrorBoundary>
  );
}
