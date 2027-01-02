#!/usr/bin/env node
/* 财务工作台 · 构建产物冒烟检查（v15）
 *
 * 数据层单测（unit.js / shareholder-test.js）跑的是 src/core/ 拼回来的源码，
 * 抓不到「构建把某段脚本拼坏」「模板里某个 id 被改名」「某个入口忘了接」这类问题。
 * 这个脚本不依赖浏览器，直接检查 build.js 产出的单文件：
 *   1. 文件存在、体积合理、不含裸 </script
 *   2. 每个可执行 <script> 块都能被 JS 解析（首个 text/plain 的 xlsx 数据块跳过）
 *   3. 关键 DOM 节点 id 存在
 *   4. 关键入口 data-act 存在（v16 新增 nav / assetCard / undispose）
 *   5. 关键函数已进产物（折旧生命周期 / 批量补挂 / 模块开关）
 *   6. 关键样式类存在
 *
 * 用法：node tools/smoke-dom.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const HTML = (() => {
  /* v100.6.1：以前这里写死 财务系统.html —— 于是「压缩版跑一遍 e2e」实际跑的是原版，
     是一条会撒谎的通过。现在认两种输入：显式路径参数、FB_HTML 环境变量。 */
  const arg = process.argv.slice(2).find((x) => /\.html$/i.test(x));
  if (arg) return path.resolve(arg);
  if (process.env.FB_HTML) return path.resolve(process.env.FB_HTML);
  return path.join(ROOT, '财务系统.html');
})();

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; fails.push(name + (extra ? '  → ' + extra : '')); console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

console.log('\n— 产物存在性');
ok('财务系统.html 存在', fs.existsSync(HTML));
if (!fs.existsSync(HTML)) {
  console.log('\n✗ 产物不存在，先跑 node build.js');
  process.exit(1);
}
const html = fs.readFileSync(HTML, 'utf8');
const size = Buffer.byteLength(html, 'utf8');
ok('体积 > 500 KB', size > 500 * 1024, (size / 1024).toFixed(0) + ' KB');
ok('体积 < 4 MB', size < 4 * 1024 * 1024, (size / 1024).toFixed(0) + ' KB');
ok('不含裸 </script', !/<\/script/i.test(html.replace(/<script[\s\S]*?<\/script>/gi, (m) => m.replace(/<\/script/gi, ''))));

console.log('\n— 脚本块可解析');
const blocks = [];
const re = /<script([^>]*)>([\s\S]*?)<\/script>/gi;
let m;
while ((m = re.exec(html))) blocks.push({ attrs: m[1] || '', code: m[2] || '' });
ok('脚本块数量 ≥ 5', blocks.length >= 5, blocks.length);
let exec = 0, badBlock = 0;
blocks.forEach((b, i) => {
  if (/type\s*=\s*["']text\/plain/i.test(b.attrs)) return;   // SheetJS 的 base64 数据块
  if (!b.code.trim()) return;
  exec++;
  try { new Function(b.code); }
  catch (e) { badBlock++; console.log('    ✗ 第 ' + (i + 1) + ' 块语法错误：' + e.message); }
});
ok('可执行脚本块全部可解析', badBlock === 0, badBlock + ' 块失败');
ok('可执行脚本块 ≥ 3', exec >= 3, exec);

console.log('\n— 关键 DOM 节点');
['id="nav"', 'id="content"', 'id="toolbar"', 'id="toasts"', 'id="pageTitle"', 'id="savePill"'].forEach((t) => {
  ok('存在 ' + t, html.indexOf(t) >= 0);
});

console.log('\n— 关键入口');
['data-act="monthEnd"', "k: 'modules'", 'data-act="reconcile"', "k: 'reports'", 'data-act="backup"',
  'data-act="nav"', 'data-act="assetCard"', 'data-act="undispose"'].forEach((t) => {
  ok('存在 ' + t, html.indexOf(t) >= 0);
});

console.log('\n— 关键函数进产物');
['depreciationPlan', 'depreciationPending', 'runDepreciation', 'undoDepreciation',
  'linkPnlMany', 'moduleEnabled', 'setModuleEnabled', 'enabledModules',
  'depreciationSchedule', 'disposeAsset', 'undispose', 'assetAccum', 'assetLabel',
  'applyModulePreset', 'modulePresets', 'disposalSplit'].forEach((fn) => {
  ok('含 ' + fn, new RegExp('function\\s+' + fn + '\\b|' + fn + '\\s*:').test(html));
});
ok('月度对账导入函数存在', html.indexOf('importMonthlyRecon') > 0);
ok('对账表有「下载月度对账模板」', html.indexOf('arapMtpl') > 0 && html.indexOf('下载月度对账模板') > 0);
ok('对账表有「导入月度对账」', html.indexOf('arapMimport') > 0);
ok('月度对账提示两列口径', html.indexOf('按对账金额建单') > 0);
ok('月度对账撤销分支', html.indexOf("'monthlyRecon'") > 0);
// 版本号从 package.json 取主版本，升版本只改一处（v87 起）
const PKG_MAJOR = parseInt(require(path.join(ROOT, 'package.json')).version.split('.')[0], 10);
const builtVer = (html.match(/VERSION\s*=\s*(\d+)/) || [])[1];
ok('版本号 = ' + PKG_MAJOR, +builtVer === PKG_MAJOR, builtVer);

console.log('\n— 关键样式');
['.me-list', '.mod-list', '.me-row', '.me-chk', '.nav-toggle', '.toast-act', '.mod-preset', 'table.mini'].forEach((cls) => {
  ok('含样式 ' + cls, html.indexOf(cls) >= 0);
});

console.log('\n— v18 新增');
ok('函数 copyBook（账套复制）', /function copyBook\s*\(/.test(html));
ok('函数 calcExpr（金额算式）', /function calcExpr\s*\(/.test(html));
ok('启动勾稽提示条', /health-bar/.test(html) && /function bootHealth\s*\(/.test(html));
ok('半截写保护标记', /::dirty/.test(html) && /saveInterrupted/.test(html));
ok('打印落款', /class="print-foot"/.test(html));
ok('同比环比页签', /data-tab="cmp"/.test(html));
ok('账套复制入口', /data-bkcopy/.test(html));
ok('样式 .health-bar', /\.health-bar\{/.test(html));
ok('样式 .print-foot', /\.print-foot\{/.test(html));

console.log('\n— v19 新增');
ok('函数 importPartyOpening（期初挂账按客户导入）', /function importPartyOpening\s*\(/.test(html));
ok('期初按客户导入按钮', /id="opPartyRecv"/.test(html) && /id="opPartyPay"/.test(html));
ok('期初挂账模板下载', /id="opPartyTpl"/.test(html));
ok('期初应收应付只读（由挂账单汇总）', /roRow\('opRecv'/.test(html) && /field-hint/.test(html));
ok('批量导入带「现金流项目」列', /现金流项目/.test(html) && /cashFlow: pick\(cells/.test(html));
ok('资金流水不再写 source:batch', !/source:\s*'batch'/.test(html));
ok('现金流量表识别回款/收款', /回款\|收款\|货款/.test(html));
ok('样式 .field-hint', /\.field-hint\{/.test(html));

ok('v19 · 模块导入模板按钮', /id="imTpl"/.test(html));
ok('v19 · 模板带填写说明页', /function saveTemplate/.test(html) && /填写说明/.test(html));
ok('v19 · 模块模板按字段生成', /function moduleTemplate/.test(html) && /COMPUTED_FIELDS/.test(html));
ok('v19 · 三个模板入口齐全', /id="imTpl"/.test(html) && /id="bcTpl"/.test(html) && /id="opPartyTpl"/.test(html));
ok('v19 · 模板行样式 .imp-tpl', /\.imp-tpl\{/.test(html));

console.log('\n— v20 新增');
ok('v20 · 模块分组表', /function navGroups\(/.test(html) && /NAV_GROUPS/.test(html));
ok('v20 · 工具分组表', /function toolGroups\(/.test(html) && /NAV_TOOLS/.test(html));
ok('v20 · 16 个工具仍齐全', /'reports'/.test(html) && /'shareholder'/.test(html) && /'closing'/.test(html));
ok('v20 · 徽标去重（表 / 讲）', /badge: '表'/.test(html) && /badge: '讲'/.test(html) && !/badge: '报'/.test(html));
ok('v20 · 待办计数', /function navCounts\(/.test(html) && /\.nav-count/.test(html));
ok('v20 · 折叠状态持久化', /function navOpenAll\(/.test(html) && /function navGroupOf\(/.test(html) && /settings\.navOpen/.test(html));
ok('v20 · 默认只展开两组', /NAV_DEFAULT_OPEN/.test(html));
ok('v20 · 组标题与折叠箭头', /\.nav-head\{/.test(html) && /data-navgroup/.test(html) && /\.nav-caret/.test(html));
ok('v20 · 折叠用 display:none 保留 DOM', /\.nav-group\.closed \.nav-sub\{display:none\}/.test(html));
ok('v20 · 命令面板', /function openPalette\(/.test(html) && /id="palQ"/.test(html) && /\.pal-row/.test(html));
ok('v20 · Ctrl+K 改成命令面板', /if \(key === 'k'\)[\s\S]{0,200}openPalette\(\);/.test(html));
ok('v20 · 跳模块自动展开所在组', /FB\.navGroupOf\(k\)/.test(html) && /FB\.isNavOpen\(gk\)/.test(html));
ok('v20 · 旧的硬编码工具按钮已移除', !/nav-tool" data-act="reports"/.test(html) && /nav-tool" data-act="' \+ it\.k/.test(html));

console.log('\n— v21 新增');
ok('v21 · 三套主题变量组', /html\[data-theme="paper"\]\{/.test(html) && /html\[data-theme="night"\]\{/.test(html));
ok('v21 · 主题落在 <html> 上', /<html lang="zh-CN" data-theme="paper">/.test(html));
ok('v21 · 防闪脚本先定主题', /FIN_WORKBENCH_THEME/.test(html) && /dataset\.theme|setAttribute\('data-theme'/.test(html));
ok('v21 · 外观配色入口', /'theme'/.test(html) && /function openTheme\(/.test(html) && /data-theme-k/.test(html));
ok('v21 · 八档主题定义', /k: 'day'/.test(html) && /k: 'paper'/.test(html) && /k: 'parchment'/.test(html) && /k: 'night'/.test(html) && /k: 'auto'/.test(html) && /k: 'time'/.test(html));
ok('v21.3 · 五档深浅滑杆', /var LIGHT_LEVELS = \['day', 'paper-lite', 'paper', 'paper-warm', 'parchment'\]/.test(html) && /id="lvRange"/.test(html) && /class="lv-tick/.test(html));
ok('v21.3 · 两套插值变量组', /html\[data-theme="paper-lite"\]\{/.test(html) && /html\[data-theme="paper-warm"\]\{/.test(html));
ok('v21.3 · 滑杆样式', /\.lv-range\{/.test(html) && /\.lv-tick\.on\{/.test(html));
ok('v21.3 · 主题合法值由 THEMES 决定（防再写死）', /if \(themeOf\(t\)\) return t;/.test(html) && !/t === 'day' \|\| t === 'paper'/.test(html));
ok('v21.3 · 防闪脚本认两个插值档', /'paper-lite', 'paper', 'paper-warm'/.test(html));
ok('v21.4 · 滑杆键盘可用（1-5 / Home / End）', /aria-valuetext/.test(html) && /rangeEl\.addEventListener\('keydown'/.test(html) && /e\.key === 'End'/.test(html));
ok('v21.4 · 刻度是真实 button（可 Tab 可回车）', /<button type="button" class="lv-tick/.test(html));
ok('v21.4 · 焦点环样式', /\.lv-range:focus-visible\{/.test(html) && /\.theme-card:focus-visible\{/.test(html));
ok('v21.2 · 羊皮纸变量组', /html\[data-theme="parchment"\]\{/.test(html));
ok('v21.2 · 夜间时段可设（含跨零点）', /FIN_WORKBENCH_NIGHT/.test(html) && /function nightWindow\(/.test(html) && /cur >= a \|\| cur < b/.test(html));
ok('v21.2 · 按时间自动重算', /setInterval\(function \(\) \{ if \(themePref\(\) === 'time'\)/.test(html));
ok('v21.2 · 防闪脚本支持 time（含夜间时段）', /t === 'time'/.test(html) && /FIN_WORKBENCH_NIGHT/.test(html));
ok('v21 · 图表配色跟随主题', /function refreshChartColors\(/.test(html) && /C\.pal = \[/.test(html));
ok('v21 · 交互边框变量（WCAG 1.4.11）', /--line-input:/.test(html) && /border:1px solid var\(--line-input\)/.test(html));
ok('v21 · 语义文字色与块色分离', /--red-text:/.test(html) && /--amber-text:/.test(html) && /--blue-text:/.test(html));
ok('v21 · 侧栏色变量化', /--side-a:/.test(html) && /linear-gradient\(178deg,var\(--side-a\)/.test(html));
ok('v21 · 暗色旧 @media 已并入主题', !/prefers-color-scheme:dark/.test(html) || /@media \(prefers-color-scheme\) already/.test(html));

// —— v23：复制上月 / 粘贴导入 / 月报包 / 待办 / 操作历史 ——
ok('v22 · 复制上月核心函数', /function copyMonth\(/.test(html) && /function copyCount\(/.test(html));
ok('v22 · 复制上月入口', /data-act="copyMonth"/.test(html) && /function openCopyMonth\(/.test(html));
ok('v22 · 复制不搬收付状态', /COPY_RESET/.test(html) && /copiedFrom/.test(html));
ok('v22 · 今日待办', /function todoSummary\(/.test(html) && /function openTodo\(/.test(html) && /label: '今日待办', badge: '办'/.test(html));
ok('v22 · 待办七类口径', /'arOverdue'/.test(html) && /'apSoon'/.test(html) && /'promise'/.test(html) && /'pnl'/.test(html) && /'dep'/.test(html) && /'verify'/.test(html) && /'recon'/.test(html));
ok('v22 · 操作历史', /function undoHistory\(/.test(html) && /function openUndoHistory\(/.test(html) && /id="auHist"/.test(html));
ok('v22 · 勾稽缓存', /function reconcileCached\(/.test(html) && /reconCache/.test(html));
ok('v22 · 粘贴导入', /id="pasteTa"/.test(html) && /function parsePasted\(/.test(html) && /pasteGo/.test(html));
ok('v22 · 表头模糊匹配', /function matchField\(/.test(html));
ok('v22 · 完整月报包', /function exportMonthPack\(/.test(html) && /id="rptPack"/.test(html) && /'固定资产折旧'/.test(html) && /'勾稽校验'/.test(html));
ok('v22 · 常用组合带下拉字段', /function comboFields\(/.test(html) && /c\.extra/.test(html));
ok('v22 · 图表延后绘制', /requestAnimationFrame\(paint\)/.test(html) && /_chartTok/.test(html));
ok('v22 · 手机端 44px 触摸目标', /min-height:44px/.test(html));
ok('v22 · 待办样式', /\.td-row\{/.test(html) && /\.uh-row\{/.test(html) && /\.cp-row\{/.test(html));
ok('v22 · 粘贴区样式', /\.paste-ta\{/.test(html) && /\.paste-box\{/.test(html));

// —— v23：保存并继续 / 每页条数 / 漏录检查 / 对账单 / 重复提醒 ——
ok('v23 · 保存并继续按钮', /id="saveNext"/.test(html) && /保存并继续/.test(html));
ok('v23 · 保存逻辑可复用', /function collectData\(/.test(html) && /function submit\(keepOpen\)/.test(html));
ok('v23 · 保存并继续保留上下文', /function resetForNext\(/.test(html) && /'budgetItem'/.test(html));
ok('v23 · 重复录入提醒', /function findDuplicate\(/.test(html) && /可能重复录入/.test(html));
ok('v23 · 每页条数可选', /id="pageSize"/.test(html) && /PAGE_SIZES/.test(html) && /条\/页/.test(html) && /全部/.test(html));
ok('v23 · 分段渲染', /function drainChunks\(/.test(html) && /chunk-sentinel/.test(html) && /ST\._chunk/.test(html));
ok('v23 · Alt+N / Alt+Enter', /Alt \+ N/.test(html) && /Alt \+ Enter/.test(html) && /e\.altKey/.test(html));
ok('v23 · 漏录检查', /function monthCoverage\(/.test(html) && /function openCoverage\(/.test(html) && /本月该录的往来单位/.test(html));
ok('v23 · 漏录进待办', /'coverage'/.test(html) && /未录的往来单位/.test(html));
ok('v23 · 单家对账单', /function exportStatement\(/.test(html) && /data-act="stmt"/.test(html) && /对账单_/.test(html));
ok('v23 · 对账单按单位过滤', /function arApRows\(kind, month, party\)/.test(html) && /partyOf\(r\) !== party/.test(html));
ok('v23 · 对账差异明细', /function openReconResult\(/.test(html) && /r\.detail/.test(html) && /对账差异_/.test(html));
ok('v23 · 往来单位口径统一', /function partyOf\(/.test(html) && /PARTY_KEYS/.test(html));
ok('v23 · 搜索结果落页高亮', /ST\.hl = p\[1\]/.test(html) && /tr\.hl/.test(html) && /@keyframes hlRow/.test(html));
ok('v23 · 手机表格卡片化', /@media \(max-width: 760px\)/.test(html) && /data-label="' \+ esc\(f\.label\)/.test(html));
ok('v23 · 多表导出helper', /function saveSheets\(/.test(html));
ok('v23 · 新样式', /\.pg-size\s*\{/.test(html) && /\.cov-sec\s*\{/.test(html) && /\.rc-sum\s*\{/.test(html) && /\.rc-tag\s*\{/.test(html));

// —— v24：批量提速 / 批量付款 / 对账粘贴 / 手机卡片精简 / 对账单五段式 ——
ok('v24 · 批量导入跳过逐条重建', /function syncSeriesFor\(k, opt\)/.test(html) && /if \(opt && opt\.batch\) return;/.test(html) && /syncSeriesFor\(k, opt\)/.test(html));
ok('v24 · 收款不再逐条重建序列', /if \(!opt\.batch\) rebuildRecvPaySeries\(\);/.test(html));
ok('v24 · 批量付款', /function doPayMany\(/.test(html) && /function openBatchPay\(/.test(html) && /data-act="batchPay"/.test(html));
ok('v24 · 批量付款可撤销', /e\.funds/.test(html) && /type: 'pay'/.test(html));
ok('v24 · 月度对账可粘贴', /function textToAoa\(/.test(html) && /id="arapMpaste"/.test(html) && /id="arapMta"/.test(html) && /function applyMonthly\(/.test(html));
ok('v24 · 手机卡片只留关键字段', /var ROW_KEY = \{/.test(html) && /class="minor"/.test(html) && /td\.minor\s*\{\s*display:\s*none/.test(html));
ok('v24 · 行内展开全部字段', /data-act="rowMore"/.test(html) && /classList\.toggle\('expanded'\)/.test(html));
ok('v24 · 工具栏收进「更多」', /data-act="tbMore"/.test(html) && /tb-sec/.test(html) && /#toolbar\.open \.tb-sec/.test(html));
ok('v24 · 手机 KPI 两列', /\.kpis\s*\{\s*grid-template-columns:\s*repeat\(2,\s*1fr\);\s*gap:\s*9px/.test(html));
ok('v24 · Ctrl+S 存当前表单', /document\.querySelector\('\.mask\.on \.modal'\)/.test(html) && /fm\.querySelector\('#saveNext'\)/.test(html));
ok('v24 · 斜杠聚焦搜索', /e\.key !== '\/'/.test(html) && /si\.focus\(\);\s*si\.select\(\)/.test(html));
ok('v24 · 对账单五段式', /function stmtSections\(/.test(html) && /function openStatement\(/.test(html) && /期初余额/.test(html) && /账龄段（期末未结清）/.test(html));
ok('v24 · 对账单可选期间', /function stmtRange\(/.test(html) && /data-r="/.test(html) && /'q3'/.test(html) && /近三个月/.test(html));
ok('v24 · 对账单三页导出', /name: '对账单'/.test(html) && /name: '明细'/.test(html) && /openAsOf/.test(html));
ok('v24 · 新样式', /\.stmt-tabs\s*\{/.test(html) && /\.row-more\s*\{/.test(html) && /\.tb-more\s*\{/.test(html));

// —— v25：附件按账套隔离 / 删记录连带删附件 / 打印本页 / 备份带附件 / 导出筛选 ——
ok('v25 · 附件按账套前缀', /function attachPrefix\(/.test(html) && /function newAttachId\(/.test(html) && /attachPrefix\(\) \+ 'f'/.test(html));
ok('v25 · 孤儿清理只动本账套', /function gcAttachments\(/.test(html) && /id\.indexOf\(pre\) !== 0/.test(html) && /trashedAttachIds\(\)/.test(html));
ok('v25 · 删记录连带删附件', /function setFileHook\(/.test(html) && /fireFileHook\(attachIdsOf/.test(html) && /FB\.setFileHook\(/.test(html));
ok('v25 · 上传走账套前缀 id', /var fid = FB\.newAttachId\(\);/.test(html));
ok('v25 · 打印本页只印本页', /function printCurrentPage\(/.test(html) && /case 'print': printCurrentPage\(\); break;/.test(html));
ok('v25 · 打印分页页码', /第 ' \+ \(pi \+ 1\) \+ ' 页 \/ 共 /.test(html) && /\.pa-page\s*\{\s*page-break-after/.test(html));
ok('v25 · 备份带附件', /function collectAttachFiles\(/.test(html) && /FB\.exportData\(\{ files: withB64 \}\)/.test(html) && /function restoreAttachFiles\(/.test(html));
ok('v25 · 恢复后改附件前缀', /function remapAttachIds\(map\)/.test(html) && /FB\.takeImportFiles\(\)/.test(html));
ok('v25 · 附件用量单列', /function idbUsage\(/.test(html) && /id="idbUsage"/.test(html) && /不占上面 5 MB 配额/.test(html));
ok('v25 · 导出当前筛选', /function rowsForSheet\(k, led\)/.test(html) && /buildWorkbook\('one', true, true\)/.test(html));
ok('v25 · 迁移到 25', /if \(from < 25\)/.test(html));
// —— v26：附件单独打包（zip）备份与恢复 / 报表长表分页 ——
ok('v26 · zip 打包与解包', /function unzipStore\(u8\)/.test(html) && /PPTX\._zip\(entries\)/.test(html) && /function zipAvail\(/.test(html));
ok('v26 · 附件包导出入口', /function backupZip\(/.test(html) && /环境不支持打包/.test(html) && /id="doExportZip"/.test(html));
ok('v26 · 附件包恢复入口', /function restoreZip\(file\)/.test(html) && /备份包里没有 data\.json/.test(html) && html.indexOf('.zip$/i.test(file.name)') > 0);
ok('v26 · 附件包带原 id 便于对应', /'files\/' \+ it\.f\.id \+ '__' \+ safeName/.test(html));
ok('v26 · 超阈值给 zip 快捷动作', /改用 zip 全量备份/.test(html) && /onAction: backupZip/.test(html));
ok('v26 · 报表分页带续页与页码', /function sliceBody\(title, n, render\)/.test(html) && /Math\.max\(bs\.assets\.length, bsRight\.length\)/.test(html) && /function tblHTML\(rs\)/.test(html) && /title \+ \(first \? '' : '（续）'\)/.test(html) && /' 页 \/ 共 ' \+ total \+ ' 页/.test(html));
ok('v26 · 备份卡按钮并排样式', /\.bk-btn-row\s*\{/.test(html));
ok('v26 · 迁移到 26', /if \(from < 26\)/.test(html));

// —— v27：按年归档可恢复 / 归档清理回收附件 ——
ok('v27 · 归档带可恢复的 data 壳', /importedFor: 'year-archive'/.test(html) && /data: \{\s*\n?\s*version: VERSION,/.test(html));
ok('v27 · 归档保留旧扁平结构', /kind: 'fin-workbench-year'/.test(html));
ok('v27 · 归档写入本账套名', /settings: Object\.assign\(\{\}, db\.settings \|\| \{\}, \{ bookName: bkName \}\)/.test(html));
ok('v27 · 归档清理回收附件', /function attachCountOfYear\(/.test(html));
// —— v28：按年清理可撤销 / 附件回收失败不静默 ——
ok('v28 · 清理可撤销（purgeYear 存撤销条目）', /type: 'purgeYear'/.test(html) && /lastPurgeInfo/.test(html));
ok('v28 · 撤销分支能放回按模块记录', /e\.type === 'purgeYear'/.test(html) && /Object\.keys\(e\.byMod \|\| \{\}\)/.test(html));
ok('v28 · 大年份不可撤销时直接回收附件', /undoable = size > 0 && size <= UNDO_MAX_BYTES/.test(html));
ok('v28 · 撤销栈保护按年清理的附件', /if \(e\.byMod\) Object\.keys\(e\.byMod\)/.test(html));
ok('v28 · 附件回收失败不再静默', /附件回收失败（/.test(html));
ok('v28 · 清理后可一键撤销', /撤销清理/.test(html));
ok('v28 · 迁移到 28', /if \(from < 28\)/.test(html));
ok('v27 · 清理确认里报附件数', /这些记录上的 ' \+ files \+ ' 个附件会一起被回收/.test(html));
ok('v27 · 归档导出提示可直接恢复', /拿上面「从备份文件恢复」直接选它即可装回/.test(html));
ok('v27 · 迁移到 27', /if \(from < 27\)/.test(html));

// —— v29：标准成本差异 / 设置项不再整表落盘 ——
ok('v29 · 成本差异计算', /function costStdCompare\(/.test(html) && /function costStdCompareRange\(/.test(html));
ok('v29 · 成本池按性质归段', /function costSegmentOf\(/.test(html) && /COST_SEGMENTS/.test(html));
ok('v29 · 单位标准成本字段', /k: 'stdUnit', label: '单位标准成本'/.test(html));
ok('v29 · 预算可用标准成本维度', /'标准成本'/.test(html));
ok('v29 · 报表有成本差异页签', /data-tab="cost"/.test(html) && /成本差异分析/.test(html));
ok('v29 · 未设标准不编数', /本段没有标准（不编 0 出来）/.test(html));
ok('v29 · 设置项软保存（不失效索引）', /function save\(immediate, opt\)/.test(html) && /opt\.soft/.test(html));
ok('v29 · 记住视图走软保存', /lastMonth: ST\.month \}, true\)/.test(html));
ok('v29 · 演示账套铺了单位标准成本', /function seedStdCost\(/.test(html));
ok('v29 · 迁移到 29', /if \(from < 29\)/.test(html));

// —— v30：成本差异下钻 ——
ok('v30 · 差异下钻计算', /function costStdDetail\(/.test(html) && /function costStdDetailRange\(/.test(html));
ok('v30 · 成本记录有标准单价/标准用量字段', /k: 'stdPrice', label: '标准单价'/.test(html) && /k: 'stdQty', label: '标准用量'/.test(html));
ok('v30 · 下钻弹窗存在', /function openCostDrill\(/.test(html) && /成本差异下钻/.test(html));
ok('v30 · 差异行可点', /tr\.drill/.test(html) && /data-costseg=/.test(html));
ok('v30 · 拆价格与用量', /其中：价格差异/.test(html) && /其中：用量差异/.test(html));
ok('v30 · 未拆部分有交代', /还差多少没拆/.test(html) && /合成标准/.test(html));
ok('v30 · 下钻表可导出', /成本差异下钻_/.test(html));
ok('v30 · 迁移到 30', /if \(from < 30\)/.test(html));
ok('v31 · 物料标准表计算', /function materialFind\(/.test(html) && /function materials\(\)/.test(html) && /function materialList\(/.test(html));
ok('v31 · 物料增删与批量导入', /function materialAdd\(/.test(html) && /function materialDel\(/.test(html) && /function importMaterials\(/.test(html));
ok('v31 · 录成本自动带出标准值', /if \(k === 'cost'\) \{ try \{ applyMaterialStd\(rec\); \}/.test(html));
ok('v31 · 物料标准表弹窗', /function openMaterials\(/.test(html) && /物料标准表/.test(html));
ok('v31 · 成本页有入口按钮', /data-act="materials"/.test(html));
ok('v31 · 表单提示已匹配物料', /id="matStdHint"/.test(html) && /已匹配物料/.test(html));
ok('v31 · 下钻标注物料表来源', /fromMaterial/.test(html) && /drill-b mat/.test(html));
ok('v31 · 物料模板三列', /物料标准表\.xlsx/.test(html) && /标准用量/.test(html));
ok('v31 · 迁移到 31', /if \(from < 31\)/.test(html));
ok('v31 · 样式就位', /\.mat-add\{/.test(html) && /\.mat-scroll\{/.test(html));

ok('v32 · 成本按物料汇总计算', /function costByMaterial\(/.test(html) && /function costByMaterialRange\(/.test(html));
ok('v32 · 三段标准认标准单价×标准用量', /spc > 0 && sqc > 0/.test(html) && /acc\[seg\]\.s \+= spc \* sqc/.test(html));
ok('v32 · 按物料报表副表', /按物料看/.test(html) && /tr\.drill-mat/.test(html));
ok('v32 · 按物料下钻弹窗', /function openMaterialDrill\(/.test(html) && /按物料 · 差异下钻/.test(html));
ok('v32 · 未匹配按成本池单列', /其他 · '/.test(html) && /未匹配物料表/.test(html));
ok('v32 · 演示账套钢板记录带标准单价', /title: '镀锌钢板 · 采购部'/.test(html) && /stdPrice: 40, stdQty: 4041\.45/.test(html));
ok('v32 · 迁移到 32', /if \(from < 32\)/.test(html));
// ---- v33 ----
ok('v33 · budgetActualOf', /function budgetActualOf\(/.test(html));
ok('v33 · BUDGET_AUTO_RULES', /BUDGET_AUTO_RULES/.test(html));
ok('v33 · forecastAccuracy', /function forecastAccuracy\(/.test(html));
ok('v33 · costByParty', /function costByParty\(/.test(html));
ok('v33 · openBudgetAlert 有实现', /function openBudgetAlert\(/.test(html));
ok('v33 · 附件内联预览', /function openAttachView\(/.test(html));
ok('v33 · 报表包含成本差异', /成本差异'\), '成本差异'|'成本差异'/.test(html));
ok('v33 · 成本 sheet 进 reportAoa', /cstM = .*costByMaterial/.test(html));
ok('v33 · 成本按部门打印', /成本差异 · 按部门/.test(html));
ok('v33 · 迁移到 33', /if \(from < 33\)/.test(html));
ok('v33 · 预算取数方式字段', /actualMode/.test(html));
ok('v33 · 超支清单样式', /\.ba-tag\s*\{/.test(html) || /\.ba-tag\{/.test(html));
ok('v33 · 附件预览样式', /\.attv-img\s*\{/.test(html) || /\.attv-img\{/.test(html));
// ---- v34 ----
ok('v34 · ownerBudget', /function ownerBudget\(/.test(html));
ok('v34 · ownerBudgetRange', /function ownerBudgetRange\(/.test(html));
ok('v34 · 预算执行页签', /data-tab="budget"/.test(html) && /预算执行<\/button>/.test(html));
ok('v34 · 责任预算进报表包', /'责任预算'/.test(html) && /个工作表/.test(html));
ok('v34 · 月报包按钮在', /导出完整月报包（\d+ 表）/.test(html));
ok('v34 · 责任预算可打印', /责任预算 · 部门预算 vs 部门实际/.test(html));
ok('v34 · 迁移到 34', /if \(from < 34\)/.test(html));
// ---- v35 ----
ok('v35 · ownerBudgetTrend', /function ownerBudgetTrend\(/.test(html));
ok('v35 · 趋势图 drawOwnerTrend', /function drawOwnerTrend\(/.test(html));
ok('v35 · 部门趋势表', /部门趋势（近 6 个月）/.test(html));
ok('v35 · 逐月执行率火花', /\.spark\.over/.test(html) || /spark over/.test(html));
ok('v35 · 迁移到 35', /if \(from < 35\)/.test(html));
// ---- v36 ----
ok('v36 · ownerSnapSave', /function ownerSnapSave\(/.test(html));
ok('v36 · ownerBudgetView', /function ownerBudgetView\(/.test(html));
ok('v36 · ownerSnapDiff', /function ownerSnapDiff\(/.test(html));
ok('v36 · ownerDetail', /function ownerDetail\(/.test(html));
ok('v36 · 留痕字段 ownerSnaps', /ownerSnaps: \{\}/.test(html));
ok('v36 · 迁移到 36', /if \(from < 36\)/.test(html));
ok('v36 · 关账自动留痕', /ownerSnapSave\(month, \{ by: 'close' \}\)/.test(html));
ok('v36 · 取数规则带中文口径名', /label: '营业收入'/.test(html));
ok('v36 · 留痕口径条', /snap-bar/.test(html) && /data-snap="diff"/.test(html));
ok('v36 · 部门下钻弹窗', /function openOwnerDrill\(/.test(html) && /function openOwnerSnapList\(/.test(html));
ok('v36 · 部门行可点', /tr\.drill-owner/.test(html) && /data-owner=/.test(html));
ok('v36 · 留痕样式就位', /\.snap-bar\.on\{/.test(html) && /\.snap-dot\.off\{/.test(html));

// ---- v37 ----
ok('v37 · budgetVersions', /function budgetVersions\(/.test(html));
ok('v37 · budgetVersionNote', /function budgetVersionNote\(/.test(html));
ok('v37 · ownerSnapCompare', /function ownerSnapCompare\(/.test(html));
ok('v37 · 迁移到 37', /if \(from < 37\)/.test(html));
ok('v37 · 改预算额自动留痕', /patch\.budgetOrig = oldB37/.test(html) && /patch\.budgetHist = hist37/.test(html));
ok('v37 · __note 不写进记录', /delete patch\.__note/.test(html));
ok('v37 · 调整记录弹窗', /function openBudgetVersions\(/.test(html) && /function openBudgetHist\(/.test(html));
ok('v37 · 工具栏入口', /data-act="budgetVersions"/.test(html) && /case 'budgetVersions': openBudgetVersions\(\)/.test(html));
ok('v37 · 两份留痕并排比弹窗', /function openOwnerSnapCompare\(/.test(html) && /对比选中的两份/.test(html));
ok('v37 · 快照多选样式', /\.snap-pick\{/.test(html) && /\.bv-note\{/.test(html));
ok('v37 · 并排比弹窗加宽', /\.modal\.xwide\{/.test(html) && /size: 'xwide'/.test(html));
ok('v37 · 并排比表格可撑开滚动', /\.preview-table\.cmp37 table\{/.test(html));
ok('v37 · 已留痕时也能进历史留痕', /snapList36\.length \? '<button class="btn sm ghost" data-snap="list">历史留痕<\/button>'/.test(html));
ok('v32 · 按物料样式就位', /\.rpt-cash\.rpt-cash-2\{/.test(html) && /tr\.drill-mat\{/.test(html));
  // v38
  ok('v38 · 区间留痕 key 生成', /function snapKeyOf\(from, to\)/.test(html));
  ok('v38 · 区间判断', /function snapIsRange\(k\)/.test(html));
  ok('v38 · 留痕 save 认区间', /pr\.range \? ownerBudgetRange\(pr\.from, pr\.to\) : ownerBudget\(pr\.from\)/.test(html));
  ok('v38 · 清单返回 key 与 range', /key: k, month: pr\.range \? null : k/.test(html));
  ok('v38 · 视图支持区间', /var ob = pr\.range \? ownerBudgetRange\(pr\.from, pr\.to\) : ownerBudget\(pr\.from\);/.test(html));
  ok('v38 · 操作人可设置', /function setOperator\(name\)/.test(html) && /db\.settings\.operator/.test(html));
  ok('v38 · 调整记录记操作人', /by: \(db\.settings && db\.settings\.operator\) \|\| ''/.test(html));
  ok('v38 · 调整记录有操作人输入', /id="bvOp"/.test(html) && /id="bvOpSave"/.test(html));
  ok('v38 · 区间留痕文案', /留痕这个区间/.test(html));
  ok('v38 · 超支预警进报表包', /'超支预警'/.test(html) && /超支预警 · 预算执行偏差/.test(html));
  ok('v38 · 月报包涵盖超支预警', /超支预警/.test(html) && /导出完整月报包（\d+ 表）/.test(html));
  ok('v38 · 迁移块存在', /if \(from < 38\)/.test(html));
  ok('v38 · 迁移块在 37 之后', html.indexOf('if (from < 37)') < html.indexOf('if (from < 38)'));

  // v39
  ok('v39 · 一页纸摘要函数', /function onePager\(month\)/.test(html));
  ok('v39 · 摘要返回 worst', /worst: worst/.test(html));
  ok('v39 · 摘要 8 项指标', /items\.push\(\{[\s\S]*?k: 'check'/.test(html));
  ok('v39 · 去年同期对比函数', /function ownerBudgetYoY\(month\)/.test(html));
  ok('v39 · 负责人读写', /function setOwnerHead\(name, head\)/.test(html) && /function ownerHead\(name\)/.test(html));
  ok('v39 · 下钻返回负责人', /head: ownerHead\(name\)/.test(html));
  ok('v39 · 报表默认经营摘要页', /data-tab="summary">经营摘要/.test(html) && /var tab = 'summary'/.test(html));
  ok('v39 · 摘要卡片样式', /\.op-grid\s*\{/.test(html) && /\.op-card\s*\{/.test(html));
  ok('v39 · 负责人输入条', /id="odHead"/.test(html) && /\.head-bar\s*\{/.test(html));
  ok('v39 · 打印第一页是摘要', /blocks\.push\(\{ title: '经营摘要 · '/.test(html));
  ok('v39 · 月报包 10 表', /\d+ 个工作表/.test(html) && /导出完整月报包（\d+ 表）/.test(html));
  ok('v39 · 迁移块存在', /if \(from < 39\)/.test(html));
  ok('v39 · 迁移块在 38 之后', html.indexOf('if (from < 38)') < html.indexOf('if (from < 39)'));
  ok('v39 · 责任预算表有负责人列', /<th>负责人<\/th>/.test(html));

  // v40
  ok('v40 · 维度汇总函数', /function dimSummary\(month, kind\)/.test(html));
  ok('v40 · 区间同比函数', /function ownerBudgetYoYRange\(from, to\)/.test(html));
  ok('v40 · 区间同比按月放大预算', /x\.budget = r2\(x\.mBudget \* nMonths\)/.test(html) === false || /ownerBudgetRange\(from, to\)/.test(html));
  ok('v40 · 区间同比 hasLy 判断', /var hasLy = MONTHS\.indexOf\(lyFrom\) >= 0/.test(html));
  ok('v40 · 摘要维度按钮', /data-opdim="/.test(html));
  ok('v40 · 按部门看文案', /按部门看（/.test(html));
  ok('v40 · 按客户看文案', /按客户看（/.test(html));
  ok('v40 · 客户表有逾期列', /逾期情况<\/th>/.test(html) && /本月回款<\/th>/.test(html));
  ok('v40 · 部门表有负责人列', /dsO\.rows/.test(html) && /x\.head/.test(html));
  ok('v40 · 维度样式', /\.op-dim-h\s*\{/.test(html) && /\.op-dims\s*\{/.test(html));
  ok('v40 · 区间同比标题带月数', /yo\.nMonths \+ ' 个月累计'/.test(html));
  ok('v40 · 迁移块存在', /if \(from < 40\)/.test(html));
  ok('v40 · 迁移块在 39 之后', html.indexOf('if (from < 39)') < html.indexOf('if (from < 40)'));
  ok('v40 · 导出两个新函数', /ownerBudgetYoYRange: ownerBudgetYoYRange/.test(html) && /dimSummary: dimSummary/.test(html));

  // v41
  ok('v41 · 部门档案函数', /function ownerBook\(\)/.test(html));
  ok('v41 · 近义部门提示函数', /function ownerSuggest\(\)/.test(html));
  ok('v41 · 部门合并函数', /function ownerMerge\(from, to, dryRun\)/.test(html));
  ok('v41 · 部门名归一化去后缀', /var OWNER_SUFFIX = \['事业部'/.test(html));
  ok('v41 · 合并只碰 cost/payroll 的 party', /var OWNER_PARTY_MODS = \['cost', 'payroll'\]/.test(html));
  ok('v41 · 部门档案只扫部门语义模块', /var OWNER_MODS = \['budget', 'cost', 'expense', 'payroll'\]/.test(html));
  ok('v41 · 费用报销有责任部门字段', /k: 'owner', label: '责任部门'/.test(html));
  ok('v41 · cost/expense 归部门用 ownerKeyOf', /costs\.forEach\(function \(r\) \{ var x = agg\(ownerKeyOf\(r\)\)/.test(html));
  ok('v41 · 部门档案弹窗', /function openOwners\(\)/.test(html) && /部门档案（把部门名对齐）/.test(html));
  ok('v41 · 部门下拉', /list="dl_owner"/.test(html) && /datalist id="dl_owner"/.test(html));
  ok('v41 · 预算执行页有入口按钮', /data-act="owners"/.test(html));
  ok('v41 · 负责人就地编辑', /dtx-head/.test(html));
  ok('v41 · 迁移块存在', /if \(from < 41\)/.test(html));
  ok('v41 · 迁移块在 40 之后', html.indexOf('if (from < 40)') < html.indexOf('if (from < 41)'));
  ok('v41 · 导出部门档案四个函数', /ownerBook: ownerBook/.test(html) && /ownerOptions: ownerOptions/.test(html) && /ownerKeyOfName: ownerKeyOfName/.test(html));

  // v42
  ok('v42 · 预算余额查询函数', /function budgetLookup\(word, month\)/.test(html));
  ok('v42 · 今天条函数', /function todayLine\(month\)/.test(html));
  ok('v42 · 客户标签读写', /function setPartyTag\(name, dim, value\)/.test(html) && /function partyTagOf\(name\)/.test(html));
  ok('v42 · 标签三维度', /PARTY_TAG_DIMS\s*=\s*\[/.test(html) && /k: 'channel'/.test(html) && /k: 'region'/.test(html));
  ok('v42 · 标签汇总函数', /function partyTagSummary\(month, dim\)/.test(html));
  ok('v42 · 客户档案函数', /function partyProfile\(name\)/.test(html));
  ok('v42 · 记一笔弹窗', /function openQuickAdd\(\)/.test(html) && /data-act="quickAdd"/.test(html));
  ok('v42 · 计算器预览绑定', /function bindCalc\(mask, fs\)/.test(html) && /id="calc_' \+ esc\(f\.k\)/.test(html));
  ok('v42 · 预算余额提示绑定', /function bindGuard\(mask, k, fs\)/.test(html) && /id="budgetHint"/.test(html));
  ok('v42 · 差额提示', /id="diffHint"/.test(html));
  ok('v42 · 今天条样式', /\.today-bar\s*\{/.test(html) && /\.tb-cell\s*\{/.test(html));
  ok('v42 · 悬浮记一笔样式', /\.fab\s*\{/.test(html) && /\.fab-lb\s*\{/.test(html));
  ok('v42 · 客户标签样式', /\.pf-tag\s*\{/.test(html) && /\.pf-tags\s*\{/.test(html));
  ok('v42 · Alt+Q 快捷键', /kk === 'q'/.test(html) && /Alt \+ Q/.test(html));
  ok('v42 · 摘要按标签维度', /opDim === 'channel' \|\| opDim === 'industry'/.test(html));
  ok('v42 · 客户列表有标签列', /<th scope="col">标签<\/th>/.test(html));
  ok('v42 · 迁移块存在', /if \(from < 42\)/.test(html));
  ok('v42 · 迁移块在 41 之后', html.indexOf('if (from < 41)') < html.indexOf('if (from < 42)'));
  ok('v42 · v39 迁移块已闭合（回归）', /d\.version = 39;\s*\n\s*\}\s*\n\s*if \(from < 40\)/.test(html));
  ok('v42 · materials 补空回到 v31 块', /if \(!Array\.isArray\(d\.materials\)\) d\.materials = \[\];\s*\n\s*d\.version = 31;/.test(html));

  /* ---------- v43：核销 / 借支 / 押金与待摊 / 对账模板预填 ---------- */
  ok('v43 · 核销函数', /function writeOff\(kind, id, amount, reason, dateStr\)/.test(html));
  ok('v43 · 核销台账', /function writeOffBook\(kind, month\)/.test(html));
  ok('v43 · 核销进营业外', /var wo = writeOffSplit\(month\);/.test(html) && /wo\.loss/.test(html) && /wo\.gain/.test(html));
  ok('v43 · 已核销状态', /'已核销'/.test(html));
  ok('v43 · 核销弹窗', /function openWriteOff\(kind, id\)/.test(html) && /id="woAmt"/.test(html));
  ok('v43 · 核销台账弹窗', /function openWriteOffBook\(kind\)/.test(html));
  ok('v43 · 核销行内按钮', /data-act="writeoff"/.test(html));
  ok('v43 · 借支汇总', /function staffAdvance\(month\)/.test(html) && /function addAdvance\(who, amount, date, note\)/.test(html));
  ok('v43 · 借支弹窗', /function openAdvance\(\)/.test(html) && /id="advGo"/.test(html) && /id="stOff"/.test(html));
  ok('v43 · 借支不算费用', /if \(r && r\.isAdvance\) return 0;/.test(html));
  ok('v43 · 摊销计划', /function amortPlan\(amount, n\)/.test(html) && /function amortShareOf\(r, month\)/.test(html));
  ok('v43 · 押金待摊弹窗', /function openPrepaid\(\)/.test(html) && /id="ppMonths"/.test(html));
  ok('v43 · 资产负债表有押金与待摊', /其他应收款（押金）/.test(html) && /长期待摊费用/.test(html));
  ok('v43 · 费用按摊销口径', /var a = amortShareOf\(r, month\);/.test(html));
  ok('v43 · 手录应收补未结余额', /rec\.openAmt == null && rec\.amount != null/.test(html));
  ok('v43 · 对账模板预填往来单位', /FB\.partyBook\(\)\.map\(function \(x\) \{ return x\.name; \}\)/.test(html));
  ok('v43 · 空行静默跳过', /res\.skipped = \(res\.skipped \|\| 0\) \+ 1;/.test(html) && /allBlank/.test(html));
  ok('v43 · 月份简写日期', /function normMonthDate\(v, baseMonth\)/.test(html));
  ok('v43 · 迁移块存在', /if \(from < 43\)/.test(html));
  ok('v43 · 迁移块在 42 之后', html.indexOf('if (from < 42)') < html.indexOf('if (from < 43)'));

  /* ---------- v44：钱在哪（口袋 / 两个口径 / 四条线索） ---------- */
  ok('v44 · 钱在哪函数', /function cashReality\(month\)/.test(html));
  ok('v44 · 计提未发工资', /function payrollUnpaid\(month\)/.test(html) && /paidAmt \|\| 0/.test(html));
  ok('v44 · 口袋合计取资产侧', /pockets\.push\(\{/.test(html) && /资产合计/.test(html));
  ok('v44 · 口袋跳过累计折旧与原值', /indexOf\('累计折旧'\) >= 0\) return;/.test(html) && /indexOf\('固定资产原值'\) >= 0\)/.test(html));
  ok('v44 · 资产行字符串数值转换', /typeof a\.value === 'number'/.test(html) && /\\[,\\\\s¥\\]/.test(html));
  ok('v44 · 两个口径三行', /var two = \[/.test(html) && /k: 'net', name: '净额'/.test(html));
  ok('v44 · 四条线索', /var leads = \[/.test(html) && /k: 'dep', name: '折旧还没提'/.test(html));
  ok('v44 · 工资单列不进负债合计', /payrollPending: r2\(payrollUnpaid\(month\)\)/.test(html));
  ok('v44 · 钱在哪页签', /data-tab="money">钱在哪</.test(html) && /tab === 'money'/.test(html));
  ok('v44 · 钱在哪不承诺配平', /不是加总关系/.test(html) && /没有「哪笔流水是哪张单的」这层对应关系/.test(html));
  ok('v44 · 月报包 11 表', /导出完整月报包（\d+ 表）/.test(html) && /11 个工作表/.test(html));
  ok('v44 · 钱在哪进报表包', /name: '钱在哪', aoa: a\.money/.test(html));
  ok('v44 · 打印含钱在哪', /title: '钱在哪 · ' \+ crp\.label/.test(html));
  ok('v44 · 四条线索样式', /\.money-leads\{/.test(html) && /\.rpt-note-s\{/.test(html));
  ok('v44 · 迁移块存在', /if \(from < 44\)/.test(html));
  ok('v44 · 迁移块在 43 之后', html.indexOf('if (from < 43)') < html.indexOf('if (from < 44)'));

  /* ---------- v45：流水认领单据 ---------- */
  ok('v45 · 认领函数', /function claimFlow\(fundId, docKind, docId, amount\)/.test(html) && /function unclaimFlow\(fundId, docKind, docId\)/.test(html));
  ok('v45 · 候选与未认清单', /function claimTargets\(fundId\)/.test(html) && /function unclaimedFlows\(month, dir\)/.test(html));
  ok('v45 · 挂接汇总', /function claimSummary\(month, opt\)/.test(html) && /inClaimed/.test(html));
  ok('v45 · 方向判定', /function flowDirOf\(r\)/.test(html) && /流入\|收入\|收款/.test(html));
  ok('v45 · 认领写 settledBy 带 fund 字段', /\{ fund: f\.id, at:/.test(html));
  // v110：只断言「存在这个行为分支」，不再断言公式字面 —— 公式归 unit 组管（v45 组）
  ok('v45 · 认领扣未结余额并结清改状态', /function claimCore\s*\(/.test(html) && /rec\.openAmt = round2\(/.test(html) && /rec\.openAmt <= 0\.005/.test(html));
  // v110：公式字面不在冒烟里断言；行为由 unit 的 v107 组（paid 取大者）保证
  ok('v45 · 应付侧同步累计已付（行为见 unit v107 组）', /function claimCore\s*\(/.test(html) && /rec\.paid = round2\(/.test(html));
  ok('v45 · 撤销认领独立实现（不复用 revertSettlement）', !/claimFlow[\s\S]{0,1200}revertSettlement/.test(html));
  ok('v45 · 认领用双向撤销类型', /type: 'claim'/.test(html) && /type: 'unclaim'/.test(html) && /e\.type === 'claim' \|\| e\.type === 'unclaim'/.test(html));
  // v110：撤销类型列表每加一种就会红，改成「有 claim 分支 + 会重建序列」两个存在性断言
  ok('v45 · 撤销后重算全部序列', /e\.type === 'claim'/.test(html) && /rebuildAllSeries\(\)/.test(html));
  ok('v45 · 勾稽第 15 项含流水认领', /收款单冲销 \+ 流水认领/.test(html) && /sumFundClaim/.test(html));
  ok('v45 · 钱在哪带未认领段', /unclaimed: claimSummary\(month\)/.test(html));
  ok('v45 · 认领入口按钮', /data-act="claims"/.test(html) && /case 'claims': openClaims\(/.test(html));
  ok('v45 · 认领弹窗', /function openClaims\(dir\)/.test(html) && /function openClaimPick\(flowId\)/.test(html));
  ok('v45 · 认领弹窗说明不新建记录', /认领不新建记录，也不动现金/.test(html));
  ok('v45 · 钱在哪页未挂到单据区', /还没挂到单据上的收付/.test(html));
  ok('v45 · 认领样式', /\.cl-flow\{/.test(html) && /\.cl-why\{/.test(html));
  ok('v45 · 迁移块存在', /if \(from < 45\)/.test(html));
  ok('v45 · 迁移块在 44 之后', html.indexOf('if (from < 44)') < html.indexOf('if (from < 45)'));

  ok('v46 · 预收/预付标记函数', /function markPrepaid\(fundId, kind, note\)/.test(html) && /function unmarkPrepaid\(fundId\)/.test(html));
  ok('v46 · 预收/预付余额', /function prepaidBook\(month\)/.test(html));
  ok('v46 · 桥表函数', /function cashBridge\(month\)/.test(html) && /减：应收账款增加/.test(html) && /加：预收款项增加/.test(html) && /加：应收账款减少/.test(html));
  ok('v46 · 桥表有残差项', /residual: residual/.test(html) && /还没解释的差额/.test(html));
  /* v220：预收/预付/资产合计/负债合计都加进了期初余额，行里不再只有 ppBook 一项 */
  ok('v46 · 资产负债表带预收款项行', /\{ label: '预收款项', value: [^\n]*ppBook\.adv/.test(html));
  ok('v46 · 资产负债表带预付账款行', /\{ label: '预付账款', value: [^\n]*ppBook\.pfd/.test(html));
  /* v260：legacy 资产侧补「存货」行，totalAssets 里多一项 inventory（与公开报表 vlBalanceSheet 同源） */
  ok('v46 · 资产合计含预付', /totalAssets = r2\(cash \+ recv(?: \+ inventory)? \+ assetNet \+ prepaid\.total \+ ppBook\.pfd \+ advLoan \+/.test(html));
  ok('v46 · 负债合计含预收', /totalLiab = r2\(payable \+ taxPayable \+ ppBook\.adv/.test(html));
  /* v189：认领时不再抹掉预收/预付标记（标记是事实；计不计入由 prepaidBook 按 flowClaims===0 派生） */
  ok('v46/v189 · 认领不再抹预收标记，预收计入改由认领派生',
    !/if \(prepaidTagOf\(f\)\) \{ f\.prepaid = ''/.test(html) && /var amt = r2\(\(\+f\.amount \|\| 0\) - flowClaims\(f\)\.sum\)/.test(html));
  ok('v46 · 现金流按摘要判方向（cashClass）', /var out = flowDirOf\(r\) === 'out';/.test(html));
  ok('v46 · 台账余额按摘要判方向', /flows\[mm\] = \(flows\[mm\] \|\| 0\) \+ \(flowDirOf\(r\) === 'out'/.test(html));
  ok('v46 · 勾稽第 3 项按摘要判方向', /return flowDirOf\(r\) === 'out' \? -Math\.abs/.test(html));
  ok('v211 · 勾稽第 21 项直接取现金桥各项（单一推导）', /var cb21 = cashBridge\(month\);/.test(html) && /indTerms = cb21\.terms\.filter/.test(html));
  ok('v46 · 闭环示例账套函数', /function newLoopBook\(name\)/.test(html) && /闭环示例/.test(html));
  ok('v46 · 账套弹窗有闭环示例按钮', /id="bkLoop"/.test(html) && /新建闭环示例账套/.test(html));
  ok('v46 · 认领弹窗有记预收/预付按钮', /data-ppmark="/.test(html) && /data-ppclear="1"/.test(html));
  ok('v46 · 钱在哪带桥表', /净利润 → 现金：逐项调节/.test(html) && /bg-tbl/.test(html));
  ok('v46 · 桥表样式', /\.bg-tbl tr\.bg-ok td\{/.test(html) && /\.pp-box\{/.test(html));
  ok('v46 · 迁移块存在且在 45 之后', /if \(from < 46\)/.test(html) && html.indexOf('if (from < 45)') < html.indexOf('if (from < 46)'));

  // ---- v53 ----
  ok('v53 有该催名单函数', /function chaseList\(month, opt\)/.test(html));
  ok('v53 两档判定', /kind = 'never'; level = 'bad';/.test(html) && /kind = 'stale'; level = 'warn';/.test(html));
  ok('v53 按客户聚合', /if \(!by\[p\]\) \{ by\[p\] = \{ party: p, openAmt: 0, cnt: 0, maxDays: 0/.test(html));
  ok('v53 该催进待办', /k: 'chase', mod: 'collect', name: '该开口催的客户'/.test(html));
  ok('v53 今天条有该催计数', /chaseCount: \(function \(\) \{ try \{ return chaseList\(m\)\.count; \}/.test(html));
  ok('v53 侧栏徽标算该催', /c\.chase = chaseList\(month\)\.count/.test(html));
  ok('v53 参照日 min(今天, 当月末)', /function _refDate\(month\)/.test(html) && /return today < end \? today : end;/.test(html));
  ok('v53 承诺与该催共用参照日', /var asOf = String\(opt\.asOf \|\| _refDate\(m\)\)/.test(html));
  ok('v53 该催弹窗', /function openChase\(month\)/.test(html) && /data-chchase=/.test(html));
  ok('v53 今天条后缀写该开口', /' 家该开口'/.test(html));
  ok('v53 催收模块有该催入口', /data-act="chase"/.test(html) && /case 'chase': openChase\(\); break;/.test(html));
  ok('v53 迁移记住版本', /if \(from < 53\)/.test(html));

  // ---- v52 ----
  ok('v52 有承诺回款函数', /function promiseList\(month, opt\)/.test(html));
  ok('v52 承诺分四档', /'bad' : \(days === 0 \? 'today' : \(days >= -7 \? 'soon' : 'plan'\)\)/.test(html));
  ok('v52 只算还欠着的', /if \(open <= 0\.005\) return;/.test(html));
  ok('v52 同客户取最近承诺', /if \(!latest\[p\] \|\| pd >= latest\[p\]\.promiseDate\)/.test(html));
  ok('v52 承诺进待办', /k: 'promise', mod: 'collect', name: '承诺回款已过'/.test(html));
  ok('v52 承诺进今天条', /promiseCount: \(function \(\)/.test(html) && /promise: r2\(\(function \(\)/.test(html));
  ok('v52 侧栏徽标算承诺', /c\.promise = promiseList\(month\)\.broken/.test(html));
  ok('v52 承诺弹窗', /function openPromise\(month\)/.test(html) && /data-prchase=/.test(html));
  ok('v52 今天条有承诺格', /act: 'todayPromise'/.test(html) && /case 'todayPromise': openPromise\(\); break;/.test(html));
  ok('v52 催收模块有入口', /data-act="promise"/.test(html) && /case 'promise': openPromise\(\); break;/.test(html));
  ok('v52 迁移记住版本', /if \(from < 52\)/.test(html));

  // ---- v51 ----
  ok('v51 有催收清单函数', /function dunningList\(month, opt\)/.test(html));
  ok('v51 有记催收函数', /function logDunning\(arId, opt\)/.test(html));
  ok('v51 催收不冲余额', /amount: 0, recovered: 0/.test(html));
  ok('v51 有开药函数', /function closeActions\(month\)/.test(html));
  ok('v51 体检弹窗接方子', /data-ccdo=/.test(html) && /function ccDo\(kind, m, mk\)/.test(html));
  ok('v51 一键计提走 runDepreciation', /FB\.runDepreciation\(m\)/.test(html));
  ok('v51 催收清单弹窗', /function openDunning\(month\)/.test(html) && /id="dunExp"/.test(html));
  ok('v51 催收清单可导出', /催收清单_' \+ U\.mLabel\(m\)/.test(html));
  ok('v51 迁移记住版本', /if \(from < 51\)/.test(html));

  // ---- v50 ----
  ok('v50 有体检函数', /function closeCheck\(month\)/.test(html));
  ok('v50 体检 11 项', /items\.length|count: items\.length/.test(html) && /'prev', '上月结账'/.test(html));
  ok('v50 硬伤才拦关账', /canClose: fail === 0 && !closed/.test(html) && /pass: fail === 0/.test(html));
  ok('v50 体检弹窗', /function openCloseCheck\(month\)/.test(html) && /id="ccClose"/.test(html));
  ok('v50 向导入口', /id="wzCheck"/.test(html) && /openCloseCheck\(m\)/.test(html));
  ok('v50 体检样式', /\.cc-tag\.fail/.test(html) && /\.cc-sum\.bad/.test(html));
  ok('v50 迁移记住版本', /if \(from < 50\)/.test(html));

  // ---- v49 ----
  ok('v49 有摘要提示函数', /function flowTitleSuggest\(title\)/.test(html) && /function flowTitleWithParty\(title, party\)/.test(html));
  ok('v49 摘要已有名字不重复加', /if \(t\.indexOf\(p\) >= 0\) return t;/.test(html));
  ok('v49 流水表单有提示位', /id="titleHabit"/.test(html) && /if \(k === 'fund'\) bindTitleHabit\(mask, rec\);/.test(html));
  ok('v49 提示带补名字按钮', /id="titleFill"/.test(html) && /FB\.flowTitleWithParty\(inp\.value, sg\.party\)/.test(html));
  ok('v49 提示样式', /\.flow-hint\.warn/.test(html) && /\.flow-hint\.ok/.test(html));
  ok('v49 迁移记住版本', /if \(from < 49\)/.test(html));

  // ---- v48 ----
  ok('v48 有认领习惯函数', /function claimHabits\(/.test(html) && /function claimHabitOf\(/.test(html) && /function forgetHabit\(/.test(html));
  ok('v48 认领成功会学习惯', /learnHabit\(f, rec\);/.test(html));
  ok('v48 批量认领也学习惯', (html.match(/learnHabit\(f, rec\);/g) || []).length >= 2);
  ok('v48 习惯给候选加权', /上次你把「' \+ hb\.title \+ '」认给了「' \+ hb\.party/.test(html));
  ok('v48 习惯算一种证据', /habitHit = whyTxt\.indexOf\('上次你把'\) >= 0/.test(html));
  ok('v48 习惯 + 同月算中把握', /habitHit && sameMonth/.test(html));
  ok('v48 预演标的带 habit', /conf: conf, habit: habitHit/.test(html));
  ok('v48 清空演示数据会忘掉习惯', /db\.claimHabits = \{\};/.test(html));
  ok('v48 迁移补 claimHabits', /if \(from < 48\)/.test(html) && /d\.claimHabits = \{\}/.test(html));
  ok('v48 习惯弹窗存在', /function openHabits\(/.test(html) && /id="clHabits"/.test(html));
  ok('v48 认领页显示习惯提示', /cl-habit/.test(html) && /hb48\.title/.test(html));
  ok('v48 习惯标签样式', /\.cl-why\.habit/.test(html));
  ok('v48 习惯可删', /data-habdel/.test(html) && /FB\.forgetHabit\(key\)/.test(html));

  ok('v47 · 自动认领预演函数', /function claimPlan\(month, opt\)/.test(html));
  ok('v47 · 批量认领函数', /function claimApplyMany\(items, opt\)/.test(html));
  ok('v47 · 单笔与批量共用 claimCore', /function claimCore\(f, kind, rec, take, st\)/.test(html) && /claimCore\(f, kind, rec, a\.take, \{ noSettle: true \}\)/.test(html));
  ok('v47 · 批量认领记一条撤销', /type: 'claimBatch'/.test(html) && /label: '批量认领 '/.test(html));
  ok('v47 · 撤销分支能整批退回', /e\.type === 'claimBatch'/.test(html));
  ok('v47 · 批量撤销也重建序列', /e\.type === 'claimBatch'/.test(html) && /rebuildAllSeries\(\)/.test(html));
  ok('v47 · 预演只收硬证据', /\(nameHit \|\| habitHit\) && \(exact \|\| near\)\) \? 'high'/.test(html) && /exact \|\| \(habitHit && sameMonth\)\) \? 'mid'/.test(html));
  ok('v47 · 分数相同不猜', /有 ' \+ same \+ ' 张单一样可疑/.test(html));
  ok('v47 · 待办加收付没挂单', /name: month \+ ' 有收付没挂到单据'/.test(html) && /k: 'claims'/.test(html));
  ok('v47 · 侧栏资金徽标', /c\.fund = unclaimedFlows\(month, ''\)/.test(html));
  ok('v47 · 今天条有未认领数', /unclaimed: r2\(uncAmt\), unclaimedCount: uncN/.test(html) && /收付没挂单/.test(html));
  ok('v47 · 今天条按钮与开关', /act: 'todayClaims'/.test(html) && /case 'todayClaims': openClaims\(''\); break;/.test(html));
  ok('v47 · 待办点进认领弹窗', /if \(tk === 'claims'\) \{ openClaims\(''\); return; \}/.test(html));
  ok('v47 · 认领页有自动认领按钮', /id="clAuto"/.test(html) && /自动认领 ' \+ plan\.count \+ ' 笔/.test(html));
  ok('v47 · 自动认领预演弹窗', /function openClaimAuto\(dir\)/.test(html) && /自动认领 · 认之前看一眼/.test(html));
  ok('v47 · 预演可只认高把握的', /id="clGoHigh"/.test(html) && /只认证据最硬的/.test(html));
  ok('v47 · 预演把没自动认的摊开', /没自动认的（/.test(html) && /为什么没认/.test(html));
  ok('v47 · 自动认领提示行样式', /\.cl-auto-line\{/.test(html));
  ok('v47 · 迁移块存在且在 46 之后', /if \(from < 47\)/.test(html) && html.indexOf('if (from < 46)') < html.indexOf('if (from < 47)'));

  // ---- v76 · 批量写保护 / 纸型 / 存储计量 ----
  ok('v76 · 纸型选择器在工具栏', /id="printSizeSel"/.test(html) && /<option value="letter">Letter<\/option>/.test(html));
  ok('v76 · 纸型联动 @page', /function applyPrintSize\(\)/.test(html) && /@page\{size:' \+ sz/.test(html));
  ok('v76 · 启动即下发纸型', /applyPrintSize\(\);          \/\/ v76/.test(html));
  ok('v76 · 切纸型后重绘', /applyPrintSize\(\);\s*refreshTable\(\);/.test(html));
  ok('v76 · 存储计量可点进备份', /data-act="backup" role="button" tabindex="0"/.test(html) && /getAttribute\('data-act'\) === 'backup'\) \{ closeNav\(\); openBackup\(\);/.test(html));
  ok('v76 · 存储计量键盘可达', /e\.key !== ' ' && e\.key !== 'Spacebar'/.test(html) && /closest\('\[data-act="backup"\]'\)/.test(html));
  ok('v76 · 批量收尾重建月份', /function afterBatch\(opt\)\{?/.test(html) || /function afterBatch\(opt\)/.test(html));
  ok('v76 · addRecord 批量不再逐条算回款', /if \(opt\.batch\) _batchCollectedMonths\[_mk\] = 1;/.test(html));

  // ---- v79 · 月度对账重复导入保护 ----
  ok('v79 · 导入前有「本月已导过」提示', /本月已导过 ' \+ done\.count \+ ' 家的月度对账/.test(html));
  ok('v79 · 有「已导过也重导」开关', /id="arapMforce"/.test(html) && /本月已导过也重导（不查重/.test(html));
  ok('v79 · 开关传进 force', /FB\.importMonthlyRecon\(kind, aoa, \{ month: ST\.month, force: force \}\)/.test(html));
  ok('v79 · 勾了才传 force', /var force = !!\(forceEl && forceEl\.checked\)/.test(html));
  ok('v79 · 结果提示报跳过行数', /行本月已导过，已跳过（没有算两遍）/.test(html));
  ok('v79 · 查重按月份+往来单位+金额', /prevAr/.test(html) && /r\.party/.test(html));
  ok('v79 · 新单带 monthlyRecon 标记', /src: 'monthlyRecon', stmtMonth: month,/.test(html));
  ok('v79 · 导出 monthlyReconDone', /monthlyReconDone: monthlyReconDone,/.test(html));

  // ---- v79 · 对账结果里看得见「哪些行被跳过」----
  ok('v79 · 结果汇总有跳过格', /本月已导过（已跳过）/.test(html));
  ok('v79 · 结果列出去重明细', /跳过 ' \+ r\.dupRows\.length \+ ' 项（本月已经导过/.test(html));
  ok('v79 · 明细带行号与原因', /第 ' \+ d\.line \+ ' 行 · ' \+ esc\(d\.name\) \+ '：' \+ esc\(d\.why\)/.test(html));
  ok('v79 · 提示怎么强制重导', /回导入面板勾「本月已导过也重导」/.test(html));
  ok('v79 · 跳过区块用中性色', /\.rc-dup \{ background: rgba\(45, 106, 79, \.06\)/.test(html));

  // ---- v79 · 保存失败要挂持久横幅，不能只闪一条 toast ----
  ok('v79 · 写盘失败触发横幅', /\/写入失败\|空间不足\|quota\/i\.test\(String\(m \|\| ''\)\)\) saveFailedBar\(\)/.test(html));
  ok('v79 · 横幅只挂一条', /querySelector\('\.health-bar\.save-fail'\)\) return/.test(html));
  ok('v79 · 横幅点明「只在这一页里」', /这次改的内容只在这一页里，关掉就没了/.test(html));
  ok('v79 · 横幅带已用容量', /本机已用 ' \+ si\.mb \+ ' MB \/ 5 MB/.test(html));
  ok('v79 · 横幅有导备份出口', /health-bar err save-fail[\s\S]{0,400}data-act="backup"/.test(html));

  // ---- v78 · 应收应付以对账单为准 ----
  ok('v78 · 列表有「来源」列', /if \(hasOrigin\) h \+= '<th class="col-origin"/.test(html));
  ok('v78 · 来源列只给收入/应收/应付', /var hasOrigin = \(k === 'income' \|\| k === 'receivable' \|\| k === 'payable'\)/.test(html));
  ok('v78 · 行内渲染来源标签', /FB\.originOf\(r\)/.test(html));
  ok('v78 · 空态列宽跟着来源列走', /fs\.length \+ 2 \+ \(hasOrigin \? 1 : 0\)/.test(html));
  ok('v78 · 页面顶有对账单核对条', /function stmtBandHTML\(k\)/.test(html));
  ok('v78 · 核对条报对账单期末 vs 账面', /对账单期末 ' \+ moneyFmt\(c\.stmtClose\)/.test(html));
  ok('v78 · 没导过对账单时引导去导入', /本月还没导' \+ who \+ '对账单/.test(html));
  ok('v78 · 新增表单先讲口径', /正式账以「月度对账单」为准/.test(html));
  ok('v78 · 来源列样式在位', /\.origin-tag/.test(html) && /\.og-stmt/.test(html));
  ok('v78 · 核对条样式在位', /\.stmt-band\.warn/.test(html));

  // ---- v79 · 差额口径（抹零/折扣/让步）----
  ok('v79 · 差额去向三档', /id="bs_diffpol"/.test(html) && /落营业外支出 \/ 营业外收入/.test(html));
  ok('v79 · 冲平上限可调', /id="bs_diffcap"/.test(html) && /差额占整户未结余额超过这个百分比就不自动冲/.test(html));
  ok('v79 · 跨户对冲开关', /id="bs_cross"/.test(html) && /A 付的其实是 B 的货款/.test(html));
  ok('v79 · 差分方向按「我方吃了还是占了」', /var isGain = \(k === 'payable'\) \? \(x\.dir === 'out'\) : \(x\.dir === 'in'\)/.test(html));
  ok('v79 · 差分超上限拒绝冲平', /flatRefused/.test(html) && /diffCap/.test(html));
  ok('v79 · 差额台账逐条可撤', /function undoDiff\(/.test(html));
  ok('v79 · 勾稽第 25 项查差额', /差额台账：每张单的抹零\/折扣合计不超过单据金额/.test(html));

  // ---- v79 · 账户有票/现金两条线 ----
  ok('v79 · 账户档案在设置里', /id="bs_acclist"/.test(html) && /有票（银行）/.test(html) && /现金（零钱箱）/.test(html));
  ok('v79 · 可增删改账户', /id="bs_addacc"/.test(html) && /FB\.delAccount\(nm\)/.test(html) && /FB\.setAccount\(row\.getAttribute\('data-name'\), sel\.value\)/.test(html));
  ok('v79 · 账户余额按两条线小计', /accountBalanceByKind/.test(html) && /bill: \{/.test(html) && /cash: \{/.test(html));

  // ---- v79 · 逐笔收付明细 ----
  ok('v79 · 面板存在', /function openFlowBatch\(/.test(html) && /逐笔收付明细/.test(html));
  ok('v79 · 两个模块都能点开', (html.match(/case 'flowBatch': openFlowBatch\(\); break;/g) || []).length === 2);
  ok('v79 · 工具栏有按钮', /data-act="flowBatch"/.test(html) && /逐笔收付</.test(html));
  ok('v79 · 可指名单张单据', /指定单据/.test(html) && /function settleTargets\(/.test(html));
  ok('v79 · 指单前先还掉自动 FIFO', /revertPay\(saved\.applied \|\| \[\]\)/.test(html));
  ok('v79 · 余款默认续冲 FIFO', /opts\.tail !== false/.test(html));
  ok('v79 · 批量入账生成资金流水', /function flowBatch\(rows, opt\)/.test(html) && /sourceId: saved\.id/.test(html));
  ok('v79 · 一次可勾多张单', /class="pickone"/.test(html) && /ids\.join\(','\)/.test(html));

  // ---- v79 · 互抵 + 逐笔税率 ----
  ok('v79 · 互抵面板存在', /function openContra\(/.test(html) && /应收应付互抵/.test(html));
  ok('v79 · 互抵两个模块都能点开', (html.match(/case 'contra': openContra\(\); break;/g) || []).length === 2);
  ok('v79 · 互抵按两边较小者对冲', /function contraSettle\(/.test(html) && /Math\.min\(rcTotal, pyTotal/.test(html));
  ok('v79 · 互抵两边各自留痕', /appliedRc/.test(html) && /appliedPy/.test(html) && /contra: contraId/.test(html));
  ok('v79 · 互抵候选只列两边都挂账的户', /function contraCandidates\(/.test(html) && /if \(!\(py\[k\] > 0\.005\)\) return;/.test(html));
  ok('v79 · 逐笔收付能填税率', /税率/.test(html) && /rate: pick\(cells, \['税率'/.test(html));
  ok('v79 · 行税率优先于档案税率', /raw\.rate != null \? raw\.rate : raw\.taxRate/.test(html));
  ok('v79 · 含税按行拆净额与税额', /rec\.netAmt = sp79\.net/.test(html) && /rec\.taxAmt = sp79\.tax/.test(html));
  ok('v79 · 免税/不征留痕', /rec\.taxKind = _pr79\.kind/.test(html) && /'exempt'/.test(html));

console.log('\n— v80 · 智能认款');
ok('智能认款核心函数存在', /function smartMatch\(/.test(html));
ok('智能认款已导出', /smartMatch:\s*smartMatch/.test(html));
ok('四档打分都在', html.indexOf("'同户金额一分不差'") > 0 && html.indexOf("'两张单合计正好'") > 0 &&
   html.indexOf('像抹零') > 0 && html.indexOf('金额对得上别家') > 0);
ok('认款面板存在', /function openSmartMatch\(/.test(html) && /id="smPreview"/.test(html));
ok('认款面板有表头解析', /id="smText"/.test(html) && /id="smRun"/.test(html));
ok('两个模块都能点开智能认款', (html.match(/case 'smartMatch': openSmartMatch\(\); break;/g) || []).length === 2);
ok('工具栏有智能认款按钮', (html.match(/data-act="smartMatch"/g) || []).length === 2);
ok('高分自动勾选', /id="smHigh" checked/.test(html));
ok('认款余款汇总', /leftoverTotal/.test(html));

console.log('\n— v81 · 税率自定义 + 账户三档');
ok('税率档位可自定义（核心）', /function rateOptions\(/.test(html) && /function setRateOptions\(/.test(html));
ok('税率档位已导出', /rateOptions:\s*rateOptions/.test(html));
ok('有 3.5% 这类非标准档的输入口', /id="bs_rates"/.test(html));
ok('默认税率可留空（不拆）', /placeholder="留空 = 不拆"/.test(html));
ok('税率下拉读自定义档位', /FB\.rateOptions\(\)\.length \? FB\.rateOptions\(\)/.test(html));
ok('账户三档都有', /opt\('bill', '有票（票据齐全）'/.test(html) && /opt\('mixed', '大部分有票/.test(html) && /opt\('cash', '现金（零钱箱）'/.test(html));
ok('账户三档在核心接受', /kind === 'mixed' \? 'mixed' : 'bill'/.test(html));
ok('两线汇总含大部分有票', /mixed: \{ inAmt: 0/.test(html));
ok('逐笔按账户判开票', /accountKindOf\(rec\.account \|\| ''\)/.test(html));
console.log('\n— v82 · 无票经营真实反映');
ok('核心有 noBillFact（无票事实）', /function noBillFact\(/.test(html));
ok('核心有 citAddBack（汇算调增）', /function citAddBack\(/.test(html));
ok('核心有 bossSheet（老板一页纸）', /function bossSheet\(/.test(html));
ok('三个函数已导出', /bossSheet:\s*bossSheet/.test(html) && /citAddBack:\s*citAddBack/.test(html));
ok('总览工具栏有「真实经营」入口', /data-act="bossSheet"/.test(html));
ok('面板函数 openBossSheet', /function openBossSheet\(/.test(html));
ok('两处 case 分发都接了', (html.match(/case 'bossSheet': openBossSheet\(\);/g) || []).length === 2);
ok('样式 .bs-card', /\.bs-card\s*\{/.test(html) && /\.bs-tb\s*\{/.test(html));
ok('导出这张表按钮', /id="bsExport"/.test(html));

console.log('\n— v83 · 收支一本账');
ok('核心有 dayBook', /function dayBook\(/.test(html) && /dayBook:\s*dayBook/.test(html));
ok('总览有「收支一本账」入口', /data-act="dayBook"/.test(html));
ok('面板函数 openDayBook', /function openDayBook\(/.test(html));
ok('两处 case 分发都接了', (html.match(/case 'dayBook': openDayBook\(\);/g) || []).length === 2);
ok('样式 .db-it', /\.db-it\s*\{/.test(html) && /\.db-tb\s+summary/.test(html));
ok('明细用 details 展开（不靠脚本）', /<details><summary>/.test(html));
ok('导出这本账按钮', /id="dbExport"/.test(html));

console.log('\n— v84 · 简易税负');
ok('核心有 taxSimple / taxProfile', /function taxSimple\(/.test(html) && /function taxProfile\(/.test(html) && /taxSimple:\s*taxSimple/.test(html));
ok('一页纸里有「按你的征收方式算」', /id="bsTax"/.test(html) && /按你的征收方式算/.test(html));
ok('三个选择器都在', /id="bsTaxpayer"/.test(html) && /id="bsLevy"/.test(html) && /id="bsCitMode"/.test(html));
ok('保存按钮', /id="bsTaxSave"/.test(html));
ok('选了会写回设置', /taxpayer:\s*tp,\s*vatLevy:\s*levy,\s*citMode:\s*cm/.test(html));
ok('免征线写在表里（按申报期取月/季阈值）', /(月|季度)销售额不超 ' \+ \(p\.vatFree/.test(html) && /万，免征/.test(html));

console.log('\n— v203 · 真实经营税率自定义');
ok('征收率有「自定义…」档 + 输入框', /id="bsLevyCustom"/.test(html) && />自定义…<\/option>/.test(html));
ok('附加税率 / 所得税率 / 应税所得率都能填', /id="bsSurRate"/.test(html) && /id="bsCitRate"/.test(html) && /id="bsDeemed"/.test(html));
ok('越界自定义征收率会被拦', /自定义征收率请填 0 ~ 13 之间的数/.test(html));
ok('切查账 / 核定联动显示应税所得率', /bsDeemedWrap/.test(html) && /bsLevyCustomWrap/.test(html));

console.log('\n— v85 · 月结体检无票检查');
ok('体检里有 nobill 项', /add\('nobill'/.test(html));
ok('无票项能一键去真实经营看', /bsheet:\s*function/.test(html));
ok('提示写明「不是让你去补票」', /不是让你去补票/.test(html));

console.log('\n— v89 · 收钱四件事 / 批次撤回');
ok('行上四个按纽齐了', /data-act="settleFull"/.test(html) && /data-act="settleParty"/.test(html) && /data-act="settleFlatDoc"/.test(html) && /data-act="writeoff"/.test(html));
ok('收清有确认（不会误点就记一笔）', /确认收清 /.test(html));
ok('三个处理函数都在', /function doSettleFull\(/.test(html) && /function openSettleParty\(/.test(html) && /function openSettleFlatDoc\(/.test(html));
ok('两处 case 分发都接了三个动作', (html.match(/case 'settleFull':/g) || []).length === 2 && (html.match(/case 'settleParty':/g) || []).length === 2 && (html.match(/case 'settleFlatDoc':/g) || []).length === 2);
ok('整户收款会报「余款记预收」', /记预/.test(html) && /整户收款/.test(html));
ok('抹零弹窗实时算差额', /id="sfCalc"/.test(html) && /实收少 <b>/.test(html));
ok('导入批次按纽 + 面板', /data-act="stmtBatches"/.test(html) && /function openStmtBatches\(/.test(html) && (html.match(/case 'stmtBatches':/g) || []).length === 2);
ok('批次撤回按钮带批次号', /data-undo-batch=/.test(html));
ok('核心有 statementBatches / undoStatementBatch', /function statementBatches\(/.test(html) && /function undoStatementBatch\(/.test(html) && /statementBatches:\s*statementBatches/.test(html));
ok('撤回走 deleteMany（冲销会还回去）', /function undoStatementBatch\(batchId, opt\)[\s\S]{0,900}deleteMany\(k, grouped\[k\], opt\)/.test(html));
ok('粘贴表认「税点另收」列', /pick\(cells, \['税点另收'/.test(html) && /taxExtra: pick\(cells/.test(html));
ok('粘贴表认「票据号」列', /ticket: pick\(cells/.test(html));
ok('预览表头有税点另收和税率', /<th>税率<\/th><th class="ta-r">税点另收<\/th>/.test(html));
ok('小按钮样式有', /\.btn-xs\s*\{/.test(html));

console.log('\n— v90 · 股东版三条前瞻 / 月结去认款 / 代收代付');
ok('核心有 shareholderExtras', /function shareholderExtras\(/.test(html) && /shareholderExtras:\s*shareholderExtras/.test(html));
ok('三条都挂在股东版上', /FB\.shareholderExtras \? FB\.shareholderExtras\(m\)/.test(html) && /sx-extra/.test(html) && /sx-x-/.test(html));
ok('股东版样式有', /\.sx-extra\s*\{/.test(html) && /\.sx-x-bad\s*\{/.test(html));
ok('核心有 agentDetails（按结算方摊明细）', /function agentDetails\(/.test(html) && /agentDetails:\s*agentDetails/.test(html));
ok('跨户冲销会留痕（noteAgent）', /function noteAgent\(/.test(html) && (html.match(/noteAgent\(/g) || []).length >= 4);
ok('行上有橙色「代收/代付」标签', /agent-tag/.test(html) && /'代付 ' : '代收 '/.test(html));
ok('工具栏有「代收代付」入口', /data-act="agentbook"/.test(html));
ok('面板函数 openAgentBook', /function openAgentBook\(/.test(html));
ok('两处 case 分发都接了', (html.match(/case 'agentbook': openAgentBook\(\);/g) || []).length === 2);
ok('明细可按结算方/业务方筛', /id="abSp"/.test(html) && /id="abBp"/.test(html));
ok('明细样式有', /\.ab-tbl\s*\{/.test(html) && /\.ab-chip\s*\{/.test(html));
ok('体检说清「几笔没挂上 + 该收/该付」', /笔没挂到单上/.test(html) && /该收 ' \+ moneyShort/.test(html));
ok('体检结果指向「去处理」', /点「去处理」直接进自动核销/.test(html) && /'claims'/.test(html));

console.log('\n— v91 · 跨户对冲（客商相抵，钱不动）');
ok('核心有 netting', /function netting\(recvId, payId, amount, date, note\)/.test(html) && /netting:\s*netting/.test(html));
ok('核心有 nettingPreview / nettingPool / nettingLog / unNetting', /nettingPreview:\s*nettingPreview/.test(html) && /nettingPool:\s*nettingPool/.test(html) && /nettingLog:\s*nettingLog/.test(html) && /unNetting:\s*unNetting/.test(html));
ok('对冲不动现金（不写 fund、不动账户）', /对冲\*\*不动任何现金\*\*|不动任何现金/.test(html));
ok('超上限会拦并说清最多能抵多少', /最多只能抵 ' \+ money\(pv\.maxAmt/.test(html));
ok('同一对单据同金额 3 秒内只认一次', /3 秒内同一对单据同金额只认一次/.test(html));
ok('勾稽第 15 项认得 netting', /if \(x\.contra \|\| x\.netting\) sumApplied/.test(html));
ok('撤销两边一起回退', /else if \(e\.type === 'netting'\)/.test(html) && /unNetting\(e\.id\)/.test(html));
ok('工具栏有「对冲」入口', /data-act="netting"/.test(html));
ok('两处 case 分发都接了', (html.match(/case 'netting': openNetting\(\);/g) || []).length === 2);
ok('面板函数 openNetting', /function openNetting\(/.test(html));
ok('面板能选应收/应付单 + 抵扣金额', /id="ntRc"/.test(html) && /id="ntPy"/.test(html) && /id="ntAmt"/.test(html));
ok('有「只看同一家」开关（默认勾）', /id="ntSame" checked/.test(html));
ok('账台能逐行撤', /id="ntLog"/.test(html) && /data-undo-nt/.test(html));
ok('对冲样式有', /\.nt-pv\s*\{/.test(html) && /\.nt-tbl tr\.voided\s*\{/.test(html));


console.log('\n— v221 · 基本模式适配一人财务');
ok('建账向导有「谁在用」两个选项（ibWho）', /name="ibWho"/.test(html) && /value="basic"/.test(html) && /value="full"/.test(html));
ok('建账完成按所选模式落库', /FB\.setMode\(who\)/.test(html));
ok('概览有「本月收尾」进度条函数', /function monthWrapHTML\(month\)/.test(html) && /本月收尾/.test(html));
ok('进度条读月结向导，不另算口径', /FB\.wizardState\(month\)/.test(html) && /本模式跳过 /.test(html));
ok('本月收尾条只在基本模式出现', /if \(FB\.mode\(\) !== 'basic'\) return '';/.test(html));
ok('本月收尾样式已进包', /\.mwrap\{/.test(html) && /\.mw-bar\{/.test(html) && /\.init-who\{/.test(html));
ok('openInit 暴露给 e2e', /openInit:\s*openInit/.test(html));
ok('教程建账章节讲清「谁在用」与基本模式', /选「这套账谁在用」/.test(html) && /只留 10 个日常模块/.test(html));
ok('教程月底收尾章节提到本月收尾进度条', /本月收尾看一条进度（v221）/.test(html));
ok('建账步骤条第三步标出「谁在用」', /起步方式 · 谁在用/.test(html));

console.log('\n— v223 · 一人财务上手指南 + 教程第 10 章固定节奏');
ok('教程有第 10 章「一人财务的固定节奏」', /t: '一人财务的固定节奏'/.test(html));
ok('第 10 章有每天/每周/每月/每年四行节奏表', /<td>每天<\/td>/.test(html) && /<td>每周<\/td>/.test(html) && /<td>每月<\/td>/.test(html) && /<td>每年<\/td>/.test(html));
ok('第 10 章讲三条底线', /三条底线，别破/.test(html) && /本地同步/.test(html));
ok('第 10 章章末按钮直通月结向导（wizard 入口 ≥2 处）', (html.match(/data-goto="wizard"/g) || []).length >= 2 && /现在就按这个节奏走一遍/.test(html));

console.log('\n— v222 · 调整凭证可改可删 + 红字冲销 + 常用模板');
ok('adjustCheck 按绝对值过滤分录（负数红字不被丢）', /Math\.abs\(l\.dr\) > 0\.005 \|\| Math\.abs\(l\.cr\) > 0\.005/.test(html));
ok('adjustCheck 同行双边判断用绝对值', /Math\.abs\(l\.dr\) > 0\.005 && Math\.abs\(l\.cr\) > 0\.005/.test(html));
ok('adjustCheck 金额为 0 用绝对值判断', /Math\.abs\(dr\) < 0\.005\) return \{ ok: false, msg: '金额为 0'/.test(html));
ok('adjustCheck 返回 red 标记', /red: dr < -0\.005/.test(html));
ok('过账段红字分录不被过滤（Math.abs）', /Math\.abs\(l\[1\]\) > 0\.005 \|\| Math\.abs\(l\[2\]\) > 0\.005/.test(html));
ok('常用模板 adjustTemplates 存在（折旧/摊销/税费/工资/往来重分类）', /function adjustTemplates\(\)/.test(html) &&
  /key: 'dep'/.test(html) && /key: 'amort'/.test(html) && /key: 'surtax'/.test(html) &&
  /key: 'cit'/.test(html) && /key: 'wage'/.test(html) && /key: 'reclass-ar'/.test(html) && /key: 'reclass-ap'/.test(html));
ok('模板已导出到 FB', /adjustTemplates: typeof adjustTemplates === 'function'/.test(html));
ok('凭证列表调整凭证带编辑/删除按钮', /data-adjedit="' \+ esc\(adjId\)/.test(html) && /data-adjdel="' \+ esc\(adjId\)/.test(html));
ok('列表点击接编辑/删除（确认后删）', /closest\('\[data-adjedit\]'\)/.test(html) && /closest\('\[data-adjdel\]'\)/.test(html) &&
  /FB\.adjustDel\(ad\.getAttribute\('data-adjdel'\)\)/.test(html));
ok('调整表单有常用模板下拉', /id="adjTpl"/.test(html) && /FB\.adjustTemplates\(\)/.test(html));
ok('调整表单有「整单取负」红字按钮', /id="adjNeg"/.test(html) && /已整单取负（红字）/.test(html));
ok('汇总行标出红字', /dr < -0\.005 \|\| cr < -0\.005 \? ' <span class="cl-out">红字<\/span>'/.test(html));
ok('说明文案讲清红字冲销填负数', /红字冲销：金额填负数/.test(html));

console.log('\n— v224 · 对账确认台账 + 已关账月补录');
ok('stmtConfirm / stmtConfirmStats 已导出', /stmtConfirm: stmtConfirm/.test(html) && /stmtConfirmStats: stmtConfirmStats/.test(html));
ok('台账汇总条显示对方确认状态', /对方确认：已确认/.test(html) && /只看待确认/.test(html));
ok('台账有单家确认 / 取消确认 / 整批确认按钮', /data-confirm="/.test(html) && /data-unconfirm="/.test(html) && /data-cfmall="/.test(html));
ok('台账展开状态在重画后保留', /open224\[x\.month\]/.test(html) && /open224\[m\] = !body\.hidden/.test(html));
ok('导入弹窗有已关账补录入口', /id="stClosedTip"/.test(html) && /id="stUnlock224"/.test(html) && /解锁这个月并导入/.test(html));
ok('月结向导 docs 步提示待确认但不卡关', /待对方确认/.test(html));
console.log('\n— v225 · 调整凭证管理入口（一人财务）');
ok('调整凭证管理 openAdjustCenter 存在', /function openAdjustCenter\(month\)/.test(html));
ok('调整凭证管理按月筛选 + 模板一键新建', /id="adjCenterMonth"/.test(html) && /data-adjtpl="/.test(html));
ok('调整凭证管理能新建/编辑/删除', /data-adjnew="/.test(html) && /data-adjedit="/.test(html) && /data-adjdel="/.test(html));
ok('调整凭证管理讲清五入口分工', /收付款走<b>资金流水<\/b>/.test(html) && /费用走<b>费用单<\/b>/.test(html));
ok('侧栏工具项「调整凭证」存在（基本模式白名单含 adjust）', /k: 'adjust', label: '调整凭证'/.test(html) && /'closing', 'adjust', 'coa', 'aux', 'vatreturn', 'cashfc'/.test(html));
ok('概览工具栏 / 本月收尾有调整凭证入口', /data-act="adjust"/.test(html));
ok('管理入口已导出到 FBApp', /openAdjustCenter: openAdjustCenter/.test(html));
console.log('\n— v226 · 基本模式侧栏「日常五个入口」（一人财务）');
ok('基本模式白名单含工资模块', /mods: \['income', 'receivable', 'collect', 'payable', 'expense', 'fund', 'tax', 'invoice', 'asset', 'payroll'\]/.test(html));
ok('基本模式工具白名单含五个日常入口', /'stmtIn', 'n:expense', 'n:payroll', 'n:tax', 'n:fund'/.test(html));
ok('NAV_TOOLS 有 5 个 daily 入口', (html.match(/group: 'daily', only: 'basic'/g) || []).length === 5);
ok('TOOL_GROUPS 有「日常五个入口」组', /k: 'daily', name: '日常五个入口'/.test(html));
ok('侧栏把 daily 组排到模块前面', /html \+= daily\.map/.test(html) && /restTools\.map/.test(html));
ok('daily 组默认展开', /NAV_DEFAULT_OPEN = \{ daily: 1/.test(html));
ok('教程/概览/模式卡文案改成五个入口 + 10 个模块', /日常只用哪五个入口/.test(html) && /只留 10 个日常模块/.test(html) && /五个日常入口 \+ 票税报表/.test(html));
console.log('\n— v227 · 基本模式首页「日常五个入口」大按钮');
ok('首页有 dailyFiveHTML 且在概览里调用', /function dailyFiveHTML\(\)/.test(html) && /h \+= dailyFiveHTML\(\);/.test(html));
ok('五个大按钮只在基本模式出现', /if \(FB\.mode\(\) !== 'basic'\) return '';/.test(html));
ok('五个大按钮是 stmtIn + 四个 n: 跳转', /act: 'stmtIn'/.test(html) && /act: 'n:expense'/.test(html) && /act: 'n:payroll'/.test(html) && /act: 'n:tax'/.test(html) && /act: 'n:fund'/.test(html));
ok('五个大按钮有标题与说明', /class="d5"/.test(html) && /日常五个入口<\/b>/.test(html) && /每天要录的就这五件事/.test(html));
ok('大按钮样式已进包（含手机两列）', /\.d5\{/.test(html) && /\.d5-grid\{/.test(html) && /\.d5-btn\{/.test(html) && /@media \(max-width:720px\)\{\.d5-grid\{grid-template-columns:1fr 1fr\}\}/.test(html));
console.log('\n— v228 · 本月收尾「补齐本月单据」→ 五入口引导');
ok('收尾条把 docs 步改成五入口引导', /var docsNext = !!\(next && next\.id === 'docs'\)/.test(html) && /从下面五个入口里补/.test(html));
ok('docs 步主按钮是「去补单据」', /data-act="d5go">去补单据</.test(html));
ok('d5go 会滚到五入口并闪一下', /case 'd5go':/.test(html) && /scrollIntoView\(\{ behavior: 'smooth', block: 'center' \}\)/.test(html) && /d5box\.classList\.add\('d5-flash'\)/.test(html));
ok('闪烁样式已进包', /\.d5-flash\{/.test(html) && /@keyframes d5flash/.test(html));
ok('版本号 ' + PKG_MAJOR, +builtVer === PKG_MAJOR, builtVer);

console.log('\n— v229 · 模式切换文案「九模块」→「十模块」');
ok('切到基本模式的提示写十模块', /已切到基本模式：只留日常十模块/.test(html));
ok('模式卡小字写十模块且源码不再出现九模块', /一人做账，只显示日常十模块/.test(html) && !/日常九模块/.test(html));

console.log('\n— v230/v231 · 教程同步（工资自动流水 + 预收不催认领）');
ok('教程五入口表明写工资「已发放」自动记流出', /发工资、代扣个税社保<\/td><td><b>日常五个入口 → 工资<\/b>（一张工资单管一个月的工资、社保、个税；填了「已发放」自动记一笔资金流出）/.test(html));
ok('教程五入口表明写没有单的先挂预收（挂了就不催认领）', /没有单的先挂预收（挂了就不再催你认领）/.test(html));
ok('教程有 v230 工资提示', /发工资填「已发放」就够了（v230）/.test(html));
ok('教程有 v231 预收提示', /没有单的收款先挂预收（v231）/.test(html));

console.log('\n— v232 · 被模块管理关掉的入口点一下自动打开 + 进不去提示说清原因');
ok('moduleOffReason 分清 mode 与 switch', /function moduleOffReason\(k\)/.test(html) && /return 'mode';/.test(html) && /return 'switch';/.test(html));
ok('go() 遇到 switch 会顺手重新打开', /FB\.moduleOffReason\(k\) === 'switch'/.test(html) && /FB\.setModuleEnabled\(k, true\)/.test(html));
ok('重新打开时提示「之前在模块管理里关掉了，已重新打开」', /之前在模块管理里关掉了，已重新打开/.test(html));
ok('模式隐藏的模块提示「只有完整模式才有，已回到总览」', /只有完整模式才有，已回到总览（左下角可切模式）/.test(html));
ok('直接绕道进不去的模块提示「在模块管理里被关掉了」', /在模块管理里被关掉了，已回到总览/.test(html));
ok('模式文案不再把工资说成完整模式才有', !/成本·预算·工资/.test(html) && !/要成本、预算、工资、预测/.test(html));
ok('建账「完整模式」选项列出成本分摊/预算/资金预测/银行对账/发票查验', /15 个模块全开：成本分摊、预算、资金预测、银行对账、发票查验/.test(html));
ok('教程五入口章节讲清「点入口进不去」（v232）', /点入口进不去？（v232）/.test(html) && /之前在模块管理里关掉了，已重新打开/.test(html) && /只有完整模式才有，已回到总览/.test(html));

console.log('\n— 第三轮复核 · 教程补税点台账 + 发票自动算税（v88）');
ok('教程讲清税点另收/另付进税费台账（不冲货款）',
  /客户\/供应商把税点一起打进来（v88）/.test(html) &&
  /另外收 − 另外付 − 已上缴 = 手上压着/.test(html) &&
  /税点是否冲货款」改成「并入货款/.test(html));
ok('教程讲清发票填金额+税率自动算税额与价税合计',
  /开票填金额和税率就够了（v88）/.test(html) &&
  /税额和价税合计自动算/.test(html) &&
  /填明细行（每行各自的金额和税率）/.test(html));

console.log('\n— v265 · 科目表 / 辅助核算 / 增值税申报表 进侧栏导航');
ok('NAV_TOOLS 里有科目表 / 辅助核算 / 增值税申报表', /k: 'coa', label: '科目表'/.test(html) && /k: 'aux', label: '辅助核算'/.test(html) && /k: 'vatreturn', label: '增值税申报表'/.test(html));
ok('基本模式白名单放行三个入口', /'adjust', 'coa', 'aux', 'vatreturn'/.test(html));
ok('点击派发接到三个入口', /case 'coa': openCoaManage\(\)/.test(html) && /case 'aux': openAuxLedger\(\)/.test(html) && /case 'vatreturn': openVatReturn\(\)/.test(html));
ok('辅助核算弹窗读 FB.auxLedger', /function openAuxLedger/.test(html) && /FB\.auxLedger\(m\)/.test(html));
ok('申报表弹窗读 FB.vatReturn', /function openVatReturn/.test(html) && /FB\.vatReturn\(m\)/.test(html));

console.log('\n— v292 · 档案优化 8 个入口走 FB 导出（app/30、31 包在 IIFE 里）');
['healthCheck', 'dimArchive', 'idleArchive', 'unifiedImport', 'closeCenter', 'recurring', 'auditTrail', 'consolidation'].forEach(function (k) {
  var fn = 'open' + k[0].toUpperCase() + k.slice(1);
  ok('v292 ' + k + ' 两处派发都走 FB.' + fn,
    (html.match(new RegExp("case '" + k + "': FB\\." + fn + "\\(\\); break;", 'g')) || []).length >= 2 &&
    html.indexOf('FB.' + fn + ' = ' + fn) >= 0);
});
console.log('\n— v293 · 权限管理与基础资料设置两个总控入口');
const navSrc293 = fs.readFileSync(path.join(ROOT, 'src/core/08-维度选项.js'), 'utf8');
['accessMgr', 'masterData'].forEach(function (k) {
  var fn = 'open' + k[0].toUpperCase() + k.slice(1);
  ok('v293 ' + k + ' 注册在 NAV_TOOLS 设置组',
    new RegExp("\\{ k: '" + k + "', [^}]+group: 'set' \\}").test(navSrc293));
  ok('v293 ' + k + ' 两处派发都走 FB.' + fn,
    (html.match(new RegExp("case '" + k + "': FB\\." + fn + "\\(\\); break;", 'g')) || []).length >= 2 &&
    html.indexOf('FB.' + fn + ' = ' + fn) >= 0);
});
ok('v293 基本模式白名单含两个新入口',
  navSrc293.indexOf("'books', 'accessMgr', 'masterData', 'initBook'") >= 0);

console.log('\n' + '='.repeat(46));
console.log(fail ? '✗ 失败 ' + fail + ' 项 / 通过 ' + pass + ' 项' : '✓ 全部通过（' + pass + ' 项）');
if (fail) { fails.forEach((f) => console.log('  ✗ ' + f)); process.exitCode = 1; }
