# 案件工作台 · Dacheng MatterDesk Plugin

DeepSeek Harness 的本地优先案件工作台插件。案件材料保留在本地文件夹，工作台只保存结构化索引与进度，需要时一键打开本地案卷。

## 核心能力

- **案件管理**：整体状态（待开始 / 办理中 / 已结案 / 已归档）、程序阶段、案号、当事人、联系人、保全记录。
- **任务与日历**：案件 → 任务 → 步骤；执行时间与截止日期各自独立；周日历支持拖拽与拉伸。
- **统一收件口**：一句话登记任务、进展、跟进、法院链接；支持拖入文件与文件夹。
- **文件夹直接绑定**：拖入本地文件夹即绑定为项目文件夹（不新建、不复制），「打开项目文件夹」直接打开本地案卷。
- **文书提取**：PDF / Word / 图片本地提取文字（pdftotext / textutil / tesseract），生成待核对草稿，用户确认后写入案件与日历（传票、保全、判决、缴费通知）。
- **期限引擎**：上诉期按送达日起算；保全到期提前 45 天提醒；缴费跟进自动结清。
- **AI 助手**：通过 Harness 工具登记案件最新进展、开庭、期限、续封等。

## 开发

```bash
npm install
npm run build    # 构建 dist/client.js
npm run check    # store / tools / file-drop / backfill / interpret 自检
```

## 目录结构

- `host/` — Host 后端（store、HTTP API、代理工具、归档、补档、文书提取）
- `src/client/` — React 前端
- `shared/` — 纯逻辑（日期、自然语言解析、派生视图、期限算法）
- `scripts/` — 自检脚本

## 说明

本插件为本地原型/个人使用形态。文书提取依赖本机已安装的 `pdftotext`、`textutil`、`tesseract`（含中文 `chi_sim`）；未接入真实飞书、Outlook 或云 OCR。
