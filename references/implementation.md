# 实现

## 入口 run.mjs

- 读配置、预检
- 按 mode 选 worker：
  - freight-create → `worker-logistics.mjs`
  - address-list / address-create / address-delete → `worker-address.mjs`
  - bind-products → `worker-bind.mjs`
- 多店顺序
- 生成 per-store wrapper
- 调 ego 
odejs`
- 轮询 result.json
- 汇总 report

## worker-logistics

- `openShop()`：按 profile 找 `pdd-logistics-*` 专用空间，状态文件 `~/.pdd-logistics-spaces.json`
- `templateNames()`：读列表模板行
- `setOrigin()`：三列 `li` DOM click + 回读
- `applyCustomNotDeliver()`：取消包邮 → 检查是否进不配送/买家付运费 → 选默认原因
- `addPaidRegion()`：设置指定区域运费
- `createTemplate()`：查重名 → 填名/发货地/custom/付运费 → 提交 → 确认提交 → 回读
- result：`<recordRoot>/_runs/<runId>/results/<shop>.json`

## worker-address

- `address-list`：读退货地址行
- `address-create`：
  - prepare：填表/获取验证码/写 `_flows/<flowId>.json`/保持页面
  - continue：同页填码/确认/不规范二次确认/回读
- `address-delete`：完整地址匹配 → 删除 → 「确定删除」→ 回读
- result：同上

## worker-bind

- 打开售后设置 → 「设置商品退货地址」
- `findAddressCard()`：按地址文本 y 匹配最近「添加商品」，避免绑错默认地址
- 目标指定地址不存在：添加指定地址 → 选 radio → 继续添加商品
- 商品选择器：按 ID 查询 → 点行左侧勾选 → 确认添加
- 已绑定识别：选择器查不到时打开「查看详情」核对 ID
- result：同上

## 状态

- `done`
- `needs`（电话验证码）
- `failed`
- exit：3 预检 / 4 needs / 5 failed / 0 done

## 关键坑

- 发货地鼠标点选项会关下拉；必须 DOM `li.click()`
- resultPath 不能用正则在 Windows 反斜杠上取父目录；用 `path.dirname`
- 先写 result 再 finish
- 地址 prepare 保持页面，不 finish
- 删除确认必须点「确定删除」
