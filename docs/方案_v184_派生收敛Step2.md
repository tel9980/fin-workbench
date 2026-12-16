# v184 派生收敛 Step 2（上）：flow.claims 改由链接派生

## 背景

v183 把每张单的 `openAmt` 改成「链接的派生」后，下一份手工镜像就是资金流水上的 `claims[]`（「这笔钱冲了哪几张单」）。
它和单据上的 `settledBy[].fund` 是同一件事的两份抄写：认领、退认领、改金额、复制单据、撤销、核销，每一处都要
「这边推一条、那边推一条」，漏一边就对不上（v179「刷 claim」、v181「退还后重挂」都是这一类）。

这轮把 `flow.claims` 收成**派生缓存**：由单据的 `settledBy[].fund` 链接在 `dropIndex()` 里统一重建，
谁再手写 `claims` 也会被下一次索引失效覆盖回去 —— 两份镜像从此不可能各说各话。

## 口径

- 唯一事实 = 单据侧链接：`receivable.settledBy[].fund` / `payable.settledBy[].fund`
  （`income` 的认领历史上不写 `claims`，这里维持原语义，不派生）。
- 派生 = `f.claims[]`（`{kind, id, amount, at}`）+ `f.claimedAmt`（claims 之和），每次 `dropIndex()` 全量重建。
- 老数据：`claims` 从未有过（`undefined`）且链接为空的流水保持原样，不塞空数组（沿用 v45 的迁移约定）。

## 改了什么

| 文件 | 改动 |
| --- | --- |
| `src/core/06-往来单位口径重复录入检查.js` | 新增 `refreshClaims(d)`：扫 receivable/payable 的 `settledBy[].fund` 重建每笔流水的 `claims` 与 `claimedAmt` |
| `src/core/04-聚合.js` | `dropIndex()` 在 `refreshOpenAmts()` 之后调 `refreshClaims()` |
| `tools/sim-data.js` | 新增诊断 `checkMirrors(tag)`（`MIRRORSTAT`）：逐键比 `claims` ↔ `settledBy{fund}`、`collect.applied` ↔ `settledBy{collect}` 的多重集 |
| `tools/unit.js` | 新增 v184 测试组（链接重建 claims / 手写 claims 被覆盖 / 撤链接清空 / 真实认领后一致）；两处旧夹具把「手写 claims 模拟已认领」改成挂一条真实链接；「老库不塞空 claims」断言按派生语义放宽为「不出现空数组」 |

## 勘察数据（下一步依据）

`tools/sim-data.js` 24 账套 × 30 步诊断：

```
MIRRORSTAT {"fkeys":3378,"fmiss":0,"fsum":0,"ckeys":202,"cmiss":0,"csum":0,"sample":[]}
```

即全量模拟里 `claims` 与 `settledBy{fund}`、`collect.applied` 与 `settledBy{collect}` **逐键无差**，
两份镜像可无损派生 —— Step 2 下一步（删写点、`collect.applied` / `payment` 侧收口）有了实测依据。

## 验证

- `node tools/unit.js`：3716 项全过（3708 → +8）。
- `node tools/sim-data.js`：24 账套 × 30 步，191,604 项断言全绿，
  `MIRRORSTAT` 全 0、`LINKSTAT drift 0`。
- `npm test` 全链 24 步全过。
