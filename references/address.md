# 退货地址 address

## 页面

- 地址管理：`https://mms.pinduoduo.com/orders/order/carriage/addressManagement`
- 商品退货地址：`https://mms.pinduoduo.com/aftersales/setup?tab=3`

地址管理页分三块：

1. 电子面单发货地址（不做）
2. 在线下单发货地址（不做）
3. 退货地址

## 新增表单

- 收件人：input placeholder `请填写发件人姓名`
- 选择地区：CSD 级联，input placeholder `请选择`
- 详细地址：textarea placeholder `详细街道地址`
- 手机号码：input placeholder `请输入11位手机号`
- 手机验证码：`请输入手机验证码`
- 获取验证码：按钮/文本
- 电话号码：区号/电话号/分机号（可选）
- 设为默认：checkbox
- 确认 / 取消

## 两阶段

### prepare
- 填表
- 点获取验证码
- 页面保持打开
- 返回 `status:"needs"`、`needs.code:"phone_code"`、`flowId`
- flow 文件：`<recordRoot>/_flows/<flowId>.json`
- 不 finish 空间

### continue
- 用户发验证码
- 同空间同页面找 `新增退货地址` / `编辑退货地址`
- 填验证码
- 点确认
- 若出现「地址不符合规范，是否确认提交」→ 再点「确认提交」
- 回读列表，确认 name + phone 出现
- 不写验证码到日志/report

## 地址删除

`address-delete`：
- 完整地址匹配 + `confirmDelete:true`
- 默认地址拒绝
- 行内「删除」→ 弹「确定删除此地址？」→ 必须点「确定删除」
- 找不到就停

平台前置：

如果地址已作为「指定退回地址」并绑定商品，不能直接删。需要：

1. 商品退货页把商品移到其他退货地址
2. 删除该「指定退货地址」卡片
3. 再到地址管理删除地址

否则平台提示：

> 该退货地址已设置为指定退回地址，请将该地址绑定的商品移动到其他退货地址并删除指定地址，才可删除该退货地址

## 坑

- 编辑和新增都需要手机验证码
- 地址无稳定 ID，必须用完整地址指纹
- 同名/同手机号可能重复；不能按名字自动删
- 正常地址不会弹「不符合规范」；测试地址可能弹，需二次确认
- 默认地址只能一个，skill 不自动改
