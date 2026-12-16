# v182 派生收敛 Step 0：余额序列改「读时派生 + 按 dataRev 缓存」

## 背景

v181 的体检结论：问题多不是因为哪个功能写错，而是同一个事实存了多份（余额序列、余额字段、
冲销镜子、认领镜子），每份靠调用点手工同步 —— 漏一处就勾稽报差。方案 A（派生收敛，不换内核）
第一步，先把「余额序列 `db.series`」这类纯派生数据改成读时算：

- 以前：每个人改完记录都要记得调 `rebuildRecvPaySeries()` / `rebaseCashSeries()`（散落几十处），
  漏一处 → `balanceOf()` 读到旧值 → 勾稽 1/2/3 项报差（v177–v181 修的多半是这个）。
- 现在：`balanceOf()` 自己按 `dataRev` 判断缓存是否过期，重算一次后缓存；调用点漏了也没事。

## 改了什么

| 文件 | 改动 |
| --- | --- |
| `src/core/06-往来单位口径重复录入检查.js` | 新增 `derivedSeries()`（按 `dataRev` + `db` + `db.series` 同 identity 缓存，重算后写回 `db.series`）；`rebuildRecvPaySeries()` 改为「失效 + 重算」（旧调用点无需改） |
| `src/core/15-月结期初.js` | `rebaseCashSeries` 的算法抽成纯函数 `computeCashSeries(d)`；`rebaseCashSeries()` 只剩失效 + 重算 |
| `src/core/04-聚合.js` | `balanceOf()` 的 `db.series[kind]` 改读 `derivedSeries()[kind]`；`save()` 非 soft 路径落盘前先刷新一次 `derivedSeries()` |

## 关键点

- `dataRev` 在 `dropIndex()` 里递增（`save()` 非 soft 必调，各写入原语开头也调），所以任何增删改都会让缓存失效。
- 缓存比对三件套：`_serRev === dataRev && _serDb === db && _serCache === db.series` —— 迁移换 `db`、
  `initBook(blank)` 把 `db.series = {}` 整块换掉，都会自动判失效，不会返回旧对象。
- 算法逐字搬自原 `rebaseCashSeries` / `computeRecvPaySeries`：作废流水/作废单过滤、现金制 memo 过滤、
  `settleAt` 残差落月、`effStart` 建账月前记 0、`lo/hi` 取流水并集这些口径都没动。
- `rebuildRecvPaySeries()` 仍返回重算后的序列对象（旧测试 `FB.rebuildRecvPaySeries()` 后直接读
  `FB.db.series.receivable[...]` 的断言不用改）。

## 验证

- `node tools/unit.js`：3705 项全过。
- `node tools/sim-data.js`：24 账套 × 30 步，186,185 项断言全绿。
- `node tools/perf-gate.js`：全部指标在基线 3 倍以内（存盘 23ms、写后首读 2.7ms、16 模块 KPI 28ms）。
- 24 步体检全过。
