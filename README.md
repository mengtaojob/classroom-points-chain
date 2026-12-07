# 课堂积分链

`classroom-1` 是一个本地单验证人开发网，测试积分的最小单位和显示单位都是 `point`。Cosmos SDK 的 `bank` 模块管理余额与转账，CometBFT 验证人提议并确认区块。钱包接入 Keplr，区块浏览器读取此节点的实时数据。

链代码以 [Cosmos 官方示例](https://github.com/cosmos/example/tree/d253d9c4452f0352f9d2b10671f24820d6a068e2) 为基础，使用 Cosmos SDK `v0.55.0` 和 CometBFT `v0.40.0`。上游代码许可见 [chain/LICENSE](chain/LICENSE)。[作业官方文档](https://docs.cosmos.network/sdk/latest/learn)。

## 环境依赖

- Go 1.26.5、Node.js 22.12+、npm、`make`、Bash、`jq`。
- 手工体验钱包需要安装 Keplr 扩展的 Chromium 浏览器。

首次下载 Go 依赖时，请使用当前网络可访问的 Go 模块代理。本机使用 `GOPROXY=https://goproxy.cn` 下载了依赖。如果 `go` 未加入 `PATH`，可以通过 `make GO=/绝对路径/go init` 指定 Go 可执行文件。本机验收使用了 `.local/go-1.26.5/go/bin/go`。

## 首次初始化

在项目根目录执行：

```sh
npm ci
make init
```

初始化会编译 `classroomd`，在 `.local/node` 建立创世配置并生成 Alice、Bob 和验证人密钥。Alice 初始有 100 point，Bob 初始为 0，验证人使用独立账户质押 1,000,000 point。重复执行 `make init` 会保留现有数据和测试钱包。

## 日常启动

在两个终端分别运行：

```sh
make start
```

```sh
make web
```

`make start` 直接打开 `.local/node` 中的数据。关闭节点时可按 `Ctrl+C`，下次启动会继续使用原来的链高度、余额和交易记录。

| 服务 | 地址 |
| --- | --- |
| 钱包页面 | `http://127.0.0.1:5173/#wallet` |
| 区块链浏览器 | `http://127.0.0.1:5173/#explorer` |
| CometBFT 本地 RPC | `http://127.0.0.1:26657` |
| Cosmos SDK 本地 REST | `http://127.0.0.1:1317` |

网页使用 Vite 将同源 `/rpc` 和 `/lcd` 请求转发到上述两个本地服务。可先用 `npm run build` 检查类型并构建，再运行 `npm run preview` 查看构建后的页面。

## 用 Keplr 手工跑一笔转账

1. 读取本地测试账户。Alice 的测试助记词只用于导入 Keplr，Bob 的公开地址用于收款。建议用一个独立浏览器配置保存课堂测试钱包。

   ```sh
   jq -r '.mnemonic' .local/node/test-wallets/alice.json
   jq -r '.bob' .local/node/accounts.json
   ```

2. 在 Keplr 中选择导入现有钱包，输入 Alice 的测试助记词，使用默认的 Cosmos 派生路径 `m/44'/118'/0'/0/0`。需要查看或操作 Bob 的钱包时，可用同样方法导入 `.local/node/test-wallets/bob.json` 的助记词。
3. 打开钱包页面，点击「连接 Keplr」，在扩展弹窗中批准添加 `classroom-1` 和连接。核对页面地址与 `jq -r '.alice' .local/node/accounts.json` 一致。
4. 输入 Bob 地址和 `10`，点击「签名并发送」。核对扩展弹窗中的金额和收款地址，再批准签名。网页会显示交易哈希和最终上链结果，默认手续费为 1 point。
5. 点击交易哈希进入区块浏览器。核对交易金额和成功状态，然后点所在区块查看交易列表、提议验证人和提交签名。

测试钱包助记词保存在本机忽略目录 `.local`，请勿提交或分享这些文件。首次验收之后再次转账，会在现有余额基础上继续增减。

## 用命令核对同一笔交易

把 `<交易哈希>` 和 `<区块高度>` 替换成页面显示的值。`0x` 是下面 RPC 查询使用的十六进制前缀。

```sh
curl -fsS http://127.0.0.1:26657/status | jq '.result.sync_info.latest_block_height'
curl -fsS 'http://127.0.0.1:26657/block?height=<区块高度>' | jq '.result.block.header'
curl -fsS 'http://127.0.0.1:26657/tx?hash=0x<交易哈希>' | jq '.result | {hash,height,code:(.tx_result.code // 0)}'
curl -fsS 'http://127.0.0.1:26657/validators?height=<区块高度>' | jq '.result.validators'
bob=$(jq -r '.bob' .local/node/accounts.json)
curl -fsS "http://127.0.0.1:1317/cosmos/bank/v1beta1/balances/$bob/by_denom?denom=point" | jq '.balance'
```

## 本机验收记录

这次自动验收在 Chromium 中接入了一个调用接口与 Keplr 兼容的测试签名器。签名器使用本地生成的 Alice 测试密钥，钱包页面把签好的交易广播到了实际运行的 `classroom-1`。安装、导入和批准真实 Keplr 扩展弹窗的步骤可按上文手工演示。

| 项目 | 实测 |
| --- | --- |
| 交易哈希 | `BAACBD04DC98247200147916729DDDD749DF3F24A1796A805C7F28A1E8CE9A67` |
| 所在区块与执行状态 | `#31`，`code=0` |
| 区块哈希 | `CC98230048402C6D5B37401F08FC0AD704D5EE28E9FEC19E45F722A5FEEA049D` |
| 余额 | Bob `0 → 10 point`，Alice `100 → 89 point`（转账 10、手续费 1） |
| 验证人 | `E6E5912520957D55F27F1162C65A42FD808D1F92`，是第 31 块提议者，提交签名可查 |
| 续跑 | 出块高度从 28 增至 30。重启前为 38，重启后查到 42，原交易和余额仍可查询。 |

区块浏览器通过哈希查到了同一笔交易，并显示转账金额、执行结果和区块详情。上述哈希和区块高度对应本次初始化出的本地数据。
