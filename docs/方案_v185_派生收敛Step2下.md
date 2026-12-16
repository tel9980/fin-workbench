# v185 派生收敛 Step 2（下）：claims 只剩一个写点

## 背景

v184 把 `flow.claims` 改成「由单据 `settledBy[].fund` 链接派生的缓存」，但各处仍在逐条手写
`f.claims.push / splice / 改额`：认领（claimCore）、补流水（attachFlow）、撤认领（unclaimFlow）、
作废/删流水（releaseFundRefs / restoreFundRefs）、改小金额（trimDocClaims）、删单（10 unlinkSettlements）、
撤销核销（16b unsettle），以及 06 撤销栈里 6 个分支的 claims 维护。每个写点都得「两边一起动」，
漏一处就得靠 `dropIndex()` 的 `refreshClaims` 兜底 —— 兜底只发生在下一次落盘，同一操作内
「先挂链接再读 claims」的地方会读到滞后的镜像（批量认领逐笔扣 `left`、多单核销循环等）。

## 改了什么

| 文件 | 改动 |
| --- | --- |
| `src/core/06-往来单位口径重复录入检查.js` | 新增 `refreshClaimsOf(f)`（单笔流水从链接就地重建 claims + claimedAmt，口径与 `refreshClaims` 相同）；撤销分支 `revertClaimList` / `backfill` / `claim`/`unclaim` / `settle` 不再维护 claims（撤销末尾 `save(true)` → `dropIndex` 重建）；`snapDocSettleState` / `restoreDocSettleState` 不再快照/恢复 `claims` 与 `claimedAmt`；撤销作废前不再清空 claims |
| `src/core/09c-统计-认领与预收.js` | `claimCore` / `attachFlow` / `unclaimFlow` / `releaseFundRefs` / `restoreFundRefs` / `trimDocClaims` 删掉 claims 的逐条 push/splice/改额；各自末尾 `refreshClaimsOf(f)` 拉齐（批量认领循环、补流水循环里再读到 `flowClaims(f).left` 不会滞后） |
| `src/core/10-E-6预算执行率预警.js` | `unlinkSettlements` 删单时不再 filter 流水 claims（链接删了，由 `dropIndex` 重建） |
| `src/core/16b-v100核销关系.js` | `unsettle` 不再从 claims 里摘那一条（同上） |

## 口径

全仓库对 `flow.claims` / `flow.claimedAmt` 的**写入只剩两处**、且都是派生：
1. `refreshClaims(d)` —— `dropIndex()` 里每次增删改 / 存盘 / 装载全量重建（最终一致）；
2. `refreshClaimsOf(f)` —— 同一操作里挂完链接后对单笔流水就地重建（中途读数不滞后）。

其它任何地方只读 `claims`；`backup.claims` 是「认领事实快照」（带 `docPrev`，撤销作废用来按原样重挂
链接），不是镜像。

## 验证

- `node tools/unit.js`：3716 项全过。
- `node tools/sim-data.js`：24 账套 × 30 步，191,604 项断言全绿，
  `MIRRORSTAT` / `LINKSTAT` 全 0。
- `npm test` 全链 24 步全过。
