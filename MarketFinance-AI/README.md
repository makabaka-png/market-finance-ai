# MarketFinance AI

市场营销管理 AI 在内部财务场景的完整 MVP：市场费用预算、费用报销、发票识别、审批流、预算预警、营销 ROI 分析和 AI 自然语言问答。

## 功能

- 经营总览：总预算、已支出、执行率、待审批、预警数、平均审批周期
- 预算项目：项目台账、预算执行进度、收入归因、ROI 排序
- 费用报销：费用录入、状态筛选、发票文本识别、AI 风险校验
- 审批中心：待审批列表、通过/驳回、审批效率统计
- AI 分析：自然语言查询预算、费用、审批、ROI、趋势和风险
- 预警中心：预算超支、重复发票、高金额费用、待审批积压
- 可选 OpenAI 兼容接口：配置 API Key 后自动使用大模型回答，未配置时使用本地规则引擎

## 快速启动

需要 Node.js 22 或更高版本，不依赖 npm 包和外部数据库。

```bash
node server.js
```

或使用 npm：

```bash
npm.cmd start
```

启动后访问：

```text
http://localhost:3000
```

数据会自动写入 `data/market-finance.db`，首次启动会自动创建演示数据。

## AI 配置

默认使用本地规则引擎，无需任何配置。

如需接入 OpenAI 兼容接口，设置环境变量后重启：

```bash
$env:OPENAI_API_KEY="sk-..."
$env:OPENAI_BASE_URL="https://api.openai.com/v1"
$env:OPENAI_MODEL="gpt-4o-mini"
node server.js
```

`OPENAI_BASE_URL` 和 `OPENAI_MODEL` 可选，默认分别使用 `https://api.openai.com/v1` 和 `gpt-4o-mini`。

## API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查与 AI 引擎状态 |
| GET | `/api/summary` | 经营总览数据 |
| GET | `/api/campaigns` | 项目列表 |
| POST | `/api/campaigns` | 新建项目 |
| GET | `/api/campaigns/:id` | 项目详情与费用明细 |
| GET | `/api/expenses` | 费用列表 |
| POST | `/api/expenses` | 新增费用并触发 AI 校验 |
| POST | `/api/expenses/:id/approve` | 审批通过 |
| POST | `/api/expenses/:id/reject` | 审批驳回 |
| GET | `/api/alerts` | 预警列表 |
| POST | `/api/alerts/:id/resolve` | 处理预警 |
| GET | `/api/insights` | AI 经营洞察 |
| POST | `/api/ai/chat` | AI 自然语言问答 |
| POST | `/api/ai/ocr` | 发票文本识别 |
| POST | `/api/ai/validate` | 费用风险校验 |

## 项目结构

```text
.
├─ server.js          # HTTP 服务与 REST API
├─ src/db.js          # SQLite 数据模型与演示数据
├─ src/ai.js          # 本地规则 AI 与 OpenAI 兼容接口
└─ public/            # 原生单页应用
   ├─ index.html
   ├─ styles.css
   └─ app.js
```

## 说明

这是一个可运行 MVP，重点是把营销业务与财务管控闭环串起来。真实生产环境可在此基础上替换为真实发票 OCR、企业微信/钉钉审批回调、权限角色、财务科目映射和数据库迁移体系。

## 面试准备

- [面试答辩要点](docs/面试答辩要点.md)
- [演示脚本](docs/演示脚本.md)
