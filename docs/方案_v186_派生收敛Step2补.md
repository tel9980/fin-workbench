# v186 派生收敛 Step 2（补）：applied / settled 也归链接，付款单进体检

## 背景

Step 2 还剩两个镜像没收敛：

- `collect.applied` / `collect.settled` —— 收款单「冲了哪几张应收、共多少」，与应收单 `settledBy[].collect` 是同一事实的两份记录；
- 付款单（`payable` 表里 `paid = amount` 那种，v80）的 `applied` / `settled` —— 与应付单 `settledBy[].pay` 是同一事实的两份记录。

两边各自手写：`07` 的 addRecord/updateRecord、`06` 的 revertSettlement / replaySettlement / snapDocSettleState /
duplicateRecord、`09c` 核销修剪里还专门找收款单 `_co.applied.splice(...)`、`10` 删单 unlinkSettlements、
`14` 指单冲销（settleTargets）都会手动改 applied/settled。漏一处就要等 `save()` 后的重建才对齐，
同一操作里「先挂链接再读 applied」则读到旧值。

## 改了什么

| 文件 | 改动 |
| --- | --- |
| `06-往来单位口径重复录入检查.js` | 新增 `appliedOf(kind, rec)`（收款单 ← 应收 `settledBy[].collect`；付款单 ← 应付 `settledBy[].pay`，按原 applied 形状 `{id,amt,date,title,party}` 重建）、`refreshAppliedOf(kind, rec)`（单笔就地，`applied` 与 `settled` 一并回填，从未有过这两个字段且无链接的单不塞空数组）、`refreshAppliedMirrors(d)`（全量）；`revertSettlement` / `replaySettlement` 结尾改用 `refreshAppliedOf`；`snapDocSettleState` / `restoreDocSettleState` 删掉 collects（applied/settled）快照 —— 恢复了 `settledBy` 链接，applied 自己就回来了；`duplicateRecord` 改为清链接、删镜像字段 |
| `07-字段.js` | `addRecord` 的 collect / payable 两处不再写 `rec.applied / rec.settled`，push 进库后 `refreshAppliedOf` 回填；`updateRecord` collect 分支不再往 patch 里写 applied/settled，assign 后 `refreshAppliedOf` 回填 |
| `09c-统计-认领与预收.js` | 核销修剪里整段 `_isCollectRow → _co.applied.splice / 重算 settled` 删除（链接摘了/改小了，镜像由派生重建） |
| `10-E-6预算执行率预警.js` | `unlinkSettlements` 删单时不再手动 filter 收款单 applied、减 settled |
| `14-v41部门档案.js` | `settleTargets` 后不再 `saved.applied = st.applied`，改 `refreshAppliedOf` 就地拉齐（随后 row.settled / leftover 还要读） |
| `04-聚合.js` | `dropIndex()` 第三钩：`refreshAppliedMirrors()` |
| `tools/sim-data.js` | 新增操作 `add:pay`（付款单：`payable` + `paid=amount`，权重 3）让 `payInMonth` 与 `settledBy[].pay` 进随机轨迹；`MIRRORSTAT` 增补 `pkeys/pmiss/psum`（付款单 applied ↔ `settledBy[].pay` 对拍） |
| `tools/unit.js` | v186 测试组 7 项：收款单 applied/settled 派生、手写 applied 被覆盖、付款单 applied 派生 + 应付归零、手写付款单 applied 被覆盖、改小收款单金额后 applied 变小、撤销后回到 2000 |

## 口径

- `applied` 的条目形状保持原样 `{id, amt, date, title, party}`（date/title/party 取自被冲单据的当前值 —— 与原写入时一致，单据没改时逐字相同）。
- 只收 `collect` 与 `payable` 两类；`applied === undefined` 且无链接的付款单（普通应付）保持无该字段。
- 一个收款单的必要事实只有 `settledBy[].collect` 链接（在应收侧）；applied 是它的读模型。

## 验证

- `node tools/unit.js`：**3723** 项全过（+7）。
- `node tools/sim-data.js`：24 账套 × 30 步，**191,771** 项断言全绿；
  `MIRRORSTAT` fkeys 3330 / ckeys 170 / **pkeys 103**，miss/sum 全 0；`LINKSTAT` drift 0。
- `npm test` 全链 24 步全过。
