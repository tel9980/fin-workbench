# v188 派生收敛 Step 4：撤销栈只存事实（镜像不进栈），撤销按事实重放

## 背景

v182~v187 把 `openAmt / applied / settled / claims / actualIn / actualOut` 逐个收敛成派生镜像
（只有事实写点、镜像由 dropIndex / 单笔就地刷新回填）。但**撤销栈**还存着改前/删前的整份记录
（带全部镜像字段），`undo()` 又把整份记录「抄回去」：

- 撤销删收款单 → `e.rec.applied` 是删前快照，记录放回后 `applied` 停在旧值，应收 `settledBy`/openAmt 却没回来；
- 撤销新建收款单 → 应收单上的冲销链接与 openAmt 完全没退（`openAmt` 直接停在冲完的数）；
- 删付款单（payable 付款凭证）→ 应付单上的 `pay` 链接、`paid` 根本没退；撤销也回不来；
- 删应收/应付单 → `unlinkSettlements` 打出的负核销行（`undoOf`）没有撤销通道，撤回单据时原核销行还是死的；
- 改/删收入、支出单的实收/实付：撤销写回旧 `actualIn`，与挂单流水派生值打架。

根子仍是同一句：**镜像被存进了一句「历史快照」，撤销抄回来就成了新的真相**。

## 结论：撤销栈只存事实，清单一律按事实重放

- `pushUndo` 统一 `stripUndoDerived(entry)`：
  - `rec` / `recs` / `created` 里的单据过 `factOf(kind, rec)` —— 剥掉该表的派生镜像：
    `fund: claims/claimedAmt`，`collect: applied/settled`，`receivable/payable: openAmt`，
    `income: actualIn`，`expense: actualOut`；`settledBy / writeOffLog / diffLog` 等链接与日志是**事实**，保留。
  - 被剥掉、但撤销时还得用到的两项单独记：
    - `appliedFact`（改前/删前 `applied` 的深拷贝）——打开单据冲过谁的清单；
    - `actualPrev / actualPrevs`（income 的 actualIn、expense 的 actualOut）——自动流水的输入值。
- `undo()` 各分支改为按事实重放：
  - `create`：撤销新建收款单按 `appliedFact` 调 `revertSettlement` 把链接退回应收单；
    撤销新建付款单（payable 付款凭证）调 `revertAppliedPay` 摘 `pay` 链接、回退 `paid`；
  - `delete`：收款单按 `appliedFact` 调 `replaySettlement` 重挂链接；付款单调 `restoreAppliedPay` 重挂 `pay` 链接；
    应收/应付单删时 `unlinkSettlements` 打的负核销行带 `delDocId`，撤销时按它摘掉，原核销行自动复活；
  - `update`：还原记录后 `rederiveOne` 补镜像；collect 按 `appliedFact` 重放冲销；
    income/expense 用 `actualPrev` 调 `syncActualFlow` 把自动流水改回原额；
  - `batchDelete` / `batchCreate`：同口径（`appliedFacts` 按单 id 存、`actualPrevs` 同理）。
- 收尾 `rederiveOne(kind, rec)`：`openAmt = amount − settledLinksOf(rec)`；collect/payable → `refreshAppliedOf`；
  income/expense → `refreshActualOf`；fund → `refreshClaimsOf`。

## 改动清单

| 文件 | 改动 |
| --- | --- |
| `06-往来单位口径重复录入检查.js` | 新增 `UNDO_DERIVED / factOf / rederiveOne / stripUndoDerived`；`pushUndo` 进栈前剥镜像；新增 `revertAppliedPay / restoreAppliedPay`（付款单 pay 链接摘/挂）；`undo()` 的 create / delete / update / batchDelete / batchCreate 分支按事实重放；`undo('delete')` 增：摘 `delDocId` 负核销行、恢复付款单链接、income/expense 按 actualPrev 重同步 |
| `07-字段.js` | `addRecord` 撤销条目录 `appliedFact`；`updateRecord` 在 `before` 快照后拍 `appliedFact` 与 `actualPrev`；`deleteRecord` 在 `revertSettlement/unlinkSettlements` 改之前拍事实快照 + `appliedFact`，并新增 payable 付款单的 `revertAppliedPay`；`deleteMany` 同样先拍快照、逐个 `revertAppliedPay`，条目带 `appliedFacts / actualPrevs` |
| `10-E-6预算执行率预警.js` | `unlinkSettlements` 打的负核销行加 `delDocId: r.id`（撤销删除时按它摘） |
| `16b-v100核销关系.js` | `settleAddRaw` 字段新增 `delDocId`（默认 null） |
| `tools/unit.js` | v188 单测组 9 段（22 项）：撤销新建收款单退链接、删收款→撤销重放 applied、撤销条目只存事实断言、删应收→撤销、删应收（带 claimFlow）→撤销且勾稽 27 过、付款单删→撤销救回 pay 链接/paid、撤销新建付款单、撤销改收款单金额按 appliedFact 重放、撤销改收入实收→流水回原额 |
| `tools/sim-data.js` | 新增 `applyUndoDel` 操作（随机挑 collect/receivable/payable 记录删 → 断言链接摘净 → 撤销 → 逐月报数逐位相等 + 链接条数/金额恢复），权重 5 |

## 口径与脚注

- 只有「关系事实」才进撤销条目：`settledBy` 链接、`writeOffLog`、`diffLog`、核销主表行（本身是日志，不派生）；
  倒推镜像（openAmt/applied/settled/claims/actualIn/actualOut）一律不进栈。
- `income/expense` 的 `actualIn/actualOut` 例外地留了一份旧值 `actualPrev`：它不是镜像抄写，而是「改前自动流水的输入值」
  （本地没有别处能反推它；auto flow 金额就是当初写在这个字段上的数），撤销时拿它去把自动流水改回原额。
- 负核销行的 `delDocId` 是新增的撤销通道：`undo('delete')` 直接按 `delDocId` 过滤 `db.settles`；
  老账套里没有该字段的行不受影响（`!s.delDocId` 保留）。
- `undo('delete')` 恢复到 payable 时 `restoreAppliedPay` 会重挂 `{pay, at, amt}` 链接并把 `paid` 加回 —— 与 `payInMonth` 同口径。

## 验证

- `node tools/unit.js`：**3761** 项全过（新增 22 项 v188 组）。
- `node tools/sim-data.js`（默认 24 账套 × 30 步）：**191,220** 项断言全绿；
  `MIRRORSTAT` fkeys 3381 / ckeys 264 / pkeys 106 全 0；`LINKSTAT` docs 5573 drift 0；`ACTSTAT` keys 4559 全 0；
  `undoDel` 31 次（每次删→撤后逐月报数逐位相等、链接条数/金额一致）。
- `npm test` 全链 24 步全过（构建 / 单测 / 覆盖率基线 / 性能闸门 / 冒烟 / 勾稽 29 项 / 六场景 / 随机体检 / 浏览器 1322 项 / 版本号 / 代码地图）。
