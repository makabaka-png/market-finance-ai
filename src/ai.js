'use strict';

const CATEGORY_COLORS = {
  '信息流广告': '#0f8a78',
  '达人合作': '#d97706',
  '线下活动': '#2563eb',
  '内容制作': '#7c3aed',
  '渠道投放': '#0e7490',
  '市场调研': '#059669',
  '差旅': '#64748b',
  '物料制作': '#b45309',
  '数据工具': '#4f46e5',
  '其他': '#94a3b8'
};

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
  if (value == null || !Number.isFinite(value)) {
    return '--';
  }
  return `${(value * 100).toFixed(1)}%`;
}

function currentMonthKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function previousMonthKey() {
  const d = new Date();
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function quarterMonths(message) {
  if (/Q2|二季度/.test(message)) { return ['04', '05', '06']; }
  if (/Q3|三季度/.test(message)) { return ['07', '08', '09']; }
  if (/Q1|一季度/.test(message)) { return ['01', '02', '03']; }
  if (/Q4|四季度/.test(message)) { return ['10', '11', '12']; }
  return null;
}

function filterByPeriod(expenses, message, campaignId) {
  let items = campaignId ? expenses.filter(function (e) { return Number(e.campaign_id) === Number(campaignId); }) : expenses;
  var month = monthKeyOf(message);
  if (month) {
    return { label: month, items: items.filter(function (e) { return String(e.expense_date).slice(0, 7) === month; }) };
  }
  var qMonths = quarterMonths(message);
  if (qMonths) {
    var year = String(new Date().getFullYear());
    return {
      label: qMonths.join('-'),
      items: items.filter(function (e) {
        var m = String(e.expense_date).slice(0, 7);
        return m.startsWith(year) && qMonths.indexOf(m.slice(5, 7)) !== -1;
      })
    };
  }
  return { label: '全部期间', items };
}

function monthKeyOf(message) {
  if (message.indexOf('本月') !== -1 || message.indexOf('当月') !== -1) {
    return currentMonthKey();
  }
  if (message.indexOf('上月') !== -1) {
    return previousMonthKey();
  }
  var match = message.match(/(20\d{2})[年/-](\d{1,2})[月]?/);
  if (match) {
    return match[1] + '-' + String(Number(match[2])).padStart(2, '0');
  }
  return null;
}

function sum(items) {
  return items.reduce(function (total, item) { return total + Number(item.amount || 0); }, 0);
}

function findCampaign(data, msg) {
  var list = data.campaigns || [];
  for (var i = 0; i < list.length; i++) {
    if (msg.indexOf(list[i].name) !== -1) return list[i];
  }
  return null;
}

function localAnswer(data, message) {
  var msg = String(message || '').trim();
  var campaigns = data.campaigns || [];
  var expenses = data.expenses || [];
  var alerts = data.alerts || [];
  var openAlerts = alerts.filter(function (a) { return a.status === 'open'; });
  var pending = expenses.filter(function (e) { return e.status === 'pending'; });
  var campaign = findCampaign(data, msg);
  var followUps = [
    '哪些项目可能超支？',
    '本月费用趋势如何？',
    '待审批费用有多少？',
    '哪个项目 ROI 最高？'
  ];

  if (!msg) {
    return {
      answer: '请描述你想查询的内容，例如"哪些项目可能超支"或"本月的费用趋势"。',
      followUps: followUps,
      sources: ['本地规则引擎']
    };
  }

  if (campaign && (msg.indexOf('预算') !== -1 || msg.indexOf('超支') !== -1 || msg.indexOf('支出') !== -1 || msg.indexOf('执行') !== -1)) {
    var expected = campaign.spend + campaign.pending_amount;
    var statusText = expected > campaign.budget
      ? '含待审批后预计超支 ' + fmtMoney(expected - campaign.budget)
      : '剩余可用预算 ' + fmtMoney(campaign.budget - expected);
    return {
      answer: campaign.name + ' 当前已支出 ' + fmtMoney(campaign.spend) + '，预算 ' + fmtMoney(campaign.budget) + '，执行率 ' + fmtPct(campaign.utilization) + '；待审批 ' + fmtMoney(campaign.pending_amount) + '，' + statusText + '。',
      followUps: [campaign.name + ' 的费用明细', '哪些费用还没有审批？'],
      sources: ['预算表', '费用明细']
    };
  }

  if (msg.indexOf('超支') !== -1 || (msg.indexOf('预算') !== -1 && msg.indexOf('风险') !== -1) || msg.indexOf('执行率') !== -1) {
    var risky = campaigns.filter(function (c) { return c.spend + c.pending_amount > c.budget || c.utilization >= 0.9; });
    if (risky.length === 0) {
      return {
        answer: '当前没有项目接近预算上限。整体预算执行率正常，可以继续按计划推进。',
        followUps: followUps,
        sources: ['预算表']
      };
    }
    var lines = risky.map(function (c) {
      var expVal = c.spend + c.pending_amount;
      var pctVal = c.budget > 0 ? (expVal / c.budget) * 100 : 0;
      return c.name + '：已支出 ' + fmtMoney(c.spend) + '，待审批 ' + fmtMoney(c.pending_amount) + '，预计使用 ' + pctVal.toFixed(1) + '%';
    });
    return {
      answer: '有 ' + risky.length + ' 个项目需要关注：\n' + lines.join('\n'),
      followUps: ['达人种草计划的预算执行情况', '当前有哪些风险预警？'],
      sources: ['预算表', '费用明细']
    };
  }

  if (/ROI|回报|投产|效果|值得/.test(msg)) {
    var ranked = campaigns
      .filter(function (c) { return c.roi != null; })
      .sort(function (a, b) { return b.roi - a.roi; })
      .slice(0, 3);
    if (ranked.length === 0) {
      return {
        answer: '当前还没有可计算 ROI 的项目，需要在项目中补充收入归因数据。',
        followUps: followUps,
        sources: ['项目收入']
      };
    }
    var roiLines = ranked.map(function (c, index) {
      return (index + 1) + '. ' + c.name + '：收入 ' + fmtMoney(c.revenue) + '，支出 ' + fmtMoney(c.spend) + '，ROI ' + fmtRoi(c.roi);
    });
    return {
      answer: '按 ROI 排序前 3 名：\n' + roiLines.join('\n'),
      followUps: ['行业大会参展的 ROI', '哪些项目需要提高投产比？'],
      sources: ['项目收入', '费用明细']
    };
  }

  if (msg.indexOf('审批') !== -1 || msg.indexOf('待处理') !== -1 || msg.indexOf('待审批') !== -1) {
    var amt = sum(pending);
    var pendingLines = pending.slice(0, 5).map(function (e) { return e.title + '：' + fmtMoney(e.amount) + '（' + e.campaign_name + '）'; });
    var tail = pending.length > 5 ? '\n还有 ' + (pending.length - 5) + ' 笔。' : '';
    return {
      answer: '当前有 ' + pending.length + ' 笔待审批费用，合计 ' + fmtMoney(amt) + '。\n' + pendingLines.join('\n') + tail,
      followUps: ['待审批金额按项目怎么分布？', '平均审批周期是多少？'],
      sources: ['费用审批']
    };
  }

  if (msg.indexOf('预警') !== -1 || msg.indexOf('风险') !== -1 || msg.indexOf('异常') !== -1) {
    if (openAlerts.length === 0) {
      return {
        answer: '当前没有未处理的预警，业务状态正常。',
        followUps: followUps,
        sources: ['预警中心']
      };
    }
    var alertLines = openAlerts.slice(0, 5).map(function (a) {
      var levelLabel = a.level === 'critical' ? '严重' : a.level === 'warning' ? '提示' : '信息';
      return '[' + levelLabel + '] ' + a.title;
    });
    return {
      answer: '有 ' + openAlerts.length + ' 条未处理预警：\n' + alertLines.join('\n'),
      followUps: ['哪些项目可能超支？', '重复发票是哪一笔？'],
      sources: ['预警中心']
    };
  }

  if (msg.indexOf('趋势') !== -1 || msg.indexOf('变化') !== -1 || msg.indexOf('月度') !== -1 || msg.indexOf('环比') !== -1 || msg.indexOf('增长') !== -1) {
    var trend = data.monthlyTrend || [];
    if (trend.length === 0) {
      return { answer: '暂无可展示的月度费用趋势。', followUps: followUps, sources: ['费用趋势'] };
    }
    var trendLines = trend.map(function (t) { return t.month + '：' + fmtMoney(t.spend); });
    return {
      answer: '最近 ' + trend.length + ' 个月的费用趋势：\n' + trendLines.join('\n'),
      followUps: ['哪个月费用最高？', '本月费用趋势如何？'],
      sources: ['费用趋势']
    };
  }

  if (msg.indexOf('分类') !== -1 || msg.indexOf('构成') !== -1 || msg.indexOf('花在') !== -1 || msg.indexOf('分布') !== -1) {
    var categories = data.categorySpend || [];
    if (categories.length === 0) {
      return { answer: '当前没有分类费用数据。', followUps: followUps, sources: ['费用分类'] };
    }
    var catLines = categories.slice(0, 5).map(function (c) { return c.category + '：' + fmtMoney(c.amount) + '，占比 ' + fmtPct(c.percent); });
    return {
      answer: '费用分类占比前 5：\n' + catLines.join('\n'),
      followUps: ['信息流广告费用是否过高？', '哪类费用可以优化？'],
      sources: ['费用分类']
    };
  }

  if (campaign) {
    return {
      answer: campaign.name + '：预算 ' + fmtMoney(campaign.budget) + '，已支出 ' + fmtMoney(campaign.spend) + '，执行率 ' + fmtPct(campaign.utilization) + '，待审批 ' + fmtMoney(campaign.pending_amount) + '，收入 ' + fmtMoney(campaign.revenue) + '，ROI ' + fmtRoi(campaign.roi) + '。',
      followUps: [campaign.name + ' 的费用明细', '哪些项目可能超支？'],
      sources: ['项目台账']
    };
  }

  if (msg.indexOf('本月') !== -1 || msg.indexOf('上月') !== -1 || msg.indexOf('季度') !== -1 || /Q[1-4]/.test(msg)) {
    var period = filterByPeriod(expenses, msg);
    var pendingInPeriod = period.items.filter(function (e) { return e.status === 'pending'; });
    return {
      answer: period.label + ' 共发生 ' + period.items.length + ' 笔费用，合计 ' + fmtMoney(sum(period.items)) + '。其中待审批 ' + fmtMoney(sum(pendingInPeriod)) + '。',
      followUps: ['本月费用趋势如何？', '哪些项目可能超支？'],
      sources: ['费用明细']
    };
  }

  var metrics = data.metrics || {};
  return {
    answer: '整体看，总预算 ' + fmtMoney(metrics.totalBudget) + '，已支出 ' + fmtMoney(metrics.totalSpend) + '，执行率 ' + fmtPct(metrics.executionRate) + '；当前有 ' + pending.length + ' 笔待审批费用和 ' + openAlerts.length + ' 条未处理预警。',
    followUps: followUps,
    sources: ['经营总览', '费用明细', '预警中心']
  };
}

async function askOpenAI(data, message) {
  var apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) { return null; }

  var baseUrl = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  var model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
  var system = [
    '你是市场财务管理 AI 助手。',
    '回答要简洁、有数据依据，优先使用给定业务数据。',
    '当前日期：' + new Date().toISOString().slice(0, 10) + '。',
    '业务数据：' + JSON.stringify(data)
  ].join('\n');

  try {
    var res = await fetch(baseUrl + '/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + apiKey
      },
      body: JSON.stringify({
        model: model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: String(message || '') }
        ]
      }),
      signal: AbortSignal.timeout(15000)
    });

    if (!res.ok) { return null; }
    var json = await res.json();
    return json.choices && json.choices[0] && json.choices[0].message ? json.choices[0].message.content : null;
  } catch (e) {
    return null;
  }
}

async function answerQuestion(data, message) {
  var local = localAnswer(data, message);
  var remote = await askOpenAI(data, message);
  if (remote) {
    return {
      answer: remote,
      followUps: local.followUps,
      sources: local.sources,
      engine: 'openai-compatible'
    };
  }
  return {
    answer: local.answer,
    followUps: local.followUps,
    sources: local.sources,
    engine: process.env.OPENAI_API_KEY ? 'local-rules-fallback' : 'local-rules'
  };
}

function validateExpense(data, input) {
  var flags = [];
  var campaignId = Number(input.campaignId);
  var amount = Number(input.amount || 0);
  var campaign = (data.campaigns || []).find(function (c) { return Number(c.id) === campaignId; });

  if (!campaign) {
    flags.push({ level: 'critical', message: '未找到对应营销项目，请先选择有效项目。' });
  }

  if (!amount || amount <= 0) {
    flags.push({ level: 'critical', message: '费用金额必须大于 0。' });
  } else if (campaign) {
    var expected = campaign.spend + campaign.pending_amount + amount;
    if (expected > campaign.budget) {
      flags.push({ level: 'critical', message: '提交后预计超支 ' + (expected - campaign.budget).toLocaleString('zh-CN') + ' 元。' });
    } else if (expected > campaign.budget * 0.9) {
      flags.push({ level: 'warning', message: '提交后预算执行率将超过 90%，建议关注剩余预算。' });
    }
  }

  var invoiceNo = String(input.invoiceNo || '').trim();
  if (invoiceNo && data.expenses.some(function (e) { return String(e.invoice_no || '').trim() === invoiceNo; })) {
    flags.push({ level: 'critical', message: '发票号 ' + invoiceNo + ' 已存在，疑似重复报销。' });
  }

  if (amount > 0 && input.category) {
    var sameCategory = data.expenses.filter(function (e) { return e.category === input.category && Number(e.amount) > 0; });
    if (sameCategory.length > 0) {
      var avg = sameCategory.reduce(function (total, e) { return total + Number(e.amount); }, 0) / sameCategory.length;
      if (amount > avg * 3) {
        flags.push({ level: 'warning', message: '金额高于同品类均值 ' + (amount / avg).toFixed(1) + ' 倍，建议补充比价或说明。' });
      }
    }
  }

  var criticalCount = flags.filter(function (f) { return f.level === 'critical'; }).length;
  var warningCount = flags.filter(function (f) { return f.level === 'warning'; }).length;
  var score = Math.max(0, Math.min(100, 100 - criticalCount * 35 - warningCount * 15));
  var summary = flags.length
    ? '发现 ' + criticalCount + ' 项严重风险和 ' + warningCount + ' 项提示风险，建议复核后再提交。'
    : '未发现明显风险，可以提交审批。';

  return { score: score, flags: flags, summary: summary, expectedTotal: campaign ? campaign.spend + campaign.pending_amount + amount : null };
}

function classifyCategory(text) {
  if (/广告|投放|信息流|推广/.test(text)) return '信息流广告';
  if (/达人|博主|KOL|种草/.test(text)) return '达人合作';
  if (/活动|展位|快闪|峰会|大会/.test(text)) return '线下活动';
  if (/视频|拍摄|设计|剪辑|内容|TVC/.test(text)) return '内容制作';
  if (/差旅|酒店|机票|高铁|住宿/.test(text)) return '差旅';
  if (/物料|印刷|礼盒|包装|打印/.test(text)) return '物料制作';
  if (/调研|访谈|问卷|咨询/.test(text)) return '市场调研';
  if (/系统|工具|SaaS|看板|订阅|软件/.test(text)) return '数据工具';
  return '其他';
}

function parseInvoice(text) {
  var raw = String(text || '').trim();
  var labelNoMatch = raw.match(/(发票号码|发票号|票据号码|No\.?|编号)[：:\s]*([A-Za-z0-9][A-Za-z0-9\-]{5,})/i);
  var digitNoMatch = raw.match(/\b\d{8,}\b/);
  var invoiceNo = (labelNoMatch && labelNoMatch[2]) || (digitNoMatch && digitNoMatch[0]) || '';

  var amountMatch = raw.match(/(价税合计|合计金额|金额合计|总计|总额|小写)[：:\s]*[¥￥]?\s*([\d,]+(?:\.\d{1,2})?)/);
  var dateMatch = raw.match(/(\d{4})[年./-](\d{1,2})[月./-](\d{1,2})日?/);
  var vendorMatch = raw.match(/(销售方名称|开票方|销售方|收款单位|名称)[：:\s]*([^\s，,；;、]{2,})/)
    || raw.match(/([\u4e00-\u9fa5A-Za-z0-9（）()]{4,}(?:公司|中心|工作室|事务所|科技|文化|服务))/);

  var fields = {
    invoiceNo: invoiceNo,
    amount: amountMatch ? Number(amountMatch[2].replace(/,/g, '')) : null,
    expenseDate: dateMatch ? dateMatch[1] + '-' + String(Number(dateMatch[2])).padStart(2, '0') + '-' + String(Number(dateMatch[3])).padStart(2, '0') : '',
    vendor: vendorMatch ? (vendorMatch[2] || vendorMatch[1] || '').replace(/[：:\s]+$/, '') : '',
    category: classifyCategory(raw)
  };

  var missing = [fields.invoiceNo, fields.amount, fields.expenseDate, fields.vendor].filter(function (v) { return !v; }).length;
  var confidence = Math.max(45, 100 - missing * 15);

  return { fields: fields, confidence: confidence, raw: raw.slice(0, 800) };
}

function generateInsights(data) {
  var insights = [];
  var campaigns = data.campaigns || [];
  var alerts = data.alerts || [];
  var openAlerts = alerts.filter(function (a) { return a.status === 'open'; });
  var pending = (data.expenses || []).filter(function (e) { return e.status === 'pending'; });
  var categories = data.categorySpend || [];
  var metrics = data.metrics || {};

  var overBudget = campaigns.filter(function (c) { return c.spend + c.pending_amount > c.budget; });
  if (overBudget.length > 0) {
    insights.push({
      level: 'critical',
      title: '预算风险项目',
      detail: overBudget.map(function (c) { return c.name; }).join('、') + ' 含待审批费用后已超过预算，建议暂停新支出。'
    });
  }

  var ranked = campaigns.filter(function (c) { return c.roi != null; }).sort(function (a, b) { return b.roi - a.roi; });
  if (ranked.length > 0) {
    var top = ranked[0];
    insights.push({
      level: 'info',
      title: '高投产项目',
      detail: top.name + ' 当前 ROI ' + fmtRoi(top.roi) + '，收入 ' + fmtMoney(top.revenue) + '，支出 ' + fmtMoney(top.spend) + '，可评估追加预算。'
    });
  }

  if (pending.length > 0) {
    insights.push({
      level: 'warning',
      title: '审批积压',
      detail: '有 ' + pending.length + ' 笔费用待审批，合计 ' + fmtMoney(sum(pending)) + '，建议今日完成复核。'
    });
  }

  if (categories.length > 0 && categories[0].percent >= 0.4) {
    insights.push({
      level: 'warning',
      title: '分类集中度偏高',
      detail: categories[0].category + ' 占比 ' + fmtPct(categories[0].percent) + '，建议结合渠道效率评估是否集中投放。'
    });
  }

  if (openAlerts.length > 0) {
    insights.push({
      level: openAlerts.some(function (a) { return a.level === 'critical'; }) ? 'critical' : 'warning',
      title: '未处理预警',
      detail: '当前有 ' + openAlerts.length + ' 条未处理预警，其中严重预警 ' + openAlerts.filter(function (a) { return a.level === 'critical'; }).length + ' 条。'
    });
  }

  if (metrics.avgApprovalHours > 48) {
    insights.push({
      level: 'info',
      title: '审批周期偏长',
      detail: '近 90 天平均审批周期 ' + metrics.avgApprovalHours.toFixed(1) + ' 小时，高于 48 小时参考线。'
    });
  }

  return insights.slice(0, 6);
}

module.exports = {
  CATEGORY_COLORS: CATEGORY_COLORS,
  fmtMoney: fmtMoney,
  fmtPct: fmtPct,
  fmtRoi: fmtRoi,
  answerQuestion: answerQuestion,
  validateExpense: validateExpense,
  parseInvoice: parseInvoice,
  generateInsights: generateInsights
};
