import React, { useState } from 'react';
import {
  AlertTriangle,
  Database,
  Download,
  Lock,
  LogIn,
  RefreshCcw,
  Shield,
  Terminal,
  Trash2,
} from 'lucide-react';
import { supabase, supabaseStatus } from '../lib/supabaseClient';
import {
  clearErrorLogs,
  exportErrorLogsJson,
  getErrorLogs,
  logError,
  type ErrorLogEntry,
} from '../lib/errorLog';
import type { UserProfile } from '../types/domain';

interface AccountPageProps {
  profile: UserProfile;
  onUpdateProfile: (patch: Partial<UserProfile>) => void;
  onResetToDemoSeed: () => void;
  onClearAllProblems: () => void;
}

function downloadJson(filename: string, content: string) {
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const AccountPage: React.FC<AccountPageProps> = ({
  profile,
  onUpdateProfile,
  onResetToDemoSeed,
  onClearAllProblems,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authModeTab, setAuthModeTab] = useState<'signin' | 'signup'>('signin');
  const [authFeedback, setAuthFeedback] = useState<{
    tone: 'info' | 'warning' | 'success';
    text: string;
  } | null>(null);
  const [logs, setLogs] = useState<ErrorLogEntry[]>(() => getErrorLogs());
  const [clearConfirmText, setClearConfirmText] = useState('');
  const [showClearBox, setShowClearBox] = useState(false);

  const handleAuthSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!email.trim() || !password.trim()) {
      setAuthFeedback({ tone: 'warning', text: '请输入邮箱和密码。' });
      return;
    }

    if (!supabase) {
      setAuthFeedback({
        tone: 'info',
        text: '当前未配置真实 Supabase 项目（VITE_SUPABASE_URL / ANON_KEY 为空或占位符），已自动保持本地演示模式，未向外部发送凭据。',
      });
      return;
    }

    try {
      if (authModeTab === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        onUpdateProfile({ email, auth_mode: 'supabase_auth' });
        setAuthFeedback({ tone: 'success', text: 'Supabase 邮箱登录成功。' });
      } else {
        const { error } = await supabase.auth.signUp({ email, password });
        if (error) throw error;
        setAuthFeedback({
          tone: 'success',
          text: '注册请求已提交，请查收邮箱验证链接。',
        });
      }
    } catch (err) {
      logError('AccountPage.auth', err, { mode: authModeTab });
      setLogs(getErrorLogs());
      setAuthFeedback({
        tone: 'warning',
        text: 'Supabase 认证未成功，已记录脱敏错误日志并保持本地演示模式可用。',
      });
    }
  };

  const handleEnterDemoMode = () => {
    onUpdateProfile({
      auth_mode: 'demo_local',
      nickname: profile.nickname || '演示学习者（本地模式）',
    });
    setAuthFeedback({
      tone: 'success',
      text: '已进入本地演示模式（所有数据存储在浏览器 localStorage：cosmo-3-phase1）。',
    });
  };

  const handleRecordSampleLog = () => {
    logError(
      'diagnostics.selfCheck',
      new Error('示例诊断日志（含脱敏测试：student@example.com）'),
      { action: 'manual_self_check' },
      'info'
    );
    setLogs(getErrorLogs());
  };

  const handleExportLogs = () => {
    downloadJson(
      `cosmo-3-error-logs-${new Date().toISOString().slice(0, 10)}.json`,
      exportErrorLogsJson()
    );
  };

  const handleClearLogs = () => {
    clearErrorLogs();
    setLogs([]);
  };

  const handleConfirmClearAll = () => {
    if (clearConfirmText.trim() !== '清空全部错题') return;
    onClearAllProblems();
    setClearConfirmText('');
    setShowClearBox(false);
    setAuthFeedback({ tone: 'success', text: '已清空本地全部错题与练习记录。' });
  };

  return (
    <div className="page-stack">
      <div className="page-header-row">
        <div>
          <h1 className="page-title">账户、隐私合规与系统诊断</h1>
          <p className="page-subtitle">
            Supabase 认证基础界面（未配置环境时自动降级本地演示模式）、未成年人隐私知情说明与脱敏错误日志。
          </p>
        </div>
      </div>

      {/* Supabase Connection Status Banner */}
      <div className="c-level-banner">
        <Database size={18} />
        <div>
          <strong>
            {supabaseStatus.isDemoMode
              ? '当前运行模式：本地演示模式（未接真实 Supabase 项目）'
              : `已检测到 Supabase 项目：${supabaseStatus.urlHint}`}
          </strong>
          <p>{supabaseStatus.reason}</p>
        </div>
      </div>

      <div className="account-grid">
        {/* Auth Card */}
        <section className="panel">
          <div className="panel-header compact-header">
            <h2 className="panel-title">
              <Lock size={17} />
              <span>账号登录 / 注册（Phase 1 认证 UI）</span>
            </h2>
            <span className="chip chip-amber">未接真实后端</span>
          </div>

          <div className="segmented-tabs">
            <button
              type="button"
              className={`seg-btn ${authModeTab === 'signin' ? 'seg-active' : ''}`}
              onClick={() => setAuthModeTab('signin')}
            >
              邮箱登录
            </button>
            <button
              type="button"
              className={`seg-btn ${authModeTab === 'signup' ? 'seg-active' : ''}`}
              onClick={() => setAuthModeTab('signup')}
            >
              新用户注册
            </button>
          </div>

          <form className="form-stack" onSubmit={handleAuthSubmit}>
            <label className="field">
              <span className="field-label">登录邮箱</span>
              <input
                type="email"
                className="input"
                placeholder="example@domain.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
              />
            </label>
            <label className="field">
              <span className="field-label">密码</span>
              <input
                type="password"
                className="input"
                placeholder="至少 8 位字符"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={authModeTab === 'signin' ? 'current-password' : 'new-password'}
              />
            </label>

            <div className="form-actions">
              <button type="submit" className="btn btn-primary btn-sm">
                <LogIn size={15} />
                <span>{authModeTab === 'signin' ? '邮箱登录（需配置 Supabase）' : '注册账号'}</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleEnterDemoMode}
              >
                演示模式登录
              </button>
            </div>
          </form>

          {authFeedback && (
            <div
              className={`alert ${
                authFeedback.tone === 'success'
                  ? 'alert-success'
                  : authFeedback.tone === 'warning'
                    ? 'alert-warning'
                    : 'alert-info'
              }`}
              role="status"
            >
              <span>{authFeedback.text}</span>
            </div>
          )}

          <div className="profile-mini-card">
            <div className="field-label">当前本地资料（最小化收集）</div>
            <div className="form-row-2">
              <label className="field">
                <span className="muted-inline">昵称（勿填真实姓名）</span>
                <input
                  type="text"
                  className="input input-sm"
                  value={profile.nickname}
                  onChange={(e) => onUpdateProfile({ nickname: e.target.value })}
                />
              </label>
              <label className="field">
                <span className="muted-inline">年级（仅用于匹配数学章节）</span>
                <select
                  className="input input-sm"
                  value={profile.grade}
                  onChange={(e) =>
                    onUpdateProfile({ grade: e.target.value as UserProfile['grade'] })
                  }
                >
                  <option value="高一">高一</option>
                  <option value="高二">高二</option>
                  <option value="高三">高三</option>
                  <option value="其他">其他</option>
                </select>
              </label>
            </div>
          </div>
        </section>

        {/* Minor Privacy & Data Governance Card */}
        <section className="panel">
          <div className="panel-header compact-header">
            <h2 className="panel-title">
              <Shield size={17} />
              <span>未成年人隐私与数据治理（方案第 6 章）</span>
            </h2>
          </div>

          <div className="privacy-list">
            <div className="privacy-item">
              <strong>1. 最小化收集禁令</strong>
              <p>不收集真实姓名、身份证号、家庭住址、学校/班级、手机号与广告标识。</p>
            </div>
            <div className="privacy-item">
              <strong>2. 监护人知情与无付费诱导</strong>
              <p>学生端绝不出现付费墙、焦虑排名或诱导充值；所有 API 密钥仅存于服务端（前端零密钥）。</p>
            </div>
            <div className="privacy-item">
              <strong>3. 原图保留策略（Phase 2 接入 Storage 后自动清理）</strong>
              <div className="retention-row">
                <select
                  className="input input-sm"
                  aria-label="原图默认保留天数"
                  value={profile.image_retention_days}
                  onChange={(e) =>
                    onUpdateProfile({
                      image_retention_days: Number(e.target.value) as 1 | 7 | 30 | 90,
                    })
                  }
                >
                  <option value={1}>确认后 24 小时自动删除</option>
                  <option value={7}>保留 7 天</option>
                  <option value={30}>保留 30 天（默认）</option>
                  <option value={90}>保留 90 天（上限）</option>
                </select>
                <span className="muted-inline">当前阶段原图仅存于浏览器本地。</span>
              </div>
            </div>
          </div>

          <div className="danger-zone">
            <div className="danger-zone-head">
              <AlertTriangle size={16} />
              <span>本地数据管理</span>
            </div>
            <div className="form-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onResetToDemoSeed}
              >
                <RefreshCcw size={14} />
                <span>恢复 2 道示例种子数据</span>
              </button>
              <button
                type="button"
                className="btn btn-danger-outline btn-sm"
                onClick={() => setShowClearBox((v) => !v)}
              >
                <Trash2 size={14} />
                <span>清空全部本地错题</span>
              </button>
            </div>

            {showClearBox && (
              <div className="clear-confirm-box">
                <p className="muted-inline">
                  请输入确认词 <strong>清空全部错题</strong> 以执行清空：
                </p>
                <div className="form-actions">
                  <input
                    type="text"
                    className="input input-sm"
                    placeholder="清空全部错题"
                    value={clearConfirmText}
                    onChange={(e) => setClearConfirmText(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={clearConfirmText.trim() !== '清空全部错题'}
                    onClick={handleConfirmClearAll}
                  >
                    确认清空
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Error Log Diagnostics */}
      <section className="panel">
        <div className="panel-header compact-header">
          <div>
            <h2 className="panel-title">
              <Terminal size={17} />
              <span>前端错误日志（自动脱敏 · 本地留存）</span>
            </h2>
            <p className="panel-desc">
              自动捕获 window.onerror 与未处理 Promise 异常，自动脱敏邮箱、Base64 原图与 JWT Token。
            </p>
          </div>
          <div className="header-btn-group">
            <button type="button" className="btn btn-ghost btn-xs" onClick={handleRecordSampleLog}>
              写入测试日志
            </button>
            <button type="button" className="btn btn-secondary btn-xs" onClick={handleExportLogs}>
              <Download size={13} />
              <span>导出日志 JSON</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={handleClearLogs}
              disabled={logs.length === 0}
            >
              清空日志
            </button>
          </div>
        </div>

        {logs.length === 0 ? (
          <p className="muted-inline">当前无错误日志记录。</p>
        ) : (
          <div className="log-list">
            {logs.slice(0, 10).map((entry) => (
              <div key={entry.id} className="log-row">
                <span className={`chip ${entry.level === 'error' ? 'chip-danger' : 'chip-muted'}`}>
                  {entry.level.toUpperCase()}
                </span>
                <code className="log-source">{entry.source}</code>
                <span className="log-msg">{entry.message}</span>
                <span className="attempt-time">
                  {new Date(entry.timestamp).toLocaleString('zh-CN')}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
