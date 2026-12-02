# Changelog

## 0.3.28 — 2026-12-02

- 修复 `address-edit` 验证：旧详细地址是新地址前缀时，不再把同一行误判为旧地址仍存在。
- 修复 continue 复用 space 时 `ensurePage()` 跳到 `about:blank` 导致 `shop_mismatch`。
- 验证码发送判断兼容“验证码已发送”“11/11”倒计时、重新获取等平台文案。

## 0.3.27 — 2026-12-02

- 新增 `address-edit`：完整旧地址匹配 → 编辑弹窗 → 验证码 prepare/continue → 回读新地址；`confirmWrite:true`，不改默认地址。

## 0.3.26 — 2026-12-01

- 并发文档补齐：参数表、并发产物、job_timeout/rate_limited 退出码；README 加 run-concurrent 入口；示例补 staggerMs/jobTimeoutSec。无代码逻辑变更。

## 0.3.25 — 2026-11-30

- 索引 `updateIndex` 加共享锁，避免并发丢更新。

## 0.3.24 — 2026-11-30

- `bind-products` 只给 `goodsIds` 时按账本索引自动分店；`--check` 同步解析；并发汇总补 `requested/before/after/message`。

## 0.3.23 — 2026-11-30

- `--check` 输出 stores 候选路径；未给 shops 且无映射时给 `stores_not_configured` warning。

## 0.3.22 — 2026-11-30

- `storesConfig` 读取错误不再静默：显式来源报 `stores_config_invalid` exit 3；默认来源只 warning。

## 0.3.21 — 2026-11-30

- 退出码统一：同批既有 failed 又有 needs 时，failed=5 优先。

## 0.3.20 — 2026-11-30

- 新增 `stores.mjs`：`shops` 可只写店名，按 `storesConfig` 等显式映射精确解析 profile；未知店名 exit 3。新增 `check.mjs` 与 `node run.mjs --check`；补 `examples/quickstart.json`。

## 0.3.19 — 2026-11-30

- `address-list` 只读模式不再强制 `ledgerRoot`：缺失时 warning 并跳过 shop ledger；写模式仍 exit 3。`readConfig` 区分 ENOENT。主示例补 `ledgerRoot`。实测无共享账本跑 address-list exit 0。

## 0.3.18 — 2026-11-30

- 配置读取去 BOM；缺文件/JSON 错误改为单行提示 exit 2。补 `examples/run-concurrent.example.json` 和恢复文档链接；修正并发段“同一条商品/计划”的物流措辞。

## 0.3.17 — 2026-11-30

- 新增 `watchdog-self-test.mjs`：fake 父进程强杀和 `run.done` 两种场景，验证登记表读取、清理请求、`attempts=1`。

## 0.3.16 — 2026-11-30

- 修复活锁误删：同机持有 PID 活着时不再按 TTL/年龄过期。run-concurrent 执行 jobTimeoutSec；超时杀进程树、清理登记 space、返回 job_timeout。

## 0.3.15 — 2026-11-30

- 新增 `cleanup-self-test.mjs`：不打开商品页，只验证死锁回收、临时 space 创建/清理。

## 0.3.14 — 2026-11-30

- 新增 `space.mjs`：list / clean / sweep；补 `references/concurrency-recovery.md`。登录失效统一为 `login_required`，实测返回 `login_required:.../login/...`。

## 0.3.13 — 2026-11-30

- run-concurrent 商品锁写入 pid/host；强杀后下一次同商品任务立即回收，不再等 180 秒。watchdog 首次清理成功即退出；无 owner 的旧锁 60 秒视为残留。

## 0.3.12 — 2026-11-30

- 并发异常恢复：run-concurrent 为每个临时 space 写登记表；独立 watchdog 在父进程被强杀后按登记清理；启动时清扫超过 15 分钟的僵尸 space。实测两 job address-list 5 秒 SIGTERM 强杀后两个 space 均清理。

## 0.3.11 — 2026-11-30

- bind-products 先查“已绑定商品”详情：placeholder 兼容「请输入商品名称或ID」；全部已绑返回 alreadyBound:true，只对缺失商品添加。
- 实测 1021620591860/1021618354254/1021616324527 均 alreadyBound:true，无重复绑定。

## 0.3.10 — 2026-11-30

- 新增 run-concurrent：job 级并发，一 job 一 space + 一 page。
- worker-logistics/address 支持并发 spaceName、按 profile 创建锁、page 就绪校验、cleanupSpace 清理。
- run.mjs 支持 CFG.runId，避免并发 job 结果目录撞车。
- 同 goodsId 并发 job 加文件锁串行。
- 实测同 profile 两个 address-list 并发：2/2 done，临时 space 已清理。

## 0.3.9 — 2026-11-28

- README 与 SKILL 删除地址能力对齐。
- 补前置、地址修改成本、验证码重试、custom 地区边界。

## 0.3.8 — 2026-11-28

- 修复文档乱码：needs/notDeliver 被吞掉的 n 和反引号补回。
- README 删除地址能力与 SKILL 对齐。

## 0.3.7 — 2026-11-27

- 接入店铺级账本：`店铺/<店铺>/<address|freight|bind>/<YYYY-MM>/操作记录.jsonl`。
- 首次使用必须指定 `ledgerRoot`，未配置返回 `ledger_root_required`。
- 读取共享账本配置，不默认 C 盘。

## 0.3.0 — 2026-11-23

- `bind-products`：商品级退货地址绑定
  - 目标地址不存在时先「添加指定地址」
  - 商品 ID 查询 → 勾选 → 确认添加
  - 回读目标地址卡片
- live 测试：授权商品 `<商品ID-A>` 绑定到「<收件人A>」；卡片显示已绑定1件商品，查看详情共1件。
- 重复跑：商品已在目标地址，自动读详情识别 `alreadyBound:true`，20.8s，exit 0。
- 按用户决定，不做 address-edit；地址修改直接新增。

## 0.2.0 — 2026-11-23

- `address-list`：退货地址只读列表。
- `address-create`：prepare 获取验证码 → needs.phone_code → continue 填码确认。
- 地址新增默认不设默认、不删除、验证码不落盘。
- live 测试：<收件人A> / <手机号A> / 广东广州白云 / <详细地址A>；列表 5 条，未设默认。

## 0.1.0 — 2026-11-23

- `freight-create`：模板名、发货地级联、默认不配送区域、买家付运费按件、提交确认、列表回读。
- live 测试：上海市/黄浦区、青海 2/10/1/5，26.8s。
