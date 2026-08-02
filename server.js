'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const db = require('./src/db');
const ai = require('./src/ai');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');

db.seedIfEmpty();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    chunks.push(chunk);
    size += chunk.length;
    if (size > 5 * 1024 * 1024) {
      throw new HttpError(413, '请求体过大');
    }
  }
  if (chunks.length === 0) {
    return {};
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, '请求体不是有效 JSON');
  }
}

function recentMonths(count) {
  const result = [];
  const now = new Date();
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    result.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  return result;
}

function buildSummary() {
  const campaigns = db.listCampaigns();
  const expenses = db.listExpenses();
  const alerts = db.listAlerts();
  const openAlerts = alerts.filter((a) => a.status === 'open');
  const approved = expenses.filter((e) => e.status === 'approved');
  const pending = expenses.filter((e) => e.status === 'pending');

  const totalBudget = campaigns.reduce((sum, c) => sum + Number(c.budget || 0), 0);
  const totalSpend = approved.reduce((sum, e) => sum + Number(e.amount || 0), 0);
  const pendingAmount = pending.reduce((sum, e) => sum + Number(e.amount || 0), 0);
  const activeCampaignCount = campaigns.filter((c) => c.status === 'active').length;

  const reviewed = approved.filter((e) => e.reviewed_at && e.submitted_at);
  const avgApprovalHours = reviewed.length
    ? reviewed.reduce((sum, e) => sum + (new Date(e.reviewed_at) - new Date(e.submitted_at)) / 3600000, 0) / reviewed.length
    : 0;

  const months = recentMonths(6);
  const monthMap = new Map(months.map((m) => [m, 0]));
  for (const e of approved) {
    const key = String(e.expense_date || '').slice(0, 7);
    if (monthMap.has(key)) {
      monthMap.set(key, monthMap.get(key) + Number(e.amount || 0));
    }
  }
  const monthlyTrend = months.map((month) => ({ month, spend: monthMap.get(month) }));

  const categoryMap = new Map();
  for (const e of approved) {
    categoryMap.set(e.category, (categoryMap.get(e.category) || 0) + Number(e.amount || 0));
  }
  const categorySpend = [...categoryMap.entries()]
    .map(([category, amount]) => ({
      category,
      amount,
      percent: totalSpend > 0 ? amount / totalSpend : 0,
      color: ai.CATEGORY_COLORS[category] || '#94a3b8'
    }))
    .sort((a, b) => b.amount - a.amount);

  const topCampaigns = campaigns
    .filter((c) => c.roi != null)
    .sort((a, b) => b.roi - a.roi)
    .slice(0, 6);

  return {
    metrics: {
      totalBudget,
      totalSpend,
      executionRate: totalBudget > 0 ? totalSpend / totalBudget : 0,
      pendingAmount,
      pendingCount: pending.length,
      openAlertCount: openAlerts.length,
      activeCampaignCount,
      approvedCount: approved.length,
      avgApprovalHours
    },
    monthlyTrend,
    categorySpend,
    topCampaigns,
    recentAlerts: alerts.slice(0, 5),
    campaigns,
    expenses,
    alerts
  };
}

function getExpenseFilters(query) {
  const filters = {};
  if (query.get('status')) filters.status = query.get('status');
  if (query.get('campaignId')) filters.campaignId = query.get('campaignId');
  if (query.get('q')) filters.q = query.get('q');
  return filters;
}

async function handleApi(req, res, pathname, query, body) {
  if (req.method === 'GET' && pathname === '/api/health') {
    sendJson(res, 200, {
      status: 'ok',
      engine: process.env.OPENAI_API_KEY ? 'openai-compatible' : 'local-rules',
      time: new Date().toISOString()
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/summary') {
    const data = buildSummary();
    data.insights = ai.generateInsights(data);
    sendJson(res, 200, data);
    return;
  }

  if (req.method === 'GET' && pathname === '/api/insights') {
    const data = buildSummary();
    sendJson(res, 200, ai.generateInsights(data));
    return;
  }

  if (req.method === 'GET' && pathname === '/api/campaigns') {
    sendJson(res, 200, db.listCampaigns());
    return;
  }

  if (req.method === 'POST' && pathname === '/api/campaigns') {
    if (!body.name || !body.budget) {
      throw new HttpError(400, '项目名称和预算为必填项');
    }
    const campaign = db.createCampaign(body);
    sendJson(res, 201, campaign);
    return;
  }

  const campaignMatch = pathname.match(/^\/api\/campaigns\/(\d+)$/);
  if (req.method === 'GET' && campaignMatch) {
    const campaign = db.getCampaignById(Number(campaignMatch[1]));
    if (!campaign) {
      throw new HttpError(404, '项目不存在');
    }
    const expenses = db.listExpenses({ campaignId: campaign.id });
    sendJson(res, 200, { campaign, expenses });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/expenses') {
    sendJson(res, 200, db.listExpenses(getExpenseFilters(query)));
    return;
  }

  if (req.method === 'POST' && pathname === '/api/expenses') {
    if (!body.campaignId || !body.title || !body.amount) {
      throw new HttpError(400, '项目、费用名称和金额为必填项');
    }
    const data = buildSummary();
    const validation = ai.validateExpense(data, body);
    const expense = db.createExpense({
      ...body,
      aiScore: validation.score,
      aiNote: validation.summary
    });

    for (const flag of validation.flags) {
      db.createAlert({
        level: flag.level === 'critical' ? 'critical' : 'warning',
        title: flag.level === 'critical' ? '费用提交风险' : '费用提交提示',
        detail: flag.message,
        metric: `AI 评分 ${validation.score}`,
        relatedType: 'expense',
        relatedId: expense.id
      });
    }

    sendJson(res, 201, { expense, validation });
    return;
  }

  const expenseActionMatch = pathname.match(/^\/api\/expenses\/(\d+)\/(approve|reject)$/);
  if (req.method === 'POST' && expenseActionMatch) {
    const id = Number(expenseActionMatch[1]);
    const expense = db.getExpenseById(id);
    if (!expense) {
      throw new HttpError(404, '费用单据不存在');
    }

    if (expenseActionMatch[2] === 'approve') {
      const updated = db.approveExpense(id, body.reviewer || '财务审核员');
      const campaign = db.getCampaignById(updated.campaign_id);
      if (campaign && campaign.spend > campaign.budget) {
        db.createAlert({
          level: 'critical',
          title: '项目已确认超支',
          detail: `${campaign.name} 已支出 ${ai.fmtMoney(campaign.spend)}，超过预算 ${ai.fmtMoney(campaign.budget)}，请补充预算调整。`,
          metric: `超支 ${ai.fmtMoney(campaign.spend - campaign.budget)}`,
          relatedType: 'campaign',
          relatedId: campaign.id
        });
      }
      sendJson(res, 200, { expense: updated });
      return;
    }

    if (!body.reason) {
      throw new HttpError(400, '驳回原因不能为空');
    }
    const updated = db.rejectExpense(id, body.reviewer || '财务审核员', body.reason);
    sendJson(res, 200, { expense: updated });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/alerts') {
    sendJson(res, 200, db.listAlerts());
    return;
  }

  const alertMatch = pathname.match(/^\/api\/alerts\/(\d+)\/resolve$/);
  if (req.method === 'POST' && alertMatch) {
    const alert = db.resolveAlert(Number(alertMatch[1]));
    if (!alert) {
      throw new HttpError(404, '预警不存在');
    }
    sendJson(res, 200, { alert });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/ai/chat') {
    const message = String(body.message || '').trim();
    if (!message) {
      throw new HttpError(400, '消息不能为空');
    }
    const result = await ai.answerQuestion(buildSummary(), message);
    sendJson(res, 200, result);
    return;
  }

  if (req.method === 'POST' && pathname === '/api/ai/ocr') {
    const text = String(body.text || '').trim();
    if (!text) {
      throw new HttpError(400, '请粘贴发票文本');
    }
    sendJson(res, 200, ai.parseInvoice(text));
    return;
  }

  if (req.method === 'POST' && pathname === '/api/ai/validate') {
    sendJson(res, 200, ai.validateExpense(buildSummary(), body));
    return;
  }

  throw new HttpError(404, '接口不存在');
}

function serveStatic(req, res, pathname) {
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const filePath = path.resolve(PUBLIC_DIR, relative);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    sendJson(res, 403, { error: '禁止访问' });
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      sendJson(res, 404, { error: '文件不存在' });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': data.length
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    sendJson(res, 400, { error: '无效请求地址' });
    return;
  }

  const pathname = url.pathname;
  const query = url.searchParams;

  try {
    if (pathname.startsWith('/api/')) {
      const body = ['POST', 'PATCH', 'PUT'].includes(req.method) ? await readBody(req) : {};
      await handleApi(req, res, pathname, query, body);
      return;
    }
    if (req.method === 'GET') {
      serveStatic(req, res, pathname);
      return;
    }
    sendJson(res, 405, { error: '请求方法不允许' });
  } catch (err) {
    if (err instanceof HttpError) {
      sendJson(res, err.status, { error: err.message });
      return;
    }
    sendJson(res, 500, { error: '服务器内部错误' });
  }
});

server.listen(PORT, () => {
  console.log(`MarketFinance AI running at http://localhost:${PORT}`);
  console.log(`AI engine: ${process.env.OPENAI_API_KEY ? 'OpenAI-compatible (configured)' : 'local rules (no API key)'}`);
});
