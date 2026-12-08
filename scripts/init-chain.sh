#!/usr/bin/env bash
set -euo pipefail
# 初始化会生成测试助记词，默认只允许当前用户读取新建文件。
umask 077

# make init 依次传入 classroomd 可执行文件和最终的节点数据目录。
node=$1
home=$2
parent=$(dirname "$home")
mkdir -p "$parent"

# 用独占创建的目录给同一个初始化目标加锁，避免两个进程同时写入。
if ! mkdir "${home}.init-lock" 2>/dev/null; then
  echo '另一个初始化进程正在运行。' >&2
  exit 1
fi

# 暂存目录路径，成功迁移到 home 后清空。
stage=''
# 脚本退出时释放锁，并删除尚未迁移的临时节点目录。
cleanup() {
  if [[ -n $stage ]]; then
    rm -rf -- "$stage"
  fi
  rmdir "${home}.init-lock"
}
trap cleanup EXIT

if [[ -f "$home/initialized" ]]; then
  echo '课堂积分链已经初始化。使用 make start 启动现有数据。'
  exit 0
fi
if [[ -e $home ]]; then
  echo "已有链目录 $home，请检查该目录后再初始化。" >&2
  exit 1
fi

# 先在目标旁边完成初始化，校验通过后再把完整目录迁移到 home。
stage=$(mktemp -d "${home}.init.XXXXXX")
mkdir "$stage/test-wallets"

# 把传入的子命令和参数原样交给 classroomd，并统一指向暂存目录。
chain() {
  "$node" "$@" --home "$stage"
}

# 链 ID、积分单位和 RPC 地址要与 web/src/chain.ts 的 Keplr 配置一致。
chain init classroom-validator --chain-id classroom-1 --default-denom point >/dev/null 2>"$stage/init.log"
chain config set client chain-id classroom-1
chain config set client keyring-backend test
chain config set client node tcp://127.0.0.1:26657

# Alice 和 Bob 用于演示转账，独立的 validator 账户用于创世质押。
for account in alice bob validator; do
  chain keys add "$account" --keyring-backend test --output json >"$stage/test-wallets/$account.json"
done

alice=$(jq -er '.address' "$stage/test-wallets/alice.json")
bob=$(jq -er '.address' "$stage/test-wallets/bob.json")
validator=$(jq -er '.address' "$stage/test-wallets/validator.json")

# 定义 bank 模块的积分元数据，point 是最小单位，指数 0 表示没有小数位。
genesis="$stage/config/genesis.json"
jq '.app_state.bank.denom_metadata = [{
      description: "课堂积分链本地测试积分", denom_units: [{denom: "point", exponent: 0, aliases: []}],
      base: "point", display: "point", name: "Classroom Point", symbol: "POINT"
    }]' "$genesis" >"$genesis.tmp"
mv "$genesis.tmp" "$genesis"

# 写入初始账户余额，再通过 gentx 为单验证人绑定节点共识密钥并质押 100 万 point。
chain genesis add-genesis-account "$alice" 100point
chain genesis add-genesis-account "$bob" ''
chain genesis add-genesis-account "$validator" 2000000point
chain genesis gentx validator 1000000point --chain-id classroom-1 --keyring-backend test \
  --moniker classroom-validator --ip 127.0.0.1
chain genesis collect-gentxs >/dev/null 2>>"$stage/init.log"
chain genesis validate-genesis

# accounts.json 只汇总演示用公开地址，initialized 是 make start 检查的完成标记。
jq -n --arg alice "$alice" --arg bob "$bob" '{alice: $alice, bob: $bob}' >"$stage/accounts.json"
touch "$stage/initialized"
mv "$stage" "$home"
stage=''
printf '链已初始化。Alice %s\nBob %s\n接下来运行 make start。\n' "$alice" "$bob"
