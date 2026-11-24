# pdd-logistics

拼多多多店铺物流设置 skill。

已实现：
- `freight-create`：新建运费模板（按件计费）
- `address-list`：退货地址只读列表
- `address-create`：退货地址新增（prepare + 用户验证码 → continue）
- `bind-products`：商品级退货地址绑定

不编辑/删除退货地址，不自动设默认地址。

```bash
node run.mjs logistics-config.json
```

详细说明见 [SKILL.md](SKILL.md)。
