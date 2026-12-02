---
name: pdd-logistics
description: 拼多多多店铺「物流设置」：运费模板新建（freight-create）、退货地址列表/新增/编辑（address-list/address-create/address-edit）、商品级退货地址绑定（bind-products）。运费模板按件计费；退货地址新增需用户把手机验证码发给 skill；绑定只绑已有地址。默认只读，写入必须 confirmWrite。Use when 用户要新建拼多多运费模板、查看/新增退货地址，或新商品上架后绑定商品退货地址。Negative：不做模板编辑/删除/批量套用、不做按重量计费、编辑地址需 confirmWrite 且要手机验证码；删除地址需 confirmDelete 且不能删默认地址；不自动设默认地址；不代登录。
---

# pdd-logistics — 物流设置

一个 skill，三个已实现能力：

- `freight-create`：新建运费模板
- `address-list` / `address-create` / `address-edit`：退货地址查看/新增/编辑
- `bind-products`：商品级退货地址绑定

## 首次使用（30 秒）

1. 自检：`node run.mjs --check`；也可以 `node run.mjs --check config.json`。
2. 店铺：`shops` 可以只写店名。按 `storesConfig` → `PDD_STORES_CONFIG` → `~/.config/pdd/stores.json` → `<recordRoot|root>/_stores.json` 精确解析 profile；解析不到会列出可用 `shop → profile` 并 exit 3。
- `bind-products` 只给 `goodsIds` 时 `shops` 可省略：按账本索引自动分店；未建档返回 `unknown_shop`。
3. 最小只读：复制 `examples/quickstart.json`，填店铺名/目录。
4. 先只读跑一遍，确认清单后再加 `confirm*` 做写操作。

## freight-create

- 模板名
- 发货地省/市/区（CSD 级联逐列 DOM click）
- 自定义模板 / 默认 29 区包邮
- 默认 5 个不配送区；custom 可加额外地区（自动选默认原因）
- custom 只接受会进入「不配送区域」的地区；进入「买家付运费区域」的地区直接报错
- 可选买家付运费区域，按件
- 提交确认 + 回读列表

## address-list

只读列出退货地址：收件人、手机号、地区、详细地址、是否默认。

## address-create

两阶段：
1. prepare：填表 + 获取验证码 → `needs.phone_code` + `flowId`
2. continue：用户给验证码 → 填码 → 确认 → 回读

- 新增默认不设默认
- 创建时不删除/不编辑既有地址
- 验证码不落日志/report

## address-edit

两阶段，和新增一致：

1. prepare：按完整旧地址匹配行 → 点「编辑」→ 改字段 → 获取验证码 → `needs.phone_code` + `flowId`
2. continue：用户给验证码 → 填码 → 确认 → 回读新地址

配置：

```json
{
  "mode": "address-edit",
  "recordRoot": "<记录目录>",
  "ledgerRoot": "<店铺运营日志>",
  "confirmWrite": true,
  "shops": ["<店铺A>"],
  "address": {
    "name": "<旧收件人>",
    "phone": "<旧手机号>",
    "region": {"province": "<省>", "city": "<市>", "district": "<区>"},
    "detail": "<旧详细地址>"
  },
  "changes": {
    "name": "<新收件人>",
    "phone": "<新手机号>",
    "region": {"province": "<省>", "city": "<市>", "district": "<区>"},
    "detail": "<新详细地址>"
  }
}
```

- `address` 是旧地址完整指纹，必须能精确匹配一条退货地址
- `changes` 至少一项；未传的字段沿用旧值
- 不修改默认地址状态
- 旧地址匹配不到 → `address_not_found_for_edit`
- 编辑后回读新地址；改了姓名/手机/详细地址时，旧地址不应再存在

## address-delete

- 需要完整地址：收件人/手机号/省市区/详细地址
- 必须 `confirmDelete:true`
- 默认地址拒绝删除
- 只删除精确匹配的一条；找不到就停
- 删除后回读列表

## bind-products

- 目标地址必须是已有退货地址
- 如商品退货页还没有该指定地址，先「添加指定地址」选中它
- 再按 goods_id 查询商品、勾选、确认添加
- 回读目标地址卡片
- 先按商品 ID 查“已绑定商品”详情；全部已绑返回 `alreadyBound:true`，只对缺失商品走添加
- 只绑定，不改其他地址/默认

```json
{
  "mode": "bind-products",
  "recordRoot": "<记录目录>",
  "confirmWrite": true,
  "shops": [{ "shop": "<店铺A>", "profile": "<profile-A>" }],
  "address": { "name": "<收件人A>", "phone": "<手机号A>" },
  "goodsIds": ["<商品ID-A>"]
}
```

## 用法

```bash
node run.mjs logistics-config.json
```

## 状态

- `done`：成功
- `needs`：等用户验证码（`needs.code=phone_code`）
- `failed`：失败
- exit：3 预检 / 4 needs / 5 failed / 0 done

## 空间

- 只用 `pdd-logistics-*` 专用空间
- 状态：`~/.pdd-logistics-spaces.json`
- 不碰用户 `店铺-*`

## 测试

- 运费模板：上海市/黄浦区，青海 2/10/1/5，26.8s，回读按件计费，已删测试模板
- 退货地址：<收件人A> / <手机号A> / 广东广州白云 / <详细地址A>
  - 正常地址「<收件人A>」验证码提交成功，列表 5 条，未设默认
- 非规范测试地址会触发「地址不符合规范，是否确认提交」二次确认；已加兜底处理，正常地址不触发
- 商品绑定：
  - 授权商品 `<商品ID-A>`，绑定到「<收件人A>」
  - 卡片显示「已绑定1件商品」
  - 详情显示「共1件」，商品 ID <商品ID-A>，销售中
  - 重复跑识别 alreadyBound，20.8s，exit 0
  - 已选商品 (1)

## custom 实测

- 广西：默认 5 + 广西，成功，23.4s，回读模板；测试模板已删
- 青海：平台把青海移入「买家付运费区域」，skill 报 `custom_region_became_paid:青海`，不创建模板

## delete 实测

- 用不存在的地址测守卫：`address_not_found_for_delete`，未删除任何真实地址
- 真实删除成功：<收件人A>地址，10.6s，列表 5→4，默认地址未变
- 平台前置：地址若被设为「指定退回地址」且绑定商品，需先把商品移到其他地址并从商品退货页删除指定地址，之后才能删地址

## 待实现

- `notDeliver.mode=none/custom`
- 按重量计费
- 指定条件包邮

## 店铺账本与首次使用

物流地址/模板/绑定操作写 `店铺/<店铺>/<模块>/<YYYY-MM>/操作记录.jsonl`。首次使用必须指定 `ledgerRoot`，未配置返回 `ledger_root_required`，不默认 C 盘；共享配置自动复用。
- `address-list` 未配置 `ledgerRoot` 时只打印 warning 并跳过 shop ledger；写模式才返回 `ledger_root_required`。

## 前置

- Windows + ego-browser + Node.js
- 店铺 profile 已登录
- 首次使用配置 `ledgerRoot`

## 地址与模板边界

- 改地址优先用 `address-edit`；删除被绑定的指定地址仍需先解绑商品，不能直接删。
- 验证码过期/填错：重新跑 prepare 重新获取；验证码不落日志/report。
- `custom` 只接受进入「不配送区域」的地区；进入「买家付运费区域」会报 `custom_region_became_paid`，不创建模板。

## 并发

```bash
node run-concurrent.mjs config.json
```

- `profile` = 店铺登录身份；`space` = 并发单位；`page` = space 内操作页。
- 一个并发 job 必须独占一个 `space + page`；同一 space 内的标签页不并发。
- 同一个 profile 可以并发，但每个 job 用独立 space；不同 profile 天然独立。
- 同 profile 的 space/page 创建阶段按 profile 文件锁串行，page 就绪后再并发执行。
- 同一个 `goodsId` 加商品锁，禁止两个 job 同时绑定同一商品；运费模板/退货地址按各自名称或 ID 串行。
- 并发临时 space 默认任务结束 `finish({keep:[]})` 清理；需要保留时在 job 里设 `cleanupSpace:false`。
- 强杀/崩溃恢复：每个临时 space 登记到 `_runs/<batch>/job-N.space.json`；独立 watchdog 在父进程退出后按登记清理，启动时清扫超过 15 分钟的同类僵尸 space。
- runner 商品锁记录持有进程 pid/host；强杀后下一次同商品任务立即回收锁，不再等 180 秒。watchdog 首次清理成功即退出，只有 space 未创建或清理报错才重试。
- 管理命令：`node space.mjs list` 查看 space；`node space.mjs clean <spaceId|spaceName>` 精确清理；`node space.mjs sweep [minAgeMin]` 清扫僵尸 space。只清 `ownership=agent`。
- 自测：`node cleanup-self-test.mjs [profile]`；不打开商品页，只验证死锁回收、临时 space 创建/清理。
- watchdog 自测：`node watchdog-self-test.mjs`；验证父进程强杀后清理请求正确，以及 `run.done` 时不误清理。
- 超时：`jobTimeoutSec` 生效；超时杀进程树、清理登记 space、返回 `job_timeout`。
- 恢复细节见 [references/concurrency-recovery.md](references/concurrency-recovery.md)。同机活锁不会按时间误删。
- 每个 job 独立 `runId`/结果路径，失败不伪造成功。

### 并发参数与产物

| 键 | 默认 | 说明 |
|---|---|---|
| `concurrency` | `jobs.length`（不配=全开） | 全局同时跑的 job 数 |
| `staggerMs` | `2000` | 同 profile 第 n 个 job 启动前等待 `n × staggerMs` |
| `jobTimeoutSec` | `0`（**run-concurrent 不超时**） | 超时杀进程树、清理 space、返回 `job_timeout`；建议写操作显式设 220，读设 180 |
| `staleSpaceMinAgeMs` | `max(15min, jobTimeoutSec×2)` | 启动扫僵尸 space 的年龄阈值 |
| `cleanupSpace` | `job.cleanupSpace !== false` | 本 skill 允许 job 设 `cleanupSpace:false` 保留临时 space |

`run-concurrent` 产物：

```text
_runs/concurrent-<stamp>-<pid>/concurrent-report.json
_runs/<runId>/<shop>.json
run.done
stdout: CONCURRENT_ITEM= / CONCURRENT_REPORT=
```

`concurrent-report.json` 的 `results[]` 含 `requested/before/after/message/wallSec`。

退出码：`job_timeout` / `rate_limited` 按 `failed` 处理，exit 5；`rate_limited` 不自动重试。

## 多店铺约定

- 一个 `profile` 只对应一个店铺，`profile` 是唯一身份。
- `shop` 只用于展示和账本/产物目录，不用于定位登录态。
- 配置必须显式给 `{ shop, profile }`，不按店铺名猜 profile。
- 登录、space、操作都按 profile 隔离。
- profile 缺失/失效 → `shop_not_logged_in` / `login_required`，不自动映射。
- 账本/产物路径按 shop 分：`<root>/<shop>/...`。

## 退出码

- 0 完成/预览；3 预检；4 needs；5 failed。
- 同批既有 failed 又有 needs 时，退出码按 failed=5 优先。
