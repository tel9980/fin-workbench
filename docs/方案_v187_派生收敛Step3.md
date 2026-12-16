# v187 派生收敛 Step 3：实收/实付归「挂单流水」，自动流水虚拟化收口

## 背景

收入单 `actualIn`、支出单 `actualOut` 在 v100 之后的两条路子并存：

1. **自动流水**：单据改金额/改实收时，`syncActualFlow` 往资金流水里写一条（或改）`source='income'|'expense'`、
   `sourceId=单 id` 的流水，钱单上的金额就是「实收/实付」的事实；
2. **认领流水**：`claimIncome` 把一笔普通收款挂到收入单上，同样往 `actualIn` 里加数；
3. 还有一堆直写：`07` addRecord/updateRecord、`09c` claimIncome/claimBatch/releaseFundRefs/restoreFundRefs、
   `10` linkPnl/unlinkPnl、06 撤销栈快照、`trimDocClaims` 退回、`syncActualFlow` 自己。

这堆直写让「实收」一会儿等于「自动流水金额」，一会儿是「流水 + 认领」，对不上就要靠勾稽 28 项事后抓；
手改还会把已认领的单改乱（认领过的单实收由流水说了算，手改会被下一次认领覆盖 —— 旧口径就是靠这个补丁活着）。

## 结论：实收/实付 = 挂在单上的流水合计（派生值）

- `actualIn = Σ 活着的 fund.amount，其中 source==='income' && sourceId===单.id`
- `actualOut = Σ 活着的 fund.amount，其中 source==='expense' && sourceId===单.id`
- 自动流水（syncActualFlow 产物）+ 认领流水（claimIncome 产物）**全都**是挂单流水，同一条口径。
- 手改实收 = 改自动流水的金额：`updateRecord` 走 `syncActualFlow` 把流水改到新数 → 派生自然等于新数。
- 锁定单（`actualLocked`）：手改实收的流水不动（`syncActualFlow` 看见 `actualLocked && want > 0` 直接 return），
  派生值把单据上的手改数覆盖回去 —— 「手改被流水覆盖」从补丁变成结构必然。

## 改了什么

| 文件 | 改动 |
| --- | --- |
| `06-往来单位口径重复录入检查.js` | 新增 `actualSumMap(d)`（一次遍历把 income/expense 的挂单流水按单 id 汇总成两张表 —— 全量派生 O(单+流水)，避免逐单扫流水）、`actualOf(kind, rec, map)`（单笔，按 source+sourceId 汇总活流水）、`refreshActualOf(kind, rec)`（单笔就地派生回填；单上原本有实收字段或有挂单流水才写，否则保持 undefined）、`refreshActualMirrors(d)`（全量）；`claimIncome` / `claimBatch` 去掉手写 `actualIn` 记账，保留 `actualLocked` 与 `settledBy.push`，结尾改 `refreshActualOf`；`releaseFundRefs` / `restoreFundRefs` 去掉 `sd[field] = …` 直写，改完 流水.source 后 `refreshActualOf`；`trimDocClaims` 的 income 分支不再回写 `actualIn`（流水上的 trim 条目就是它）；`syncActualFlow` 结尾不再 `rec.actualIn/Out = …`，改 `refreshActualOf` |
| `07-字段.js` | `addRecord`：income/expense 走完既有 `syncActualFlow` 后 `refreshActualOf`；`updateRecord`：同上；`_srcPrev179`（改流水金额时给对应单据拍实际额快照）删掉 —— 派生不靠手抄，`refreshActualOf` 在 assign 后兜齐 |
| `09c-统计-认领与预收.js` | claimCore 不再 `rec.actualIn = …`，改 `refreshActualOf`；`releaseFundRefs` / `restoreFundRefs` 同 06 段（含 source 清理/恢复） |
| `10-E-6预算执行率预警.js` | `linkPnl` 造完流水 `refreshActualOf(kind, r)`；`unlinkPnl` 删流水后 `refreshActualOf` 回退 |
| `04-聚合.js` | `dropIndex()` 第四钩：`refreshActualMirrors()` |
| `09d-统计-关账与勾稽.js` | 项 22「流水来源完整性」跳过 `source === 'income'|'expense'` 的关联比较（实收/实付已由挂单流水派生）；项 28 保留但改为恒等项，提示文案改成 v187 口径 |
| `tools/sim-data.js` | `makeRec`：income 30% 在 `addRecord` 时带 `actualIn`（money×[0.3,0.5,1]）、expense 20% 带 `actualOut`；新增 `ACTSTAT`（keys/miss/sum/sample）与 checkMirrors 内 ACT 对拍（活流水按 source+sourceId 求和 ↔ `actualIn/actualOut`） |
| `tools/unit.js` | v187 测试组 12 项：填实收自动落流水、实收=派生、手写实收被覆盖、改流水金额→实收跟变、未锁单改实收→流水跟变、删单→流水清掉、认领→实收涨、撤销认领→实收回退、支出单同口径（流出流水）、勾稽 28 恒通过 |

## 口径与脚注

- 只对 `income` / `expense`；其它表（应收 `settledBy`、收款单 `applied`、流水 `claims`/`claimedAmt`）在 v182~v186 已各自收敛。
- 派生范围限「活着的流水」：`status !== '已作废'`（`live` 口径）。
- 实收永远不会超过单据金额的约束由既有校验兜底；派生本身不做截断。
- 未开实收/实付字段（`actualIn === undefined`）的单：`refreshActualOf` 只在有挂单流水时才写，否则保持 undefined，不塞 0。
- 勾稽 28 项从「发现差异」降级为「恒等自检」——旧「手改实收报差」路径在 v187 下结构性不可能出现；
  若哪天派生函数坏了，28 项仍能抓到（派生 vs 重算两份）。

## 验证

- `node tools/unit.js`：**3739** 项全过（+12 v187 组 + 改写 v104/v135 两组旧语义断言 + 修 v135 造红手法）。
- `node tools/sim-data.js --books 30`：**242,977** 项断言全绿；
  `ACTSTAT` keys 5799 / miss 0 / sum 0；`MIRRORSTAT` fkeys 4139 / ckeys 256 / pkeys 163 全 0；`LINKSTAT` drift 0。
- `npm test` 全链 24 步全过（构建 / 单测 / 覆盖率 / 性能 / 冒烟 / 勾稽 29 项 / 六场景 / 随机体检 / 浏览器 1322 项 / 版本号 / 代码地图）。
