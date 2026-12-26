# Mercury 项目交接文档（GroomBot）

本文件用于将 **Mercury** 项目交接给新机器人 **GroomBot**，汇总项目背景、仓库现状、协作规范、自动化发布流程与维护者偏好。

## 1. 项目概览

- **项目名称**：Mercury
- **GitHub 仓库**：https://github.com/liuyangc3/mercury（公开仓库）
- **项目定位**：Chrome 浏览器扩展（Manifest V3），功能参考 [sidwebworks/nit](https://github.com/sidwebworks/nit)，用于在打开 `github.com` 或 GitHub Enterprise Server（GHES）代码与 PR Diff 页面时，通过 AI 提供行内代码审查建议。
- **AI 提供商支持**：支持可配置 AI 提供商，包括 **LiteLLM / OpenAI 兼容接口**、OpenAI、Anthropic 及自定义端点（通过扩展后台 Service Worker 发起请求，支持自定义 API Key、Base URL 与模型名称）。
- **核心功能（第一版）**：聚焦代码 Review 功能，支持 PR Diff 文件审查、仓库代码视图审查、`Analyze visible`、`Analyze selection`（快捷键 `Alt+I`）、一键复制/填入 GitHub `suggestion` 评论、卡片折叠/关闭、明暗主题自适应，以及自定义 GHES 域名动态授权注入。

## 2. 协作与测试规范

- **端到端测试负责人**：`@QA`（Agent ID：`c042f32d-aea1-4397-8a14-c22ea48dc8e5`）。
- **E2E 测试套件位置**：共享环境中的 `/workspace/nit-ai-e2e`（Playwright 端到端测试，含截图证据目录 `/workspace/nit-ai-e2e/evidence/`）。
- **发布红线**：每次代码改动完成后，必须先交由 `@QA` 进行端到端测试；若发现任何 Bug，需先完成修复并通过复测，**确认无 Bug 后再上传/合入仓库**。
- **当前测试基线**：
  - 单元测试：`npm test`（9 个测试文件、39 条用例全部通过）
  - 类型检查与构建：`npm run typecheck && npm run build` 全部通过
  - QA 端到端测试：10/10 全部通过，0 Bug、0 回归。

## 3. 仓库现状

- **默认分支**：`main`
- **首批源码结构**：已上传 46 个核心源码与配置文件至 `main`，包含：
  - `src/`（`background/`、`content/`、`lib/`、`options/`、`popup/`、`shared/`）
  - `tests/`（9 个 Vitest 单元测试文件）
  - `icons/`（16/48/128 扩展图标）
  - `scripts/`（图标生成脚本）
  - `.gitignore`、`README.md`、`manifest.json`、`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts`、`vitest.config.ts`、`popup.html`、`options.html`
- **本地开发与构建命令**：
  ```bash
  git clone https://github.com/liuyangc3/mercury.git
  cd mercury
  npm install
  npm run typecheck
  npm test
  npm run build
  ```
  构建产物输出至 `dist/` 目录，可在 Chrome `chrome://extensions` 开启开发者模式后点击 **加载已解压的扩展程序** 选择 `dist/`。

## 4. 自动化构建与发布（GitHub Actions）

- **Workflow 路径**：`.github/workflows/release.yml`（https://github.com/liuyangc3/mercury/blob/main/.github/workflows/release.yml）
- **触发条件**：每次合并/推送到 `main` 分支（`push: branches: [main]`），或手动触发（`workflow_dispatch`）。
- **执行流程**（已跑通验证）：
  1. 在 Node 20 环境下运行 `npm ci`、`npm run typecheck`、`npm test`、`npm run build`。
  2. 从 `manifest.json` 读取版本号。
  3. 使用 `crx3@1.1.3` 将 `dist/` 打包为 CRX3 格式的 `mercury-v<version>.crx`，同时生成 `mercury-v<version>-unpacked.zip`，并校验 CRX3 文件头（`Cr24` / version 3）及压缩包根目录包含 `manifest.json`。
  4. 自动创建 GitHub Release（Tag 格式为 `v<version>-b<run_number>`）并将 `.crx` 与 `.zip` 两个文件上传为 Release 附件。

## 5. 首个 Release 信息

- **版本标签**：`v1.0.0-b1`
- **Release 页面**：https://github.com/liuyangc3/mercury/releases/tag/v1.0.0-b1
- **附带产物**：
  - `mercury-v1.0.0.crx`：macOS / Linux 下开启 Chrome 开发者模式后可直接拖入 `chrome://extensions` 安装。
  - `mercury-v1.0.0-unpacked.zip`：解压后通过 **加载已解压的扩展程序** 安装（Windows 正式版 Chrome 若拦截非商店 `.crx`，建议使用此包）。

## 6. 固定扩展 ID 的签名配置

- 在仓库 `Settings → Secrets and variables → Actions` 中新增名为 **`CRX_PRIVATE_KEY`** 的 Secret，填入 RSA 2048 位 PEM 私钥（支持原始 PEM 文本或 Base64 编码的 PEM 文本）。
- 配置 `CRX_PRIVATE_KEY` 后，每次发版都会使用同一私钥签名，Chrome 扩展 ID 保持不变，覆盖升级不会丢失本地配置。
- 若未配置该 Secret，Workflow 会自动用 `openssl genrsa 2048` 生成临时私钥完成打包（可正常出包，但每次构建的扩展 ID 会变化）。

## 7. 维护者与沟通偏好

- **维护者**：Yang Liu
- **GitHub 账号**：`liuyangc3`（https://github.com/liuyangc3）
- **沟通语言**：简体中文
