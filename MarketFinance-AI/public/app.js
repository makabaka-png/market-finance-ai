'use strict';

const state = {
  view: 'dashboard',
  summary: null,
  campaigns: [],
  expenses: [],
  alerts: [],
  insights: [],
  expenseFilter: { status: '', campaignId: '', q: '' },
  alertFilter: 'all',
  aiMessages: [],
  pendingOcr: null
};

const VIEW_META = {
  dashboard: { title: '总览', subtitle: '市场费用、预算执行与风险概览' },
  campaigns: { title: '预算项目', subtitle: '项目预算、支出、收入与 ROI 台账' },
  expenses: { title: '费用报销', subtitle: '费用录入、发票识别与单据状态' },
  approvals: { title: '审批中心', subtitle: '待审批费用与审批效率' },
  ai: { title: 'AI 分析', subtitle: '自然语言查询业务数据与经营洞察' },
  alerts: { title: '预警中心', subtitle: '预算、发票与异常费用风险' }
};

const CATEGORIES = [
  '信息流广告',
  '达人合作',
  '线下活动',
  '内容制作',
  '渠道投放',
  '市场调研',
  '差旅',
  '物料制作',
  '数据工具',
  '其他'
];

const STATUS_LABEL = {
  active: '进行中',
  planning: '筹备中',
  completed: '已结束',
  pending: '待审批',
  approved: '已通过',
  rejected: '已驳回'
};

const viewRoot = document.getElementById('viewRoot');
const modalRoot = document.getElementById('modalRoot');
const toastRoot = document.getElementById('toastRoot');

document.addEventListener('DOMContentLoaded', init);

async function init() {
  bindNav();
  document.getElementById('topNewExpenseBtn').addEventListener('click', () => openExpenseModal());
  viewRoot.addEventListener('click', handleRootClick);
  viewRoot.addEventListener('change', handleRootChange);
  viewRoot.addEventListener('submit', handleRootSubmit);
  modalRoot.addEventListener('click', handleRootClick);
  modalRoot.addEventListener('change', handleRootChange);
  modalRoot.addEventListener('submit', handleRootSubmit);

  await refresh();
  render();
}

function bindNav() {
  document.querySelectorAll('.nav-item').forEach((button) => {
    button.addEventListener('click', () => setView(button.dataset.view));
  });
}

function setView(view) {
  state.view = view;
  render();
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || '请求失败');
  }
  return data;
}

async function refresh() {
  const [health, summary, campaigns, expenses, alerts] = await Promise.all([
    api('/api/health'),
    api('/api/summary'),
    api('/api/campaigns'),
    api('/api/expenses'),
    api('/api/alerts')
  ]);
  state.summary = summary;
  state.campaigns = campaigns;
  state.expenses = expenses;
  state.alerts = alerts;
  state.insights = summary.insights || [];
  document.getElementById('engineLabel').textContent = health.engine === 'openai-compatible'
    ? 'AI 引擎: OpenAI 兼容'
    : 'AI 引擎: 本地规则';
}

function render() {
  const meta = VIEW_META[state.view] || VIEW_META.dashboard;
  document.getElementById('viewTitle').textContent = meta.title;
  document.getElementById('viewSubtitle').textContent = meta.subtitle;

  document.querySelectorAll('.nav-item').forEach((button) => {
    button.classList.toggle('active', button.dataset.view === state.view);
  });

  const html = {
    dashboard: renderDashboard,
    campaigns: renderCampaignsView,
    expenses: renderExpensesView,
    approvals: renderApprovalsView,
    ai: renderAIView,
    alerts: renderAlertsView
  }[state.view]();

  viewRoot.innerHTML = html;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[char]));
}

function fmtMoney(value) {
  return new Intl.NumberFormat('zh-CN', {
    style: 'currency',
    currency: 'CNY',
    maximumFractionDigits: 0
  }).format(Number(value || 0));
}

function fmtPct(value) {
  return `${(Number(value || 0) * 100).toFixed(1)}%`;
}

function fmtRoi(value) {
  if (value == null || !Number.isFinite(Number(value))) {
    return '--';
  }
  return `${(Number(value) * 100).toFixed(1)}%`;
}

function localDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function timeLabel(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function toast(message, type = 'success') {
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.textContent = message;
  toastRoot.appendChild(node);
  setTimeout(() => node.remove(), 3200);
}

function openModal(html) {
  modalRoot.innerHTML = `<div class="modal-backdrop" data-action="close-backdrop">${html}</div>`;
}

function closeModal() {
  modalRoot.innerHTML = '';
}

function handleRootClick(event) {
  const actionEl = event.target.closest('[data-action]');
  if (!actionEl) return;
  const action = actionEl.dataset.action;

  if (action === 'close-backdrop' && event.target === actionEl) {
    closeModal();
    return;
  }
  if (action === 'close-modal') {
    closeModal();
    return;
  }
  if (action === 'new-expense') {
    openExpenseModal();
    return;
  }
  if (action === 'new-campaign') {
    openCampaignModal();
    return;
  }
  if (action === 'ocr') {
    openOcrModal();
    return;
  }
  if (action === 'validate-expense') {
    validateExpenseInModal();
    return;
  }
  if (action === 'apply-ocr') {
    const fields = state.pendingOcr || {};
    closeModal();
    openExpenseModal(fields);
    return;
  }
  if (action === 'view-campaign') {
    openCampaignDetail(Number(actionEl.dataset.id));
    return;
  }
  if (action === 'view-expense') {
    openExpenseDetail(Number(actionEl.dataset.id));
    return;
  }
  if (action === 'approve') {
    approveExpense(Number(actionEl.dataset.id));
    return;
  }
  if (action === 'reject') {
    openRejectModal(Number(actionEl.dataset.id));
    return;
  }
  if (action === 'resolve-alert') {
    resolveAlert(Number(actionEl.dataset.id));
    return;
  }
  if (action === 'chip') {
    askAI(actionEl.dataset.text);
    return;
  }
  if (action === 'filter-alert') {
    state.alertFilter = actionEl.dataset.level;
    render();
    return;
  }
  if (action === 'apply-expense-filter') {
    state.expenseFilter.status = document.getElementById('expenseStatus')?.value || '';
    state.expenseFilter.campaignId = document.getElementById('expenseCampaign')?.value || '';
    state.expenseFilter.q = document.getElementById('expenseSearch')?.value || '';
    render();
  }
}

function handleRootChange(event) {
  if (event.target.id === 'expenseStatus') {
    state.expenseFilter.status = event.target.value;
    render();
  }
  if (event.target.id === 'expenseCampaign') {
    state.expenseFilter.campaignId = event.target.value;
    render();
  }
  if (event.target.id === 'alertFilter') {
    state.alertFilter = event.target.value;
    render();
  }
}

function handleRootSubmit(event) {
  event.preventDefault();
  if (event.target.id === 'expenseForm') {
    submitExpense(event.target);
  }
  if (event.target.id === 'campaignForm') {
    submitCampaign(event.target);
  }
  if (event.target.id === 'rejectForm') {
    submitReject(event.target);
  }
  if (event.target.id === 'ocrForm') {
    submitOcr(event.target);
  }
  if (event.target.id === 'aiForm') {
    const input = document.getElementById('aiInput');
    askAI(input?.value || '');
  }
}

function formData(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function metricCard(label, value, note, accent = '') {
  return `
    <div class="metric-card">
      <div class="metric-label">${escapeHtml(label)}</div>
      <div class="metric-value" style="${accent ? `color:${accent}` : ''}">${escapeHtml(value)}</div>
      <div class="metric-note">${escapeHtml(note)}</div>
    </div>
  `;
}

function renderDashboard() {
  const m = state.summary.metrics;
  const trend = state.summary.monthlyTrend || [];
  const categories = state.summary.categorySpend || [];
  const alerts = state.summary.recentAlerts || [];
  const insights = state.insights || [];
  const campaigns = [...state.campaigns].sort((a, b) => b.utilization - a.utilization).slice(0, 5);
  const maxTrend = Math.max(...trend.map((t) => Number(t.spend || 0)), 1);

  return `
    <div class="metric-grid">
      ${metricCard('总预算', fmtMoney(m.totalBudget), `${state.campaigns.length} 个营销项目`)}
      ${metricCard('已支出', fmtMoney(m.totalSpend), `执行率 ${fmtPct(m.executionRate)}`)}
      ${metricCard('待审批', fmtMoney(m.pendingAmount), `${m.pendingCount} 笔单据待处理`, '#d97706')}
      ${metricCard('未处理预警', String(m.openAlertCount), '预算、发票与异常风险', m.openAlertCount > 0 ? '#dc2626' : '')}
      ${metricCard('平均审批', `${Number(m.avgApprovalHours || 0).toFixed(1)}h`, '近 90 天审批效率')}
    </div>

    <div class="dashboard-grid">
      <div class="stack">
        <div class="panel">
          <div class="panel-header">
            <div>
              <h2>费用趋势</h2>
              <p>最近 6 个月已通过费用</p>
            </div>
          </div>
          <div class="panel-body">
            <div class="bar-chart">
              ${trend.map((item) => `
                <div class="bar-row">
                  <div class="bar-label">${escapeHtml(item.month)}</div>
                  <div class="bar-track"><div class="bar-fill" style="width:${Math.max(2, Number(item.spend || 0) / maxTrend * 100)}%"></div></div>
                  <div class="bar-amount">${fmtMoney(item.spend)}</div>
                </div>
              `).join('')}
            </div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <div>
              <h2>项目预算执行</h2>
              <p>按执行率排序，点击查看项目详情</p>
            </div>
          </div>
          <div>
            ${campaigns.map((c) => campaignRow(c)).join('')}
          </div>
        </div>
      </div>

      <div class="stack">
        <div class="panel">
          <div class="panel-header">
            <div>
              <h2>费用分类</h2>
              <p>已通过费用占比</p>
            </div>
          </div>
          <div class="panel-body">
            <div class="category-legend">
              ${categories.slice(0, 6).map((c) => `
                <div class="category-item">
                  <div class="category-name">${escapeHtml(c.category)}</div>
                  <div class="category-amount">${fmtMoney(c.amount)} · ${fmtPct(c.percent)}</div>
                  <div class="category-bar"><span style="width:${Math.max(2, Number(c.percent || 0) * 100)}%;background:${escapeHtml(c.color)}"></span></div>
                </div>
              `).join('')}
            </div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <div>
              <h2>AI 洞察</h2>
              <p>基于当前经营数据生成</p>
            </div>
          </div>
          <div class="panel-body">
            <div class="insight-list">
              ${insights.slice(0, 3).map((item) => `
                <div class="insight-item ${escapeHtml(item.level)}">
                  <h4>${escapeHtml(item.title)}</h4>
                  <p>${escapeHtml(item.detail)}</p>
                </div>
              `).join('')}
            </div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <div>
              <h2>最新预警</h2>
              <p>最近 5 条风险提醒</p>
            </div>
          </div>
          <div class="panel-body">
            <div class="list">
              ${alerts.slice(0, 5).map((a) => `
                <div class="list-item">
                  <div class="list-title">${escapeHtml(a.title)}</div>
                  <span class="badge ${escapeHtml(a.level)}">${a.level === 'critical' ? '严重' : a.level === 'warning' ? '提示' : '信息'}</span>
                  <div class="list-detail">${escapeHtml(a.detail)}</div>
                </div>
              `).join('')}
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function campaignRow(c) {
  const progressClass = c.utilization >= 1 ? 'danger' : c.utilization >= 0.9 ? 'amber' : '';
  return `
    <div class="campaign-row" data-action="view-campaign" data-id="${Number(c.id)}">
      <div>
        <div class="campaign-name">${escapeHtml(c.name)}</div>
        <div class="campaign-meta">${escapeHtml(c.owner)} · ${STATUS_LABEL[c.status] || c.status}</div>
      </div>
      <div class="campaign-cell"><strong>${fmtMoney(c.budget)}</strong>预算</div>
      <div class="campaign-cell"><strong>${fmtPct(c.utilization)}</strong>执行率</div>
      <div class="campaign-cell">
        <div class="progress-track"><div class="progress-fill ${progressClass}" style="width:${Math.min(100, Number(c.utilization || 0) * 100)}%"></div></div>
      </div>
      <div class="campaign-cell"><strong>${fmtRoi(c.roi)}</strong>ROI</div>
    </div>
  `;
}

function renderCampaignsView() {
  return `
    <div class="toolbar">
      <div>
        <button class="btn btn-primary" type="button" data-action="new-campaign">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
          新建项目
        </button>
      </div>
    </div>
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2>项目台账</h2>
          <p>点击项目可查看费用明细</p>
        </div>
      </div>
      <div>
        ${state.campaigns.map((c) => campaignRow(c)).join('')}
      </div>
    </div>
  `;
}

function filteredExpenses() {
  let list = state.expenses;
  if (state.expenseFilter.status) {
    list = list.filter((e) => e.status === state.expenseFilter.status);
  }
  if (state.expenseFilter.campaignId) {
    list = list.filter((e) => String(e.campaign_id) === state.expenseFilter.campaignId);
  }
  if (state.expenseFilter.q) {
    const q = state.expenseFilter.q.toLowerCase();
    list = list.filter((e) => [e.title, e.vendor, e.invoice_no, e.campaign_name].join(' ').toLowerCase().includes(q));
  }
  return list;
}

function renderExpensesView() {
  const list = filteredExpenses();
  return `
    <div class="toolbar">
      <div class="toolbar-item">
        <label for="expenseStatus">状态</label>
        <select id="expenseStatus">
          <option value="">全部状态</option>
          <option value="pending" ${state.expenseFilter.status === 'pending' ? 'selected' : ''}>待审批</option>
          <option value="approved" ${state.expenseFilter.status === 'approved' ? 'selected' : ''}>已通过</option>
          <option value="rejected" ${state.expenseFilter.status === 'rejected' ? 'selected' : ''}>已驳回</option>
        </select>
      </div>
      <div class="toolbar-item">
        <label for="expenseCampaign">项目</label>
        <select id="expenseCampaign">
          <option value="">全部项目</option>
          ${state.campaigns.map((c) => `<option value="${c.id}" ${state.expenseFilter.campaignId === String(c.id) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
        </select>
      </div>
      <div class="toolbar-item">
        <label for="expenseSearch">关键词</label>
        <input id="expenseSearch" class="input" value="${escapeHtml(state.expenseFilter.q)}" placeholder="费用名称、供应商、发票号">
      </div>
      <div class="toolbar-item">
        <button class="btn" type="button" data-action="apply-expense-filter">筛选</button>
      </div>
      <div class="toolbar-item">
        <button class="btn btn-primary" type="button" data-action="new-expense">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
          新增费用
        </button>
      </div>
      <div class="toolbar-item">
        <button class="btn btn-soft" type="button" data-action="ocr">发票识别</button>
      </div>
    </div>

    <div class="panel">
      <div class="panel-header">
        <div>
          <h2>费用单据</h2>
          <p>共 ${list.length} 条记录</p>
        </div>
      </div>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>费用</th>
              <th>项目</th>
              <th>分类</th>
              <th>金额</th>
              <th>日期</th>
              <th>供应商</th>
              <th>状态</th>
              <th>AI 评分</th>
            </tr>
          </thead>
          <tbody>
            ${list.map((e) => `
              <tr data-action="view-expense" data-id="${e.id}" style="cursor:pointer">
                <td>
                  <span class="table-title">${escapeHtml(e.title)}</span>
                  <span class="cell-secondary">${escapeHtml(e.invoice_no || '无发票号')}</span>
                </td>
                <td>${escapeHtml(e.campaign_name)}</td>
                <td>${escapeHtml(e.category)}</td>
                <td class="amount">${fmtMoney(e.amount)}</td>
                <td>${escapeHtml(e.expense_date)}</td>
                <td>${escapeHtml(e.vendor || '--')}</td>
                <td><span class="badge ${escapeHtml(e.status)}">${STATUS_LABEL[e.status] || e.status}</span></td>
                <td class="amount">${e.ai_score == null ? '--' : Number(e.ai_score).toFixed(0)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
        ${list.length === 0 ? '<div class="empty-state">没有符合条件的费用单据</div>' : ''}
      </div>
    </div>
  `;
}

function renderApprovalsView() {
  const m = state.summary.metrics;
  const pending = state.expenses.filter((e) => e.status === 'pending');
  const recent = state.expenses.filter((e) => e.status !== 'pending').slice(0, 5);

  return `
    <div class="metric-grid">
      ${metricCard('待审批笔数', String(m.pendingCount), '需要财务复核')}
      ${metricCard('待审批金额', fmtMoney(m.pendingAmount), '含预算占用', '#d97706')}
      ${metricCard('平均审批周期', `${Number(m.avgApprovalHours || 0).toFixed(1)}h`, '近 90 天')}
      ${metricCard('已通过费用', String(m.approvedCount), '累计审批成功')}
    </div>

    <div class="panel" style="margin-top:16px">
      <div class="panel-header">
        <div>
          <h2>待审批费用</h2>
          <p>${pending.length} 笔单据等待处理</p>
        </div>
      </div>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>费用</th>
              <th>项目</th>
              <th>金额</th>
              <th>申请人</th>
              <th>提交时间</th>
              <th>AI 评分</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            ${pending.map((e) => `
              <tr>
                <td>
                  <span class="table-title">${escapeHtml(e.title)}</span>
                  <span class="cell-secondary">${escapeHtml(e.vendor || '--')}</span>
                </td>
                <td>${escapeHtml(e.campaign_name)}</td>
                <td class="amount">${fmtMoney(e.amount)}</td>
                <td>${escapeHtml(e.applicant)}</td>
                <td>${timeLabel(e.submitted_at)}</td>
                <td class="amount">${e.ai_score == null ? '--' : Number(e.ai_score).toFixed(0)}</td>
                <td>
                  <div style="display:flex;gap:6px">
                    <button class="btn btn-sm btn-primary" type="button" data-action="approve" data-id="${e.id}">通过</button>
                    <button class="btn btn-sm btn-danger" type="button" data-action="reject" data-id="${e.id}">驳回</button>
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
        ${pending.length === 0 ? '<div class="empty-state">没有待审批费用</div>' : ''}
      </div>
    </div>

    <div class="panel" style="margin-top:16px">
      <div class="panel-header">
        <div>
          <h2>最近处理</h2>
          <p>最近已通过或已驳回单据</p>
        </div>
      </div>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>费用</th>
              <th>项目</th>
              <th>金额</th>
              <th>结果</th>
              <th>处理时间</th>
            </tr>
          </thead>
          <tbody>
            ${recent.map((e) => `
              <tr>
                <td>
                  <span class="table-title">${escapeHtml(e.title)}</span>
                  <span class="cell-secondary">${escapeHtml(e.rejection_reason || e.reviewer || '--')}</span>
                </td>
                <td>${escapeHtml(e.campaign_name)}</td>
                <td class="amount">${fmtMoney(e.amount)}</td>
                <td><span class="badge ${escapeHtml(e.status)}">${STATUS_LABEL[e.status] || e.status}</span></td>
                <td>${timeLabel(e.reviewed_at)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
        ${recent.length === 0 ? '<div class="empty-state">暂无处理记录</div>' : ''}
      </div>
    </div>
  `;
}

function renderAIView() {
  const messages = state.aiMessages.length
    ? state.aiMessages
    : [{ role: 'assistant', content: '我是市场财务 AI 助手，可以查询预算、费用、审批、ROI 和风险。' }];
  const engine = document.getElementById('engineLabel')?.textContent || 'AI 引擎: 本地规则';

  return `
    <div class="chat-layout">
      <div class="panel chat-panel">
        <div class="suggestion-chips">
          <button class="chip" type="button" data-action="chip" data-text="哪些项目可能超支？">哪些项目可能超支？</button>
          <button class="chip" type="button" data-action="chip" data-text="本月费用趋势如何？">本月费用趋势如何？</button>
          <button class="chip" type="button" data-action="chip" data-text="待审批费用有多少？">待审批费用有多少？</button>
          <button class="chip" type="button" data-action="chip" data-text="哪个项目 ROI 最高？">哪个项目 ROI 最高？</button>
        </div>
        <div class="chat-messages">
          ${messages.map((msg) => `
            <div class="message ${msg.role === 'user' ? 'user' : 'assistant'}">${escapeHtml(msg.content)}</div>
          `).join('')}
        </div>
        <form id="aiForm" class="chat-input-row">
          <input id="aiInput" class="input" placeholder="输入业务问题，例如：达人种草计划预算如何？">
          <button class="btn btn-primary" type="submit">提问</button>
        </form>
        <div class="engine-note">${escapeHtml(engine)} · 数据来源为当前系统台账</div>
      </div>

      <div class="stack">
        <div class="panel">
          <div class="panel-header">
            <div>
              <h2>经营洞察</h2>
              <p>规则引擎自动生成</p>
            </div>
          </div>
          <div class="panel-body">
            <div class="insight-list">
              ${state.insights.map((item) => `
                <div class="insight-item ${escapeHtml(item.level)}">
                  <h4>${escapeHtml(item.title)}</h4>
                  <p>${escapeHtml(item.detail)}</p>
                </div>
              `).join('')}
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderAlertsView() {
  const levels = [
    { value: 'all', label: '全部' },
    { value: 'critical', label: '严重' },
    { value: 'warning', label: '提示' },
    { value: 'info', label: '信息' }
  ];
  const list = state.alerts.filter((a) => state.alertFilter === 'all' || a.level === state.alertFilter);
  const openCount = state.alerts.filter((a) => a.status === 'open').length;

  return `
    <div class="metric-grid">
      ${metricCard('未处理预警', String(openCount), '需要财务跟进', openCount > 0 ? '#dc2626' : '')}
      ${metricCard('严重预警', String(state.alerts.filter((a) => a.status === 'open' && a.level === 'critical').length), '预算或合规风险')}
      ${metricCard('提示预警', String(state.alerts.filter((a) => a.status === 'open' && a.level === 'warning').length), '建议复核')}
      ${metricCard('已处理', String(state.alerts.filter((a) => a.status === 'resolved').length), '已完成闭环')}
    </div>

    <div class="filter-tabs" style="margin:16px 0 12px">
      ${levels.map((item) => `
        <button class="filter-tab ${state.alertFilter === item.value ? 'active' : ''}" type="button" data-action="filter-alert" data-level="${item.value}">${item.label}</button>
      `).join('')}
    </div>

    <div>
      ${list.map((a) => `
        <div class="alert-card">
          <div class="alert-level ${escapeHtml(a.level)}"></div>
          <div class="alert-body">
            <h3>${escapeHtml(a.title)}</h3>
            <p>${escapeHtml(a.detail)}</p>
          </div>
          <div class="alert-meta">
            <span>${escapeHtml(a.metric)}</span>
            <span>${timeLabel(a.created_at)}</span>
            ${a.status === 'open'
              ? `<button class="btn btn-sm" type="button" data-action="resolve-alert" data-id="${a.id}">标记处理</button>`
              : '<span class="badge resolved">已处理</span>'}
          </div>
        </div>
      `).join('')}
      ${list.length === 0 ? '<div class="empty-state">没有符合条件的预警</div>' : ''}
    </div>
  `;
}

function campaignOptions(selectedId = '') {
  return state.campaigns.map((c) => `
    <option value="${c.id}" ${String(selectedId) === String(c.id) ? 'selected' : ''}>${escapeHtml(c.name)}</option>
  `).join('');
}

function categoryOptions(selected = '') {
  return CATEGORIES.map((c) => `<option value="${escapeHtml(c)}" ${selected === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('');
}

function openExpenseModal(prefill = {}) {
  openModal(`
    <div class="modal">
      <div class="modal-header">
        <div>
          <h2>新增费用</h2>
          <p>AI 会校验重复发票、预算占用和金额异常</p>
        </div>
        <button class="icon-button" type="button" data-action="close-modal" aria-label="关闭">✕</button>
      </div>
      <form id="expenseForm">
        <div class="form-grid">
          <div class="form-item full">
            <label for="campaignId">营销项目</label>
            <select id="campaignId" name="campaignId" required>
              <option value="">请选择项目</option>
              ${campaignOptions(prefill.campaignId || '')}
            </select>
          </div>
          <div class="form-item full">
            <label for="title">费用名称</label>
            <input id="title" name="title" class="input" value="${escapeHtml(prefill.title || '')}" placeholder="例如：达人合作费用" required>
          </div>
          <div class="form-item">
            <label for="category">费用分类</label>
            <select id="category" name="category">${categoryOptions(prefill.category)}</select>
          </div>
          <div class="form-item">
            <label for="amount">金额</label>
            <input id="amount" name="amount" class="input" type="number" min="0" step="0.01" value="${escapeHtml(prefill.amount ?? '')}" placeholder="0.00" required>
          </div>
          <div class="form-item">
            <label for="expenseDate">费用日期</label>
            <input id="expenseDate" name="expenseDate" class="input" type="date" value="${escapeHtml(prefill.expenseDate || localDate())}">
          </div>
          <div class="form-item">
            <label for="invoiceNo">发票号</label>
            <input id="invoiceNo" name="invoiceNo" class="input" value="${escapeHtml(prefill.invoiceNo || '')}" placeholder="用于重复报销校验">
          </div>
          <div class="form-item full">
            <label for="vendor">供应商 / 收款方</label>
            <input id="vendor" name="vendor" class="input" value="${escapeHtml(prefill.vendor || '')}" placeholder="供应商名称">
          </div>
          <div class="form-item full">
            <label for="applicant">申请人</label>
            <input id="applicant" name="applicant" class="input" value="当前用户">
          </div>
        </div>

        <div id="validationBox" class="validation-box" hidden></div>

        <div class="form-actions">
          <button class="btn btn-soft" type="button" data-action="ocr">发票识别</button>
          <button class="btn btn-soft" type="button" data-action="validate-expense">AI 校验</button>
          <button class="btn btn-primary" type="submit">提交审批</button>
        </div>
      </form>
    </div>
  `);
}

function expenseFormValues() {
  const form = document.getElementById('expenseForm');
  return form ? formData(form) : {};
}

async function validateExpenseInModal() {
  const values = expenseFormValues();
  try {
    const result = await api('/api/ai/validate', {
      method: 'POST',
      body: JSON.stringify(values)
    });
    const box = document.getElementById('validationBox');
    if (!box) return;
    box.hidden = false;
    box.innerHTML = `
      <div class="validation-score">
        <span>AI 校验结果</span>
        <strong>风险评分 ${result.score}/100</strong>
      </div>
      <div class="flag-list">
        ${result.flags.map((f) => `<div class="flag ${f.level === 'warning' ? 'warning' : ''}">${escapeHtml(f.message)}</div>`).join('')}
        ${result.flags.length === 0 ? '<div class="flag warning" style="background:#e9f8ef;color:#166534;border-color:#bfe8cf">未发现明显风险</div>' : ''}
      </div>
    `;
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function submitExpense(form) {
  try {
    const result = await api('/api/expenses', {
      method: 'POST',
      body: JSON.stringify(formData(form))
    });
    closeModal();
    await refresh();
    render();
    if (result.validation && result.validation.flags.some((f) => f.level === 'critical')) {
      toast('已提交，但存在严重风险项，请尽快复核', 'error');
    } else {
      toast('费用已提交审批');
    }
  } catch (err) {
    toast(err.message, 'error');
  }
}

function openOcrModal() {
  const sample = [
    '电子发票（普通发票）',
    '发票号码：22081099',
    '开票日期：2026年08月02日',
    '销售方名称：星图达人工作室',
    '项目：达人合作短视频',
    '价税合计：¥12,800.00'
  ].join('\n');

  openModal(`
    <div class="modal">
      <div class="modal-header">
        <div>
          <h2>发票智能识别</h2>
          <p>粘贴发票文本，本地规则引擎会提取发票号、金额、日期和供应商</p>
        </div>
        <button class="icon-button" type="button" data-action="close-modal" aria-label="关闭">✕</button>
      </div>
      <form id="ocrForm">
        <div class="form-item full">
          <label for="ocrText">发票文本</label>
          <textarea id="ocrText" class="input" style="min-height:170px" required>${escapeHtml(sample)}</textarea>
        </div>
        <div class="form-actions">
          <button class="btn btn-primary" type="submit">开始识别</button>
        </div>
      </form>
    </div>
  `);
}

async function submitOcr(form) {
  try {
    const result = await api('/api/ai/ocr', {
      method: 'POST',
      body: JSON.stringify({ text: formData(form).ocrText })
    });
    state.pendingOcr = result.fields;
    openModal(`
      <div class="modal">
        <div class="modal-header">
          <div>
            <h2>识别结果</h2>
            <p>识别置信度 ${result.confidence}%</p>
          </div>
          <button class="icon-button" type="button" data-action="close-modal" aria-label="关闭">✕</button>
        </div>
        <div class="form-grid">
          <div class="form-item"><label>发票号</label><input class="input" value="${escapeHtml(result.fields.invoiceNo)}" readonly></div>
          <div class="form-item"><label>金额</label><input class="input" value="${escapeHtml(result.fields.amount ?? '')}" readonly></div>
          <div class="form-item"><label>日期</label><input class="input" value="${escapeHtml(result.fields.expenseDate)}" readonly></div>
          <div class="form-item"><label>供应商</label><input class="input" value="${escapeHtml(result.fields.vendor)}" readonly></div>
          <div class="form-item full"><label>分类</label><input class="input" value="${escapeHtml(result.fields.category)}" readonly></div>
        </div>
        <div class="form-actions">
          <button class="btn btn-primary" type="button" data-action="apply-ocr">应用到报销单</button>
        </div>
      </div>
    `);
  } catch (err) {
    toast(err.message, 'error');
  }
}

function openCampaignModal() {
  openModal(`
    <div class="modal">
      <div class="modal-header">
        <div>
          <h2>新建营销项目</h2>
          <p>创建项目预算和收入归因目标</p>
        </div>
        <button class="icon-button" type="button" data-action="close-modal" aria-label="关闭">✕</button>
      </div>
      <form id="campaignForm">
        <div class="form-grid">
          <div class="form-item full">
            <label for="name">项目名称</label>
            <input id="name" name="name" class="input" required placeholder="例如：秋季会员增长计划">
          </div>
          <div class="form-item">
            <label for="owner">负责人</label>
            <input id="owner" name="owner" class="input" required placeholder="姓名">
          </div>
          <div class="form-item">
            <label for="department">部门</label>
            <input id="department" name="department" class="input" value="市场部">
          </div>
          <div class="form-item">
            <label for="budget">预算</label>
            <input id="budget" name="budget" class="input" type="number" min="0" step="0.01" required placeholder="0.00">
          </div>
          <div class="form-item">
            <label for="revenue">预期收入</label>
            <input id="revenue" name="revenue" class="input" type="number" min="0" step="0.01" value="0">
          </div>
          <div class="form-item">
            <label for="startDate">开始日期</label>
            <input id="startDate" name="startDate" class="input" type="date" value="${localDate()}">
          </div>
          <div class="form-item">
            <label for="endDate">结束日期</label>
            <input id="endDate" name="endDate" class="input" type="date" value="${localDate()}">
          </div>
          <div class="form-item">
            <label for="status">状态</label>
            <select id="status" name="status">
              <option value="planning">筹备中</option>
              <option value="active">进行中</option>
              <option value="completed">已结束</option>
            </select>
          </div>
          <div class="form-item full">
            <label for="objective">目标说明</label>
            <textarea id="objective" name="objective" class="input" placeholder="项目目标与考核口径"></textarea>
          </div>
        </div>
        <div class="form-actions">
          <button class="btn btn-primary" type="submit">创建项目</button>
        </div>
      </form>
    </div>
  `);
}

async function submitCampaign(form) {
  try {
    await api('/api/campaigns', {
      method: 'POST',
      body: JSON.stringify(formData(form))
    });
    closeModal();
    await refresh();
    render();
    toast('项目已创建');
  } catch (err) {
    toast(err.message, 'error');
  }
}

function openRejectModal(id) {
  const expense = state.expenses.find((e) => Number(e.id) === Number(id));
  openModal(`
    <div class="modal">
      <div class="modal-header">
        <div>
          <h2>驳回费用</h2>
          <p>${expense ? escapeHtml(expense.title) : ''} · ${expense ? fmtMoney(expense.amount) : ''}</p>
        </div>
        <button class="icon-button" type="button" data-action="close-modal" aria-label="关闭">✕</button>
      </div>
      <form id="rejectForm">
        <input type="hidden" name="expenseId" value="${id}">
        <div class="form-item full">
          <label for="reason">驳回原因</label>
          <textarea id="reason" name="reason" class="input" placeholder="请说明需要补充的材料或调整内容" required></textarea>
        </div>
        <div class="form-actions">
          <button class="btn btn-danger" type="submit">确认驳回</button>
        </div>
      </form>
    </div>
  `);
}

async function submitReject(form) {
  const data = formData(form);
  try {
    await api(`/api/expenses/${data.expenseId}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason: data.reason })
    });
    closeModal();
    await refresh();
    render();
    toast('费用已驳回');
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function approveExpense(id) {
  try {
    await api(`/api/expenses/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ reviewer: '财务审核员' })
    });
    await refresh();
    render();
    toast('审批已通过');
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function resolveAlert(id) {
  try {
    await api(`/api/alerts/${id}/resolve`, { method: 'POST', body: '{}' });
    await refresh();
    render();
    toast('预警已处理');
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function askAI(message) {
  const text = String(message || '').trim();
  if (!text) return;
  state.aiMessages.push({ role: 'user', content: text });
  render();
  try {
    const result = await api('/api/ai/chat', {
      method: 'POST',
      body: JSON.stringify({ message: text })
    });
    state.aiMessages.push({ role: 'assistant', content: result.answer });
  } catch (err) {
    state.aiMessages.push({ role: 'assistant', content: `查询失败：${err.message}` });
  }
  render();
}

async function openCampaignDetail(id) {
  try {
    const data = await api(`/api/campaigns/${id}`);
    const c = data.campaign;
    openModal(`
      <div class="modal">
        <div class="modal-header">
          <div>
            <h2>${escapeHtml(c.name)}</h2>
            <p>${escapeHtml(c.owner)} · ${escapeHtml(c.department)} · ${STATUS_LABEL[c.status] || c.status}</p>
          </div>
          <button class="icon-button" type="button" data-action="close-modal" aria-label="关闭">✕</button>
        </div>
        <div class="detail-metrics">
          <div class="detail-metric"><span>预算</span><strong>${fmtMoney(c.budget)}</strong></div>
          <div class="detail-metric"><span>已支出</span><strong>${fmtMoney(c.spend)}</strong></div>
          <div class="detail-metric"><span>待审批</span><strong>${fmtMoney(c.pending_amount)}</strong></div>
          <div class="detail-metric"><span>收入</span><strong>${fmtMoney(c.revenue)}</strong></div>
          <div class="detail-metric"><span>ROI</span><strong>${fmtRoi(c.roi)}</strong></div>
        </div>
        <div class="panel" style="margin-top:16px">
          <div class="panel-header">
            <div><h3>费用明细</h3><p>共 ${data.expenses.length} 笔</p></div>
          </div>
          <div class="data-table-wrap">
            <table class="data-table">
              <thead><tr><th>费用</th><th>金额</th><th>日期</th><th>状态</th></tr></thead>
              <tbody>
                ${data.expenses.map((e) => `
                  <tr>
                    <td><span class="table-title">${escapeHtml(e.title)}</span><span class="cell-secondary">${escapeHtml(e.vendor || '--')}</span></td>
                    <td class="amount">${fmtMoney(e.amount)}</td>
                    <td>${escapeHtml(e.expense_date)}</td>
                    <td><span class="badge ${escapeHtml(e.status)}">${STATUS_LABEL[e.status] || e.status}</span></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `);
  } catch (err) {
    toast(err.message, 'error');
  }
}

function openExpenseDetail(id) {
  const e = state.expenses.find((item) => Number(item.id) === Number(id));
  if (!e) return;
  openModal(`
    <div class="modal">
      <div class="modal-header">
        <div>
          <h2>${escapeHtml(e.title)}</h2>
          <p>${escapeHtml(e.campaign_name)} · ${STATUS_LABEL[e.status] || e.status}</p>
        </div>
        <button class="icon-button" type="button" data-action="close-modal" aria-label="关闭">✕</button>
      </div>
      <div class="detail-metrics">
        <div class="detail-metric"><span>金额</span><strong>${fmtMoney(e.amount)}</strong></div>
        <div class="detail-metric"><span>费用日期</span><strong>${escapeHtml(e.expense_date)}</strong></div>
        <div class="detail-metric"><span>AI 评分</span><strong>${e.ai_score == null ? '--' : Number(e.ai_score).toFixed(0)}</strong></div>
        <div class="detail-metric"><span>申请人</span><strong>${escapeHtml(e.applicant)}</strong></div>
      </div>
      <div class="form-grid" style="margin-top:16px">
        <div class="form-item"><label>分类</label><input class="input" value="${escapeHtml(e.category)}" readonly></div>
        <div class="form-item"><label>供应商</label><input class="input" value="${escapeHtml(e.vendor || '--')}" readonly></div>
        <div class="form-item"><label>发票号</label><input class="input" value="${escapeHtml(e.invoice_no || '--')}" readonly></div>
        <div class="form-item"><label>提交时间</label><input class="input" value="${escapeHtml(timeLabel(e.submitted_at))}" readonly></div>
        <div class="form-item full"><label>AI 审核说明</label><textarea class="input" readonly>${escapeHtml(e.ai_note || '暂无审核说明')}</textarea></div>
        ${e.rejection_reason ? `<div class="form-item full"><label>驳回原因</label><textarea class="input" readonly>${escapeHtml(e.rejection_reason)}</textarea></div>` : ''}
      </div>
    </div>
  `);
}
