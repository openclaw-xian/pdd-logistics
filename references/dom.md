# DOM 契约

## 运费模板列表

URL：`https://mms.pinduoduo.com/orders/order/carriage/list`

- 新建按钮：`button` 文本「新建运费模板」
- 模板行：`tr` 文本含「按件计费 / 按重量计费」
- 操作：复制 / 编辑 / 删除 / 使用情况

## 新建运费模板

URL：`https://mms.pinduoduo.com/orders/order/carriage/add`

- 模板名称：可见 `input`，placeholder「请输入」
- 发货地：`input` placeholder 含「省/市/区」
  - 级联列：`ul.CSD_menuUl_5-193-0`
  - 选项：`li.CSD_menuItem_5-193-0`
  - **必须对每列 li 做 DOM click**；鼠标点文本会关下拉
- 模板类型：默认「自定义模板」
- 包邮区域：默认 29 区；取消某区会自动进「不配送区域」
- 买家付运费：按钮「设置指定区域运费」
  - 弹层地区：台湾/澳门/香港/新疆/西藏/青海/宁夏/内蒙古/甘肃
  - 选中后新增一行，计费方式：按件数 / 按重量
  - 按件字段：件内 / 元 / 每增加 / 件 / 增加运费 / 元（最后 4 个可见 text input）
  - 指定条件包邮：未实现
- 顺丰包邮：label/span 文本含「使用顺丰包邮」
- 不配送区域：默认香港/澳门/台湾/西藏/新疆；原因默认
- 提交：`button` 文本「提交」→ 弹窗「确认提交」

## 退货地址（待实现）

URL：`https://mms.pinduoduo.com/orders/order/carriage/addressManagement`

- 退货地址区第三个「新建」
- 表单：收件人 / 选择地区 / 详细地址 / 手机号 / **手机验证码** / 电话号码 / 设为默认 / 确认 / 取消
- 新增和编辑都需要手机验证码
- 地址无稳定 ID，用完整地址指纹 + 列表编号区分

## 商品退货地址（待实现）

URL：`https://mms.pinduoduo.com/aftersales/setup?tab=3`

- 默认地址 / 指定地址
- 绑定商品
