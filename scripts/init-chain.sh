#!/usr/bin/env bash
set -euo pipefail
umask 077

node=$1
home=$2
parent=$(dirname "$home")
mkdir -p "$parent"

if ! mkdir "${home}.init-lock" 2>/dev/null; then
  echo '另一个初始化进程正在运行。' >&2
  exit 1
fi

stage=''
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

stage=$(mktemp -d "${home}.init.XXXXXX")
mkdir "$stage/test-wallets"

chain() {
  "$node" "$@" --home "$stage"
}

chain init classroom-validator --chain-id classroom-1 --default-denom point >/dev/null 2>"$stage/init.log"
chain config set client chain-id classroom-1
chain config set client keyring-backend test
chain config set client node tcp://127.0.0.1:26657

for account in alice bob validator; do
  chain keys add "$account" --keyring-backend test --output json >"$stage/test-wallets/$account.json"
done

alice=$(jq -er '.address' "$stage/test-wallets/alice.json")
bob=$(jq -er '.address' "$stage/test-wallets/bob.json")
validator=$(jq -er '.address' "$stage/test-wallets/validator.json")

genesis="$stage/config/genesis.json"
jq '.app_state.bank.denom_metadata = [{
      description: "课堂积分链本地测试积分", denom_units: [{denom: "point", exponent: 0, aliases: []}],
      base: "point", display: "point", name: "Classroom Point", symbol: "POINT"
    }]' "$genesis" >"$genesis.tmp"
mv "$genesis.tmp" "$genesis"

chain genesis add-genesis-account "$alice" 100point
chain genesis add-genesis-account "$bob" ''
chain genesis add-genesis-account "$validator" 2000000point
chain genesis gentx validator 1000000point --chain-id classroom-1 --keyring-backend test \
  --moniker classroom-validator --ip 127.0.0.1
chain genesis collect-gentxs >/dev/null 2>>"$stage/init.log"
chain genesis validate-genesis

jq -n --arg alice "$alice" --arg bob "$bob" '{alice: $alice, bob: $bob}' >"$stage/accounts.json"
touch "$stage/initialized"
mv "$stage" "$home"
stage=''
printf '链已初始化。Alice %s\nBob %s\n接下来运行 make start。\n' "$alice" "$bob"
