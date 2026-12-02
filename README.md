# pdd-logistics

> 首次使用：先看 `examples/quickstart.json`，或跑 `node run.mjs --check`。

拼多多多店铺物流设置 skill。

已实现：
- `freight-create`：新建运费模板（按件计费）
- `address-list`：退货地址只读列表
- `address-create`：退货地址新增（prepare + 用户验证码 → continue）
- `address-edit`：退货地址编辑（完整旧地址匹配 + 验证码 → 回读新地址）
- `bind-products`：商品级退货地址绑定

支持编辑退货地址（`confirmWrite:true`，需验证码）和删除（`confirmDelete:true`；默认地址拒绝删除）；不自动设默认地址。

```bash
node run.mjs logistics-config.json
```

详细说明见 [SKILL.md](SKILL.md)。

## 店铺账本与首次使用

物流地址/模板/绑定操作写 `店铺/<店铺>/<模块>/<YYYY-MM>/操作记录.jsonl`。首次使用必须指定 `ledgerRoot`，未配置返回 `ledger_root_required`，不默认 C 盘；共享配置自动复用。

## 并发

```bash
node run-concurrent.mjs examples/run-concurrent.example.json
```

一个 job 一个 space；`concurrency` 默认全开；同 profile 第 n 个 job 有 `n × staggerMs` 启动错峰；同 goodsId 商品锁串行。
