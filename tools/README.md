# 脚本清单

分三类：**每次都要跑**（在 `npm test` 里）、**改到相关代码时才跑**、**一次性压测**。

## 每次都要跑（`npm test` → `tools/test-all.js`）

| 脚本 | 检查什么 | 大约 |
|---|---|---|
| `unit.js` | 数据层单测：口径、勾稽、收付冲销、批量入账、税负、体检项 | 1.3s |
| `smoke-dom.js` | 产物冒烟：脚本块可解析、关键 DOM/入口/函数/样式齐全、版本号一致 | 0.5s |
| `shareholder-test.js` | 股东借钱专项（别把股东往来记成收入/费用） | 0.2s |
| `demo-recon.js` | 用演示账套跑 25 项勾稽，必须 0 未过 | 0.4s |
| `demo-scene.js` | 六种乱账各跑一遍并断言结果（一一对多/代付/互抵/抹零/含税/账户三档） | 0.4s |
| `lint-dead.js --strict` | 死函数、未用变量 | 0.6s |
| `css-levels.js --check` | 两个插值档（紧凑/宽松）算出来的变量是否一致 | 0.1s |
| `contrast.js` | 6 套主题 × 78 组配色的对比度 | 0.1s |
| `version-sync.js` | `core.js VERSION` / `package.json` / `优化方案.md` 最新章节三处对齐 | <0.1s |

## 改到相关代码才跑

| 脚本 | 什么时候 | 说明 |
|---|---|---|
| `build.js` | 改完 `src/*` | 产出单文件 `财务系统.html`；`npm test` 会自动先跑它 |
| `e2e.js` | 改了交互/弹窗/按钮 | 真浏览器点一遍（需要 `npm i playwright`），CI 单独一个 job 跑 |
| `from-factory.js` | 改了对账单导入 | 从「厂家对账单」样例生成一批数据 |
| `css-vars.js` | 改了 `src/css.css` | 打印当前所有 CSS 变量 |

## 一次性压测（`tools/perf/`，不进 CI）

| 脚本 | 看什么 |
|---|---|
| `perf-probe.js` | 记录量、内存、渲染耗时基线 |
| `perf-probe2.js` | 同上，换一批样本 |
| `perf-ab.js` | 关键操作 A/B 计时（搜索、切月、渲染） |
| `perf-ab-batch.js` | 批量入账前后的耗时对比 |
| `perf-ab-monthfig.js` | 月度汇总/图表数据取数的耗时 |
| `perf-ab-partybook.js` | 往来单位档案相关操作耗时 |
| `perf-verify-monthfig.js` | 月度数据正确性抽查 |

> 压测脚本用 `path.resolve(__dirname, '..', '..')` 定位项目根 —— 挪动目录时记得改这一行。


| `cov-app.js` | 界面层（`src/app`）覆盖率。默认 `--from-e2e` 读 e2e 采集的 `build/cov-e2e.json`（CI 用这条）；不带参数则自己跑一条导览路线（本地快看）。`--json` 出机器可读 |
| `cov-map.js` | 上一条的映射层：V8 函数偏移 → `src/app/*.js` 哪个文件。导览和 e2e 共用一份实现，别在别处再写一遍 |

## 核对 / 实验（不进 `npm test`）

| 脚本 | 什么时候 | 说明 |
|---|---|---|
| `shadow-ledger.js` | 想用复式凭证核对账套时 | 把导出的账套备份翻译成凭证：查借贷平衡 + 资产 = 负债 + 权益，并与现行报表逐项对比；`--file 备份.json [--month YYYY-MM]` |
