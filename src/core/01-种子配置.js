  /* ---------- 各模块业务维度选项 ---------- */
  var DIMS = {
    // 投资收益、营业外收入不是营业收入：它们分别落在营业利润之上 / 之下，
    // 由 incomeSplit() 从收入合计里剔出来，避免把「卖设备赚的钱」算成主营收入。
    income: ['产品销售', '加工服务', '项目服务', '其他业务', '投资收益', '营业外收入'],
    receivable: ['产品销售', '加工服务', '项目服务', '设备销售'],
    collect: ['产品销售', '加工服务', '项目服务', '设备销售'],
    payable: ['采购货款', '服务费', '工程款', '其他应付'],
    // v72：原来只有四个明细科目，罚款、捐赠、银行手续费、卖废料的成本都无处可归，
    // 只能塞进「办公费」，利润表的功能分类永远只有管理费用一栏有数。
    // v291：补「广告宣传费」「职工福利费」「研发费」—— 前三者是所得税纳税调整的限额基数，
    // 以前无处可归，只能塞进「其他」，汇算清缴时算不出广宣费 15% / 福利费 14% 的限额。
    expense: ['差旅费', '办公费', '业务招待费', '广告宣传费', '职工福利费', '研发费', '交通通讯费', '其他', '手续费', '利息', '罚款', '捐赠'],
    fund: ['流入', '流出'],
    forecast: ['销售回款', '采购付款', '薪酬税费', '其他'],
    budget: ['销售预算', '管理预算', '研发预算', '资本预算', '标准成本'],
    asset: ['房屋建筑物', '机器设备', '办公设备', '运输工具', '电子设备'],
    tax: ['增值税', '企业所得税', '附加税费', '印花税', '个人所得税'],
    invoice: ['增值税专用发票', '增值税普通发票', '电子发票'],
    verify: ['增值税专用发票', '增值税普通发票', '电子发票'],
    cost: ['直接材料', '直接人工', '制造费用', '共享成本'],
    payroll: ['市场中心', '产品中心', '运营中心', '职能中心'],
    bankrec: ['基本户', '一般户', '税费户', '工资户']
  };

  /* ---------- 种子配置 ---------- */
  // v16：资产名称词池。以前 asset 记录的 title 存的是业务事项（设备购置/月度折旧计提），
  // 折旧记录标题就成了「折旧计提 · 月度折旧计提」，固定资产台账也没法按设备看。
  var ASSET_NAMES = {
    '房屋建筑物': ['厂房主体', '办公楼', '成品仓库'],
    '机器设备': ['数控车床', '注塑机', '冲压线', '空压机组'],
    '办公设备': ['办公家具', '会议系统', '复印机'],
    '运输工具': ['厢式货车', '商务车', '叉车'],
    '电子设备': ['服务器', '笔记本', '网络设备']
  };
  function assetLabel(a) {
    if (!a) return '资产';
    return String(a.assetName || a.title || '资产');
  }
  var SEASON = [0.90, 0.92, 0.96, 1.00, 1.02, 1.04, 1.06, 1.04, 1.00, 1.02, 1.05, 1.10];

  var SEED = {
    income: {
      base: 780000, growth: 0.011, count: [4, 7], trend: 1,
      titles: ['产品销售合同', '加工服务订单', '项目服务合同', '年度服务项目', '其他业务收入', '批量供货合同'],
      parties: ['华东商贸', '新锐科技', '城市服务', '智造集团', '恒信商贸', '中捷物流', '启明科技', '海川实业']
    },
    receivable: {
      base: 760000, growth: 0.004, count: [4, 6],
      titles: ['产品销售款', '服务项目款', '加工服务款', '设备销售款', '分期回款'],
      parties: ['华东商贸', '新锐科技', '城市服务', '智运集团', '恒信商贸', '启明科技']
    },
    collect: {
      base: 120000, growth: 0.008, count: [3, 5],
      titles: ['逾期账款催收', '分期回款跟进', '承诺回款督办', '客户回访'],
      parties: ['城市服务', '智运集团', '恒信商贸', '启明科技']
    },
    payable: {
      base: 430000, growth: 0.004, count: [4, 7],
      titles: ['采购货款结算', '物业服务费', '设备尾款', '物流服务费', '工程进度款'],
      parties: ['优采供应链', '恒达服务', '科创设备', '迅捷物流', '宏远建材']
    },
    expense: {
      base: 76000, growth: 0.006, count: [6, 11],
      titles: ['客户拜访差旅', '办公耗材采购', '客户接待费用', '月度通讯费用', '差旅补贴发放', '办公设备租赁', '团队建设'],
      parties: ['市场中心', '职能中心', '销售中心', '运营中心', '产品中心']
    },
    fund: {
      base: 800000, growth: 0.006, count: [16, 26],
      titlesIn: ['销售回款', '服务回款', '其他收入', '利息收入'],
      titlesOut: ['供应商付款', '税费划转', '工资发放', '费用报销', '设备采购'],
      accounts: ['基本户', '一般户', '税费户', '工资户']
    },
    forecast: {
      base: 210000, growth: 0.006, count: [4, 6],
      titles: ['预计销售回款', '预计采购付款', '预计薪酬税费', '预计其他支出'],
      parties: ['销售中心', '采购中心', '财务中心', '管理中心']
    },
    budget: {
      base: 700000, growth: 0.006, count: [4, 4],
      titles: ['销售预算执行', '管理预算执行', '研发预算执行', '资本预算执行'],
      parties: ['市场中心', '职能中心', '产品中心', '运营中心']
    },
    asset: {
      base: 90000, growth: 0.002, count: [2, 4],
      titles: ['设备购置', '月度折旧计提', '资产处置', '资产改造'],
      parties: ['生产中心', '运营中心', '职能中心']
    },
    tax: {
      base: 168000, growth: 0.008, count: [3, 5],
      titles: ['增值税申报', '企业所得税计提', '附加税费申报', '印花税申报'],
      parties: ['税务中心']
    },
    invoice: {
      base: 980000, growth: 0.010, count: [6, 11],
      titles: ['销项发票开具', '服务发票开具', '电子发票开具', '补开发票'],
      parties: ['华东商贸', '新锐科技', '城市服务', '智造集团', '恒信商贸']
    },
    verify: {
      base: 240000, growth: 0.005, count: [3, 6],
      titles: ['进项发票认证', '勾选抵扣', '发票查验', '待认证发票'],
      parties: ['优采供应链', '恒达服务', '科创设备', '迅捷物流']
    },
    cost: {
      base: 400000, growth: 0.007, count: [4, 6],
      titles: ['原材料成本池', '生产人工成本', '设备折旧归集', '共享服务分摊'],
      parties: ['生产中心', '运营中心', '职能中心']
    },
    payroll: {
      base: 500000, growth: 0.006, count: [4, 4],
      titles: ['市场中心薪资', '产品中心薪资', '运营中心薪资', '职能中心薪资'],
      parties: ['市场中心', '产品中心', '运营中心', '职能中心']
    },
    bankrec: {
      base: 1400000, growth: 0.002, count: [4, 6],
      titles: ['基本户月度对账', '一般户月度对账', '税费户月度对账', '工资户月度对账', '银行手续费核对'],
      parties: ['基本户', '一般户', '税费户', '工资户']
    }
  };

  /* ---------- 2026年8月定版数据（与截图口径一致） ---------- */
  var AUG = {
    income: [
      { date: '2026-08-04', title: '产品销售合同A', party: '华东商贸', dim: '产品销售', amount: 386000, status: '已完成', collected: 300000, invoiced: 386000, contract: 'HT-2026-0801' },
      { date: '2026-08-10', title: '年度服务项目', party: '新锐科技', dim: '加工服务', amount: 298000, status: '已完成', collected: 280000, invoiced: 298000, contract: 'HT-2026-0802' },
      { date: '2026-08-16', title: '加工服务订单', party: '城市服务', dim: '项目服务', amount: 245000, status: '处理中', collected: 200000, invoiced: 98000, contract: 'HT-2026-0803' },
      { date: '2026-08-24', title: '产品销售合同B', party: '智造集团', dim: '其他业务', amount: 326000, status: '待审核', collected: 206400, invoiced: 127000, contract: 'HT-2026-0804' }
    ],
    receivable: [
      { date: '2026-08-04', title: '华东商贸 / 产品销售款', party: '华东商贸', dim: '产品销售', amount: 286000, status: '已完成', openAmt: 286000, ageDays: 15, dueDate: '2026-08-19' },
      { date: '2026-08-10', title: '新锐科技 / 服务项目款', party: '新锐科技', dim: '项目服务', amount: 214000, status: '已完成', openAmt: 214000, ageDays: 22, dueDate: '2026-08-26' },
      { date: '2026-08-03', title: '恒信商贸 / 产品销售款', party: '恒信商贸', dim: '产品销售', amount: 174300, status: '已完成', openAmt: 174300, ageDays: 8, dueDate: '2026-08-20' },
      { date: '2026-08-12', title: '城市服务 / 加工服务款', party: '城市服务', dim: '加工服务', amount: 91800, status: '处理中', openAmt: 91800, ageDays: 46, dueDate: '2026-06-25' },
      { date: '2026-08-16', title: '智运集团 / 设备销售款', party: '智运集团', dim: '设备销售', amount: 76500, status: '待核验', openAmt: 76500, ageDays: 112, dueDate: '2026-05-20' }
    ],
    collect: [
      { date: '2026-08-06', title: '城市服务 / 逾期账款催收', party: '城市服务', dim: '加工服务', amount: 91800, status: '处理中', recovered: 45000, round: '第2轮', promiseDate: '2026-08-28', ageDays: 46 },
      { date: '2026-08-14', title: '智运集团 / 分期回款督办', party: '智运集团', dim: '设备销售', amount: 76500, status: '待审核', recovered: 31500, round: '第4轮', promiseDate: '2026-09-05', ageDays: 112 }
    ],
    payable: [
      { date: '2026-08-05', title: '优采供应链 / 采购货款', party: '优采供应链', dim: '采购货款', amount: 158000, status: '已完成', openAmt: 158000, paid: 158000, dueDate: '2026-08-12' },
      { date: '2026-08-11', title: '恒达服务 / 物业服务费', party: '恒达服务', dim: '服务费', amount: 86800, status: '已完成', openAmt: 86800, paid: 86800, dueDate: '2026-08-18' },
      { date: '2026-08-17', title: '科创设备 / 设备尾款', party: '科创设备', dim: '工程款', amount: 142000, status: '处理中', openAmt: 142000, paid: 35000, dueDate: '2026-08-26' },
      { date: '2026-08-25', title: '迅捷物流 / 物流服务费', party: '迅捷物流', dim: '其他应付', amount: 79000, status: '待审核', openAmt: 79000, paid: 0, dueDate: '2026-09-02' }
    ],
    expense: [
      { date: '2026-08-03', title: '华东客户拜访', party: '市场中心', dim: '差旅费', amount: 18600, status: '已完成', applicant: '李文涛', budgetItem: '销售费用', invoiceNo: 6 },
      { date: '2026-08-07', title: '差旅补贴发放', party: '市场中心', dim: '差旅费', amount: 21400, status: '已完成', applicant: '张明', budgetItem: '销售费用', invoiceNo: 4 },
      { date: '2026-08-09', title: '办公耗材采购', party: '职能中心', dim: '办公费', amount: 9850, status: '已完成', applicant: '王倩', budgetItem: '管理费用', invoiceNo: 3 },
      { date: '2026-08-18', title: '客户接待费用', party: '销售中心', dim: '业务招待费', amount: 12300, status: '处理中', applicant: '陈蓉', budgetItem: '销售费用', invoiceNo: 5 },
      { date: '2026-08-21', title: '办公设备租赁', party: '职能中心', dim: '办公费', amount: 15840, status: '已完成', applicant: '王倩', budgetItem: '管理费用', invoiceNo: 2 },
      { date: '2026-08-25', title: '月度通讯费用', party: '运营中心', dim: '交通通讯费', amount: 8460, status: '待审核', applicant: '刘洋', budgetItem: '管理费用', invoiceNo: 1 }
    ],
    fund: [
      { date: '2026-08-02', title: '经营回款', party: '基本户', dim: '流入', amount: 386000, status: '已完成' },
      { date: '2026-08-06', title: '服务回款', party: '一般户', dim: '流入', amount: 284600, status: '已完成' },
      { date: '2026-08-08', title: '供应商付款', party: '一般户', dim: '流出', amount: 158000, status: '已完成' },
      { date: '2026-08-12', title: '销售回款', party: '基本户', dim: '流入', amount: 186400, status: '已完成' },
      { date: '2026-08-15', title: '税费划转', party: '税费户', dim: '流出', amount: 76800, status: '处理中' },
      { date: '2026-08-18', title: '采购付款', party: '一般户', dim: '流出', amount: 96400, status: '已完成' },
      { date: '2026-08-22', title: '服务回款', party: '基本户', dim: '流入', amount: 142600, status: '已完成' },
      { date: '2026-08-26', title: '工资发放', party: '工资户', dim: '流出', amount: 286000, status: '待审核' },
      { date: '2026-08-27', title: '费用报销付款', party: '基本户', dim: '流出', amount: 42600, status: '已完成' },
      { date: '2026-08-28', title: '其他收入', party: '基本户', dim: '流入', amount: 126800, status: '已完成' }
    ],
    forecast: [
      { date: '2026-08-31', title: '预计销售回款', party: '销售中心', dim: '销售回款', amount: 486000, status: '待审核', horizon: '未来30天', confidence: 0.92 },
      { date: '2026-08-31', title: '预计采购付款', party: '采购中心', dim: '采购付款', amount: -248600, status: '待审核', horizon: '未来30天', confidence: 0.88 },
      { date: '2026-08-31', title: '预计薪酬税费', party: '财务中心', dim: '薪酬税费', amount: -126800, status: '待审核', horizon: '未来30天', confidence: 0.95 },
      { date: '2026-08-31', title: '预计其他支出', party: '管理中心', dim: '其他', amount: -52000, status: '待审核', horizon: '未来30天', confidence: 0.72 }
    ],
    budget: [
      { date: '2026-08-01', title: '销售预算执行', party: '市场中心', dim: '销售预算', amount: 216000, status: '已完成', budgetAmt: 300000, actualAmt: 216000, actualMode: 'manual', owner: '市场中心' },
      { date: '2026-08-01', title: '管理预算执行', party: '职能中心', dim: '管理预算', amount: 192000, status: '已完成', budgetAmt: 240000, actualAmt: 192000, actualMode: 'manual', owner: '职能中心' },
      { date: '2026-08-01', title: '研发预算执行', party: '产品中心', dim: '研发预算', amount: 96800, status: '处理中', budgetAmt: 90000, actualAmt: 96800, actualMode: 'manual', owner: '产品中心' },
      { date: '2026-08-01', title: '资本预算执行', party: '运营中心', dim: '资本预算', amount: 81600, status: '已完成', budgetAmt: 90000, actualAmt: 81600, actualMode: 'manual', owner: '运营中心' }
    ],
    asset: [
      { date: '2026-08-06', title: '生产设备购置', party: '生产中心', dim: '机器设备', amount: 86000, status: '已完成', category: '机器设备', assetName: '数控车床', original: 86000, dep: 0, life: 10 },
      // v17：这两条是「折旧计提记录」，不是资产台账行 —— 以前没标 source，于是它们
      // 既进不了折旧表（原值 0 被过滤），又会出现在资产列表里冒充一台设备。
      // 标注 source 后：折旧引擎跳过、卡片不再提供处置入口、折旧表口径不变。
      // 故意不写 depMonth —— 它们代表「导入时带进来的累计折旧」，不是某个月的计提，
      // 补上 depMonth 会让 61,400 一次性进当月费用，把演示账套的净利润打乱。
      { date: '2026-08-25', title: '月度折旧计提', party: '运营中心', dim: '办公设备', amount: 42800, status: '已完成', category: '办公设备', assetName: '办公家具', original: 0, dep: 42800, life: 5, source: 'depreciation' },
      { date: '2026-08-28', title: '运输车辆折旧', party: '运营中心', dim: '运输工具', amount: 18600, status: '处理中', category: '运输工具', assetName: '厢式货车', original: 0, dep: 18600, life: 8, source: 'depreciation' }
    ],
    tax: [
      { date: '2026-08-10', title: '增值税申报', party: '税务中心', dim: '增值税', amount: 126800, status: '已完成', taxType: '增值税', taxAmt: 126800, paid: 126800, taxRate: 0.06 },
      { date: '2026-08-12', title: '企业所得税计提', party: '税务中心', dim: '企业所得税', amount: 42600, status: '处理中', taxType: '企业所得税', taxAmt: 42600, paid: 0, taxRate: 0.25 },
      { date: '2026-08-15', title: '附加税费申报', party: '税务中心', dim: '附加税费', amount: 14200, status: '已完成', taxType: '附加税费', taxAmt: 14200, paid: 14200, taxRate: 0.12 },
      { date: '2026-08-20', title: '印花税申报', party: '税务中心', dim: '印花税', amount: 2800, status: '待审核', taxType: '印花税', taxAmt: 2800, paid: 0, taxRate: 0.0003 }
    ],
    invoice: [
      { date: '2026-08-04', title: '销项发票开具', party: '华东商贸', dim: '增值税专用发票', amount: 386000, status: '已完成', type: '增值税专用发票', invoiceNo: 'FP-202608-001', taxAmt: 44340, invoiced: 386000 },
      { date: '2026-08-10', title: '服务发票开具', party: '新锐科技', dim: '增值税普通发票', amount: 298000, status: '已完成', type: '增值税普通发票', invoiceNo: 'FP-202608-002', taxAmt: 14470, invoiced: 298000 },
      { date: '2026-08-16', title: '电子发票开具', party: '城市服务', dim: '电子发票', amount: 98000, status: '处理中', type: '电子发票', invoiceNo: 'FP-202608-003', taxAmt: 5555, invoiced: 98000 },
      { date: '2026-08-24', title: '补开发票', party: '智造集团', dim: '增值税专用发票', amount: 127000, status: '待审核', type: '增值税专用发票', invoiceNo: 'FP-202608-004', taxAmt: 14610, invoiced: 127000 },
      { date: '2026-08-26', title: '历史发票红冲', party: '恒信商贸', dim: '增值税普通发票', amount: 12000, status: '已作废', type: '增值税普通发票', invoiceNo: 'FP-202608-005', taxAmt: -582, invoiced: 0 }
    ],
    verify: [
      { date: '2026-08-08', title: '进项发票认证', party: '优采供应链', dim: '增值税专用发票', amount: 158000, status: '已完成', deductible: 18165, verified: 18165, certDate: '2026-08-08' },
      { date: '2026-08-14', title: '勾选抵扣', party: '科创设备', dim: '增值税专用发票', amount: 142000, status: '已完成', deductible: 16327, verified: 16327, certDate: '2026-08-14' },
      { date: '2026-08-19', title: '发票查验', party: '迅捷物流', dim: '电子发票', amount: 79000, status: '处理中', deductible: 4539, verified: 0, certDate: '2026-08-19' },
      { date: '2026-08-24', title: '待认证发票', party: '恒达服务', dim: '增值税普通发票', amount: 86800, status: '待审核', deductible: 2449, verified: 0, certDate: '' }
    ],
    cost: [
      { date: '2026-08-03', title: '镀锌钢板 · 采购部', party: '生产中心', dim: '直接材料', amount: 168000, status: '已完成', pool: '直接材料', allocated: 168000, qty: 4200, stdPrice: 40, stdQty: 4041.45 },
      { date: '2026-08-10', title: '生产人工成本', party: '生产中心', dim: '直接人工', amount: 126600, status: '已完成', pool: '直接人工', allocated: 126600, qty: 3100 },
      { date: '2026-08-18', title: '设备折旧归集', party: '运营中心', dim: '制造费用', amount: 78000, status: '处理中', pool: '制造费用', allocated: 72000, qty: 1600 },
      { date: '2026-08-26', title: '共享服务分摊', party: '职能中心', dim: '共享成本', amount: 54200, status: '待审核', pool: '共享成本', allocated: 32000, qty: 1100 }
    ],
    payroll: [
      { date: '2026-08-05', title: '市场中心薪资', party: '市场中心', dim: '市场中心', amount: 126000, status: '已完成', headcount: 28, paidAmt: 126000 },
      { date: '2026-08-05', title: '产品中心薪资', party: '产品中心', dim: '产品中心', amount: 184800, status: '已完成', headcount: 42, paidAmt: 184800 },
      { date: '2026-08-05', title: '运营中心薪资', party: '运营中心', dim: '运营中心', amount: 142000, status: '处理中', headcount: 36, paidAmt: 0 },
      { date: '2026-08-05', title: '职能中心薪资', party: '职能中心', dim: '职能中心', amount: 74000, status: '待审核', headcount: 20, paidAmt: 0 }
    ],
    bankrec: [
      { date: '2026-08-05', title: '基本户月度对账', party: '基本户', dim: '基本户', amount: 986400, status: '已完成', bookAmt: 986400, diff: 0, flows: 96 },
      { date: '2026-08-05', title: '一般户月度对账', party: '一般户', dim: '一般户', amount: 284600, status: '已完成', bookAmt: 284600, diff: 0, flows: 62 },
      { date: '2026-08-05', title: '税费户月度对账', party: '税费户', dim: '税费户', amount: 76800, status: '处理中', bookAmt: 76800, diff: 600, flows: 18 },
      { date: '2026-08-05', title: '工资户月度对账', party: '工资户', dim: '工资户', amount: 65000, status: '待审核', bookAmt: 65000, diff: 600, flows: 10 }
    ]
  };

  /* ---------- 数据装配 ---------- */
  function defaultFields(m) {
    var out = baseFields().map(function (f) { return Object.assign({}, f); });
    if (m.fields) m.fields.forEach(function (f) { out.push(Object.assign({}, f)); });
    return out;
  }

  function pick(rnd, arr) { return arr[Math.floor(rnd() * arr.length)]; }

  // 演示账套生成器专用的维度池：DIMS 里新加的「投资收益 / 营业外收入」只给用户录单时用，
  // 不参与随机生成，否则整个演示账套的金额会跟着变（截图、文档数字全部失效）。
  var GEN_DIMS = {
    income: ['产品销售', '加工服务', '项目服务', '其他业务'],
    // v72：费用维度池扩容后，演示账套仍只用原来这四个 —— 否则随机分布一变，
    // 演示金额、截图、文档里的数字全部漂移。
    expense: ['差旅费', '办公费', '业务招待费', '交通通讯费']
  };

  function makeRecord(mk, month, amount, seq) {
    var cfg = SEED[mk];
    var rnd = rng(hash(mk + month + seq));
    var maxDay = daysInMonth(month);
    var day = clamp(1 + Math.floor(rnd() * (maxDay - 1)), 1, maxDay);
    var rec = {
      id: mk + '-' + month + '-' + seq,
      date: month + '-' + pad2(day),
      title: pick(rnd, cfg.titles || ['业务记录']),
      party: pick(rnd, cfg.parties || ['内部']),
      dim: pick(rnd, GEN_DIMS[mk] || DIMS[mk] || ['其他']),
      amount: amount,
      status: '已完成'
    };
    return rec;
  }

  function statusFor(mk, month, rnd) {
    var mi = mIdx(month), end = mIdx(DATA_END);
    var r = rnd();
    if (mi <= end - 3) return r < 0.94 ? '已完成' : '处理中';
    if (mi <= end - 1) return r < 0.72 ? '已完成' : (r < 0.9 ? '处理中' : '待审核');
    return r < 0.55 ? '已完成' : (r < 0.8 ? '处理中' : (r < 0.94 ? '待审核' : '待核验'));
  }

  /* 生成某模块某月的记录 */
  function generateMonth(mk, month) {
    var cfg = SEED[mk];
    var idx = mIdx(month) - mIdx(MONTH_START);
    var rnd = rng(hash(mk + month + 'seed'));
    var out = [];

    if (mk === 'fund') {
      var inTotal = round100(cfg.base * Math.pow(1 + cfg.growth, idx) * SEASON[mMonth(month) - 1] * (0.92 + rnd() * 0.16));
      var outTotal = round100(inTotal * (0.93 + rnd() * 0.06));
      var nIn = 8 + Math.floor(rnd() * 6), nOut = 10 + Math.floor(rnd() * 6);
      var weights = function (n) { var w = [], s = 0; for (var i = 0; i < n; i++) { var v = 0.4 + rnd(); w.push(v); s += v; } return w.map(function (x) { return x / s; }); };
      var wi = weights(nIn), wo = weights(nOut);
      var acc = cfg.accounts;
      var makeFlow = function (dir, total, weightsArr, n, seq) {
        var rest = total, arr = [];
        for (var i = 0; i < n; i++) {
          var amt = (i === n - 1) ? rest : round100(total * weightsArr[i]);
          rest -= amt;
          var day = clamp(1 + Math.floor(rng(hash(mk + month + dir + i))() * (daysInMonth(month) - 1)), 1, daysInMonth(month));
          arr.push({
            id: mk + '-' + month + '-' + seq + i,
            date: month + '-' + pad2(day),
            title: pick(rng(hash(mk + dir + i + month)), dir === '流入' ? cfg.titlesIn : cfg.titlesOut),
            party: acc[Math.floor(rng(hash(mk + month + dir + i + 9))() * acc.length)],
            dim: dir,
            amount: Math.max(0, amt),
            status: statusFor(mk, month, rng(hash(mk + month + dir + i + 33)))
          });
        }
        return arr;
      };
      return makeFlow('流入', inTotal, wi, nIn, 0).concat(makeFlow('流出', outTotal, wo, nOut, 100));
    }

    var n = cfg.count[0] + Math.floor(rnd() * (cfg.count[1] - cfg.count[0] + 1));
    var total = round100(cfg.base * Math.pow(1 + cfg.growth, idx) * SEASON[mMonth(month) - 1] * (0.9 + rnd() * 0.2));

    if (mk === 'budget') {
      // 预算：4 条固定科目，预算额与当月预算一致，实际发生浮动
      var monthlyBudget = Math.round(db.budgets.annual[mYear(month)] / 12 / 100) * 100;
      var shares = [0.42, 0.33, 0.125, 0.125];
      var names = ['销售预算', '管理预算', '研发预算', '资本预算'];
      var owners = ['市场中心', '职能中心', '产品中心', '运营中心'];
      for (var i = 0; i < 4; i++) {
        var b = Math.round(monthlyBudget * shares[i] / 100) * 100;
        var a = Math.round(b * (0.78 + rng(hash(mk + month + i))() * 0.34) / 100) * 100;
        out.push({
          id: mk + '-' + month + '-' + i, date: month + '-01', title: names[i] + '执行',
          party: owners[i], dim: names[i], amount: a,
          status: statusFor(mk, month, rng(hash(mk + month + 'b' + i))),
          budgetAmt: b, actualAmt: a, actualMode: 'manual', owner: owners[i]
        });
      }
      return out;
    }

    if (mk === 'payroll') {
      var depts = ['市场中心', '产品中心', '运营中心', '职能中心'];
      var heads = [28, 42, 36, 20];
      var tot = Math.round(cfg.base * Math.pow(1 + cfg.growth, idx) * (0.95 + rnd() * 0.1) / 100) * 100;
      var wts = [0.24, 0.35, 0.27, 0.14];
      for (var j = 0; j < 4; j++) {
        var amt = Math.round(tot * wts[j] / 100) * 100;
        out.push({
          id: mk + '-' + month + '-' + j, date: month + '-05', title: depts[j] + '薪资',
          party: depts[j], dim: depts[j], amount: amt,
          status: statusFor(mk, month, rng(hash(mk + month + 'p' + j))),
          /* v220：工资默认当月就发掉。以前 paidAmt 全是 0，演示账套里「计提未发工资」
             一路累到 900 多万 —— 资产负债表一上「应付职工薪酬」就凭空多出这笔负债。 */
          headcount: heads[j], paidAmt: amt
        });
      }
      // 修正总额
      var diff = tot - out.reduce(function (s, r) { return s + r.amount; }, 0);
      out[1].amount += diff;
      return out;
    }

    var ws = [], sw = 0;
    for (var q = 0; q < n; q++) { var v = 0.5 + rnd(); ws.push(v); sw += v; }
    for (var r2 = 0; r2 < n; r2++) {
      var a2 = (r2 === n - 1) ? total - out.reduce(function (s, x) { return s + x.amount; }, 0) : round100(total * ws[r2] / sw);
      var rec = makeRecord(mk, month, Math.max(100, a2), r2);
      rec.status = statusFor(mk, month, rng(hash(mk + month + 'st' + r2)));
      out.push(rec);
    }

    // 模块专属扩展字段
    var rr = function (k) { return rng(hash(mk + month + k)); };
    out.forEach(function (rec, i) {
      var R = rr('x' + i);
      switch (mk) {
        case 'income': {
          var rate = rec.status === '已完成' ? 0.86 + R() * 0.12 : 0.35 + R() * 0.3;
          rec.collected = round100(rec.amount * rate);
          rec.invoiced = R() > 0.35 ? rec.amount : round100(rec.amount * (0.4 + R() * 0.4));
          rec.contract = 'HT-' + month.replace('-', '') + '-' + pad2(i + 1);
          break;
        }
        case 'receivable': {
          rec.openAmt = rec.amount;
          rec.ageDays = [8, 15, 22, 46, 75, 112, 38][Math.floor(R() * 7)];
          rec.dueDate = mShift(month, -Math.ceil(rec.ageDays / 30)) + '-20';
          rec.customer = rec.party;
          break;
        }
        case 'collect': {
          rec.recovered = rec.status === '已完成' ? rec.amount : round100(rec.amount * (0.2 + R() * 0.5));
          rec.round = ['第1轮', '第2轮', '第3轮', '第4轮'][Math.floor(R() * 4)];
          rec.promiseDate = mShift(month, 1) + '-' + pad2(1 + Math.floor(R() * 27));
          rec.ageDays = [46, 75, 112, 38][Math.floor(R() * 4)];
          break;
        }
        case 'payable': {
          rec.openAmt = rec.amount;
          rec.paid = rec.status === '已完成' ? rec.amount : round100(rec.amount * R() * 0.6);
          var dd = 5 + Math.floor(R() * 24);
          rec.dueDate = month + '-' + pad2(dd);
          rec.supplier = rec.party;
          break;
        }
        case 'expense': {
          rec.applicant = ['李文涛', '张明', '王倩', '陈蓉', '刘洋', '赵磊', '孙静'][Math.floor(R() * 7)];
          rec.budgetItem = ['销售费用', '管理费用', '研发费用'][Math.floor(R() * 3)];
          rec.invoiceNo = 1 + Math.floor(R() * 8);
          break;
        }
        case 'forecast': {
          rec.horizon = ['未来7天', '未来15天', '未来30天', '未来60天'][Math.floor(R() * 4)];
          rec.confidence = Math.round((0.7 + R() * 0.28) * 100);
          if (rec.dim === '采购付款' || rec.dim === '薪酬税费' || rec.dim === '其他') rec.amount = -rec.amount;
          break;
        }
        case 'asset': {
          var cats = ['房屋建筑物', '机器设备', '办公设备', '运输工具', '电子设备'];
          rec.category = cats[Math.floor(R() * cats.length)];
          rec.life = [20, 10, 5, 8, 3][catIndex(rec.category)];
          // v17：资产模块的记录一律是「台账行」（原值 + 累计折旧快照）。
          // 以前这里写的是 `rec.dim === '月度折旧计提'` —— dim 存的是资产类别，
          // 永远不等于标题，分支是死的。真正的计提记录由 runDepreciation 生成，
          // 带 source:'depreciation'，不参与台账统计。
          rec.original = rec.amount;
          rec.dep = 0;
          rec.assetState = '正常';
          var np = ASSET_NAMES[rec.category] || ['资产'];
          rec.assetName = np[Math.floor(R() * np.length)];
          break;
        }
        case 'tax': {
          rec.taxType = rec.dim;
          rec.taxAmt = rec.amount;
          rec.paid = rec.status === '已完成' ? rec.amount : 0;
          rec.taxRate = rec.dim === '增值税' ? 0.06 : rec.dim === '企业所得税' ? 0.25 : rec.dim === '印花税' ? 0.0003 : 0.12;
          break;
        }
        case 'invoice': {
          rec.type = rec.dim;
          rec.invoiceNo = 'FP-' + month.replace('-', '') + '-' + pad2(i + 1);
          rec.taxAmt = rec.dim === '增值税专用发票' ? Math.round(rec.amount * 0.13) : Math.round(rec.amount * 0.06);
          rec.invoiced = rec.status === '已完成' ? rec.amount : 0;
          if (rec.status === '已作废') { rec.invoiced = 0; rec.taxAmt = -Math.abs(rec.taxAmt); }
          // v66：发票分进项/销项。演示数据里绝大多数是自己开出去的 → 默认销项，少量进项
          rec.ivDir = (i % 5 === 3) ? '进项' : '销项';
          break;
        }
        case 'verify': {
          rec.deductible = Math.round(rec.amount * 0.13);
          rec.verified = rec.status === '已完成' ? rec.deductible : 0;
          rec.certDate = rec.status === '已完成' ? rec.date : '';
          break;
        }
        case 'cost': {
          rec.pool = rec.dim;
          rec.allocated = rec.status === '已完成' ? rec.amount : round100(rec.amount * (0.5 + R() * 0.4));
          rec.qty = 800 + Math.floor(R() * 3600);
          if (rec.pool === '直接材料') rec.qty = 3200 + Math.floor(R() * 1800);
          break;
        }
        case 'bankrec': {
          rec.bookAmt = rec.amount;
          rec.diff = R() > 0.65 ? Math.round(R() * 1200) : 0;
          rec.flows = rec.status === '已完成' ? 60 + Math.floor(R() * 70) : 6 + Math.floor(R() * 24);
          break;
        }
      }
      if (mk === 'fund') { rec.direction = rec.dim; rec.account = rec.party; }
    });
    return out;
  }

  function catIndex(c) {
    return ['房屋建筑物', '机器设备', '办公设备', '运输工具', '电子设备'].indexOf(c);
  }
