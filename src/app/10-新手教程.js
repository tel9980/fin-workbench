  /* ---------------- 模态框 ---------------- */
  var modalStack = [];
  function modal(opts) {
    var mask = document.createElement('div');
    mask.className = 'mask';
    mask.innerHTML =
      '<div class="modal ' + (opts.size || '') + '" role="dialog" aria-modal="true">' +
      '<header class="modal-head"><div>' +
      (opts.eyebrow ? '<div class="modal-eyebrow">' + esc(opts.eyebrow) + '</div>' : '') +
      '<h3>' + esc(opts.title) + '</h3>' +
      (opts.sub ? '<p class="modal-sub">' + esc(opts.sub) + '</p>' : '') +
      '</div><button class="x-btn" data-close aria-label="关闭">' +
      '<svg viewBox="0 0 16 16" width="15" height="15"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></button></header>' +
      '<div class="modal-body">' + opts.body + '</div>' +
      (opts.footer === null ? '' : '<footer class="modal-foot">' + (opts.footer || '') + '</footer>') +
      '</div>';
    document.body.appendChild(mask);
    document.body.classList.add('modal-open');
    modalStack.push(mask);
    requestAnimationFrame(function () { mask.classList.add('on'); });

    mask.addEventListener('click', function (e) {
      if (e.target === mask || e.target.closest('[data-close]')) closeModal(mask);
    });
    // P3 无障碍：焦点圈定在弹窗内 + Esc 关闭（已全局）+ 关闭后焦点归还触发元素
    mask._prevFocus = document.activeElement;
    mask.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab') return;
      var f = Array.prototype.slice.call(mask.querySelectorAll(
        'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
      )).filter(function (el) { return el.offsetParent !== null; });
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    if (opts.onMount) opts.onMount(mask);
    var f = $('.modal-body input, .modal-body select, .modal-body textarea', mask);
    if (f && opts.autofocus !== false) setTimeout(function () { try { f.focus(); } catch (e) { } }, 60);
    return mask;
  }
  function closeModal(which) {
    var m = which || modalStack[modalStack.length - 1];
    if (!m) return;
    modalStack = modalStack.filter(function (x) { return x !== m; });
    if (typeof m._onClose === 'function') { try { m._onClose(); } catch (e) { } }
    m.classList.remove('on');
    setTimeout(function () {
      m.remove();
      if (!modalStack.length) document.body.classList.remove('modal-open');
      if (m._prevFocus && m._prevFocus.focus) { try { m._prevFocus.focus(); } catch (e) { } }
    }, 160);
  }
  function modalBody(html) { return $('.modal-body', modalStack[modalStack.length - 1]).innerHTML = html; }
  function modalFoot(html) { return $('.modal-foot', modalStack[modalStack.length - 1]).innerHTML = html; }

  /* ---------------- 新手教程（小白也能看懂） ---------------- */
  var GUIDE = [
    {
      t: '它替你做的三件事',
      b: '<p class="gd-p">很多财务软件一上来就让你选会计科目、分清借贷方向。这个不用 —— 你只要回答「这笔钱是什么事」，剩下的它算。</p>' +
        '<ul class="gd-list">' +
        '<li><b>记账</b>：每笔钱的进出留一条记录 —— 谁、哪天、多少钱、干什么用的。</li>' +
        '<li><b>算账</b>：本月赚了多少、谁欠我钱、账上还剩多少，随时算好，不用自己拿计算器加。</li>' +
        '<li><b>出表</b>：利润表、资产负债表、现金流量表，点一下就有，而且能互相核对得上。</li>' +
        '</ul>' +
        '<div class="gd-tip">数据只存在你自己的浏览器 / 本机文件里，不上传任何服务器。换电脑、换装法（在线版 / exe / 容器）之前，记得导出备份（第 9 章）。</div>'
    },
    {
      t: '第一次用：10 分钟建自己的账',
      b: '<p class="gd-p">现在打开看到的是<b>演示数据</b>（2025 年 1 月到 2026 年 8 月，约 1,956 条），专门用来看功能长什么样。正式用之前，先做一次初始化：</p>' +
        '<ol class="gd-steps">' +
        '<li><b>填账套名</b>：公司名或「我的账本」，只影响显示。</li>' +
        '<li><b>选启用年月</b>：从哪个月开始记账。建议选本月，之前的账不用补。</li>' +
        '<li><b>填期初余额</b>：手上现金、银行卡余额、别人欠你的、你欠别人的。不清楚就先填 0，以后在「月结与期初余额」里随时能改。</li>' +
        '<li><b>选起步方式</b>：正式用选「清空演示数据」；想先玩两天就保留。</li>' +
        '<li><b>选「这套账谁在用」</b>：一个人做全盘选「基本模式」—— 侧栏最上面是五个日常入口（对账单导入 / 费用单 / 工资 / 税单 / 资金流水），费用 / 工资 / 税 / 资金已经由这五个入口管了，下面侧栏只留 6 个模块（收入 / 应收 / 催收 / 应付 / 发票 / 固定资产，并成「往来与对账」「票据与固定」两组），月结跳过用不上的步骤；要多人分工、做成本 / 预算，选「完整模式」。建完就是默认视角，之后在侧栏底部的模式药丸里随时能换。</li>' +
        '</ol>' +
        '<div class="gd-tip">清空只删业务记录，字段、部门、业务维度、常用模板这些设置都会留着。</div>' +
        '<div class="gd-tip"><b>期初能填全了（v220）：</b>建账时还挂着的税、预收、预付、押金、员工借支、没发的工资、其他应付、短期借款，现在都有地方填（月结弹窗的期初区，8 个输入框）。填完直接进资产负债表年初数，不用再看「平衡差额」。</div>' +
        '<div class="gd-foot"><span class="gd-pos">准备好了就点这里</span><button class="btn primary" data-goto="initBook">打开初始化账套</button></div>'
    },
    {
      t: '日常只用五个入口',
        b: '<p class="gd-p">基本模式侧栏最上面就是<b>「日常五个入口」</b>：对账单导入 / 费用单 / 工资 / 税单 / 资金流水。按「钱发生的那一刻」挑一个点进去就行；这五个入口已经管了费用、工资、税、资金，所以下面<b>不再重复列</b>（v246），只留两组：<b>往来与对账</b>（收入管理 / 应收账款 / 应收催收 / 应付账款）和<b>票据与固定</b>（发票 / 固定资产），偶尔才用。</p>' +
        '<table class="gd-table"><thead><tr><th>发生了什么</th><th>记在哪里</th></tr></thead><tbody>' +
        '<tr><td>客户对账单来了（本期新增多少、本期收了多少）</td><td><b>日常五个入口 → 对账单导入</b> → 选「应收（客户）」，按<b>对账单上的金额</b>贴进去</td></tr>' +
        '<tr><td>客户真的把钱打过来了（没走对账单的零星收款）</td><td><b>资金流水</b> → 录一笔收款，再「认领」到对应的单上；没有单的先挂预收（挂了就不再催你认领）</td></tr>' +
        '<tr><td>供应商对账单来了 / 要付出去</td><td><b>日常五个入口 → 对账单导入</b> → 选「应付（供应商）」，同样按对账单金额贴</td></tr>' +
        '<tr><td>报销、房租水电、日常开销</td><td><b>日常五个入口 → 费用单</b></td></tr>' +
        '<tr><td>发工资、代扣个税社保</td><td><b>日常五个入口 → 工资</b>（一张工资单管一个月的工资、社保、个税；填了「已发放」自动记一笔资金流出）</td></tr>' +
        '<tr><td>开票、收票、算税</td><td><b>日常五个入口 → 税单</b></td></tr>' +
        '<tr><td>银行流水、账户之间互转</td><td><b>日常五个入口 → 资金流水</b> → 银行流水导入</td></tr>' +
        '<tr><td>没有对账单、只是零星确认一笔收入</td><td>往来与对账 → 收入管理（手工确认）；钱先进了账就先去「钱在哪」把它认成实收</td></tr>' +
        '</tbody></table>' +
        '<div class="gd-warn"><b>对账单走「导入」，不要手工往收入管理里加。</b>' +
        '对账单导入会一次把三件事做完：挂应收台账（谁还欠我多少）、生成资金流水（钱动没动）、按口径确认收入。' +
        '手工在收入管理里加一条，只会多一条收入记录 —— <b>应收台账还是 0</b>，后面的收款单也冲不到它，' +
        '钱会被记成「预收」，三张表的数字就对不上了。合同只是意向、发票只是税务凭据，客户真正认账的是那张对账单。</div>' +
        '<div class="gd-warn"><b>一条铁律：一笔业务只录一次。</b>对账单导进来的，不要再去收入管理或应收账款补录一遍；' +
        '收到钱只录收款单（或流水认领），系统会自动把对应的应收冲掉 —— 收入管理里的「回款金额」是系统算的，改不了。</div>' +
        '<div class="gd-tip"><b>税单分两种，别记混：</b>「计提」＝本月该交的税（进利润表，也欠在「应交税费」里）；' +
        '「上缴」＝把欠的税交掉 —— 只冲减应交税费、减少现金，<b>不会再进一遍利润表</b>。缴税时新增一张税单、性质选「上缴」，不要记成费用支出。</div>' +
        '<div class="gd-tip"><b>客户/供应商把税点一起打进来（v88）：</b>开票时客户常常货款 10000、顺手把 1300 税点也打过来（共 11300）。' +
        '这 1300 <b>不冲货款</b>，在收款/付款单上填「税点另收 / 税点另付」，系统把它单独记进「税费台账」——' +
        '那一栏就一句话：<b>另外收 − 另外付 − 已上缴 = 手上压着</b>（正数＝收进来还没交上，负数＝自己先垫了）。' +
        '要把它当货款一起冲，才把「税点是否冲货款」改成「并入货款」。税单页顶上那条横条就是这张台账。</div>' +
        '<div class="gd-tip"><b>开票填金额和税率就够了（v88）：</b>发票只填「金额 + 税率（13% / 9% / 6% 这些）」，' +
        '<b>税额和价税合计自动算</b>，不用自己按计算器；一张票有多种税率时，填明细行（每行各自的金额和税率），金额、税额、价税合计都以明细合计为准。</div>' +
        '<div class="gd-tip"><b>对账单导入时顺手填两处：</b>' +
        '「本期已收 / 已付」勾上「同时生成资金流水」，钱就记进资金台账了 —— 别再手工补一笔；' +
        '供应商对账单的「归属」不填默认进<b>营业成本</b>，是运费、管理费就按实际选（导入预览里会标「默认」）。</div>' +
        '<div class="gd-tip"><b>填单时就能看到分录（v217）：</b>收入 / 支出 / 资金流水 / 收款单 / 应收 / 应付 / 成本 / 工资 / 税费 / 资产购置 这些表单最下面，多了一块「这张单会生成的分录」—— 借什么科目、贷什么科目、借贷合计平不平，改金额就跟着变。写着「这笔会待定」的地方，就是系统认不出对方科目，保存后到「复式凭证核对」里点确认。</div>' +
        '<div class="gd-tip"><b>发工资填「已发放」就够了（v230）：</b>工资单上「已发放」填多少，系统自动记一笔等额的资金流出 —— 改金额跟着改、作废/删单自动摘掉，不用再去资金流水补；只发了一部分，剩下的仍挂在「应付职工薪酬」负债上；「已发放」留空就按老习惯自己录流水。</div>' +
        '<div class="gd-tip"><b>没有单的收款先挂预收（v231）：</b>挂了预收/预付的流水不再算「没挂单」，待办、认领面板、关账体检都不再催你认领；后来开了单只认领一部分，剩下的仍算「预收款项 / 预付账款」，不会掉进平衡差额。认领弹窗里仍能看到它们（摘要后标「已标预收」）。</div>' +
        '<div class="gd-tip"><b>点入口进不去？（v232）</b>五个入口背后的模块如果之前在「模块管理 / 小账套预设」里被关掉了，点一下会自动重新打开并进去（提示「之前在模块管理里关掉了，已重新打开」）；只有完整模式才有的模块（现金预测、银行对账等）在基本模式点了，会提示「只有完整模式才有，已回到总览（左下角可切模式）」。</div>' +
        '<div class="gd-tip"><b>删单不删钱、改期初不吞钱（v236）：</b>删一张收入/支出单时，认领到它上面的银行流水（那笔真实收到的钱）只是退回「未认领」，不会被跟着删掉；把期初应收/应付改小到已收/已核销以下时，多出来的认领同样退回流水，核销 / 抹零记录保留，勾稽不会再报「这张单核销得比清掉的还多」。</div>' +
        '<p class="gd-p"><b>举个例子：</b>8 月华东商贸那张对账单，本期新增 12.6 万、本期已收 6 万。</p>' +
        '<ul class="gd-list"><li>8 月 → 日常五个入口 → 对账单导入（选应收），一行：<b>新增 126000、已收 60000</b>，勾上「同时生成资金流水」。' +
        '导完应收台账这家剩 <b>6 万</b>，现金也多 6 万。</li>' +
        '<li>9 月对账单本期已收 6.6 万 → 再导一次，这家清零。</li>' +
        '<li>零星收入（比如客户微信转来 3000）没有对账单，两条路都行：<b>先开单</b>——收入管理手工新增一条、把「实际到账金额」填 3000，系统顺手生成资金流水；<b>先有流水</b>——钱已经在「资金流水」里了，就到「钱在哪」找到它、点「认领」，选「或者，这是零星收入的实收」，把它挂到那张收入单上。两条路最后落到的都是同一笔钱，不会重复记。</li></ul>'
    },
    {
      t: '客户付款对不上单子怎么办',
      b: '<p class="gd-p">小公司的钱经常<b>不是一对一</b>：A 打来的钱其实是 B 的货款，一笔钱分着冲三张单，供应商付了 8 万只认 7 万 9 千 8（抹零、取整、含税不含税）。这几件事都有专门的地方做，不用自己凑。</p>' +
        '<table class="gd-table"><thead><tr><th>实际发生了什么</th><th>用哪里</th></tr></thead><tbody>' +
        '<tr><td>一笔钱要冲好几张单，或者 A 付的是 B 的货款</td><td>工具菜单 →「逐笔收付」（收款/付款行上也能直接点「认领」）</td></tr>' +
        '<tr><td>A 欠我 10 万、我也欠 A 8 万，说好抵掉</td><td>工具菜单 →「应收应付互抵」（不产生资金流水）</td></tr>' +
        '<tr><td>客户少付几十上百块，抹零了</td><td>「逐笔收付」里勾「整户结清后自动冲平」</td></tr>' +
        '<tr><td>一次录十几笔收付款</td><td>工具菜单 →「收付款批量导入」，或「逐笔收付」从 Excel 直接粘</td></tr>' +
        '</tbody></table>' +
        '<div class="gd-warn"><b>指单据不是猜日期。</b>「指定单据」那一列留空，它就按同户最早的单自动冲；填了单据号，就只冲你指的那几张。指错了它会停下来告诉你，不会顺手把钱冲到别的单上。</div>' +
        '<p class="gd-p"><b>抹零不用手工调。</b>整户结清后剩下的小尾巴（比如 12556 收到 12000），勾了「自动冲平」就记成营业外收支 —— 少收记支出、少付记收入，方向是它自己判的。差额占单据比例太大（超过上限）时会拦下来问，不会悄悄抹掉。</p>' +
        '<div class="gd-tip">「有票账户」和「现金」是两条线：G 银行这类有票账户进对账与票账对照；N 银行 + 微信当现金零钱箱，只记收支。在「账套设置 → 账户档案」里分。</div>'
    },
    {
      t: '月底 20 分钟收尾',
      b: '<p class="gd-p">月底要做的事排成 8 步，在「月结向导」里一步一步走，每步都写着还差什么：</p>' +
        '<div class="gd-tip"><b>本月收尾看一条进度（v221）：</b>基本模式下，概览顶部有「本月收尾」进度条 —— 已完成 / 总步数、下一步做什么、点「去处理」直接跳到月结向导；用不上的步骤会标「本模式跳过 N 步」，不占进度。</div>' +
        '<ol class="gd-steps">' +
        '<li><b>补齐本月单据</b>：收入 / 应付 / 报销 / 资金，看有没有漏录</li>' +
        '<li><b>银行对账清零</b>：本月还有几笔未达账项</li>' +
        '<li><b>发票核对</b>：开出去的票与收入对不对得上</li>' +
        '<li><b>成本分摊</b>：归集了多少、还剩多少没摊</li>' +
        '<li><b>工资录入</b>：本月工资表录了没有</li>' +
        '<li><b>三大报表平衡</b>：资产 = 负债 + 权益</li>' +
        '<li><b>勾稽全项通过</b>：30 项逐条过</li>' +
        '<li><b>关闭本月账目</b>：关账（补单会被拦，随时能重开）</li></ol>' +
        '<div class="gd-tip"><b>月底还有一笔「看不见的账」——调整凭证（v225）：</b>折旧、摊销、计提工资/税金、往来重分类、改错红冲，不属于上面 8 步里的任何一步，但月底要有。侧栏「填报与核对 → <b>调整凭证</b>」或首页工具栏「调整凭证」就能到；7 个常用模板点一下带出科目和摘要，只填金额。收付款走资金流水、费用走费用单、工资走工资、开票收票走税单，只有「没有业务单据、要自己写分录」的才用它（货币资金 1001 不能动）。</div>' +
        '<p class="gd-p">关完账老板问「这个月怎么样」，不用自己拼数字：侧栏「填报与核对 → <b>发给老板的一段话</b>」，' +
        '点一下复制，粘到微信就能发（收入、利润、现金、谁欠着、这周要付多少、要他拍板的事，十几行）。</p>' +
        '<div class="gd-tip">绿色＝已就绪，橙色＝要你自己判断（比如成本还剩 2 万没摊，可能是有意的），红色＝确实缺东西。' +
        '打勾只记在本机提醒自己，下面「已就绪」是系统按本月数据实时判的，不能靠手点骗过去。</div>' +
        '<div class="gd-tip">对话框底部还有两个按钮：<b>自动补全</b>（补提折旧、分配回款、把余额清零的单据改成已完成）和 <b>关账前体检</b>（无票业务、预算超支、单清了钱却没动这类「不拦你但得让你知道」的事；「单清了钱没动」那一行旁边有「一键补流水」，点开先预演，确认了才落账）。</div>' +
        '<div class="gd-tip"><b>「损益联动」那笔差额，先核再补：</b>如果是收回前期应收 / 付清前期应付（钱到了、老单清了），本月并没有新收入，不用补损益；' +
        '确属本月收入的，才去「月末处理 → 损益联动」点「一键补挂」。对账单导入时已生成流水的单据，系统会认出来，不会重复造钱。' +
        '<b>反过来也一样（v201）：</b>手工建了应收/应付、却忘了记收入/费用，差额会往「多」的方向走 —— 差额向导会列出这类单，' +
        '点「补损益单」补一张同额收入/费用单（只补损益、不造钱）；对账单导入的单已经带了往来落点，不会再被列出来。</div>' +
        '<div class="gd-foot"><span class="gd-pos">现在就可以试试</span><button class="btn ghost" data-goto="wizard">打开月结向导</button></div>'
    },
    {
      t: '报表怎么看',
      b: '<p class="gd-p">「三大财务报表」一个弹窗看全，切月份就换数：</p>' +
        '<ul class="gd-list">' +
        '<li><b>利润表</b>：收入 − 成本 = 毛利，再减费用、工资、税金 = 营业利润，扣所得税就是净利润。上方可切 <b>本月 / 本季 / 本年累计 / 上年同期</b> —— 报税、看年报用「本年累计」，看趋势用「上年同期」。</li>' +
        '<li><b>资产负债表</b>：左边是资产（现金、应收、设备），右边是欠别人的和真正属于股东的。底下一行会自动校验「资产 = 负债 + 权益」，不平会变红。</li>' +
        '<li><b>现金流量表</b>：钱从哪来、到哪去，分经营、投资、筹资三段。三段净额加起来一定等于账上余额的变化。</li>' +
        '</ul>' +
        '<div class="gd-tip">年末想分清「今年赚的」和「以前年度剩的」，在「月结与期初余额 → 年末结转」点一下，把本年利润转进未分配利润，随时能撤销。' +
        /* v239：年结前先体检，把「为什么现在不该结」摆在按钮旁边 */
        '<b>点结转前它先给你体检（v239）</b>：这一年 12 月有没有数据、最后一个月账平不平。12 月还没录、或勾稽有不平的，会把原因列在那一行下面，按钮变成琥珀色「仍要结转」，要你确认才结 —— 免得年中就把半年的利润当全年封掉。' +
        '忘了点年结也不影响下一年报表 —— 以前年度利润照样算进「未分配利润」（v237），先结下一年再回头撤上一年也不会把利润算成差额。</div>' +
        '<div class="gd-tip"><b>报表可信度（v196）：</b>「经营摘要」最上面、以及「股东版一页纸」KPI 下面，都有五行体检 —— ' +
        '三表勾稽 30 项、所有者权益能否推导、净利润 → 现金变动、损益有没有挂到资金/往来、往来单有没有配损益（v201）。' +
        '最上面一句话直接给结论：<b>三张表能互相推导，这份报表可以直接给股东看</b>（绿）／<b>账没有硬错，但权益是倒挤的</b>（黄）／' +
        '<b>有 N 项勾稽不通过，先修账再给股东看</b>（红）。</div>' +
        '<div class="gd-tip"><b>差额从哪来：</b>本工具不是复式记账 —— 收入/费用单只进利润表，不会自动生成应收应付或资金流水，' +
        '所以所有者权益是「资产 − 负债」倒挤的。每笔收入填「实际到账金额」或开一张应收单、每笔费用填「实际付款金额」或开一张应付单，' +
        '差额就往下走；补到 0 就是能直接给股东看的状态（累计差额和「本月新增」会分开写，老板问的是这个月又多了多少）。' +
        '<b>不用等到月结才发现：</b>收入/费用单保存后，如果这笔还差着「没收到/没付出」、也没挂应收应付，会当场弹一条提醒 —— 差多少、本月权益因此少/多多少、去哪儿补，一句话说清；补上实际到账或开一张应收/应付单就不再提示。' +
        '<b>想知道差额是哪几笔、怎么补：</b>可信度条下面有「看差额是哪几笔」按钮，逐笔给建议 —— ' +
        '钱没到就按往来补齐（只建未收/未付部分），钱到了就按资金补齐（只打联动标记）；' +
        '已有流水的会先标出「不会重复造钱」，已关账的月份要先重开本月。' +
        '<b>另一种差额方向（v201）：</b>只有应收/应付、没有收入/费用（手工建的单），向导会列成「往来单未配损益」，' +
        '点「补损益单」补一张同额收入/费用单 —— 只补损益、不造钱；期初挂账、按往来补齐建出来的单不算。</div>' +
        '<div class="gd-tip"><b>现金桥表（v210 / v234）：</b>「净利润 → 现金」这张表现在 12 行 —— 折旧、应收、应付、预收、预付，再加「应交税费增加」「投资活动现金净额」「筹资活动现金净额」，以及 v234 补的「押金及待摊」「员工借支」「应付职工薪酬」；合计就该等于现金净变动，差额 0 才是自洽。报表可信度里那一行「净利润 → 现金变动」跟着转绿。注意<b>折旧那一行只加折旧、不含摊销</b> —— 待摊的现金进出整段走「押金及待摊」，两处都算会把同一笔待摊算两遍。</div>' +
        '<div class="gd-tip"><b>成本分摊那一步（v210）：</b>如果营业成本是走费用单（对账单导入时把费用归属标成「营业成本」），月结向导这一步也算过，不会再红「本月没有成本归集记录」。</div>' +
        '<div class="gd-tip"><b>折旧进哪一行（v211）：</b>看资产卡上的「费用归属」——选「营业成本」或标「制造费用」的，折旧进营业成本（毛利会变小，这才是对的）；选销售 / 管理 / 研发的，进对应那项费用。</div>' +
        '<div class="gd-tip"><b>复式凭证核对（v212）：</b>报表可信度条下面会多一句「复式凭证：N 张 · 借贷全平 · 资产=负债+权益 ✓ · 与现行报表差 M 项」，点「复式凭证核对」能看明细。它把单据翻译成复式凭证，查借贷平不平、资产等不等于负债+权益，再和现行报表逐项比 —— 差在哪一行、差多少都列出来。差异不等于错账：现行报表是单式推导，收入/费用没挂往来或资金时本来就会差；每笔都挂了的干净账套应该 0 差异。</div>' +
        '<div class="gd-tip"><b>凭证覆盖补齐（v213）：</b>借支、押金、待摊、预收预付、核销互抵、年结转这些以前不进凭证的，现在都过账了 —— 借支和押金挂「其他应收款」，待摊挂「长期待摊费用」按月摊，预收挂预收款项、预付挂预付账款；资产负债表对比 13 项、利润表 12 项，还多一张「现金流量表对比」（凭证按科目分段 vs 现行按标题关键词）。</div>' +
        '<div class="gd-tip"><b>报表什么时候从凭证取数（v214）：</b>某个月的复式凭证能完全复现现行报表（0 差异、0 待定、借贷全平）时，这个月的利润表 / 资产负债表 / 现金流量表自动改从凭证取数；对不上就继续用单式口径。经营摘要里「复式凭证」那一行末尾会写「本月取数：凭证口径 / 单式口径」。</div>' +
        '<div class="gd-tip"><b>年结也过凭证（v215）：</b>年末结转会在当年 12-31 补一张「年结转」凭证（损益类科目转出、净额进未分配利润），所以已结转年度也能走凭证口径。</div>' +
        '<div class="gd-tip"><b>看凭证、追来源（v216）：</b>核对弹窗里对不上的行右侧有「定位」，只列涉及该科目的凭证；每张凭证带「来源单据」，点一下跳回原单。报表摘要「复式凭证」那一行加「看凭证」，核对弹窗底部加「看本月凭证」。</div>' +
        '<div class="gd-tip"><b>待定笔记能确认了（v218）：</b>「需要人看一眼的分录」逐条列出，带「确认」按钮 —— 确认过的笔记不再拦住凭证口径切换，撤销确认会回来，单据改了会重新出现。</div>' +
        '<div class="gd-tip"><b>手工调整凭证（v218）：</b>计提、补提、科目调账这类没有业务单据的，在核对弹窗或凭证列表底部点「＋ 手工调整凭证」：日期、摘要、几行借贷（科目下拉）。借贷必须相等、至少两行、不能动货币资金（1001 请走资金流水），已关账月份不能录。</div>' +
        '<div class="gd-tip"><b>凭证号和导出（v219）：</b>凭证列表的号是「记-001」按月连续（每月从 1 起，删单自动补位不跳号）；底部有「导出 CSV」（一行一条分录，Excel 直接打开）和「打印」（A4 版记账凭证）。</div>' +
        '<div class="gd-tip"><b>一个人做全盘（v221 / v226）：</b>建账时问一句「这套账谁在用」，选「一个人做全盘（基本模式）」就只留 10 个日常模块、月结跳过用不上的步骤；侧栏最上面多一组「日常五个入口」（对账单导入 / 费用单 / 工资 / 税单 / 资金流水），概览顶部有「本月收尾」进度条，告诉你还差哪一步。要成本 / 预算，再选完整模式。</div>' +
        '<div class="gd-tip"><b>调整凭证能改能删、能做红字（v222）：</b>凭证列表里手工调整的凭证后面多了「编辑 / 删除」；红字冲销把金额填成负数（借贷两边都填负数，仍要平），或点表单底部「整单取负」一键变红字；表单顶部有「常用模板」下拉（折旧 / 摊销 / 税金及附加 / 所得税 / 工资 / 往来重分类），选完自动带出科目和摘要。</div>' +
        '<div class="gd-tip"><b>调整凭证有专门入口了（v225）：</b>侧栏「填报与核对 → 调整凭证」、首页工具栏「调整凭证」、本月收尾卡片上的按钮，打开就是「调整凭证管理」：按月份看、7 个常用模板点一下自动带出科目和摘要（只填金额）、能改能删、红字冲销。平时的收付款走资金流水、费用走费用单、工资走工资、开票收票走税单，只有月底计提/摊销/重分类/改错才用它。</div>' +
        '<div class="gd-tip"><b>负债看全了（v220）：</b>资产负债表负债方多了「应付职工薪酬」「其他应付款」「短期借款」三行 —— 计提了没发的工资现在算负债（以前只进费用不进负债，负债看少了）；期初填的税 / 预收 / 预付 / 押金 / 借支 / 其他应付 / 借款也都进年初数了。</div>' +
        '<div class="gd-tip"><b>这个数是哪几笔（v199）：</b>三大财务报表里，能点开的行右边有个小箭头 › —— 点进去列出构成它的每一笔单据，' +
        '并且当场把「列出来的合计」跟「报表数」比一次：对得上就写「对得上」，对不上就红字写差多少（那是个要修的 bug，截图发我）。' +
        '收入、成本、销售/管理/研发/财务费用、工资、税金及附加、所得税、货币资金、应收、应付、经营活动现金净额、现金净增加额都能点；' +
        '货币资金那一行会从「上月结转」开始列，加起来就是期末余额。</div>' +
        '<div class="gd-tip"><b>股东版一页纸（v196）：</b>除了四个大数、利润摘要、账龄、欠供应商，还多了「<b>家底</b>」（资产/负债/权益/实收资本/留存收益/平衡差额）、' +
        '「<b>利润怎么变成现金</b>」（净利润 + 折旧 − 应收增加 + 应付增加 + 预收增加 − 预付增加 + 应交税费增加 + 投资 / 筹资活动净额，和现金实际净变动比差多少；v210 补上后三项，v234 再补押金待摊 / 借支 / 应付职工薪酬）' +
        '和一行「<b>本年累计</b>」—— 股东看累计比看单月准。可直接打印或存 PDF。</div>' +
        '<div class="gd-tip"><b>点开看明细（v199 / v200）：</b>三大报表每一行、以及这一页上的<b>营业收入 / 营业成本 / 期间费用 / 职工薪酬</b>，' +
        '右边带 <b>›</b> 的都能点 —— 点开列出这一行的每一笔单据，并自动核对「列出来的合计 = 报表数」。' +
        '老板问「这 125 万是哪几笔」，当场就能翻给他看。期间费用点开会写明每笔归到销售 / 管理 / 研发 / 财务哪一类。</div>' +
        '<div class="gd-foot"><span class="gd-pos">看你现在这套账</span><button class="btn ghost" data-goto="reports">打开三大报表</button></div>'
    },
    {
      t: '数字对不上怎么办',
      b: '<p class="gd-p">最怕的是「账不对但不知道哪不对」。「数据勾稽校验」一屏列 <b>30 项</b>，分三类逐条告诉你对不对：</p>' +
        '<ul class="gd-list">' +
        '<li><b>真核对 18 项</b>（不通过要处理）：应收/应付余额 ↔ 未结清单据合计、资金余额 ↔ 上月余额 + 本月净流量、' +
        '发票税额与进项核验、单条未收未付不超过单据金额、回款口径、收款单冲销 + 流水认领 ↔ 应收已冲销额、' +
        '税种能否归类、自动生成流水是否还有对应单据、资产处置自洽、抹零与税点不超过单据金额，' +
        '还有第 27 项<b>核销主表</b>（流水认领额与核销记录一致、单据没被重复核销）、第 28 项<b>收入单实收 ↔ 挂在单上的流水</b>（从 Excel 粘改实收、或流水被删，这一项会当场报出来）、第 29 项<b>应付单的流水认领 ↔ 单据冲销</b>（逐单比，撤销付款只退一边时当场报）、' +
        '第 21 项<b>间接法核对</b>（v278 起判红：经营现金净额 ↔ 净利润 + 折旧 − 应收增加 + 应付增加 + 应交税费增加；单式账套里费用没记收付这类未闭环单据会在这里如实报差）</li>' +
        '<li><b>提示项 3 项</b>（只提示，不拦）：权益可推导性（差额来自损益没和往来/资金联动，属管理口径）、' +
        '第 30 项<b>凭证科目余额 ↔ 各模块余额</b>（v252 新增：只报口径差，不判红 —— 单式台账允许单据不闭环，差在哪去「复式凭证核对」看）、' +
        '对账单台账 ↔ 账面往来余额（第 24 项，<b>v279 起条件拦截</b>：期初差异还没接受时只提示不拦，勾上「接受期初差异」重导一次之后还差才判红）</li>' +
        '<li><b>定义性恒等 9 项</b>：资产 = 负债 + 权益、毛利 = 收入 − 成本、现金三段净额 = 净增加这类表内算术，' +
        '永远成立，列出来只是让你确认口径</li></ul>' +
        '<div class="gd-tip">红的点进去看那行右侧的说明，通常一句话就指出该去哪个模块改；「处理：」那行给的是具体操作。' +
        '真核对全绿，说明这套账内部自洽。</div>' +
        '<div class="gd-tip"><b>「损益联动」那条怎么看：</b>写着「本月没再增加」＝差额是以前月份留下的，不用再补；' +
        '写着「本月新增 ¥X」才是硬伤，而且先核是不是收回前期应收 —— 那种不用补损益。' +
        '点「看差额是哪几笔」时，向导会把两个方向分开列：收入/费用没落点（按资金/往来补齐）、往来单没配损益（补一张同额损益单）。' +
        '另外，账套第一个月的「净利润 → 现金」桥表现在会把期初应收/应付算进去（v201 修），不再凭空差一笔。</div>' +
        '<div class="gd-foot"><span class="gd-pos">看看当前月份</span><button class="btn ghost" data-goto="reconcile">打开勾稽校验</button></div>'
    },
    {
      t: '钱不够、账收不回',
      b: '<ul class="gd-list">' +
        '<li><b>现金预测</b>（侧栏「资金流水」组）：按已知的应收应付推算未来几个月的现金余额，提前看到哪个月会紧张。</li>' +
        '<li><b>应收催收</b>（「收入与对账」组）：按账龄分档（30 天内 / 31–60 / 61–90 / 90 天以上），谁欠得久一眼看出来；一屏可做批量回款。</li>' +
        '<li><b>逐笔收付</b>（工具菜单）：一次录十几笔，或一笔钱分着冲几张单、A 付的是 B 的货款。</li>' +
        '<li><b>应收应付互抵</b>（工具菜单）：A 欠我 10 万、我也欠 A 8 万，说好抵掉 —— 不产生资金流水，只把两头的余额对上。</li>' +
        '<li><b>预算管理</b>（「成本与计划」组）：执行率超 100% 的科目标红并预警。</li>' +
        '<li><b>数据体检</b>（工具菜单 →「数据备份与恢复」页里）：扫全库找日期格式、金额符号、重复录入这类结构性问题。</li>' +
        '</ul>' +
        '<div class="gd-tip">这些都不用你算，页面一打开就是算好的。</div>'
    },
    {
      t: '数据安全：别把账弄丢',
      b: '<ul class="gd-list">' +
        '<li><b>自动保存</b>：每次改完 0.3 秒自动存进浏览器，右上角显示「数据已保存」。</li>' +
        '<li><b>手动保存</b>：Ctrl / ⌘ + S。</li>' +
        '<li><b>完整备份</b>（工具菜单 →「数据备份与恢复」）：导出 JSON；要连附件一起带走就用 zip 备份包。建议每月底存一份到网盘。<b>v288 起导出前可填「可选口令」（≥8 位）</b>：填了就按云备份同一套算法加密（PBKDF2 → AES-GCM-256），文件带「_加密」，恢复时输入口令才能解开；留空＝和以前一样导明文，老备份照样能恢复。<b>口令丢了文件就打不开了</b>，请单独记牢。</li>' +
        '<li><b>云备份</b>（v208）：同一页「云备份 · Cloudflare 免费空间」卡片 —— 设一个同步码（≥8 位，各台设备填同一个），备份在本机先加密再上传；服务端只存密文，同步码丢了救不回。</li>' +
        '<li><b>网盘自动备份</b>（v209）：同一页最上面「网盘自动备份 · 三步搞定」卡片 —— 网盘客户端设好同步文件夹，这里选中它、写一份、去网盘确认能看到，三步变绿即可，不用填网盘账号密码。</li>' +
        '<li><b>自动快照</b>：恢复备份、清某一年、重置这类「一按就变」的操作，点下去前会自动存一份，每个账套留最近 5 份，存在浏览器文件库里、不占 5 MB 配额。</li>' +
        '<li><b>空间不够（v241）</b>：本机 5 MB 存满了，系统会<b>自动把整本账改存到大容量库（IndexedDB）</b>，数据不丢、能继续记；顶部会挂一条横幅说明这件事。它同样只在这台电脑这个浏览器里，换电脑 / 清浏览器数据会一起没 —— 仍建议定期导出备份。<b>没满时</b>也会顺手在那边存一份影子副本，缓存被清时可救回。</li>' +
        '<li><b>多人共用一本账（v242 · v244 增强）</b>：同一页最下面「多人共用一本账 · 多用户账本」卡片 —— 注册账号、建一本账、把同事邮箱加进来、两边点「立即同步」，就能两台电脑记同一本账。勾「保存后自动同步」就不用再手动点。它和上面的云备份不同：云备份是「整份加密存档」，这里是「按单据增量提交」，两个人改不同的单互不覆盖，改到同一张会提示「被别人改过」。' +
        /* v244：三处「会丢账」的坑补上 + 安全收口 —— 用户能感知的都说清 */
        '<b>v244 又补了三处会出事的地方</b>：①两个人几乎同时保存也不会再「撞号」导致同事改的东西刷不出来；②一次改动超过 5000 条会分页续着拉，不会再漏掉后面那截；③出纳现在只能看到资金流水，看不到利润、工资（以前接口能拉全账）。' +
        '<b>角色和账号也能管了</b>：成员旁边可直接改「会计 / 出纳 / 只读」，还能「设为所有者」一键转让（转让后你自己变会计、不能再管人，防手滑把人全踢了）；忘了在哪登录过，点「登出所有设备」一次全下线。' +
        '权限都在服务端卡死；「最近改动」那张审计表只能加不能删，谁改了什么查得到。' +
        /* v245 */
        '<b>v245 补的四件事</b>：①<b>注册和找回密码要邮箱验证码</b>（服务器开了就必须填，防别人拿你邮箱注册；忘记密码不用找管理员，点「忘记密码」收个码自己重设，重设后所有设备自动下线）；②<b>每天早上服务器自动给每本账存一份快照</b>（放在服务端，不靠谁开着浏览器），每本账留最近 40 份，超了自动清；③改了成员权限不会再被浏览器拦下来（上一版「改角色」点了没反应就是浏览器跨域挡住了）；④陌生网站不能直接调你的账本接口了。' +
        /* v250/v251：权限从「角色名」升级成「能力位」，用户能感知的两处 */
        '<b>v250/v251：权限管得更细了</b>：①多了一档<b>超级管理员</b>——能加人、改别人角色、改角色模板，但<b>不能转让所有权</b>（那只有账主本人能做，防把账送人）；②<b>角色权限可以自己定</b>：在「角色权限」里勾「可写 / 可读 / 可看审计 / 可管成员」，再选这个角色<b>能动哪些模块</b>（比如让出纳只碰资金流水、让只读的人只看收入），点「应用」就行，不用改代码；没勾的模块就是看不到也改不了。' +
        '这些能力每次请求都从服务端现算一次，改完立刻生效；手机/电脑上看到的按钮、菜单也跟着自己的实际能力走（以前只按角色名猜，会不准）。出纳拉账时只返回资金流水那几条，接口拼错会崩的问题也修了。</li>' +
        '<li><b>账套权限管理（v293，v294 增强）</b>：侧栏「账套权限管理」把原来藏在备份弹窗里的权限收成一个总台 —— 一眼看清当前角色、能改哪些模块、能不能管成员和看审计；<b>v294 起加人、改角色、转让所有权、改角色模板都能在这一页直接做</b>（成员行内下拉改角色、一键「设为所有者」、「移除」；角色模板就地勾可读 / 可写 / 看审计 / 管成员并选模块范围，点「应用」或「重置为默认」），服务端按人实时校验。<b>基础资料设置（v293，v294 增强）</b>：侧栏「基础资料设置」把科目表、辅助核算、维度档案、客户与供应商、部门档案、批量导入、健康检查、闲置分析、关账封存、固定分录收成一张卡片墙，档案总览 8 个计数，税率档位能改也能「恢复默认」。</li>' +
        '<li><b>换电脑 / 换浏览器</b>：在新机器上打开同一个文件或同一个网址，用「从备份恢复」导入那个 JSON；或者用上面那张多人账本卡片登录后同步。</li>' +
        '<li><b>两个标签页</b>：同时开着也没事，一边改了另一边会自动同步并提示。' +
        /* v239：说清「冲突时不再悄悄覆盖」—— 单机版不会自动合并两份账，但会停下来让你选 */
        '<b>两边同时改（v239）</b>：本页也有没保存的改动时，它不会闷头把对方冲掉，而是在顶部挂一条提示，让你选「用对方那份（放弃本页改动）」还是继续用自己的。单机版存的是同一份账本，两个标签不会自动合并成两份 —— 想真正多人同时编辑，用下面「多人共用一本账（v242）」。<b>v288 又修了一处</b>：以前对方正在写盘的那一瞬间，本页会误以为「自己也有没保存的改动」，于是不自动同步、弹一句「对方也改了」。现在改成只认本页自己真正的未保存改动，对方正常保存就安安静静同步过来、只提示一句。</li>' +
        /* v241：大容量库让「容量」不再卡，但「多台电脑仍是两本账」这一点没变 —— 两句都要说 */
        '<li><b>存储不够也不用怕（v241）</b>：一个浏览器给网站约 5 MB，记久了会满。满了以后系统自动改存到<b>大容量库（IndexedDB）</b>，几百 MB 都放得下，账能一直记、不会存不进去。但请注意：<b>它解决的是「容量」，不是「多人」</b> —— 换一台电脑、或清掉浏览器数据，这本账还是不会自己飞过去。想换机器接着记，仍要导一份备份（第 9 章）。</li>' +
        '</ul>' +
        '<div class="gd-warn">在线版（https://cw.1211.cc.cd/）、本地文件、免安装 exe、容器镜像，是<b>四套互相独立的数据</b> —— 浏览器按来源隔离存储。' +
        '要搬家就用 JSON 备份倒一次。</div>' +
        '<div class="gd-foot"><span class="gd-pos">现在就备份一份</span><button class="btn ghost" data-goto="backup">打开备份</button></div>'
    },
    {
      /* v223：把「一个人做全盘」的固定用法压成一章 —— 前面各章讲功能，这一章讲顺序与节奏 */
      t: '一人财务的固定节奏',
      b: '<p class="gd-p">一个人做全盘，不靠记性好，靠固定节奏。按这张表走，功能再多也不会乱：</p>' +
        '<table class="gd-table"><thead><tr><th>频率</th><th>做什么</th><th>时间</th></tr></thead><tbody>' +
        '<tr><td>每天</td><td>打开首页看「今天该做什么」三格：逾期应收 / 7 天内要付的 / 本月结没结</td><td>2 分钟</td></tr>' +
        '<tr><td>每周</td><td>应收催收 →「该催名单」；应付 →「该付名单」「付款日历」</td><td>10 分钟</td></tr>' +
        '<tr><td>每月</td><td>概览「本月收尾」进度条 → 月结向导 8 步 →（有折旧/摊销/计提时）调整凭证 → 关账 → 导一份 JSON 备份</td><td>20 分钟</td></tr>' +
        '<tr><td>每年</td><td>年末结转 + 按年归档（JSON 能装回账套，Excel 账册只是给人看的）</td><td>半小时</td></tr>' +
        '</tbody></table>' +
        '<div class="gd-warn"><b>三条底线，别破：</b>固定一个入口、一个浏览器（在线版 / 本地版是两套数据）；立刻开「本地同步」到网盘目录（清缓存就丢）；每月关账后导一份 JSON 底稿。</div>' +
        '<div class="gd-tip"><b>快捷键：</b>Alt+N 当前模块新增一条、Alt+Q 记一笔、Alt+Enter 保存并继续、Ctrl+K 命令面板、Ctrl+M 选月份、Ctrl+Z 撤销、Ctrl+S 保存、/ 跳到搜索框。金额直接写算式，如 1200*1.13。</div>' +
        '<div class="gd-tip"><b>账对不对，看三层：</b>勾稽 30 项（18 真核对 / 3 提示 / 9 恒等）→ 复式凭证核对（差异 ≠ 错账）→ 余额调节表（差额多为未达账项）。</div>' +
        '<div class="gd-foot"><span class="gd-pos">现在就按这个节奏走一遍</span><button class="btn ghost" data-goto="wizard">打开月结向导</button><a class="btn ghost" href="./docs/上手指南_从新建账套到全年账.md" target="_blank" rel="noopener">看图文上手指南（18 张截图）</a></div>'
    },
    {
      /* v286：按岗位用 —— 三本手册 + 月度复盘 + 客户信用额度 + 业务线利润 */
      t: '按岗位用：三本手册 + 月度复盘',
      b: '<p class="gd-p">前面十讲讲的是「一个人把这套账用起来」。这一讲讲「这台电脑不只你一个人用」：出纳、销售、老板看的不是同一批数字，所以按岗位各有一本手册，只看自己那一页就行。</p>' +
        '<table class="gd-table"><thead><tr><th>你是</th><th>手册</th><th>你每天/每周只看这几个</th></tr></thead><tbody>' +
        '<tr><td>记账会计 / 出纳</td><td><a href="./docs/岗位手册_财务专用.md" target="_blank" rel="noopener">岗位手册 · 财务专用</a></td><td>月度复盘 → 月结 → 备份</td></tr>' +
        '<tr><td>销售 / 应收专员</td><td><a href="./docs/岗位手册_应收.md" target="_blank" rel="noopener">岗位手册 · 应收</a></td><td>客户信用额度 → 该催名单 → 承诺回款 → 账龄</td></tr>' +
        '<tr><td>老板 / 分析岗</td><td><a href="./docs/岗位手册_财务分析.md" target="_blank" rel="noopener">岗位手册 · 财务分析</a></td><td>股东版经营总结 → 三大报表 → 业务线利润 → 预算</td></tr>' +
        '</tbody></table>' +
        '<div class="gd-tip"><b>三本手册共用一个入口：</b>侧栏「岗位手册」。点开是三张卡片，选你是哪个岗位就进哪一篇（在线版直接打开，不装东西）。</div>' +
        '<p class="gd-p"><b>月度复盘</b>（首页右上「月度复盘」/ 侧栏「月度复盘」）：一个月过完，先看这一页再翻报表。它把「这个月赚没赚到钱、账对不对、哪里不对、下一步点哪」压成一组数字 + 一张异常清单 —— 每条都带「去处理」按钮，点了直接跳到该动的地方（勾稽 / 月结体检 / 待认领 / 信用超限 / 账龄）。没有异常时它会明说「这个月没有要处理的问题」。</p>' +
        '<p class="gd-p"><b>客户信用额度</b>：在「往来单位 → 点客户名 → 信用额度（元）」里给每个客户一个上限。之后这个客户欠你的钱（应收未结）超过额度，首页「今天」条会多一格「客户超信用额度」。不填就是不设上限，不打扰。</p>' +
        '<p class="gd-p"><b>业务线利润</b>（报表中心 → 业务线利润）：把当月所有收入单据按「业务维度」分线，看哪条线赚钱、哪条线摊了费用还亏。收入按利润表口径（凭证 6001/6051）分线，<b>成本和费用按各线收入占比分摊</b> —— 所以它是看结构的，不是按项目算成本。</p>' +
        '<div class="gd-warn"><b>别把分摊当真相：</b>业务线利润的毛利率 = 毛利 / 这条线收入，营业利润 = 毛利 − 分摊的费用。某条线收入很小但利润率奇高，多半是分摊造成的错觉；要看准，得在费用单据上自己填「业务维度」并另做归集。</div>' +
        '<div class="gd-foot"><span class="gd-pos">先看自己那一页</span><button class="btn ghost" data-act="roleGuides">打开岗位手册</button><button class="btn ghost" data-act="monthReview">看本月复盘</button></div>'
    },
    {
      /* v293 / v294：把两个总控入口讲清 —— 权限谁管谁、基础资料在哪儿改 */
      t: '账套权限与基础资料总控',
      b: '<p class="gd-p">人多了要分权限，账做久了要理资料。以前这两件事一个埋在「数据备份与恢复」弹窗里、一个散在各页，这一讲给你两个总入口。</p>' +
        '<table class="gd-table"><thead><tr><th>入口</th><th>一眼看清什么</th><th>点进去能做什么</th></tr></thead><tbody>' +
        '<tr><td><b>账套权限管理</b>（权）</td><td>本机 / 云端状态、当前角色与实际能力、成员名单、五档角色模板、最近权限改动（动作已翻成中文）</td><td><b>就地</b>加成员（填邮箱选角色）、成员行内改角色 / 设为所有者 / 移除；角色模板就地勾「可读 · 可写 · 看审计 · 管成员」并选可写 / 可读模块，点「应用」或「重置为默认」</td></tr>' +
        '<tr><td><b>基础资料设置</b>（设）</td><td>8 个档案计数：科目 / 账户 / 往来单位 / 部门 / 维度分组 / 税率档位 / 已关账月份 / 固定模板，以及档案健康异常数</td><td>改常用税率档位（保存后回填实际档位，可「恢复默认」）；直达科目表、辅助核算、维度档案、客户与供应商、<b>部门档案</b>、批量导入、健康检查、闲置分析、关账封存、固定分录模板</td></tr>' +
        '</tbody></table>' +
        '<div class="gd-tip"><b>权限的四条底线：</b>①所有者唯一能转让所有权，超级管理员不能转让；②「所有者」这一档权限不能改，只能转让；③角色模板改的是「担任这个角色的所有人」，服务端每次请求现算，改完立刻生效；④本机账套不区分角色，数据只在这台电脑，多人共用要先登录云端账本。<br>' +
        '<b>按钮灰着/不出现，就是你没这个权限</b>：只有所有者 / 超级管理员能看到加成员、改角色、应用模板这些控件，其余角色只看到只读的成员名单和权限说明。模块一个都不选 = 全部模块；关掉「可写」= 只能看。</div>' +
        '<div class="gd-warn"><b>基础资料别乱改：</b>维度值「改名 / 合并」会同步改所有引用它的单据并写审计；停用科目不会清零余额；批量导入前先导出一份 JSON 备份。体检报异常时按提示一行一行修，不要直接删原始单据。<br>' +
        '<b>税率档位只改「下拉能选哪几档」</b>，内置计算税率（13% / 9% / 6% / 3% / 1%）不受影响；改错了点「恢复默认」就回到 13%，9%，6%，5%，3%，1%，0%，免税，不征。</div>' +
        '<div class="gd-foot"><span class="gd-pos">先核对一次权限和档案</span><button class="btn ghost" data-goto="accessMgr">打开账套权限管理</button><button class="btn ghost" data-goto="masterData">打开基础资料设置</button></div>'
    }
  ];

  function openGuide(idx) {
    var cur = Math.max(0, Math.min(GUIDE.length - 1, idx || 0));
    var body = '<div class="gd">' +
      '<div class="gd-nav">' + GUIDE.map(function (g, i) {
        return '<button class="gd-tab' + (i === cur ? ' on' : '') + '" data-gd="' + i + '">' +
          '<span class="gd-no">' + (i + 1) + '</span><span class="gd-tt">' + esc(g.t) + '</span></button>';
      }).join('') + '</div>' +
      '<div class="gd-main" id="gdMain"></div></div>';

    var mask = modal({
      eyebrow: '3 分钟上手',
      title: '新手教程',
      sub: '不用懂会计也能用；按顺序看一遍，或者直接跳到你关心的那一章',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" data-gd="prev">上一章</button>' +
        '<button class="btn ghost" data-gd="next">下一章</button>' +
        '<button class="btn primary" id="gdDone">知道了，开始记账</button>'
    });

    function paint(i) {
      cur = Math.max(0, Math.min(GUIDE.length - 1, i));
      $$('.gd-tab', mask).forEach(function (b, j) { b.classList.toggle('on', j === cur); });
      var g = GUIDE[cur];
      var html = '<div class="gd-h"><span class="gd-badge">' + (cur + 1) + '</span><h4>' + esc(g.t) + '</h4></div>' + g.b;
      if (g.b.indexOf('gd-foot') < 0) html += '<div class="gd-foot"><span class="gd-pos">第 ' + (cur + 1) + ' / ' + GUIDE.length + ' 章</span></div>';
      var main = $('#gdMain', mask);
      main.innerHTML = html;
      main.scrollTop = 0;
    }
    paint(cur);

    mask.addEventListener('click', function (e) {
      var t = e.target.closest('[data-gd]');
      if (t) {
        var v = t.getAttribute('data-gd');
        if (v === 'prev') paint(cur - 1);
        else if (v === 'next') paint(cur + 1);
        else paint(+v);
        return;
      }
      if (e.target.closest('#gdDone')) {
        FB.setSettings({ guideSeen: true });
        closeModal(mask);
        render();
        toast('教程看完了。下一步：初始化账套，把演示数据换成你自己的账', 'ok');
        return;
      }
      var g2 = e.target.closest('[data-goto]');
      if (g2) {
        FB.setSettings({ guideSeen: true });
        var k = g2.getAttribute('data-goto');
        closeModal(mask);
        if (k === 'initBook') openInit();
        else if (k === 'backup') openBackup();
        else if (k === 'reports') openReports();
        else if (k === 'wizard') openWizard();
        else if (k === 'reconcile') openReconcile();
        else if (k === 'accessMgr' && FB.openAccessMgr) FB.openAccessMgr();
        else if (k === 'masterData' && FB.openMasterData) FB.openMasterData();
        else go(k);
      }
    });
    return mask;
  }

  /* ---------------- 初始化账套 ---------------- */
  function openInit() {
    var info = FB.bookInfo(), op0 = FB.opening(), s = FB.settings();
    // 演示账套默认「本月」开始（别把 2025-01 当成用户的建账月）；自建账套沿用已设定的启用月
    var _now = new Date();
    var nowM = _now.getFullYear() + '-' + ('0' + (_now.getMonth() + 1)).slice(-2);
    var startDef = info.demo ? nowM : (/^\d{4}-\d{2}$/.test(info.start) ? info.start : nowM);
    // v66：演示账套的期初是编的（27 万现金 / 76 万应收 / 520 万设备），
    // 建新账套时绝不能拿来当默认值——否则用户不填就默默背上一套假期初。
    var op = info.demo ? { cash: 0, bank: 0, receivable: 0, payable: 0, assetOrig: 0, assetDep: 0 } : op0;

    function numRow(id, label, v, hint) {
      return '<div class="field"><label for="' + id + '">' + esc(label) + '</label>' +
        '<input class="inp num" id="' + id + '" type="number" step="0.01" value="' + (v == null ? 0 : v) + '">' +
        (hint ? '<span class="fhint">' + esc(hint) + '</span>' : '') + '</div>';
    }

    var body =
      '<div class="init-steps">' + ['账套信息', '期初余额', '起步方式 · 谁在用'].map(function (t, i) {
        return '<span class="is' + (i === 0 ? ' on' : '') + '" data-is="' + i + '"><i>' + (i + 1) + '</i>' + t + '</span>';
      }).join('') + '</div>' +

      '<div class="init-pane on" data-ip="0">' +
        '<p class="gd-p">给自己的账本起个名字，选从哪个月开始记。以后随时可以在「月结与期初余额」里改。</p>' +
        '<div class="init-grid">' +
          '<div class="field"><label for="ibName">账套名称</label><input class="inp" id="ibName" value="' + esc(info.name || '我的公司') + '" placeholder="例如：华东贸易有限公司"></div>' +
          '<div class="field"><label for="ibStart">启用年月</label><input class="inp" id="ibStart" type="month" value="' + esc(startDef) + '"><span class="fhint">从这个月开始记账，之前的空月份不再显示</span></div>' +
          '<div class="field"><label for="ibTitle">系统标题</label><input class="inp" id="ibTitle" value="' + esc(s.title || '财务工作台') + '"></div>' +
          '<div class="field"><label for="ibSub">标题下方说明</label><input class="inp" id="ibSub" value="' + esc(s.subtitle || '') + '"></div>' +
        '</div>' +
      '</div>' +

      '<div class="init-pane" data-ip="1">' +
        '<p class="gd-p">建账那天账上有什么？<b>不清楚就先都填 0</b>，以后在「月结与期初余额」随时能改，改完所有月份自动重算。</p>' +
        '<div class="init-grid">' +
          (info.demo ? '<div class="gd-warn">当前是演示账套，下面的期初已按 0 预填（演示数据不会带进你的新账套）。</div>' : '') +
          numRow('ibMoney', '货币资金（现金 + 银行卡）', op.cash, '建账那天账上实际有多少钱，两样加一起填') +
          numRow('ibRecv', '别人欠你的（应收）', op.receivable, '已经开了票 / 交了货，钱还没到') +
          numRow('ibPay', '你欠别人的（应付）', op.payable, '已经收到货 / 服务，钱还没付') +
          numRow('ibOrig', '设备等固定资产原值', op.assetOrig, '设备、车、装修的买入价合计') +
          numRow('ibDep', '累计已折旧', op.assetDep, '这些资产已经折旧掉多少，不清楚填 0') +
          // v100.7：演示账套的实收资本是编的（320 万），建新账套时不能带进来 ——
          // 否则向导里一打开就是「差额 -320 万」，新手以为自己填错了
          numRow('ibEquity', '股东实际投入（实收资本）', info.demo ? 0 : ((FB.db.reports && FB.db.reports.equity) || 0), '股东真金白银投进来的钱') +
          numRow('ibTax', '所得税率 (%)', Math.round(((FB.db.reports && FB.db.reports.taxRate) || 0.25) * 100), '小微企业常用 5 或 25') +
        '</div>' +
        '<div class="gd-tip" id="ibCheck"></div>' +
        '<div class="gd-tip">填「应收 / 应付」会自动生成两张期初挂账单据，资产负债表上看得见，以后收款也能自动冲掉。以后回「月结与期初余额」改这个数：只改「当初欠多少」，建账后已经收过的钱、核销过的部分照样扣着，不会被抹掉（v235）；改小到已收/已核销以下时，多出来的认领退回流水、核销记录保留（v236）。</div>' +
        '<div class="init-foot-note"><button class="btn ghost sm" id="ibOpTpl">期初用模板导入（货币资金 / 应收 / 应付 / 固定资产一次导完）</button></div>' +
      '</div>' +

      '<div class="init-pane" data-ip="2">' +
        '<p class="gd-p">现在这套账里有 <b>' + info.records + '</b> 条演示记录。要怎么处理？</p>' +
        '<label class="pick"><input type="radio" name="ibMode" value="blank" checked><span><b>清空演示数据，从零开始</b>' +
        '<i>推荐正式使用。业务记录清空，字段、部门、业务维度、常用模板保留。</i></span></label>' +
        '<label class="pick"><input type="radio" name="ibMode" value="keep"><span><b>先保留演示数据，熟悉一下</b>' +
        '<i>数据留着当样例。以后想清空，再点一次「初始化账套」就行。</i></span></label>' +
        /* v221：建账顺手把「谁在用」问清楚 —— 一人财务不该先落进 15 个模块的完整模式再自己找开关 */
        '<div class="init-who">' +
          '<p class="gd-p">这套账谁在用？<b>选完就是默认视角</b>，以后在侧栏底部的模式药丸里随时能换。</p>' +
          '<label class="pick"><input type="radio" name="ibWho" value="basic" checked><span><b>一个人做全盘（基本模式）</b>' +
          '<i>推荐。侧栏最上面是五个日常入口：对账单导入、费用单、工资、税单、资金流水；只留 10 个日常模块，月结会跳过用不上的步骤。</i></span></label>' +
          '<label class="pick"><input type="radio" name="ibWho" value="full"><span><b>多人分工 / 要做成本·预算（完整模式）</b>' +
          '<i>15 个模块全开：成本分摊、预算、资金预测、银行对账、发票查验。</i></span></label>' +
        '</div>' +
        '<div class="gd-warn">清空不可撤销。想稳妥，先点下面「先导出一份备份」再清。</div>' +
        '<div class="init-foot-note"><button class="btn ghost sm" data-goto="backup">先导出一份备份</button></div>' +
      '</div>';

    var mask = modal({
      eyebrow: '建账向导',
      title: '初始化账套',
      sub: '三步建好自己的账本，之后随时可以再改',
      size: 'wide',
      body: body,
      footer: '<button class="btn ghost" id="ibPrev" disabled>上一步</button>' +
        '<button class="btn primary" id="ibNext">下一步</button>'
    });

    var step = 0;
    function show(i) {
      step = Math.max(0, Math.min(2, i));
      $$('.init-pane', mask).forEach(function (p, j) { p.classList.toggle('on', j === step); });
      $$('.init-steps .is', mask).forEach(function (p, j) { p.classList.toggle('on', j === step); });
      mask.querySelector('#ibPrev').disabled = step === 0;
      mask.querySelector('#ibNext').textContent = step === 2 ? '完成，开始记账' : '下一步';
      mask.querySelector('.modal-body').scrollTop = 0;
    }
    show(0);

    // 期初平衡提示：资产 − 负债 − 实收资本 的差额会进「以前年度未分配利润」，先让人看见
    function ibCheck() {
      var g = function (id) { return +mask.querySelector('#' + id).value || 0; };
      var assets = g('ibMoney') + g('ibRecv') + (g('ibOrig') - g('ibDep'));
      var diff = assets - g('ibPay') - g('ibEquity');
      var box = mask.querySelector('#ibCheck');
      if (!box) return;
      box.innerHTML = '期初资产 <b>' + U.money(assets) + '</b> = 负债 ' + U.money(g('ibPay')) +
        ' + 实收资本 ' + U.money(g('ibEquity')) +
        (Math.abs(diff) < 0.005
          ? ' —— <b>平的，可以直接下一步</b>'
          : ' + 差额 ' + U.money(diff) + '（会自动记成「以前年度未分配利润」，不影响使用）');
    }
    $$('.init-pane[data-ip="1"] input', mask).forEach(function (inp) { inp.addEventListener('input', ibCheck); });
    var ibOpBtn = mask.querySelector('#ibOpTpl');
    if (ibOpBtn) ibOpBtn.addEventListener('click', function () {
      // 导完把四个数字回填到向导里，让「期初平衡」提示马上跟着变
      openOpeningImport({ after: function (r) {
        var op2 = FB.opening();
        var set = function (id, v) { var el = mask.querySelector('#' + id); if (el) el.value = v; };
        set('ibMoney', op2.cash || 0); set('ibRecv', op2.receivable || 0); set('ibPay', op2.payable || 0);
        set('ibOrig', op2.assetOrig || 0); set('ibDep', op2.assetDep || 0);
        ibCheck();
        toast('期初已导入，四个数字已回填，确认无误继续下一步');
      } });
    });
    ibCheck();

    mask.querySelector('#ibPrev').addEventListener('click', function () { show(step - 1); });

    mask.querySelector('#ibNext').addEventListener('click', function () {
      if (step === 0) {
        var nm = mask.querySelector('#ibName').value.trim();
        var st = mask.querySelector('#ibStart').value;
        if (!nm) { toast('给账套起个名字吧', 'warn'); return; }
        if (!/^\d{4}-\d{2}$/.test(st)) { toast('启用年月格式不对', 'warn'); return; }
        show(1); return;
      }
      if (step === 1) { show(2); return; }

      // 完成
      var mode = (mask.querySelector('input[name="ibMode"]:checked') || {}).value || 'blank';
      var who = (mask.querySelector('input[name="ibWho"]:checked') || {}).value || 'basic';
      if (mode === 'blank' && info.records > 0) {
        if (!window.confirm('将清空 ' + info.records + ' 条演示记录（不可撤销），确定继续？')) return;
      }
      var v = function (id) { return +mask.querySelector('#' + id).value || 0; };
      var patch = {
        name: mask.querySelector('#ibName').value.trim(),
        start: mask.querySelector('#ibStart').value,
        title: mask.querySelector('#ibTitle').value.trim(),
        subtitle: mask.querySelector('#ibSub').value.trim() || (mask.querySelector('#ibName').value.trim() + ' · 财务台账'),
        mode: mode,
        opening: {
          cash: v('ibMoney'), bank: v('ibMoney'), receivable: v('ibRecv'),
          payable: v('ibPay'), assetOrig: v('ibOrig'), assetDep: v('ibDep')
        },
        equity: v('ibEquity'),
        taxRate: v('ibTax') / 100
      };
      FB.initBook(patch);
      FB.setMode(who);
      FB.setSettings({ guideSeen: true });
      ST.month = FB.latestMonth();
      ST.page = 1; ST.sel = {};
      closeModal(mask);
      renderNav();
      render();
      toast('账套「' + patch.name + '」已建好（' + (who === 'basic' ? '基本模式 · 一个人做全盘' : '完整模式') +
        '），从 ' + patch.start + ' 开始记账', 'ok');
    });

    mask.addEventListener('click', function (e) {
      var g = e.target.closest('[data-goto]');
      if (!g) return;
      closeModal(mask);
      openBackup();
    });
    return mask;
  }
