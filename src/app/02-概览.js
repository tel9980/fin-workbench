  /* ---------------- 工具栏 ---------------- */
  function renderToolbar(isOverview) {
    var idx = U.mIdx(ST.month);
    var isLatest = idx >= FB.MONTHS.length - 1;
    var h = '';
    h += '<div class="period">' +
      '<span class="period-label">统计月份</span>' +
      '<button class="period-arrow" data-act="month-prev"' + (idx <= 0 && !FB.canPeekBack() ? ' disabled' : '') + ' aria-label="上个月">' +
      '<svg viewBox="0 0 16 16" width="12" height="12"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
      '<button class="period-value" data-act="month-pick" title="选择统计月份">' + U.mLabel(ST.month) + '</button>' +
      '<button class="period-arrow" data-act="month-next"' + (idx >= FB.MONTHS.length - 1 ? ' disabled' : '') + ' aria-label="下个月">' +
      '<svg viewBox="0 0 16 16" width="12" height="12"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
      '<button class="chip" data-act="month-latest"' + (isLatest ? ' data-on' : '') + '>最新月</button>' +
      /* v165：停在启用月时「上一月」是灰的，以前没一个字解释，新手会以为按钮坏了 */
      /* v166：能回看时改口 —— 以前只说「前面没有了」，其实再点还能看建账前 3 个月（只读） */
      (idx <= 0 ? '<span class="period-edge">' + (FB.canPeekBack()
        ? '· 这是账套启用月（' + esc(U.mLabel(FB.bookStartMonth())) + '），再往前只能看、不能记（最多 3 个月）'
        : '· 前面没有了（最多回看 3 个月；账套从 ' + esc(U.mLabel(FB.bookStartMonth())) + ' 启用）') +
        '</span>' : '') +
      '</div>' +
      '<div class="print-size-row">' +
      '<span class="print-size-label">打印</span>' +
      '<select id="printSizeSel">' +
      '<option value="a4">A4</option>' +
      '<option value="letter">Letter</option>' +
      '<option value="a5">A5</option>' +
      '</select></div>' +
      '<div class="toolbar-note"><span class="live-dot"></span>当月' + (isOverview ? '全模块' : '') + '数据已联动更新</div>' +
      '<div class="toolbar-actions">';

    if (isOverview) {
      h += '<button class="btn ghost" data-act="exportAll"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2v8m0 0l-3-3m3 3l3-3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>导出全量数据</button>';
      h += '<button class="btn ghost" data-act="backup"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2.2l5 2.4v6.8L8 13.8 3 11.4V4.6z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 6v3.2M8 11h.01" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>数据备份</button>';
      h += '<button class="btn ghost" data-act="monthReview" title="这个月过得怎么样、哪里不对、下一步点哪">月度复盘</button>'
      h += '<button class="btn ghost" data-act="wizard"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3.5 8.5l3 3 6-6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>月结向导</button>';
      h += '<button class="btn ghost" data-act="monthEnd"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2v8m0 0l-3-3m3 3l3-3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>月末处理</button>';
      h += '<button class="btn ghost" data-act="adjust"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 2.5h7.5L13 5v8.5H3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.2 8h4.4M5.2 10.4h3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M11.6 9.2l1.8 1.8-1.8 1.8-1.8-1.8z" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>调整凭证</button>';
      h += '<button class="btn ghost" data-act="dayBook"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 3.5h11v9h-11z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M2.5 6.5h11M2.5 9.5h11M5.2 3.5v9" stroke="currentColor" stroke-width="1.2"/></svg>收支一本账</button>';
      h += '<button class="btn ghost" data-act="bossSheet"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 13.5h11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M4 11V7.2M7.4 11V4.4M10.8 11V8.6M13.6 11V6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>真实经营</button>';
      h += '<button class="btn ghost" data-act="printFull"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M4.5 6V2.5h7V6M3 6h10a1 1 0 011 1v4.5H12V9H4v2.5H2V7a1 1 0 011-1z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M6 11.5h4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>打印本月全套</button>';
      h += '<button class="btn ghost" data-act="shareholder"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 3.5h11v7h-11zM6 13.5h4M8 10.5v3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M5 6.5h2.2M5 8.4h4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>经营总结 PPT</button>';
    } else {
      h += '<button class="btn ghost" data-act="fields"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 4.5h11M2.5 8h7M2.5 11.5h9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>字段配置</button>';
      h += '<button class="btn ghost" data-act="template"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2v8m0 0L5 7m3 3l3-3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>下载模板</button>';
      h += '<button class="btn ghost" data-act="import"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 12V4m0 0L5 7m3-3l3 3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>导入 Excel</button>';
      h += '<button class="btn ghost" data-act="export"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2v8m0 0l-3-3m3 3l3-3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>导出 Excel</button>';
      h += '<button class="btn ghost" data-act="print"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M4.5 6V2.5h7V6M3 6h10a1 1 0 011 1v4.5H12V9H4v2.5H2V7a1 1 0 011-1z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>打印本页</button>';
      if (ST.mod === 'bankrec') {
        h += '<button class="btn ghost" data-act="bankRecon"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 3.5h11v9h-11z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M2.5 6.5h11M6 6.5v6" stroke="currentColor" stroke-width="1.2"/><path d="M9.5 9h2.5M10.8 8v2.2" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>余额调节表</button>';
      }
      if (ST.mod === 'forecast') {
        h += '<button class="btn ghost" data-act="forecastCalc"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 12.5h11M4 10l3-4 2.4 2.6L13 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>按到期日推算</button>';
      }
      if (ST.mod === 'collect') {
        h += '<button class="btn ghost" data-act="batchCollect"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 4.5h6M2.5 8h6M2.5 11.5h6M11 5.5v6M8 8.5h6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>批量回款</button>';
        // v79：一笔钱分冲多张单、A 付的其实是 B 的货款 —— 只能靠人指，不能靠日期猜
        h += '<button class="btn ghost" data-act="flowBatch"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 8h7M6.5 4.5L3 8l3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M11 3.5v9M13.5 6v4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>逐笔收付</button>';
        h += '<button class="btn ghost" data-act="smartMatch"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2.2l1.6 3.4 3.7.5-2.7 2.6.7 3.7L8 10.6l-3.3 1.8.7-3.7L2.7 6.1l3.7-.5z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>智能认款</button>';
        h += '<button class="btn ghost" data-act="promise"><svg viewBox="0 0 16 16" width="14" height="14"><circle cx="8" cy="8" r="5.4" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="M8 4.8V8l2.2 1.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>承诺回款</button>';
        h += '<button class="btn ghost" data-act="chase"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 12.5V8.2M6.4 12.5V4.6M9.8 12.5V7M13.2 12.5V3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>该催名单</button>';
      }
      if (ST.mod === 'receivable' || ST.mod === 'payable') {
        h += '<button class="btn ghost" data-act="parties"><svg viewBox="0 0 16 16" width="14" height="14"><circle cx="6" cy="6" r="2.4" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="11" cy="9.6" r="2.4" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2.6 13.4c0-1.8 1.5-2.9 3.4-2.9M8.6 13.4c0-1.4 1.1-2.2 2.4-2.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>名称归一</button>';
        h += '<button class="btn ghost" data-act="agentbook"><svg viewBox="0 0 16 16" width="14" height="14"><circle cx="5.4" cy="5.6" r="2" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="11" cy="10.4" r="2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.4 7.6v2.2c0 1 .8 1.6 1.8 1.6h1.4M9 4.2h1.6c1 0 1.6.6 1.6 1.6v2.6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>代收代付</button>';
        h += '<button class="btn ghost" data-act="netting" title="两家不相干的户之间对抵"><svg viewBox="0 0 16 16" width="14" height="14"><circle cx="5" cy="5" r="2" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="11" cy="11" r="2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6.6 6.4l2.8 3.2M9.6 6.4L6.8 9.6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>对冲</button>';
        h += '<button class="btn ghost" data-act="contra"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 5.5h7M8 3l2.5 2.5L8 8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M13 10.5H6M8 8l-2.5 2.5L8 13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>应收应付互抵</button>';
        h += '<button class="btn ghost" data-act="stmtIn"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 3.5h11v9h-11zM2.5 6.5h11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5 9.2h6M5 11h3.6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>月度对账单</button>';
        h += '<button class="btn ghost" data-act="stmtBatches"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 3.5h10v9H3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.5 6h5M5.5 8h5M5.5 10h2.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>导入批次</button>';
        h += '<button class="btn ghost" data-act="stmtledger"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 3.5h10v9H3z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M3 6.5h10M3 9.5h10M6.4 3.5v9" stroke="currentColor" stroke-width="1.2"/></svg>对账单台账</button>';
        h += '<button class="btn ghost" data-act="arap"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 3.5h11v9h-11zM2.5 6.5h11M6 6.5v6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>对账表</button>';
        h += '<button class="btn ghost" data-act="netpos"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 12.5h11M3 9.5l3-3 2.4 2.2L13 4.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>净头寸</button>';
        h += '<button class="btn ghost" data-act="wobook"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3.5 4.5h9M3.5 8h6M3.5 11.5h4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M10.5 8.5l2.5 2.5m0-2.5l-2.5 2.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>' + (ST.mod === 'payable' ? '债务豁免' : '坏账核销') + '</button>';
      }
      if (ST.mod === 'payable') {
        h += '<button class="btn ghost" data-act="agingpay"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 13V8M6.4 13V5M9.8 13V9.4M13.2 13V3.4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>应付账龄</button>';
        h += '<button class="btn ghost" data-act="payterms"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 4.5h10v8H3z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.5 4.5V3h5v1.5M3 7.5h10" stroke="currentColor" stroke-width="1.3"/></svg>供应商账期</button>';
        h += '<button class="btn ghost" data-act="paycmp"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 3.5h5v9h-5zM8.5 3.5h5v9h-5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M9.8 6.5h2.4M9.8 8.6h2.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>采购 × 进项对照</button>';
        h += '<button class="btn ghost" data-act="paywait"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 3.5V7.8M6.4 3.5V11.4M9.8 3.5V9M13.2 3.5V13" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>该付名单</button>';
      }
      if (ST.mod === 'expense') {
        h += '<button class="btn ghost" data-act="advance"><svg viewBox="0 0 16 16" width="14" height="14"><circle cx="6" cy="5.5" r="2.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2.5 13c0-2 1.6-3.2 3.5-3.2S9.5 11 9.5 13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><path d="M11.5 6.5h3m-1.5-1.5v3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>借支与报销</button>';
        h += '<button class="btn ghost" data-act="prepaid"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 3.5h10v9H3zM3 6.5h10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.5 9.5h2.5M5.5 11.5h4.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>押金与待摊</button>';
        // v68：费用记了、钱还没付 —— 一键补一张应付，别让「欠着的那笔」在账外飘着
        h += '<button class="btn ghost" data-act="exppay"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 4.5h6l3 3v5H3z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M9 4.5v3h3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M5.2 10.2h3.6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>未付费用转应付</button>';
      }
      if (ST.mod === 'receivable') {
        h += '<button class="btn ghost" data-act="aging"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 4.5h4v3h-4zM2.5 9.5h7v3h-7zM9 4.5h4.5v3H9z" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>账龄分析</button>';
        h += '<button class="btn ghost" data-act="collectcal"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 4.5h10v9H3zM3 7h10M5.5 3v2.4M10.5 3v2.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>催收日历</button>';
        // v68：客户账期 —— 有了它，对账单导入的应收才有真实到期日，逾期天数才不是猜的
        h += '<button class="btn ghost" data-act="custterm"><svg viewBox="0 0 16 16" width="14" height="14"><circle cx="8" cy="8" r="5.4" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 5v3.2l2.2 1.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>客户账期</button>';
      }
      if (ST.mod === 'fund' || ST.mod === 'receivable' || ST.mod === 'payable') {
        h += '<button class="btn ghost" data-act="claims"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 5.5h5v9h-5zM8.5 2.5h5v9h-5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M7.5 8h1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>流水认领单据</button>';
      }
      if (ST.mod === 'cost') {
        h += '<button class="btn ghost" data-act="materials"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="4" cy="4.5" r="1.2" fill="currentColor"/><circle cx="12" cy="8" r="1.2" fill="currentColor"/><circle cx="7" cy="11.5" r="1.2" fill="currentColor"/></svg>物料标准表</button>';
      }
      if (ST.mod === 'payable') {
        h += '<button class="btn ghost" data-act="batchPay"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 4.5h6M2.5 8h6M2.5 11.5h6M11 5.5v6M8 8.5h6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>批量付款</button>';
        h += '<button class="btn ghost" data-act="flowBatch"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 8h7M6.5 4.5L3 8l3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M11 3.5v9M13.5 6v4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>逐笔收付</button>';
        h += '<button class="btn ghost" data-act="smartMatch"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2.2l1.6 3.4 3.7.5-2.7 2.6.7 3.7L8 10.6l-3.3 1.8.7-3.7L2.7 6.1l3.7-.5z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>智能认款</button>';
      }
      if (ST.mod === 'payable') {
        h += '<button class="btn ghost" data-act="payplan"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 4.5h10v9H3zM3 7h10M5.5 3v2.4M10.5 3v2.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>付款计划</button>';
        h += '<button class="btn ghost" data-act="paycal"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 4.5h10v9H3zM3 7h10M5.5 3v2.4M10.5 3v2.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M5.6 9.6h1.2v1.2H5.6zM8.2 9.6h1.2v1.2H8.2z" fill="currentColor" stroke="none"/></svg>付款日历</button>';
      }
      if (ST.mod === 'payable') {
        h += '<button class="btn ghost" data-act="pay"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 5.5h11v6h-11zM2.5 5.5l5.5-2 5.5 2M5.5 9h2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>付款冲销</button>';
      }
      if (ST.mod === 'tax') {
        // v71：增值税以前只能算不能入账，这里补一个入口（和附加税、所得税并排）
        h += '<button class="btn ghost" data-act="genvat"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 3.5h10v9H3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.4 6.2h5.2M5.4 8.2h5.2M5.4 10.2h2.6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>生成增值税税单</button>';
        h += '<button class="btn ghost" data-act="gencit"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2.5 13 5v6L8 13.5 3 11V5z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M8 6v3.2M8 10.8v.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>生成所得税税单</button>';
        h += '<button class="btn ghost" data-act="gensur"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 3.5h10v9H3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.6 6h1.4M9 6h1.4M5.6 8.4h1.4M9 8.4h1.4M5.6 10.8h4.8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>生成附加税税单</button>';
      }
      if (ST.mod === 'invoice') {
        h += '<button class="btn ghost" data-act="vatsheet"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M4 2.5h8v11H4z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M6 5.5h4M6 8h4M6 10.5h2.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>申报底稿</button>';
        h += '<button class="btn ghost" data-act="certify"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2.6l5.4 2.5v3.4c0 2.6-2.1 4.4-5.4 5.5-3.3-1.1-5.4-2.9-5.4-5.5V5.1z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.6 8.2l1.8 1.8 3.2-3.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>待认证进项</button>';
        h += '<button class="btn ghost" data-act="genvat"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 3.5h10v9H3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.4 6.2h5.2M5.4 8.2h5.2M5.4 10.2h2.6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>增值税入账</button>';
        h += '<button class="btn ghost" data-act="billcmp"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M2.5 3.5h5v9h-5zM8.5 3.5h5v9h-5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M9.8 6.5h2.4M9.8 8.6h2.4M9.8 10.7h1.6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>收入 × 开票对照</button>';
      }
      if (ST.mod === 'bankrec') {
        h += '<button class="btn ghost" data-act="bankMatch"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 8.5l3.2 3.2L13 5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>自动勾对</button>';
      }
      if (ST.mod === 'budget') {
        h += '<button class="btn ghost" data-act="budgetAlert"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 2.8l5.6 9.7H2.4z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M8 6.5v2.6M8 10.7h.01" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>超支清单</button>';
        h += '<button class="btn ghost" data-act="budgetVersions"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 3.5h7l3 3v6h-10z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M5 7.5h5M5 9.8h3.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>调整记录</button>';
      }
      if (ST.mod === 'collect') {
        var on = FB.autoSettle();
        h += '<button class="chip settle-chip" data-act="toggleSettle" aria-pressed="' + (on ? 'true' : 'false') + '" title="收款落地后自动冲减对应应收的未收余额">' +
          (on ? '自动冲销 · 开' : '自动冲销 · 关') + '</button>';
      }
      h += '<button class="btn primary" data-act="add"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>新增数据</button>';
    }
    // v24：手机上按钮太多会把工具栏撑到 200px 高，次要按钮收进「更多」
    h = h.replace(/class="btn ghost/g, 'class="btn ghost tb-sec').replace(/class="chip /g, 'class="chip tb-sec ');
    h += '<button class="btn ghost tb-more" data-act="tbMore" aria-expanded="false">更多</button>';
    h += '</div>';
    $('#toolbar').innerHTML = h;
    // v57：基本模式下把高级按钮摘掉（净头寸 / 经营总结 PPT），别的模块按钮本来就跟着模块走
    if (FB.mode() === 'basic') {
      $$('#toolbar [data-act]').forEach(function (b) {
        if (!FB.btnEnabled(b.getAttribute('data-act'))) b.remove();
      });
    }
    $('#toolbar').classList.remove('open');   // v24：换模块/重渲染后「更多」自动收起
  }

  /* ---------------- 概览 ---------------- */
  /* v73：「开始用」四步卡片 —— 新账套打开是空的，以前只能靠新手教程自己找下一步。
     只在「自己的账 + 记录还很少」时出现，做完或数据多了自动消失。 */
  /* ---------- v221：基本模式「本月收尾」进度条 ---------- */
  // 一个人做账最容易漏的是月底那几步：对账单没导、税单没生成、月结没打勾。
  // 这里不另算一套口径 —— 直接读月结向导的 wizardState，首页一条进度 + 下一步。
  function monthWrapHTML(month) {
    if (FB.mode() !== 'basic') return '';
    var w;
    try { w = FB.wizardState(month); } catch (e) { return ''; }
    if (!w || !w.total) return '';
    var steps = w.steps || [];
    var next = steps.filter(function (s) { return !s.ticked && s.status !== 'skip'; })[0];
    /* v228：「补齐本月单据」这一步不是去月结向导里看，而是直接去下面五个入口补 ——
       下一步行写明，主按钮改成「去补单据」，点了滚到五入口大按钮并闪一下。 */
    var docsNext = !!(next && next.id === 'docs');
    var pct = Math.round((w.done / w.total) * 100);
    var tone = w.ready ? 'ok' : 'todo';
    return '<section class="mwrap mwrap-' + tone + '">' +
      '<div class="mw-head"><b>本月收尾</b><span class="mw-n">' + w.done + ' / ' + w.total + ' 步' +
      (w.skipped ? '（本模式跳过 ' + w.skipped + ' 步）' : '') + '</span>' +
      '<span class="mw-pct">' + pct + '%</span></div>' +
      '<div class="mw-bar"><i style="width:' + pct + '%"></i></div>' +
      '<div class="mw-foot">' + (next
        ? '<span class="mw-next">下一步：' + esc(next.name) + (docsNext ? ' —— 从下面五个入口里补' : '') + '</span>'
        : '<span class="mw-next ok">本月该做的都做完了，可以关账</span>') +
      '<button class="btn sm ghost" data-act="adjust" title="计提折旧/摊销/工资/税金、往来重分类、红字冲销">调整凭证</button>' +
      (docsNext
        ? '<button class="btn sm primary" data-act="d5go">去补单据</button>'
        : '<button class="btn sm primary" data-act="wizard">' + (next ? '去处理' : '去关账') + '</button>') +
      '</div></section>';
  }

  function startCardHTML(month) {
    var s = FB.settings();
    if (s.demo !== false) return '';
    var recs = FB.records('income').length + FB.records('expense').length + FB.records('payable').length;
    if (recs > 24) return '';
    var op = FB.opening() || {};
    /* v163：金额全 0 但期初被确认过（建账向导走完 / 在月结与期初余额里存过）也算这一步做完 */
    var hasOpen = ['cash', 'bank', 'receivable', 'payable'].some(function (k) { return Math.abs(+op[k] || 0) > 0.005; })
      || !!(FB.db && FB.db.meta && FB.db.meta.openingAt);
    var stR = FB.stmtLedger ? FB.stmtLedger('receivable') : [];
    var stP = FB.stmtLedger ? FB.stmtLedger('payable') : [];
    var hasStmt = stR.length > 0 || stP.length > 0;
    var hasExp = FB.records('expense').length > 0;
    var bs = FB.backupStatus ? FB.backupStatus() : { never: true };
    var steps = [
      { t: '填一次期初余额', d: hasOpen && !['cash', 'bank', 'receivable', 'payable'].some(function (k) { return Math.abs(+op[k] || 0) > 0.005; })
          ? '已确认：现金/银行/应收/应付都是 0（哪天有数了再来改，不影响现在记账）'
          : '现金、银行、应收、应付 —— 不清楚可以先填 0，以后再补',
        done: hasOpen, act: 'openingImport' },
      { t: '导入本月对账单', d: '应收、应付各导一次，账就自己长出来了', done: hasStmt, act: 'stmtIn' },
      { t: '录一笔费用或收入', d: '试试「快速记一笔」，四项必填就能存', done: hasExp, act: 'quickAdd' },
      { t: '导出一份备份', d: '数据只在这台电脑上，备份是你的保险', done: !bs.never && !bs.stale, act: 'backup' }
    ];
    var doneN = steps.filter(function (x) { return x.done; }).length;
    if (doneN >= steps.length) return '';
    return '<section class="start-card">' +
      '<h3>开始用：还剩 ' + (steps.length - doneN) + ' 步</h3>' +
      '<p class="sc-sub">这四步做完，这个月的账就有模样了。已经会的步骤可以跳过。</p>' +
      '<div class="start-steps">' + steps.map(function (x, i) {
        return '<div class="start-step' + (x.done ? ' done' : '') + '">' +
          '<span class="ss-no">' + (x.done ? '✓' : (i + 1)) + '</span>' +
          '<span class="ss-txt"><b>' + esc(x.t) + '</b> · ' + esc(x.d) + '</span>' +
          (x.done ? '<span class="ss-done">已完成</span>' : '<button class="btn sm ghost" data-act="' + x.act + '">去做</button>') +
          '</div>';
      }).join('') + '</div></section>';
  }

  /* ---------- v227：基本模式首页「日常五个入口」大按钮 ---------- */
  // 侧栏顶部已有同一组（v226）；首页再摆一排大按钮，打开就知道今天点哪个，不用在侧栏里找。
  // 只在基本模式出现：完整模式这些入口本来就在各模块里。
  var DAILY5 = [
    { act: 'stmtIn', badge: '单', name: '对账单导入', sub: '客户 / 供应商对账单来了' },
    { act: 'n:expense', badge: '费', name: '费用单', sub: '报销、房租、日常开销' },
    { act: 'n:payroll', badge: '薪', name: '工资', sub: '一个月一张工资单' },
    { act: 'n:tax', badge: '税', name: '税单', sub: '开票、收票、算税' },
    { act: 'n:fund', badge: '资', name: '资金流水', sub: '银行流水、收付款、认领' }
  ];
  function dailyFiveHTML() {
    if (FB.mode() !== 'basic') return '';
    return '<section class="d5">' +
      '<div class="d5-head"><b>日常五个入口</b><span class="d5-sub">每天要录的就这五件事，点哪个进哪个</span></div>' +
      '<div class="d5-grid">' + DAILY5.map(function (d) {
        return '<button class="d5-btn" data-act="' + d.act + '">' +
          '<span class="d5-badge">' + d.badge + '</span>' +
          '<span class="d5-txt"><b>' + d.name + '</b><i>' + d.sub + '</i></span></button>';
      }).join('') + '</div></section>';
  }

  function overviewHTML() {
    var month = ST.month;
    var kpis = FB.kpi('overview', month);
    var flow = FB.flowNodes(month);
    var h = '';
    if (!FB.settings().guideSeen) {
      h += '<div class="guide-banner">' +
        '<div class="gb-ico">教</div>' +
        '<div class="gb-txt"><b>第一次用？先花 3 分钟看一遍新手教程</b>' +
        '<span>不用懂会计也能用：它替你做哪三件事、日常只用哪五个入口、月底怎么收尾。看完还能顺手把演示数据换成自己的账。</span></div>' +
        '<div class="gb-act">' +
        '<button class="btn primary sm" data-act="guide">看教程</button>' +
        '<button class="btn ghost sm" data-act="initBook">直接建账</button>' +
        '<button class="icon-btn" data-act="guideOff" title="不再提示" aria-label="不再提示">×</button>' +
        '</div></div>';
    }
    h += startCardHTML(month);
    h += backupBannerHTML();
    h += monthWrapHTML(month);
    h += dailyFiveHTML();
    h += threeThingsHTML(month);
    h += todayBarHTML(month);
    h += '<div class="kpis">' + kpis.map(kpiHTML).join('') + '</div>';

    h += '<section class="card flow-card">' +
      '<div class="card-head"><div><h2 class="card-title">财务全流程概览</h2><p class="card-sub">各环节当月业务笔数与金额，随统计月份联动</p></div>' +
      '<span class="tag">全流程</span></div>' +
      '<div class="flow">' + flow.map(function (n, i) {
        return '<button class="flow-node tone-' + (i % 5) + '" data-mod="' + n.k + '">' +
          '<span class="flow-badge">' + esc(n.badge) + '</span>' +
          '<span class="flow-name">' + esc(n.name) + '</span>' +
          '<span class="flow-count">' + n.count + ' 笔</span>' +
          '<span class="flow-sum">' + wanFmt(n.sum) + '</span></button>';
      }).join('') + '</div></section>';

    h += '<div class="panels">' +
      '<section class="card chart-card"><div class="card-head"><div><h2 class="card-title">' + esc(MOD.overview.trendTitle) + '</h2>' +
      '<p class="card-sub">' + esc(MOD.overview.trendSub) + '</p></div><span class="tag">月度趋势</span></div>' +
      '<div class="chart-wrap tall"><div class="chart-slot" data-chart="chartTrend" role="img" aria-label="月度趋势图"></div></div></section>' +
      '<section class="card chart-card"><div class="card-head"><div><h2 class="card-title">' + esc(MOD.overview.structTitle) + '</h2>' +
      '<p class="card-sub">' + esc(MOD.overview.structSub) + '</p></div><span class="tag">结构占比</span></div>' +
      '<div class="chart-wrap tall"><div class="chart-slot" data-chart="chartStruct" role="img" aria-label="结构占比图"></div></div></section>' +
      '</div>';
    return h;
  }

  /* ---------- v66：备份提醒 ---------- */
  // 一个人做账，浏览器一清缓存数据就没了，没人帮他恢复。超过 30 天没导出就提醒。
  function backupBannerHTML() {
    var b;
    try { b = FB.backupStatus(); } catch (e) { return ''; }
    if (!b.stale) return '';
    var txt = b.never
      ? '还没有导出过备份。浏览器清缓存 / 换电脑，账本就没了 —— 建议现在导一份存到网盘。'
      : '上次备份是 ' + Math.floor(b.days) + ' 天前（' + String(b.at).slice(0, 10) + '），已经超过 30 天，建议再导一份。';
    return '<div class="bk-remind">' +
      '<span class="bkr-ico">备</span>' +
      '<span class="bkr-txt">' + esc(txt) + '</span>' +
      '<button class="btn sm primary" data-act="backup">去备份</button></div>';
  }

  /* ---------- v65 本轮先做这三件事 ---------- */
  // 股东/老板打开首页只想知道：先付哪笔、先催哪笔、现金够不够。三张卡横排，
  // 每张一个按钮直接跳去能动手的地方；没风险的那张变绿并写清「这项没事」。
  function threeThingsHTML(month) {
    var d = FB.nextThreeThings(month);
    var cards = d.cards.map(function (c) {
      return '<article class="tt-card tt-' + esc(c.tone) + '" data-tt="' + esc(c.key) + '">' +
        '<div class="tt-top"><span class="tt-tag">' + esc(c.tag) + '</span>' +
        '<span class="tt-dot"></span></div>' +
        '<div class="tt-title">' + esc(c.title) + '</div>' +
        '<div class="tt-big">' + esc(c.big) + '</div>' +
        '<div class="tt-sub">' + esc(c.sub) + '</div>' +
        '<button class="btn sm tt-btn' + (c.tone === 'ok' ? ' ghost' : ' primary') + '" data-act="' + esc(c.act) + '">' + esc(c.btn) + '</button>' +
        '</article>';
    }).join('');
    // v66：一句话汇总放最上面 —— 手机上第一屏往往只看得到这一行
    var line = d.line ? '<p class="tt-line">' + esc(d.line) + '</p>' : '';
    return '<section class="tt-wrap"><div class="tt-head">' +
      '<div><h2 class="tt-h">本轮先做这三件事</h2>' +
      '<p class="tt-p">按紧急程度排：先付逾期的钱、再催逾期的账、最后看现金够不够。数据截至 ' + esc(d.month) + '。</p></div>' +
      '<span class="tag">' + esc(d.month) + '</span></div>' +
      line +
      '<div class="tt-grid">' + cards + '</div></section>';
  }

  /* B1（v42）：今天该做什么 —— 打开就看见，不点弹窗也能知道先处理哪件。
     三格：逾期应收 / 7 天内要付的 / 本月结没结。数字全部来自 todayLine(month)，
     与应收应付模块同一口径，不另算。 */
  function todayBarHTML(month) {
    var t;
    try { t = FB.todayLine(month); } catch (e) { return ''; }
    var cells = [];
    cells.push({
      k: 'ar', act: 'todayAr', tone: t.arOverdueCount ? 'bad' : 'ok',
      t: '逾期应收', v: moneyFmt(t.arOverdue || 0),
      s: (t.arOverdueCount ? t.arOverdueCount + ' 笔 · 最长 ' + t.arMaxDays + ' 天' : '没有逾期') +
         (t.chaseCount ? ' · ' + t.chaseCount + ' 家该开口' : '')
    });
    cells.push({
      k: 'ap', act: 'todayAp', tone: (t.apSoonCount || t.payOverdue) ? 'warn' : 'ok',
      t: '7 天内要付', v: moneyFmt(t.apSoon || 0),
      s: (t.apSoonCount ? t.apSoonCount + ' 笔（含已逾期）' : '最近没有到期') +
         (t.payOverdue ? ' · ' + t.payOverdue + ' 家逾期未付' : '')
    });
    if (t.unclaimedCount) {
      cells.push({
        k: 'claims', act: 'todayClaims', tone: 'warn',
        t: '收付没挂单', v: moneyFmt(t.unclaimed || 0),
        s: t.unclaimedCount + ' 笔流水还没认到单上'
      });
    }
    if (t.promiseCount) {
      cells.push({
        k: 'promise', act: 'todayPromise', tone: 'bad',
        t: '承诺没到账', v: moneyFmt(t.promise || 0),
        s: t.promiseCount + ' 家答应过但没给'
      });
    }
    /* v286：客户信用额度超限 —— 应收比额度多出来的钱，就是你在替客户垫款 */
    if (t.creditOverCount) {
      cells.push({
        k: 'credit', act: 'partyCredit', tone: 'bad',
        t: '客户超信用额度', v: moneyFmt(t.creditOverAmount || 0),
        s: t.creditOverCount + ' 户 · 应收未结超过你给的额度'
      });
    }
    cells.push({
      k: 'close', act: 'todayClose', tone: t.closed ? 'ok' : 'warn',
      t: t.label + ' 结账', v: t.closed ? '已结账' : '未结账',
      s: t.closed ? '本月已关账' : '月底记得走一遍月结向导'
    });
    return '<div class="today-bar">' +
      '<div class="tb-lead"><span class="tb-dot"></span>今天该做什么</div>' +
      cells.map(function (c) {
        return '<button class="tb-cell tb-' + c.tone + '" data-act="' + c.act + '">' +
          '<span class="tb-k">' + esc(c.t) + '</span>' +
          '<span class="tb-v">' + c.v + '</span>' +
          '<span class="tb-s">' + esc(c.s) + '</span></button>';
      }).join('') +
      '<button class="tb-more" data-act="todo">全部待办 ›</button>' +
      '</div>';
  }

  function kpiHTML(k) {
    var subs = (k.subs || []).map(function (s) {
      var cls = s.tone === 'up' ? 'up' : s.tone === 'down' ? 'down' : 'flat';
      return '<span class="kpi-sub ' + cls + '">' + esc(s.text) + '</span>';
    }).join('');
    return '<article class="kpi tone-' + iconFor(k.tone) + '">' +
      '<div class="kpi-top"><span class="kpi-icon">' + esc(k.icon) + '</span><span class="kpi-label">' + esc(k.label) + '</span></div>' +
      '<div class="kpi-value num">' + esc(k.value) + '</div>' +
      '<div class="kpi-subs">' + subs + '</div></article>';
  }
