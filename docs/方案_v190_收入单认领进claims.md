# v190 收入单认领进 claims：实收派生与剩余额度同源

## 背景

v189 之后继续跑 `node tools/sim-data.js --books 30 --ops 150`，体检报 `MIRRORSTAT.fmiss = 550`：
「流水有 claims、单据侧没有」。逐条看，全是「把收款流水认成收入单实收」（`claimIncome`）——
v123 的写法只设 `f.source = 'income' / f.sourceId`，不写 `f.claims`。

由此带出三个真问题：

1. **同一笔流水能被反复认领** —— `flowClaims(f).left` 只读 `f.claims`，收入认领不写 claims，
   剩余额度永远是整笔；再认一次就覆盖 `sourceId`，前一张收入单的实收凭空消失。
2. **部分认领时实收多计** —— `actualSumMap` 按 `sourceId` 把整笔流水算给那张收入单：
   流水 1000、认 600 到收入单，实收变成 1000（「收满了」还超）。
3. **`unclaimFlow` 对收入单没有语义** —— 它按应收/应付的 openAmt/paid/status 去退，
   收入单没有这些字段，撤销认领变成空操作（实收不回、链接不摘）。

## 改法

- **claims 成为收入认领的唯一镜像**：`06 refreshClaims` / `refreshClaimsOf` 的 kinds 加 `income`；
  `claimIncome` / `claimApplyMany` 的 income 分支在 push `settledBy` 后 `refreshClaimsOf(f)`。
- **实收派生按认领额**：`actualSumMap` 先按 `claims kind=income` 归集到 `out.income[c.id]`；
  身上没有 income 认领、但 `source=income` 的流水（实收登记自动生成的）仍按整笔算。
- **剩余额度**：`unclaimedFlows` 不再因 `source && sourceId` 排除（只有「一条认领都没有的自动流水」才天生不该再挂单）；
  部分认领后剩下的钱可以继续认到应收单。
- **撤销路径**：`unclaimFlow` 新增 `kind === 'income'` 分支（摘 `settledBy`、重建 claims、清/指回 `sourceId`、
  重算实收、清 `actualLocked`）；`undo` 新增 `unclaim && mod==='income'` 分支；
  `undo claimIncome` 改为「先摘链接 → 恢复 source → 重建 claims → 重算实收」；`revertClaimList` 同序。
  `releaseFundRefs` / `restoreFundRefs` 对 income 认领跳过 openAmt/paid/status 与核销主表行，只处理链接与实收。
- **核销主表口径不变**：`db.settles` 只记应收/应付核销 —— 勾稽 27 只比 receivable/payable 两类；
  `16b` 的 `settlesRebuild` / `settleHeal` / `settleRecon` 跳过 income 认领。
- **勾稽 28 与实收同源**：改用 `actualSumMap(db).income` 当「流水侧」（部分认领不再按整笔多计）。
- **sim-data**：`ACTSTAT` 按 claims 口径算实收（有 income claims 按认领额，否则 source=income 整笔）。
- **挂接率**：`claimRate` 有 claims 时按认领额算，只有「无 claims 的 sourceId 自动流水」视为已挂满。
- **实收改 0 不删认领流水**：`syncActualFlow` 在 `want<=0.005` 时只删「身上没有认领」的自动流水 ——
  认领来的流水也带 `source=income/sourceId`，实收改 0 时若把它删掉，钱和认领链接一起没了。

## 验证

```
node tools/unit.js                                # 3793 项（新增 v190 组 24 项）
node tools/sim-data.js --books 30 --ops 150       # 1,342,948 项全绿，MIRRORSTAT fmiss 0 / ACTSTAT 0
npm test                                          # 24 步全过
```
