'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'market-finance.db');

fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS campaigns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    owner TEXT NOT NULL,
    department TEXT NOT NULL,
    objective TEXT,
    budget REAL NOT NULL DEFAULT 0,
    revenue REAL NOT NULL DEFAULT 0,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    amount REAL NOT NULL DEFAULT 0,
    expense_date TEXT NOT NULL,
    vendor TEXT NOT NULL DEFAULT '',
    invoice_no TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    applicant TEXT NOT NULL DEFAULT '当前用户',
    submitted_at TEXT NOT NULL,
    reviewed_at TEXT,
    reviewer TEXT,
    rejection_reason TEXT,
    ai_score REAL,
    ai_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (campaign_id) REFERENCES campaigns(id)
  );

  CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    level TEXT NOT NULL,
    title TEXT NOT NULL,
    detail TEXT NOT NULL,
    metric TEXT NOT NULL DEFAULT '',
    related_type TEXT NOT NULL DEFAULT '',
    related_id INTEGER,
    status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL,
    resolved_at TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_expenses_campaign ON expenses(campaign_id);
  CREATE INDEX IF NOT EXISTS idx_expenses_status ON expenses(status);
  CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts(status);
`);

const nowIso = () => new Date().toISOString();

const insertCampaignStmt = db.prepare(`
  INSERT INTO campaigns (name, owner, department, objective, budget, revenue, start_date, end_date, status, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const insertExpenseStmt = db.prepare(`
  INSERT INTO expenses (
    campaign_id, title, category, amount, expense_date, vendor, invoice_no, status,
    applicant, submitted_at, reviewed_at, reviewer, rejection_reason, ai_score, ai_note, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const insertAlertStmt = db.prepare(`
  INSERT INTO alerts (level, title, detail, metric, related_type, related_id, status, created_at, resolved_at)
  VALUES (?, ?, ?, ?, ?, ?, 'open', ?, NULL)
`);

function normalizeCampaign(row) {
  const spend = Number(row.spend || 0);
  const pendingAmount = Number(row.pending_amount || 0);
  const budget = Number(row.budget || 0);
  const revenue = Number(row.revenue || 0);
  return {
    ...row,
    spend,
    pending_amount: pendingAmount,
    remaining: Math.max(0, budget - spend),
    utilization: budget > 0 ? spend / budget : 0,
    roi: spend > 0 ? (revenue - spend) / spend : null
  };
}

function listCampaigns() {
  const rows = db.prepare(`
    SELECT
      c.*,
      COALESCE(SUM(CASE WHEN e.status = 'approved' THEN e.amount ELSE 0 END), 0) AS spend,
      COALESCE(SUM(CASE WHEN e.status = 'pending' THEN e.amount ELSE 0 END), 0) AS pending_amount,
      COALESCE(SUM(CASE WHEN e.status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_count,
      COUNT(e.id) AS expense_count
    FROM campaigns c
    LEFT JOIN expenses e ON e.campaign_id = c.id
    GROUP BY c.id
    ORDER BY c.id
  `).all();
  return rows.map(normalizeCampaign);
}

function getCampaignById(id) {
  const row = db.prepare(`
    SELECT
      c.*,
      COALESCE(SUM(CASE WHEN e.status = 'approved' THEN e.amount ELSE 0 END), 0) AS spend,
      COALESCE(SUM(CASE WHEN e.status = 'pending' THEN e.amount ELSE 0 END), 0) AS pending_amount,
      COALESCE(SUM(CASE WHEN e.status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_count,
      COUNT(e.id) AS expense_count
    FROM campaigns c
    LEFT JOIN expenses e ON e.campaign_id = c.id
    WHERE c.id = ?
    GROUP BY c.id
  `).get(id);
  return row ? normalizeCampaign(row) : null;
}

function listExpenses(filters = {}) {
  const where = [];
  const params = [];

  if (filters.status) {
    where.push('e.status = ?');
    params.push(filters.status);
  }
  if (filters.campaignId) {
    where.push('e.campaign_id = ?');
    params.push(Number(filters.campaignId));
  }
  if (filters.q) {
    where.push('(e.title LIKE ? OR e.vendor LIKE ? OR e.invoice_no LIKE ? OR c.name LIKE ?)');
    const q = `%${filters.q}%`;
    params.push(q, q, q, q);
  }

  const sql = `
    SELECT e.*, c.name AS campaign_name
    FROM expenses e
    JOIN campaigns c ON c.id = e.campaign_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY
      CASE e.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,
      e.submitted_at DESC,
      e.id DESC
  `;
  return db.prepare(sql).all(...params);
}

function getExpenseById(id) {
  const row = db.prepare(`
    SELECT e.*, c.name AS campaign_name
    FROM expenses e
    JOIN campaigns c ON c.id = e.campaign_id
    WHERE e.id = ?
  `).get(id);
  return row || null;
}

function createCampaign(input) {
  const now = nowIso();
  const result = insertCampaignStmt.run(
    String(input.name || '').trim(),
    String(input.owner || '').trim(),
    String(input.department || '').trim(),
    String(input.objective || '').trim(),
    Number(input.budget || 0),
    Number(input.revenue || 0),
    String(input.startDate || now.slice(0, 10)),
    String(input.endDate || now.slice(0, 10)),
    String(input.status || 'active'),
    now
  );
  return getCampaignById(Number(result.lastInsertRowid));
}

function createExpense(input) {
  const now = nowIso();
  const result = insertExpenseStmt.run(
    Number(input.campaignId),
    String(input.title || '').trim(),
    String(input.category || '其他'),
    Number(input.amount || 0),
    String(input.expenseDate || now.slice(0, 10)),
    String(input.vendor || '').trim(),
    String(input.invoiceNo || '').trim(),
    'pending',
    String(input.applicant || '当前用户'),
    now,
    null,
    null,
    null,
    input.aiScore == null ? null : Number(input.aiScore),
    String(input.aiNote || ''),
    now
  );
  return getExpenseById(Number(result.lastInsertRowid));
}

function approveExpense(id, reviewer = '财务审核员') {
  db.prepare(`
    UPDATE expenses
    SET status = 'approved', reviewed_at = ?, reviewer = ?, rejection_reason = NULL
    WHERE id = ? AND status = 'pending'
  `).run(nowIso(), reviewer, id);
  return getExpenseById(id);
}

function rejectExpense(id, reviewer = '财务审核员', reason = '') {
  db.prepare(`
    UPDATE expenses
    SET status = 'rejected', reviewed_at = ?, reviewer = ?, rejection_reason = ?
    WHERE id = ? AND status = 'pending'
  `).run(nowIso(), reviewer, String(reason || ''), id);
  return getExpenseById(id);
}

function listAlerts() {
  return db.prepare(`
    SELECT * FROM alerts
    ORDER BY
      CASE WHEN status = 'open' THEN 0 ELSE 1 END,
      CASE level WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END,
      created_at DESC,
      id DESC
  `).all();
}

function createAlert({ level, title, detail, metric = '', relatedType = '', relatedId = null }) {
  const result = insertAlertStmt.run(
    String(level || 'info'),
    String(title || ''),
    String(detail || ''),
    String(metric || ''),
    String(relatedType || ''),
    relatedId == null ? null : Number(relatedId),
    nowIso()
  );
  return Number(result.lastInsertRowid);
}

function resolveAlert(id) {
  db.prepare(`
    UPDATE alerts
    SET status = 'resolved', resolved_at = ?
    WHERE id = ? AND status = 'open'
  `).run(nowIso(), id);
  return db.prepare('SELECT * FROM alerts WHERE id = ?').get(id) || null;
}

function isoLocal(dateStr, hour = 10) {
  return new Date(`${dateStr}T${String(hour).padStart(2, '0')}:00:00+08:00`).toISOString();
}

function seedIfEmpty() {
  const count = db.prepare('SELECT COUNT(*) AS count FROM campaigns').get().count;
  if (Number(count) > 0) {
    return;
  }

  const campaignSeeds = [
    {
      name: '夏季新品上市战役',
      owner: '林晓',
      department: '市场部',
      objective: '提升新品认知与首购转化',
      budget: 1200000,
      revenue: 3600000,
      startDate: '2026-05-01',
      endDate: '2026-08-31',
      status: 'active'
    },
    {
      name: '品牌焕新传播',
      owner: '周岚',
      department: '品牌部',
      objective: '强化品牌心智与内容资产',
      budget: 800000,
      revenue: 1450000,
      startDate: '2026-04-01',
      endDate: '2026-07-31',
      status: 'active'
    },
    {
      name: '渠道增长实验',
      owner: '陈默',
      department: '增长部',
      objective: '验证付费渠道组合效率',
      budget: 500000,
      revenue: 1100000,
      startDate: '2026-02-01',
      endDate: '2026-07-31',
      status: 'active'
    },
    {
      name: '行业大会参展',
      owner: '赵一凡',
      department: '市场部',
      objective: '拓展行业线索与合作伙伴',
      budget: 360000,
      revenue: 620000,
      startDate: '2026-03-01',
      endDate: '2026-05-31',
      status: 'completed'
    },
    {
      name: '达人种草计划',
      owner: '王珂',
      department: '品牌部',
      objective: '达人内容种草与口碑扩散',
      budget: 650000,
      revenue: 880000,
      startDate: '2026-05-15',
      endDate: '2026-08-31',
      status: 'active'
    },
    {
      name: '数据工具建设',
      owner: '许清',
      department: '数字化部',
      objective: '建设营销数据看板与归因能力',
      budget: 280000,
      revenue: 0,
      startDate: '2026-06-01',
      endDate: '2026-09-30',
      status: 'planning'
    }
  ];

  const ids = {};
  for (const c of campaignSeeds) {
    const result = insertCampaignStmt.run(
      c.name,
      c.owner,
      c.department,
      c.objective,
      c.budget,
      c.revenue,
      c.startDate,
      c.endDate,
      c.status,
      nowIso()
    );
    ids[c.name] = Number(result.lastInsertRowid);
  }

  function seedExpense(item) {
    const result = insertExpenseStmt.run(
      ids[item.campaignName],
      item.title,
      item.category,
      item.amount,
      item.expenseDate,
      item.vendor,
      item.invoiceNo,
      item.status,
      item.applicant,
      item.submittedAt,
      item.reviewedAt || null,
      item.reviewedAt ? '财务审核员' : null,
      item.rejectionReason || null,
      item.aiScore == null ? null : item.aiScore,
      item.aiNote || '',
      nowIso()
    );
    return Number(result.lastInsertRowid);
  }

  const expenseSeeds = [
    {
      campaignName: '夏季新品上市战役',
      title: '抖音信息流投放',
      category: '信息流广告',
      amount: 180000,
      expenseDate: '2026-05-18',
      vendor: '字节跳动',
      invoiceNo: '22051001',
      status: 'approved',
      applicant: '林晓',
      submittedAt: isoLocal('2026-05-20', 9),
      reviewedAt: isoLocal('2026-05-21', 14),
      aiScore: 86,
      aiNote: '金额与投放排期一致。'
    },
    {
      campaignName: '夏季新品上市战役',
      title: '小红书效果广告',
      category: '信息流广告',
      amount: 156000,
      expenseDate: '2026-06-15',
      vendor: '小红书科技',
      invoiceNo: '22061002',
      status: 'approved',
      applicant: '林晓',
      submittedAt: isoLocal('2026-06-17', 10),
      reviewedAt: isoLocal('2026-06-18', 11),
      aiScore: 90,
      aiNote: '投放账户与回传数据匹配。'
    },
    {
      campaignName: '夏季新品上市战役',
      title: '618达人短视频',
      category: '达人合作',
      amount: 96000,
      expenseDate: '2026-06-08',
      vendor: '星图达人工作室',
      invoiceNo: '22061003',
      status: 'approved',
      applicant: '林晓',
      submittedAt: isoLocal('2026-06-10', 9),
      reviewedAt: isoLocal('2026-06-11', 16),
      aiScore: 88,
      aiNote: '达人合作报价在合理区间。'
    },
    {
      campaignName: '夏季新品上市战役',
      title: '新品快闪店搭建',
      category: '线下活动',
      amount: 240000,
      expenseDate: '2026-06-20',
      vendor: '会展搭建服务',
      invoiceNo: '22061004',
      status: 'approved',
      applicant: '林晓',
      submittedAt: isoLocal('2026-06-22', 10),
      reviewedAt: isoLocal('2026-06-23', 15),
      aiScore: 62,
      aiNote: '单笔金额较高，建议留存比价记录。'
    },
    {
      campaignName: '夏季新品上市战役',
      title: '产品CG视频',
      category: '内容制作',
      amount: 128000,
      expenseDate: '2026-05-30',
      vendor: '像素创意',
      invoiceNo: '22051005',
      status: 'approved',
      applicant: '林晓',
      submittedAt: isoLocal('2026-06-02', 9),
      reviewedAt: isoLocal('2026-06-03', 10),
      aiScore: 84,
      aiNote: '交付物已验收。'
    },
    {
      campaignName: '夏季新品上市战役',
      title: '终端物料印刷',
      category: '物料制作',
      amount: 52000,
      expenseDate: '2026-06-25',
      vendor: '印艺坊',
      invoiceNo: '22061006',
      status: 'pending',
      applicant: '林晓',
      submittedAt: isoLocal('2026-07-20', 10),
      reviewedAt: null,
      aiScore: 92,
      aiNote: '未发现明显风险。'
    },
    {
      campaignName: '夏季新品上市战役',
      title: '私域渠道投放',
      category: '渠道投放',
      amount: 88000,
      expenseDate: '2026-07-02',
      vendor: '腾讯广告',
      invoiceNo: '22071007',
      status: 'pending',
      applicant: '林晓',
      submittedAt: isoLocal('2026-07-25', 11),
      reviewedAt: null,
      aiScore: 87,
      aiNote: '未发现明显风险。'
    },
    {
      campaignName: '品牌焕新传播',
      title: '品牌TVC拍摄',
      category: '内容制作',
      amount: 185000,
      expenseDate: '2026-04-20',
      vendor: '光影制片',
      invoiceNo: '22041008',
      status: 'approved',
      applicant: '周岚',
      submittedAt: isoLocal('2026-04-22', 9),
      reviewedAt: isoLocal('2026-04-23', 17),
      aiScore: 85,
      aiNote: '制片合同与发票金额一致。'
    },
    {
      campaignName: '品牌焕新传播',
      title: '品牌大使合作',
      category: '达人合作',
      amount: 142000,
      expenseDate: '2026-05-22',
      vendor: '悦己文化',
      invoiceNo: '22051009',
      status: 'approved',
      applicant: '周岚',
      submittedAt: isoLocal('2026-05-25', 10),
      reviewedAt: isoLocal('2026-05-26', 15),
      aiScore: 89,
      aiNote: '权益清单已归档。'
    },
    {
      campaignName: '品牌焕新传播',
      title: '品牌宣传片投放',
      category: '信息流广告',
      amount: 168000,
      expenseDate: '2026-06-10',
      vendor: '腾讯广告',
      invoiceNo: '22061010',
      status: 'approved',
      applicant: '周岚',
      submittedAt: isoLocal('2026-06-12', 9),
      reviewedAt: isoLocal('2026-06-13', 10),
      aiScore: 91,
      aiNote: '投放数据与消耗账单匹配。'
    },
    {
      campaignName: '品牌焕新传播',
      title: '品牌健康度调研',
      category: '市场调研',
      amount: 68000,
      expenseDate: '2026-05-05',
      vendor: '数见咨询',
      invoiceNo: '22051011',
      status: 'pending',
      applicant: '周岚',
      submittedAt: isoLocal('2026-07-18', 14),
      reviewedAt: null,
      aiScore: 76,
      aiNote: '调研样本说明建议补充。'
    },
    {
      campaignName: '品牌焕新传播',
      title: '品牌拍摄差旅',
      category: '差旅',
      amount: 32000,
      expenseDate: '2026-04-24',
      vendor: '携程商旅',
      invoiceNo: '22041012',
      status: 'approved',
      applicant: '周岚',
      submittedAt: isoLocal('2026-04-28', 9),
      reviewedAt: isoLocal('2026-04-29', 11),
      aiScore: 95,
      aiNote: '差旅明细完整。'
    },
    {
      campaignName: '渠道增长实验',
      title: '百度竞价测试',
      category: '渠道投放',
      amount: 72000,
      expenseDate: '2026-02-20',
      vendor: '百度推广',
      invoiceNo: '22022013',
      status: 'approved',
      applicant: '陈默',
      submittedAt: isoLocal('2026-02-23', 9),
      reviewedAt: isoLocal('2026-02-24', 10),
      aiScore: 93,
      aiNote: '测试消耗已回传。'
    },
    {
      campaignName: '渠道增长实验',
      title: '巨量引擎测试',
      category: '渠道投放',
      amount: 115000,
      expenseDate: '2026-03-18',
      vendor: '字节跳动',
      invoiceNo: '22031014',
      status: 'approved',
      applicant: '陈默',
      submittedAt: isoLocal('2026-03-20', 10),
      reviewedAt: isoLocal('2026-03-21', 14),
      aiScore: 90,
      aiNote: '测试账户消耗与对账单一致。'
    },
    {
      campaignName: '渠道增长实验',
      title: '归因工具订阅',
      category: '数据工具',
      amount: 98000,
      expenseDate: '2026-04-12',
      vendor: '神策数据',
      invoiceNo: '22041015',
      status: 'approved',
      applicant: '陈默',
      submittedAt: isoLocal('2026-04-14', 9),
      reviewedAt: isoLocal('2026-04-15', 16),
      aiScore: 88,
      aiNote: '订阅周期与合同一致。'
    },
    {
      campaignName: '渠道增长实验',
      title: '渠道放量广告',
      category: '信息流广告',
      amount: 132000,
      expenseDate: '2026-06-28',
      vendor: '巨量引擎',
      invoiceNo: '22061016',
      status: 'pending',
      applicant: '陈默',
      submittedAt: isoLocal('2026-07-22', 10),
      reviewedAt: null,
      aiScore: 73,
      aiNote: '消耗明细已上传，需补充转化截图。'
    },
    {
      campaignName: '渠道增长实验',
      title: '渠道用户访谈',
      category: '市场调研',
      amount: 46000,
      expenseDate: '2026-05-20',
      vendor: '零点调研',
      invoiceNo: '22051017',
      status: 'approved',
      applicant: '陈默',
      submittedAt: isoLocal('2026-05-22', 9),
      reviewedAt: isoLocal('2026-05-23', 11),
      aiScore: 89,
      aiNote: '访谈执行明细完整。'
    },
    {
      campaignName: '行业大会参展',
      title: '展位设计搭建',
      category: '线下活动',
      amount: 118000,
      expenseDate: '2026-04-08',
      vendor: '展易设计',
      invoiceNo: '22041018',
      status: 'approved',
      applicant: '赵一凡',
      submittedAt: isoLocal('2026-04-10', 9),
      reviewedAt: isoLocal('2026-04-11', 15),
      aiScore: 84,
      aiNote: '展位验收单已归档。'
    },
    {
      campaignName: '行业大会参展',
      title: '参展团队差旅',
      category: '差旅',
      amount: 84000,
      expenseDate: '2026-04-22',
      vendor: '携程商旅',
      invoiceNo: '22041019',
      status: 'approved',
      applicant: '赵一凡',
      submittedAt: isoLocal('2026-04-26', 10),
      reviewedAt: isoLocal('2026-04-27', 11),
      aiScore: 90,
      aiNote: '差旅标准符合制度。'
    },
    {
      campaignName: '行业大会参展',
      title: '大会宣传物料',
      category: '物料制作',
      amount: 43000,
      expenseDate: '2026-04-10',
      vendor: '印艺坊',
      invoiceNo: '22041020',
      status: 'approved',
      applicant: '赵一凡',
      submittedAt: isoLocal('2026-04-12', 9),
      reviewedAt: isoLocal('2026-04-13', 14),
      aiScore: 91,
      aiNote: '物料数量与现场照片一致。'
    },
    {
      campaignName: '行业大会参展',
      title: '现场接待费用',
      category: '其他',
      amount: 38000,
      expenseDate: '2026-04-25',
      vendor: '会务服务商',
      invoiceNo: '22041021',
      status: 'approved',
      applicant: '赵一凡',
      submittedAt: isoLocal('2026-04-28', 9),
      reviewedAt: isoLocal('2026-04-29', 10),
      aiScore: 80,
      aiNote: '接待清单需财务留档。'
    },
    {
      campaignName: '达人种草计划',
      title: '头部达人种草',
      category: '达人合作',
      amount: 188000,
      expenseDate: '2026-06-20',
      vendor: '星图达人工作室',
      invoiceNo: '22061022',
      status: 'approved',
      applicant: '王珂',
      submittedAt: isoLocal('2026-06-23', 9),
      reviewedAt: isoLocal('2026-06-24', 16),
      aiScore: 87,
      aiNote: '达人报价与权益确认单一致。'
    },
    {
      campaignName: '达人种草计划',
      title: '腰部达人矩阵',
      category: '达人合作',
      amount: 146000,
      expenseDate: '2026-07-08',
      vendor: '梨想文化',
      invoiceNo: '22071023',
      status: 'approved',
      applicant: '王珂',
      submittedAt: isoLocal('2026-07-10', 10),
      reviewedAt: isoLocal('2026-07-11', 11),
      aiScore: 91,
      aiNote: '达人名单已审核。'
    },
    {
      campaignName: '达人种草计划',
      title: '种草内容二次剪辑',
      category: '内容制作',
      amount: 54000,
      expenseDate: '2026-07-12',
      vendor: '像素创意',
      invoiceNo: '22071024',
      status: 'pending',
      applicant: '王珂',
      submittedAt: isoLocal('2026-07-24', 10),
      reviewedAt: null,
      aiScore: 85,
      aiNote: '剪辑交付物已上传。'
    },
    {
      campaignName: '达人种草计划',
      title: '种草内容加热',
      category: '信息流广告',
      amount: 96000,
      expenseDate: '2026-07-18',
      vendor: '字节跳动',
      invoiceNo: '22071025',
      status: 'pending',
      applicant: '王珂',
      submittedAt: isoLocal('2026-07-27', 9),
      reviewedAt: null,
      aiScore: 82,
      aiNote: '加热计划已配置。'
    },
    {
      campaignName: '达人种草计划',
      title: '样品礼盒制作',
      category: '物料制作',
      amount: 62000,
      expenseDate: '2026-06-28',
      vendor: '礼遇包装',
      invoiceNo: '22061026',
      status: 'approved',
      applicant: '王珂',
      submittedAt: isoLocal('2026-06-30', 9),
      reviewedAt: isoLocal('2026-07-01', 14),
      aiScore: 88,
      aiNote: '礼盒成本核算已通过。'
    },
    {
      campaignName: '达人种草计划',
      title: '腰部达人二批',
      category: '达人合作',
      amount: 118000,
      expenseDate: '2026-07-15',
      vendor: '梨想文化',
      invoiceNo: '22071029',
      status: 'approved',
      applicant: '王珂',
      submittedAt: isoLocal('2026-07-17', 10),
      reviewedAt: isoLocal('2026-07-18', 15),
      aiScore: 89,
      aiNote: '二批达人报价在预算区间。'
    },
    {
      campaignName: '达人种草计划',
      title: '重复发票核验',
      category: '其他',
      amount: 18000,
      expenseDate: '2026-07-25',
      vendor: '字节跳动',
      invoiceNo: '22051001',
      status: 'pending',
      applicant: '王珂',
      submittedAt: isoLocal('2026-07-28', 9),
      reviewedAt: null,
      aiScore: 38,
      aiNote: '发票号与历史单据重复。'
    },
    {
      campaignName: '数据工具建设',
      title: '数据看板开发',
      category: '数据工具',
      amount: 76000,
      expenseDate: '2026-07-20',
      vendor: '数字工匠',
      invoiceNo: '22072027',
      status: 'pending',
      applicant: '许清',
      submittedAt: isoLocal('2026-07-23', 10),
      reviewedAt: null,
      aiScore: 86,
      aiNote: '开发排期已确认。'
    },
    {
      campaignName: '数据工具建设',
      title: '内部培训服务',
      category: '其他',
      amount: 15000,
      expenseDate: '2026-07-22',
      vendor: '管理顾问工作室',
      invoiceNo: '22072028',
      status: 'pending',
      applicant: '许清',
      submittedAt: isoLocal('2026-07-26', 9),
      reviewedAt: null,
      aiScore: 94,
      aiNote: '培训签到记录完整。'
    }
  ];

  const duplicateId = seedExpense(expenseSeeds[28]);
  const highAmountId = seedExpense(expenseSeeds[3]);

  for (const item of expenseSeeds) {
    if (item.invoiceNo === '22051001' && item.title === '重复发票核验') {
      continue;
    }
    if (item.title === '新品快闪店搭建') {
      continue;
    }
    seedExpense(item);
  }

  createAlert({
    level: 'critical',
    title: '达人种草计划预算可能超支',
    detail: '含待审批费用后预计支出 664,000 元，超过预算 650,000 元，建议暂停新支出并复核预算。',
    metric: '预计执行率 102.2%',
    relatedType: 'campaign',
    relatedId: ids['达人种草计划']
  });

  createAlert({
    level: 'warning',
    title: '检测到重复发票',
    detail: '发票号 22051001 同时出现在夏季新品上市战役与达人种草计划，请财务复核。',
    metric: '重复发票 1 张',
    relatedType: 'expense',
    relatedId: duplicateId
  });

  createAlert({
    level: 'warning',
    title: '高金额费用待复核',
    detail: '新品快闪店搭建单笔费用 240,000 元，高于同类项目均值，建议补充比价记录。',
    metric: '单笔金额 240,000 元',
    relatedType: 'expense',
    relatedId: highAmountId
  });

  createAlert({
    level: 'info',
    title: '待审批积压提醒',
    detail: '当前有 9 笔待审批费用，建议财务今日完成复核，避免影响营销活动执行。',
    metric: '待审批 9 笔',
    relatedType: 'system',
    relatedId: null
  });
}

module.exports = {
  db,
  nowIso,
  seedIfEmpty,
  listCampaigns,
  getCampaignById,
  listExpenses,
  getExpenseById,
  createCampaign,
  createExpense,
  approveExpense,
  rejectExpense,
  listAlerts,
  createAlert,
  resolveAlert
};
