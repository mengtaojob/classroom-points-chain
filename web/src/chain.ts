import { fromBase64, fromBech32, toBase64, toHex } from "@cosmjs/encoding";
import { SigningStargateClient } from "@cosmjs/stargate";
import type { ChainInfo, Keplr } from "@keplr-wallet/types";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { TxBody, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx";

// 链 ID 对应 init-chain.sh 的创世配置，签名时也用它指定目标链。
export const chainId = "classroom-1";
// 对应课堂节点使用的 Cosmos SDK 默认 Bech32 账户地址前缀。
const prefix = "cosmos";
// 对应创世配置的 bank.denom_metadata：最小单位是 point，没有小数位。
const currency = {
  coinDenom: "POINT",
  coinMinimalDenom: "point",
  coinDecimals: 0,
};
// 注册到 Keplr 的本地测试网配置。RPC 和 REST 地址对应课堂节点的监听地址。
const chainInfo: ChainInfo = {
  chainId,
  chainName: "课堂积分链",
  rpc: "http://127.0.0.1:26657",
  rest: "http://127.0.0.1:1317",
  bip44: { coinType: 118 }, // 使用 Cosmos 的 BIP-44 派生路径。
  bech32Config: {
    bech32PrefixAccAddr: prefix,
    bech32PrefixAccPub: `${prefix}pub`,
    bech32PrefixValAddr: `${prefix}valoper`,
    bech32PrefixValPub: `${prefix}valoperpub`,
    bech32PrefixConsAddr: `${prefix}valcons`,
    bech32PrefixConsPub: `${prefix}valconspub`,
  },
  currencies: [currency],
  feeCurrencies: [
    {
      ...currency,
      // Keplr 的手续费档位。页面自己的转账手续费在 signTransfer 中指定。
      gasPriceStep: { low: 0.000005, average: 0.00001, high: 0.00002 },
    },
  ],
  stakeCurrency: currency,
  isTestnet: true,
};

// CometBFT /status 的节点、同步和验证人字段，用于顶部网络状态。
export type NodeStatus = {
  node_info: { network: string; moniker: string };
  sync_info: { latest_block_height: string };
  validator_info: { address: string; voting_power: string };
};

// CometBFT /block 的区块数据，用于区块列表和详情。txs 是 Base64 编码的交易列表。
export type Block = {
  block_id: { hash: string };
  block: {
    header: {
      height: string;
      time: string;
      proposer_address: string;
      last_block_id: { hash: string };
    };
    data: { txs: string[] | null };
  };
};

// CometBFT /commit 的提交签名，用于详情页显示为该块投票的验证人。
type Commit = {
  signed_header: {
    commit: {
      signatures: { validator_address: string; block_id_flag: number }[];
    };
  };
};

// CometBFT /tx 返回的原始交易和链上执行结果，tx 为 Base64 编码。
type RpcTransaction = {
  hash: string;
  height: string;
  tx: string;
  tx_result: { code?: number; log?: string };
};

// 前端使用的交易详情，amounts 来自解析出的 bank 模块 MsgSend 消息。
export type Transaction = {
  hash: string;
  height: string;
  code: number;
  log?: string;
  amounts: { sender: string; recipient: string; amount: string }[];
};

// auth 模块返回的账户编号和交易序号，供 Keplr 构造签名内容。
type Account = { account_number?: string; sequence?: string };
// CometBFT JSON-RPC 响应结构，result 是业务数据，error 是节点报错。
type RpcResponse<T> = {
  result?: T;
  error?: { message: string; data?: unknown };
};

/**
 * 向同源节点代理请求 JSON，统一处理 HTTP 错误和 8 秒超时。
 * @typeParam T 接口约定的 JSON 响应结构。
 * @param path 请求路径，包含 Vite 配置中的 `/rpc` 或 `/lcd` 前缀。
 * @param options 可选的请求设置，广播交易时传入 POST 方法、请求头和请求体。
 */
async function fetchJson<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...options,
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok)
    throw new Error(
      `节点请求失败（HTTP ${response.status}）。请确认本地链已启动。`,
    );
  return response.json() as Promise<T>;
}

/**
 * 通过 `/rpc` 调用 CometBFT，提取 JSON-RPC 的 result 或抛出节点返回的错误。
 * @typeParam T 该 RPC 方法的 result 数据结构。
 * @param path RPC 路径和查询参数。传空字符串时请求 RPC 根路径。
 * @param options 可选的 fetch 设置，用于提交 JSON-RPC POST 请求。
 */
async function rpc<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetchJson<RpcResponse<T>>(`/rpc${path}`, options);
  if (response.error) {
    const { message, data } = response.error;
    throw new Error(typeof data === "string" ? `${message}：${data}` : message);
  }
  if (response.result === undefined) throw new Error("节点没有返回查询结果。");
  return response.result;
}

/** 读取节点链 ID 和最新区块高度，供页面刷新顶部状态。 */
export const getStatus = () => rpc<NodeStatus>("/status");

/**
 * 读取区块头与原始交易，供区块列表和详情使用。
 * @param height 要查询的区块高度，以十进制字符串传入。
 */
export const getBlock = (height: string) =>
  rpc<Block>(`/block?${new URLSearchParams({ height })}`);

/**
 * 读取指定区块的提交签名，供区块详情显示验证人确认信息。
 * @param height 要查询的区块高度，以十进制字符串传入。
 */
export const getCommit = (height: string) =>
  rpc<Commit>(`/commit?${new URLSearchParams({ height })}`);

/** 读取节点当前返回的验证人地址和投票权，供浏览器概览展示。 */
export const getValidators = () =>
  rpc<{ validators: { address: string; voting_power: string }[] }>(
    "/validators",
  );

/**
 * 通过 Cosmos SDK 的 bank REST 接口查询 point 余额，余额为空时显示为零。
 * @param address 要查询的 Bech32 账户地址。
 */
export async function getBalance(address: string): Promise<string> {
  const response = await fetchJson<{ balance: { amount: string } | null }>(
    `/lcd/cosmos/bank/v1beta1/balances/${encodeURIComponent(address)}/by_denom?denom=point`,
  );
  return response.balance?.amount ?? "0";
}

/**
 * 校验 Bech32 编码、cosmos 前缀和 20 字节账户地址长度。
 * @param address 来自 Keplr 或收款表单的账户地址。
 */
export function validAddress(address: string): boolean {
  try {
    const decoded = fromBech32(address, 90);
    return decoded.prefix === prefix && decoded.data.length === 20;
  } catch {
    return false;
  }
}

/**
 * 按 CometBFT 的规则计算交易字节的 SHA-256，返回大写十六进制哈希。
 * @param bytes Base64 编码的原始交易，可来自区块列表或刚签名的 TxRaw。
 */
export async function transactionHash(bytes: string): Promise<string> {
  return toHex(
    new Uint8Array(await crypto.subtle.digest("SHA-256", fromBase64(bytes))),
  ).toUpperCase();
}

/**
 * 查询已索引的链上交易，解码其中的 MsgSend 并整理发送人、收款人和金额。
 * @param hash 64 位十六进制交易哈希，调用时省略 RPC 所需的 0x 前缀。
 */
export async function getTransaction(hash: string): Promise<Transaction> {
  const raw = await rpc<RpcTransaction>(
    `/tx?${new URLSearchParams({ hash: `0x${hash}` })}`,
  );
  const body = TxBody.decode(TxRaw.decode(fromBase64(raw.tx)).bodyBytes);
  const amounts = body.messages
    .filter((message) => message.typeUrl === "/cosmos.bank.v1beta1.MsgSend")
    .map(({ value }) => {
      const transfer = MsgSend.decode(value);
      return {
        sender: transfer.fromAddress,
        recipient: transfer.toAddress,
        amount: transfer.amount
          .map(({ amount, denom }) => `${amount} ${denom}`)
          .join(" + "),
      };
    });
  return {
    hash: raw.hash,
    height: raw.height,
    code: raw.tx_result.code ?? 0,
    log: raw.tx_result.log,
    amounts,
  };
}

/**
 * 请求 Keplr 添加课堂链并授予页面访问权限，然后读取当前账户。
 * @param keplr 浏览器扩展注入的 Keplr 接口。
 */
export async function connectWallet(keplr: Keplr) {
  await keplr.experimentalSuggestChain(chainInfo);
  await keplr.enable(chainId);
  return readWallet(keplr);
}

/**
 * 获取当前账户地址和离线签名器，供连接成功及切换账户后使用。
 * @param keplr 已对本页面启用课堂链的 Keplr 接口。
 */
export async function readWallet(keplr: Keplr) {
  const signer = await keplr.getOfflineSignerAuto(chainId, {
    preferNoSetFee: true,
  });
  const [account] = await signer.getAccounts();
  if (!account || !validAddress(account.address))
    throw new Error("Keplr 没有返回有效的钱包地址。");
  return { address: account.address, signer };
}

// 钱包页保留的账户地址与签名器，结构和 readWallet 的返回值一致。
export type Wallet = Awaited<ReturnType<typeof readWallet>>;

/**
 * 先从 auth REST 接口读取签名所需的账户信息，再请 Keplr 签署 bank 模块的 MsgSend，返回广播所需的 TxRaw 字节。
 * @param wallet 发起转账的账户地址和 Keplr 签名器。
 * @param recipient 收款人的 Bech32 账户地址。
 * @param amount 以 point 为单位的正整数金额字符串。
 */
export async function signTransfer(
  wallet: Wallet,
  recipient: string,
  amount: string,
): Promise<Uint8Array> {
  const { address, signer } = wallet;
  const { account } = await fetchJson<{ account: Account }>(
    `/lcd/cosmos/auth/v1beta1/accounts/${address}`,
  );
  const client = await SigningStargateClient.offline(signer);
  const tx = await client.sign(
    address,
    [
      {
        typeUrl: "/cosmos.bank.v1beta1.MsgSend",
        value: MsgSend.fromPartial({
          fromAddress: address,
          toAddress: recipient,
          amount: [{ denom: "point", amount }],
        }),
      },
    ],
    // 页面转账固定使用 200000 gas 上限和 1 point 手续费。
    { gas: "200000", amount: [{ denom: "point", amount: "1" }] },
    "",
    // 账户编号标识链上账户，sequence 是当前交易序号，链 ID 将签名绑定到课堂链。
    {
      accountNumber: BigInt(account.account_number ?? "0"),
      sequence: Number(account.sequence ?? "0"),
      chainId,
    },
  );
  return TxRaw.encode(tx).finish();
}

/**
 * 把签名交易交给 CometBFT 做入池检查。成功时返回哈希，链上执行结果由 waitForTransaction 查询。
 * @param bytes signTransfer 生成的 TxRaw 字节，发送给 RPC 时转为 Base64。
 */
export async function broadcastTransfer(bytes: Uint8Array): Promise<string> {
  const result = await rpc<{ code?: number; log?: string; hash: string }>("", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "broadcast_tx_sync",
      params: { tx: toBase64(bytes) },
    }),
  });
  if (result.code)
    throw new Error(
      `节点拒绝交易（代码 ${result.code}）：${result.log ?? "无错误详情"}`,
    );
  return result.hash;
}

/**
 * 广播后在约 35 秒内轮询交易索引，查到交易后返回区块高度和执行结果。
 * @param hash 待确认交易的十六进制哈希，不含 0x 前缀。
 */
export async function waitForTransaction(hash: string): Promise<Transaction> {
  const deadline = Date.now() + 35_000;
  while (Date.now() < deadline) {
    try {
      return await getTransaction(hash);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 900));
    }
  }
  throw new Error("暂未查到链上结果。请用交易哈希在区块浏览器继续查询。");
}
