# COSMO 3.0 · Phase 1（个人数学错题学习实验室底座）

> **当前阶段**：Phase 1（底座、隐私与 RLS、三核心基础交互，零 AI 外部依赖）  
> **依据文档**：`~/workspace/proactivity/cosmo-wrong-problem/COSMO-3.0-方案修订版.md`  
> **红线遵守**：COSMO 2.0 原目录完全冻结只读；无真实学生数据；前端零 AI/OCR/service_role 密钥；所有未接 AI/SymPy 入口均诚实标注。

## 1. 快速开始

### 环境要求
- Node.js `>= 20`（实测验证环境：`Node v24.22.1` / `npm 10.9.4`）

### 安装依赖
```bash
cd ~/workspace/cosmo-3
npm install
```

### 启动开发服务器
```bash
npm run dev
```
启动后访问终端输出地址（默认 `http://localhost:5173`）。

### 构建生产包
```bash
npm run build
```

### 运行单元测试
```bash
npm test
```

## 2. 本地演示模式说明（零配置直接运行）

- 本工程**无需配置 `.env`** 即可完整运行：当 `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` 缺失或保持占位符时，`src/lib/supabaseClient.ts` 自动安全降级为**本地演示模式（Local Demo Mode）**，不报错、不白屏。
- 本地数据持久化于浏览器 `localStorage`（Key：`cosmo-3-phase1`）。
- 首次启动会自动注入 **2 道虚构高中数学示例错题**（明确标注「示例 · 可删除」），其中 1 道预设为已到期状态，便于立即验证首页「今日待复练」列表。
- 支持在 `Knowledge` 页面一键导出 JSON / Markdown 备份及预览式增量导入 JSON；支持在「账户与隐私」页面恢复示例数据或输入确认词清空本地数据。

## 3. Supabase 底座配置（可选，供接入真实项目时使用）

1. 复制 `.env.example` 为 `.env.local` 并填入真实 Supabase 项目 URL 与 `anon` 公钥：
   ```bash
   cp .env.example .env.local
   ```
   > **安全红线**：前端环境变量仅允许 `VITE_SUPABASE_URL` 与 `VITE_SUPABASE_ANON_KEY`，**严禁**放入 `service_role`、AI、OCR 或 SymPy 密钥。
2. 在 Supabase SQL Editor 中执行 `supabase/migrations/0001_init.sql`：
   - 创建 `profiles`、`knowledge_nodes`、`wrong_problems`、`variants`、`attempts`、`user_knowledge_states` 六张核心表；
   - 预置第 1.3 节 **16 个高中数学二级考点 + 1 个「其他数学考点」兜底**；
   - 全表开启 `ENABLE ROW LEVEL SECURITY` 与 `FORCE ROW LEVEL SECURITY`，实施严格的 `auth.uid() = user_id` 行级隔离；
   - 附带私有 Storage 桶 `problem-images` 建桶与 `{auth.uid()}/` 前缀 RLS 策略 SQL 规范说明。

## 4. 核心目录结构

```text
~/workspace/cosmo-3/
├── .env.example                     # 仅含 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY 占位
├── index.html                       # 应用入口 HTML
├── package.json                     # 依赖与 scripts (dev/build/preview/test)
├── vite.config.ts                   # Vite 构建与 Vitest 单测配置
├── supabase/
│   └── migrations/0001_init.sql     # Supabase 全表 Schema + RLS + 16+1 考点种子 + Storage 策略
└── src/
    ├── main.tsx                     # 入口（注册全局错误捕获）
    ├── App.tsx                      # 响应式主壳（桌面侧栏 / 移动底栏 + ErrorBoundary）
    ├── styles/app.css               # Premium Dark 视觉体系 (#080D18/#111C2D/#319BFF/#47D5C0)
    ├── types/domain.ts              # 与 Supabase Schema 对齐的 TypeScript 领域模型
    ├── data/
    │   ├── taxonomy.ts              # 16 个核心二级考点（4×4）+ 其他数学考点兜底
    │   └── seedData.ts              # 2 道虚构示例种子错题（标注「示例」）
    ├── components/
    │   ├── CosmoLogo.tsx            # COSMO 宽字距字标 + 轨道环 SVG Logo
    │   └── Badges.tsx               # 掌握度四状态徽章、A/B/C 验证徽章规范、1/3/7/14 复练进度
    ├── pages/
    │   ├── HomePage.tsx             # 轻量「今日待复练」（≤5 条到期题 + 录新题快捷入口）
    │   ├── CorePage.tsx             # 错题录入表单、原图本地预览（标 OCR 未接入）、录入列表
    │   ├── LabPage.tsx              # L1-L4 本地模拟模板变式、A/B/C 样式演示、计时自评与复练计数
    │   ├── KnowledgePage.tsx        # 顶部 3 项事实计数、16+1 筛选树、搜索/编辑/删除/导入导出
    │   └── AccountPage.tsx          # 认证基础 UI、演示模式切换、未成年人隐私说明、脱敏错误日志
    └── lib/
        ├── supabaseClient.ts        # 安全降级本地演示模式的 Supabase 客户端封装
        ├── storage.ts               # localStorage (cosmo-3-phase1) 持久化、筛选、导入导出
        ├── mastery.ts               # 第 4 章掌握度计算、跨日≥18h、防刷题与纯自评封顶逻辑
        ├── mockVariants.ts          # L1-L4 本地规则模板变式生成器（诚实标注模拟模板）
        ├── errorLog.ts              # 全局错误捕获、PII 脱敏、本地记录与导出
        └── __tests__/               # Vitest 单元测试（14 个用例）
```

## 5. Phase 1 诚实边界说明

- **未接入真实 OCR**：Core 页面图片上传仅作浏览器本地预览对照，明确标注 `OCR 未接入（Phase 2 规划）`。
- **未接入真实 AI / SymPy**：Lab 页面变式为本地确定性规则模板，顶部与卡片均强制标注 `模拟模板 · 未接 AI · 未经 SymPy 验证`；A/B 级验证徽章仅作规范样式演示，绝不虚标当前模拟变式为「已验证」。
- **不虚标「已掌握」**：掌握度引擎严格执行样本量门槛、跨日 `≥18h` 与防刷题规则，且纯自评/模拟模板记录最高封顶在 `待巩固`，绝不虚标 `已掌握`。

## 6. G1 收口测试运行方式（2026-12-20）

详见 `G1-测试报告.md`，原始输出在 `g1-evidence/`。

```bash
npm test            # Vitest：含 KaTeX 异常公式、cosmo-v2/wrong-problem-v1 迁移测试
npm run test:rls    # 本地真实 PostgreSQL（PGlite WASM）双账号 RLS 越权矩阵
npm run test:backup # 本地备份→清空→恢复演练（校验和比对）
npm run build       # 先构建，Playwright 用 preview 服务
npm run test:e2e    # Playwright 手机视口 390x844 核心流程（需先 npx playwright install chromium）
```

注意：RLS/备份为**本地** PostgreSQL 验证，不等于云端 Supabase 项目验证；云端隔离测试项目尚未搭建（需 Ren 本人提供/创建 Supabase 项目后补跑）。

## Phase 2A（2026-12-20）

- 计划：`PHASE2A-开发计划.md`；交付报告：`PHASE2A-交付报告.md`；证据：`phase2a-evidence/`。
- AI Engine 四层架构在 `src/lib/aiEngine/`（Gateway→Provider Adapter→Task Router→Fallback）。外部大模型与 OCR 未接真实服务（无凭据），诊断为本地规则、变式为规则生成，UI 如实标注。
- SymPy 本地真实验算服务：`npm run serve:sympy`（127.0.0.1:8765），测试 `npm run test:sympy`。前端接线：`.env` 设 `VITE_SYMPY_ENDPOINT=http://127.0.0.1:8765`（公开 URL，非密钥）；不设则诚实显示未连接未验证。
- G1 已正式关闭；cosmo-3-test 仅隔离测试，生产前门禁见交付报告。
