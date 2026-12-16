# v183 派生收敛 Step 1：openAmt 改由链接派生

## 背景

v182 把「余额序列 `db.series`」改成读时派生后，剩下最大的一份手工镜像就是每张应收/应付单的
`openAmt`：收款、付款、认领、互抵、对冲、核销、抹零各写各的，每个写点都得自己记得
`rec.openAmt = round2(open − take)` —— 漏一处，单条未收、账龄、逾期、余额序列和勾稽
11/12/15/27/29 项就全跟着错（v177「改金额不平移」、v179「作废流水不退」、v181「撤销作废超挂」
都是这一类）。

## 口径（唯一事实 = 链接，openAmt 只是缓存）

`openAmt = max(0, amount − Σ链接)`，链接三类：

1. `settledBy[].amt` —— 收款 `{collect}`、付款 `{pay}`、认领 `{fund}`、互抵 `{contra}`、对冲 `{netting}`、
   `{seed}`，以及 v183 新增的 `{adj:true, at, amt}`「差额对齐」链接（把手工给的 / 历史裸写的
   openAmt 翻译成链接）；
2. `writeOffLog[].amount`（核销）；
3. `diffLog[dir==='out'].amount`（抹零 / 差异冲减；`dir==='in'` 不动单据）。

## 改了什么

| 文件 | 改动 |
| --- | --- |
| `src/core/06-往来单位口径重复录入检查.js` | 新增 `settledLinksOf(r)` / `openAmtOf(r)` / `refreshOpenAmts(d)` / `forceOpenByLinks(r, want, at, kind)` / `normalizeOpenLinks(d)`；`applySettlement` / `payPayable` 补记 adj 链接；`revertSettlement` / `revertPay` 过滤跳过 `x.adj`；`undo` 的 backfill 分支把 `adjSwap` 差额还回去 |
| `src/core/04-聚合.js` | `dropIndex()` 每次索引失效（增删改 / 存盘 / 装载）都 `refreshOpenAmts()` 回填 openAmt；`migrate()` 末尾 `normalizeOpenLinks(d)` 老账套一次性对齐（幂等）；`copyMonth` 复制单清核销 / 差异链接 |
| `src/core/07-字段.js` | `addRecord` / `updateRecord`：显式 `openAmt` 一律落成 adj 链接，不再保留裸字段写；v177 的「改金额平移 openAmt」删掉 —— 链接是既成事实，openAmt 自然 = 金额 − 链接，改小超出的部分由 `trimDocClaims` 退回；trim 后就地重算 `openAmt` |
| `src/core/09c-统计-认领与预收.js` | `backfillApply` → `attachFlow`：先把 adj 链接兑掉（splice / 减额，记 `adjSwap`）再挂 `{fund, backfill:1}`，不双计；末尾 `openAmt = openAmtOf(rec)` |
| `src/core/09d-统计-关账与勾稽.js` | reconcile 第 15 项：ΣsettledBy 跳过 `x.adj`（钱侧只对认领 / 收付款单） |
| `src/core/15-月结期初.js` | `syncOpeningRecords` 重置期初单：清 `settledBy/writeOffLog/diffLog/writtenOff`，openAmt = 期初额（= 金额） |
| `src/core/16-期初余额按对账金额批量导入导.js` | `importArAp`：对账给定的未结额走 `forceOpenByLinks(rec, openIn, cutMonth, kind)` 落 adj 链接（匹配分支放在 `rec.paid` 改写之前） |

## 关键点

- 写点只改链接；读点（core 190 处 / app 18 处）照旧读 `openAmt` 字段 —— 它是 `dropIndex()` 回填的缓存。
  每次增删改 / `save()` 都会走 `dropIndex()`，缓存始终跟上；同一操作内先后依赖 `openAmt` 的地方
  （`updateRecord` trim 后、`attachFlow` 末尾）就地重算。
- 老数据兼容：装载时把「stored openAmt 比链接算出来的小」的差额补成 adj 链接（月份取
  `settleAt||date`，账龄 / 余额序列的月份归属与原来一致）；`stored > derived`（手工把未结调大）不动。
- 不引入新口径：`openAtMonth`、`balanceOf`、`derivedSeries`、reconcile 其它项一行没改；`openBook` 的
  月末口径照旧。
- `tools/sim-data.js` 新增不变量 13（`checkLinks`）：每账套每步验 `openAmt == max(0, amount − Σ链接)`、
  不超金额不为负。

## 验证

- `node tools/unit.js`：3708 项全过（两处旧断言按新语义重写：undoDiff 测试改走 `settleDiff` 真记一笔；
  v113 撤销后断言「流水链接 0 + adj 还原 1 条」）。
- `node tools/sim-data.js`：24 账套 × 30 步，191,604 项断言全绿，
  `LINKSTAT {"docs":5419,"drift":0,"negOpen":0,"overOpen":0}`。
- `npm test` 全链（build / 覆盖率 / 性能闸门 / 冒烟 / 勾稽 / 六场景 / 体检 / e2e）全过。
