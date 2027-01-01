import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  ImagePlus,
  ScanLine,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  ERROR_REASON_CATEGORIES,
  getKnowledgeNodeById,
  getNodesByChapter,
  KNOWLEDGE_CHAPTERS,
  SUBJECT_LIST,
} from '../data/taxonomy';
import {
  AiGateway,
  scanOcrRisks,
  type DiagnosePayload,
  type DiagnosisResult,
  type OcrPayload,
  type OcrResult,
} from '../lib/aiEngine';
import { ErrorReasonSourceBadge, OcrStatusBadge } from '../components/Badges';
import { MathRenderer } from '../components/MathRenderer';
import type {
  DifficultyTier,
  ErrorReasonCategory,
  OcrStatus,
  WrongProblem,
} from '../types/domain';
import type { CreateProblemInput } from '../lib/storage';
import type { WrongProblemPatch } from '../lib/dataLayer';

interface CorePageProps {
  problems: WrongProblem[];
  aiGateway?: AiGateway;
  initialNodeId?: string | null;
  onCreateProblem: (input: CreateProblemInput) => WrongProblem;
  onUpdateProblem?: (problemId: string, patch: WrongProblemPatch) => void;
  onPracticeInLab: (problemId: string) => void;
  onOpenInKnowledge: (problemId: string) => void;
}

const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB local preview cap

interface MathShortcut {
  id: string;
  label: string;
  latex: string;
  title: string;
}

const MATH_SHORTCUTS: readonly MathShortcut[] = [
  { id: 'frac', label: '分数 a/b', latex: '\\frac{}{}', title: '插入分数 \\frac{}{}' },
  { id: 'sqrt', label: '根号 √', latex: '\\sqrt{}', title: '插入根号 \\sqrt{}' },
  { id: 'sup', label: '上标 x²', latex: '^{}', title: '插入上标 ^{}' },
  { id: 'sub', label: '下标 aₙ', latex: '_{}', title: '插入下标 _{}' },
  { id: 'le', label: '≤', latex: '\\le ', title: '插入小于等于 \\le' },
  { id: 'ge', label: '≥', latex: '\\ge ', title: '插入大于等于 \\ge' },
  { id: 'delta', label: 'Δ', latex: '\\Delta ', title: '插入判别式 \\Delta' },
  { id: 'ln', label: 'ln x', latex: '\\ln x', title: '插入自然对数 \\ln x' },
  { id: 'in', label: '∈', latex: '\\in ', title: '插入属于 \\in' },
  { id: 'pm', label: '±', latex: '\\pm ', title: '插入正负号 \\pm' },
  { id: 'infty', label: '∞', latex: '\\infty ', title: '插入无穷大 \\infty' },
  { id: 'pi', label: 'π', latex: '\\pi ', title: '插入圆周率 \\pi' },
];

const CONFIDENCE_BAND_LABEL: Record<DiagnosisResult['confidence_band'], string> = {
  high: '高',
  medium: '中',
  low: '低',
};

function isInsideInlineDollar(text: string, cursorPos: number): boolean {
  let count = 0;
  for (let i = 0; i < cursorPos && i < text.length; i += 1) {
    if (text[i] === '$' && text[i - 1] !== '\\') {
      count += 1;
    }
  }
  return count % 2 === 1;
}

export const CorePage: React.FC<CorePageProps> = ({
  problems,
  aiGateway,
  initialNodeId,
  onCreateProblem,
  onUpdateProblem,
  onPracticeInLab,
  onOpenInKnowledge,
}) => {
  const gateway = useMemo(() => aiGateway ?? new AiGateway(), [aiGateway]);

  const [subject, setSubject] = useState<string>(SUBJECT_LIST[0]);
  const [chapterId, setChapterId] = useState<string>(() =>
    initialNodeId ? getKnowledgeNodeById(initialNodeId).chapter_id : KNOWLEDGE_CHAPTERS[0].id
  );
  const chapterNodes = useMemo(() => getNodesByChapter(chapterId), [chapterId]);
  const [knowledgeNodeId, setKnowledgeNodeId] = useState<string>(() =>
    initialNodeId
      ? getKnowledgeNodeById(initialNodeId).id
      : KNOWLEDGE_CHAPTERS[0]
        ? getNodesByChapter(KNOWLEDGE_CHAPTERS[0].id)[0].id
        : 'math-other-00'
  );

  useEffect(() => {
    if (!initialNodeId) return;
    const node = getKnowledgeNodeById(initialNodeId);
    setChapterId(node.chapter_id);
    setKnowledgeNodeId(node.id);
  }, [initialNodeId]);
  const [stem, setStem] = useState('');
  const [myAnswer, setMyAnswer] = useState('');
  const [correctAnswer, setCorrectAnswer] = useState('');
  const [errorCategory, setErrorCategory] = useState<ErrorReasonCategory>(
    ERROR_REASON_CATEGORIES[0]
  );
  const [userEditedErrorReason, setUserEditedErrorReason] = useState(false);
  const [errorDetail, setErrorDetail] = useState('');
  const [difficulty, setDifficulty] = useState<DifficultyTier>('L2');
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageName, setImageName] = useState<string | null>(null);
  const [ocrResponse, setOcrResponse] = useState<{
    honestLabel: string;
    result: OcrResult | null;
  } | null>(null);
  const [ocrUserConfirmed, setOcrUserConfirmed] = useState(false);
  const [diagnosisState, setDiagnosisState] = useState<{
    result: DiagnosisResult;
    honestLabel: string;
    savedProblemId: string | null;
    appliedSource: 'user_edited' | 'ai_inferred';
    appliedCategory: ErrorReasonCategory;
  } | null>(null);
  const [isDiagnosing, setIsDiagnosing] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stemTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const currentOcrStatus: OcrStatus =
    imagePreview && ocrUserConfirmed ? 'user_confirmed' : 'manual_input';

  const stemRisks = useMemo(() => scanOcrRisks(stem), [stem]);

  const handleChapterChange = (nextChapterId: string) => {
    setChapterId(nextChapterId);
    const nodes = getNodesByChapter(nextChapterId);
    if (nodes.length > 0) {
      setKnowledgeNodeId(nodes[0].id);
    }
  };

  const handleImageSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    setFormError(null);
    const file = event.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setFormError('仅支持选择图片文件（PNG / JPG / WebP）。');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setFormError('本地演示模式图片预览限制 ≤ 2 MB，请压缩或裁剪后再选。');
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        setImagePreview(reader.result);
        setImageName(file.name);
        setOcrUserConfirmed(false);

        const mime =
          file.type === 'image/png' || file.type === 'image/jpeg' || file.type === 'image/webp'
            ? file.type
            : 'image/png';
        const res = await gateway.execute<OcrPayload, OcrResult>('ocr', {
          mime_type: mime,
          subject,
        });
        setOcrResponse({
          honestLabel: res.honest_label,
          result: res.data,
        });
      }
    };
    reader.onerror = () => {
      setFormError('读取本地图片失败，请重试或直接手动录入题面。');
    };
    reader.readAsDataURL(file);
  };

  const clearImage = () => {
    setImagePreview(null);
    setImageName(null);
    setOcrResponse(null);
    setOcrUserConfirmed(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const insertMathShortcut = (shortcut: MathShortcut) => {
    const textarea = stemTextareaRef.current;
    const start = textarea ? textarea.selectionStart : stem.length;
    const end = textarea ? textarea.selectionEnd : stem.length;
    const insideDollar = isInsideInlineDollar(stem, start);
    const snippet = insideDollar ? shortcut.latex : `$${shortcut.latex}$`;
    const nextStem = stem.slice(0, start) + snippet + stem.slice(end);
    setStem(nextStem);

    window.requestAnimationFrame(() => {
      if (!stemTextareaRef.current) return;
      const braceIdx = snippet.indexOf('{}');
      const nextCursor =
        braceIdx !== -1 ? start + braceIdx + 1 : start + snippet.length;
      stemTextareaRef.current.focus();
      stemTextareaRef.current.setSelectionRange(nextCursor, nextCursor);
    });
  };

  const runDiagnosisPreview = async () => {
    if (stem.trim().length < 4) {
      setFormError('请先输入至少 4 个字符的题面，再运行本地规则诊断。');
      return;
    }
    setFormError(null);
    setIsDiagnosing(true);
    try {
      const res = await gateway.execute<DiagnosePayload, DiagnosisResult>('diagnose', {
        stem,
        knowledge_node_id: knowledgeNodeId,
        my_answer: myAnswer,
        correct_answer: correctAnswer,
        user_note: errorDetail,
      });
      if (res.data) {
        const shouldAdopt = !userEditedErrorReason;
        if (shouldAdopt) {
          setErrorCategory(res.data.error_reason_category);
        }
        setDiagnosisState({
          result: res.data,
          honestLabel: res.honest_label,
          savedProblemId: null,
          appliedSource: shouldAdopt ? 'ai_inferred' : 'user_edited',
          appliedCategory: shouldAdopt ? res.data.error_reason_category : errorCategory,
        });
      }
    } finally {
      setIsDiagnosing(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    setSavedNotice(null);

    if (stem.trim().length < 4) {
      setFormError('请填写完整题面（至少 4 个字符）。');
      return;
    }

    setIsDiagnosing(true);
    let diagResult: DiagnosisResult | null = null;
    let diagLabel = '本地规则诊断·非AI';
    try {
      const res = await gateway.execute<DiagnosePayload, DiagnosisResult>('diagnose', {
        stem,
        knowledge_node_id: knowledgeNodeId,
        my_answer: myAnswer,
        correct_answer: correctAnswer,
        user_note: errorDetail,
      });
      if (res.data) {
        diagResult = res.data;
        diagLabel = res.honest_label;
      }
    } finally {
      setIsDiagnosing(false);
    }

    const useRuleSuggestion = Boolean(diagResult && !userEditedErrorReason);
    const finalErrorCategory: ErrorReasonCategory = useRuleSuggestion
      ? diagResult!.error_reason_category
      : errorCategory;
    const finalErrorSource: 'user_edited' | 'ai_inferred' = useRuleSuggestion
      ? 'ai_inferred'
      : 'user_edited';

    const created = onCreateProblem({
      subject,
      knowledge_node_id: knowledgeNodeId,
      stem,
      my_answer: myAnswer,
      correct_answer: correctAnswer,
      error_reason_category: finalErrorCategory,
      error_reason_detail: errorDetail,
      error_reason_source: finalErrorSource,
      ocr_raw: null,
      ocr_status: currentOcrStatus,
      difficulty,
      image_preview_data_url: imagePreview,
    });

    if (diagResult) {
      setDiagnosisState({
        result: diagResult,
        honestLabel: diagLabel,
        savedProblemId: created.id,
        appliedSource: finalErrorSource,
        appliedCategory: finalErrorCategory,
      });
    }

    setStem('');
    setMyAnswer('');
    setCorrectAnswer('');
    setErrorDetail('');
    setUserEditedErrorReason(false);
    clearImage();
    setSavedNotice(
      `已保存错题至本地档案（${getKnowledgeNodeById(created.knowledge_node_id).name}），状态：${
        created.ocr_status === 'user_confirmed' ? '用户已确认' : '手动录入'
      }，已自动安排 1 天后首次复练。`
    );
  };

  const handleSavedErrorCategoryOverride = (nextCat: ErrorReasonCategory) => {
    if (!diagnosisState) return;
    if (diagnosisState.savedProblemId && onUpdateProblem) {
      onUpdateProblem(diagnosisState.savedProblemId, {
        error_reason_category: nextCat,
        error_reason_source: 'user_edited',
      });
    } else {
      setErrorCategory(nextCat);
      setUserEditedErrorReason(true);
    }
    setDiagnosisState({
      ...diagnosisState,
      appliedCategory: nextCat,
      appliedSource: 'user_edited',
    });
  };

  const selectedNode = getKnowledgeNodeById(knowledgeNodeId);

  return (
    <div className="page-stack">
      <div className="page-header-row">
        <div>
          <h1 className="page-title">COSMO Core · 错题录入与诊断工作台</h1>
          <p className="page-subtitle">
            支持原图对照手动录入、公式快捷输入栏与本地规则错因诊断（不调用外部 AI/OCR API）。
          </p>
        </div>
      </div>

      <div className="core-grid">
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">录入新错题</h2>
            <div className="chip-row">
              <OcrStatusBadge status={currentOcrStatus} />
              <span className="chip chip-muted">
                {currentOcrStatus === 'user_confirmed' ? 'user_confirmed' : 'manual_input'}
              </span>
            </div>
          </div>

          <div className="ocr-notice-banner" data-testid="core-ocr-banner">
            <ScanLine size={18} />
            <div>
              <strong>OCR 服务未接入 · 已降级为手动录入（保留原图对照）</strong>
              <p>
                {ocrResponse?.result?.fallback_guide ??
                  '当前未接入外部 OCR 识题服务，系统不会编造识别文本。上传原图仅作本地预览对照，请拍照前裁剪或遮挡试卷姓名、学号与学校抬头。'}
              </p>
            </div>
          </div>

          <form className="form-stack" onSubmit={handleSubmit}>
            <div className="upload-box">
              <div className="upload-header">
                <span className="field-label">原图上传与本地对照（可选）</span>
                <div className="upload-actions">
                  <label className="btn btn-secondary btn-sm upload-trigger">
                    <ImagePlus size={15} />
                    <span>{imagePreview ? '更换图片' : '选择原图预览'}</span>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleImageSelect}
                      data-testid="core-image-input"
                      hidden
                    />
                  </label>
                  {imagePreview && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={clearImage}
                    >
                      <Trash2 size={14} />
                      <span>移除预览</span>
                    </button>
                  )}
                </div>
              </div>
              {imagePreview ? (
                <div className="image-preview-frame" data-testid="core-image-preview">
                  <img src={imagePreview} alt="错题原图本地预览" className="image-preview-img" />
                  <div className="image-preview-caption">
                    <span>本地文件：{imageName}</span>
                    <span className="chip chip-amber" data-testid="core-ocr-unconnected-chip">
                      OCR 服务未接入 · 降级手动录入
                    </span>
                  </div>
                  <label className="ocr-confirm-toggle">
                    <input
                      type="checkbox"
                      checked={ocrUserConfirmed}
                      onChange={(e) => setOcrUserConfirmed(e.target.checked)}
                      data-testid="core-confirm-ocr-checkbox"
                    />
                    <span>
                      我已对照原图人工核对题面与公式符号（保存为 <strong>用户已确认</strong>）
                    </span>
                  </label>
                </div>
              ) : (
                <p className="upload-placeholder">
                  支持 PNG / JPG / WebP（≤ 2 MB），上传后将提示「OCR 服务未接入」并保留原图供下方手动录入对照。
                </p>
              )}
            </div>

            <div className="form-row-2">
              <label className="field">
                <span className="field-label">学科</span>
                <select
                  className="input"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                >
                  {SUBJECT_LIST.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="field-label">题型难度层级</span>
                <select
                  className="input"
                  value={difficulty}
                  onChange={(e) => setDifficulty(e.target.value as DifficultyTier)}
                >
                  <option value="L1">L1 · 基础巩固</option>
                  <option value="L2">L2 · 同类强化</option>
                  <option value="L3">L3 · 综合提升</option>
                  <option value="L4">L4 · 思维拓展</option>
                </select>
              </label>
            </div>

            <div className="form-row-2">
              <label className="field">
                <span className="field-label">主干章节</span>
                <select
                  className="input"
                  value={chapterId}
                  onChange={(e) => handleChapterChange(e.target.value)}
                  data-testid="core-chapter-select"
                >
                  {KNOWLEDGE_CHAPTERS.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="field-label">二级考点（16 核心 + 兜底）</span>
                <select
                  className="input"
                  value={knowledgeNodeId}
                  onChange={(e) => setKnowledgeNodeId(e.target.value)}
                  data-testid="core-node-select"
                >
                  {chapterNodes.map((node) => (
                    <option key={node.id} value={node.id}>
                      {node.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="node-hint-box">
              <span className="muted-inline">考点说明：{selectedNode.description}</span>
              <span className="chip chip-muted">
                目标验算等级：
                {selectedNode.primary_verification_level === 'A_SYMBOLIC'
                  ? 'A 级（SymPy）'
                  : selectedNode.primary_verification_level === 'B_RULE'
                    ? 'B 级（规则核查）'
                    : 'C 级（人工复核）'}
              </span>
            </div>

            <div className="field">
              <span className="field-label">
                题面内容 <span className="required-star">*</span>
              </span>
              <div className="math-toolbar" data-testid="math-toolbar" role="toolbar" aria-label="公式符号快捷插入">
                {MATH_SHORTCUTS.map((shortcut) => (
                  <button
                    key={shortcut.id}
                    type="button"
                    className="math-shortcut-btn"
                    title={shortcut.title}
                    onClick={() => insertMathShortcut(shortcut)}
                    data-testid={`math-btn-${shortcut.id}`}
                  >
                    {shortcut.label}
                  </button>
                ))}
              </div>
              <textarea
                ref={stemTextareaRef}
                className="input textarea"
                rows={4}
                placeholder="请输入完整题干、已知条件与所求问题（支持 $...$ 与 $$...$$ LaTeX 公式，例如：求 $f(x) = x^2 - 2\\ln x$ 的单调区间）"
                value={stem}
                onChange={(e) => setStem(e.target.value)}
                data-testid="core-stem-input"
                required
              />
              {stemRisks.length > 0 && (
                <div className="risk-hint-box" data-testid="core-risk-hints">
                  <AlertTriangle size={14} />
                  <span>
                    公式核对提示（{stemRisks.length} 处）：{stemRisks[0].reason}
                  </span>
                </div>
              )}
              {stem.includes('$') && (
                <div className="math-preview-box" data-testid="core-math-preview">
                  <span className="math-preview-label">KaTeX 公式实时预览</span>
                  <MathRenderer as="div" text={stem} />
                </div>
              )}
            </div>

            <div className="form-row-2">
              <label className="field">
                <span className="field-label">我的错解</span>
                <textarea
                  className="input textarea"
                  rows={3}
                  placeholder="记录当时的错误解法或错误结果，便于复盘定位漏洞"
                  value={myAnswer}
                  onChange={(e) => setMyAnswer(e.target.value)}
                  data-testid="core-my-answer-input"
                />
              </label>

              <label className="field">
                <span className="field-label">正确答案 / 关键步骤</span>
                <textarea
                  className="input textarea"
                  rows={3}
                  placeholder="记录正确结论与关键约束条件（如定义域、Δ>0、n=1 检验）"
                  value={correctAnswer}
                  onChange={(e) => setCorrectAnswer(e.target.value)}
                  data-testid="core-correct-answer-input"
                />
              </label>
            </div>

            <div className="form-row-2">
              <label className="field">
                <div className="label-with-meta">
                  <span className="field-label">错因归类</span>
                  <ErrorReasonSourceBadge
                    source={userEditedErrorReason ? 'user_edited' : 'ai_inferred'}
                  />
                </div>
                <select
                  className="input"
                  value={errorCategory}
                  onChange={(e) => {
                    setErrorCategory(e.target.value as ErrorReasonCategory);
                    setUserEditedErrorReason(true);
                  }}
                  data-testid="core-error-category-select"
                >
                  {ERROR_REASON_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="field-label">具体错因与防错动作</span>
                <input
                  type="text"
                  className="input"
                  placeholder="例如：遇到 ln(x) 必须先写定义域 x > 0"
                  value={errorDetail}
                  onChange={(e) => setErrorDetail(e.target.value)}
                />
              </label>
            </div>

            {diagnosisState && (
              <div className="diagnosis-card" data-testid="core-diagnosis-card">
                <div className="diagnosis-card-head">
                  <div className="chip-row">
                    <span className="chip chip-node" data-testid="core-diagnosis-label">
                      <Sparkles size={12} />
                      <span>{diagnosisState.result.label}</span>
                    </span>
                    <span className="chip chip-tier" data-testid="core-diagnosis-confidence">
                      置信度 {Math.round(diagnosisState.result.confidence * 100)}%（
                      {CONFIDENCE_BAND_LABEL[diagnosisState.result.confidence_band]}）
                    </span>
                    <ErrorReasonSourceBadge source={diagnosisState.appliedSource} />
                  </div>
                </div>
                <p className="diagnosis-summary">
                  规则建议错因：<strong>{diagnosisState.result.error_reason_category}</strong>
                  {diagnosisState.result.evidence.length > 0 && (
                    <span> — {diagnosisState.result.evidence[0]}</span>
                  )}
                </p>
                {diagnosisState.result.suggestions.length > 0 && (
                  <p className="muted-inline">
                    防错建议：{diagnosisState.result.suggestions[0]}
                  </p>
                )}
                <div className="diagnosis-override-row">
                  <label className="muted-inline" htmlFor="core-saved-error-override">
                    {diagnosisState.savedProblemId
                      ? '可随时修改已保存错题的错因（修改后记为「用户已编辑」）：'
                      : '可采纳或手动覆盖此建议：'}
                  </label>
                  <select
                    id="core-saved-error-override"
                    className="input input-sm diagnosis-override-select"
                    value={diagnosisState.appliedCategory}
                    onChange={(e) =>
                      handleSavedErrorCategoryOverride(e.target.value as ErrorReasonCategory)
                    }
                    data-testid="core-saved-error-override"
                  >
                    {ERROR_REASON_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {formError && (
              <div className="alert alert-danger" role="alert">
                <AlertCircle size={16} />
                <span>{formError}</span>
              </div>
            )}

            {savedNotice && (
              <div className="alert alert-success" role="status" data-testid="core-saved-notice">
                <Check size={16} />
                <span>{savedNotice}</span>
              </div>
            )}

            <div className="form-actions">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={isDiagnosing}
                data-testid="core-submit-btn"
              >
                {isDiagnosing ? '规则诊断并保存中...' : '保存错题并运行规则诊断'}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={runDiagnosisPreview}
                disabled={isDiagnosing}
                data-testid="core-run-diagnose-btn"
              >
                仅预览本地规则诊断
              </button>
              <span className="muted-inline">
                通过统一 DataLayer 保存至 localStorage（key: cosmo-3-phase1）
              </span>
            </div>
          </form>
        </section>

        <aside className="panel core-recent-panel">
          <div className="panel-header">
            <h2 className="panel-title">已录入错题列表（{problems.length}）</h2>
            <span className="muted-inline">最新优先</span>
          </div>

          {problems.length === 0 ? (
            <div className="empty-state compact-empty">
              <p className="empty-title">还没有错题记录</p>
              <p className="empty-desc">在左侧填写并保存第一道错题，即可进入 Lab 练习。</p>
            </div>
          ) : (
            <div className="recent-list">
              {problems.map((problem) => {
                const node = getKnowledgeNodeById(problem.knowledge_node_id);
                return (
                  <article key={problem.id} className="recent-item" data-testid="core-recent-item">
                    <div className="chip-row">
                      <span className="chip chip-node">{node.name}</span>
                      <span className="chip chip-tier">{problem.difficulty}</span>
                      <OcrStatusBadge status={problem.ocr_status} />
                      <ErrorReasonSourceBadge source={problem.error_reason_source} />
                      {problem.is_demo_seed && <span className="chip chip-seed">示例</span>}
                    </div>
                    <MathRenderer as="p" className="recent-stem" text={problem.stem} />
                    <div className="recent-footer">
                      <span className="muted-inline">
                        {new Date(problem.created_at).toLocaleDateString('zh-CN')} ·{' '}
                        {problem.error_reason_category}
                      </span>
                      <div className="recent-actions">
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs"
                          onClick={() => onOpenInKnowledge(problem.id)}
                        >
                          档案详情
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-xs"
                          onClick={() => onPracticeInLab(problem.id)}
                        >
                          <span>去 Lab</span>
                          <ArrowRight size={13} />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
