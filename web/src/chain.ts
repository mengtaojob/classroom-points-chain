import { fromBase64, fromBech32, toBase64, toHex } from "@cosmjs/encoding";
import { SigningStargateClient } from "@cosmjs/stargate";
import type { ChainInfo, Keplr } from "@keplr-wallet/types";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { TxBody, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx";

export const chainId = "classroom-1";
const prefix = "cosmos";
const currency = {
  coinDenom: "POINT",
  coinMinimalDenom: "point",
  coinDecimals: 0,
};
const chainInfo: ChainInfo = {
  chainId,
  chainName: "课堂积分链",
  rpc: "http://127.0.0.1:26657",
  rest: "http://127.0.0.1:1317",
  bip44: { coinType: 118 },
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
      gasPriceStep: { low: 0.000005, average: 0.00001, high: 0.00002 },
    },
  ],
  stakeCurrency: currency,
  isTestnet: true,
};

export type NodeStatus = {
  node_info: { network: string; moniker: string };
  sync_info: { latest_block_height: string };
  validator_info: { address: string; voting_power: string };
};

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

type Commit = {
  signed_header: {
    commit: {
      signatures: { validator_address: string; block_id_flag: number }[];
    };
  };
};

type RpcTransaction = {
  hash: string;
  height: string;
  tx: string;
  tx_result: { code?: number; log?: string };
};

export type Transaction = {
  hash: string;
  height: string;
  code: number;
  log?: string;
  amounts: { sender: string; recipient: string; amount: string }[];
};

type Account = { account_number?: string; sequence?: string };
type RpcResponse<T> = {
  result?: T;
  error?: { message: string; data?: unknown };
};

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

async function rpc<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetchJson<RpcResponse<T>>(`/rpc${path}`, options);
  if (response.error) {
    const { message, data } = response.error;
    throw new Error(typeof data === "string" ? `${message}：${data}` : message);
  }
  if (response.result === undefined) throw new Error("节点没有返回查询结果。");
  return response.result;
}

export const getStatus = () => rpc<NodeStatus>("/status");
export const getBlock = (height: string) =>
  rpc<Block>(`/block?${new URLSearchParams({ height })}`);
export const getCommit = (height: string) =>
  rpc<Commit>(`/commit?${new URLSearchParams({ height })}`);
export const getValidators = () =>
  rpc<{ validators: { address: string; voting_power: string }[] }>(
    "/validators",
  );

export async function getBalance(address: string): Promise<string> {
  const response = await fetchJson<{ balance: { amount: string } | null }>(
    `/lcd/cosmos/bank/v1beta1/balances/${encodeURIComponent(address)}/by_denom?denom=point`,
  );
  return response.balance?.amount ?? "0";
}

export function validAddress(address: string): boolean {
  try {
    const decoded = fromBech32(address, 90);
    return decoded.prefix === prefix && decoded.data.length === 20;
  } catch {
    return false;
  }
}

export async function transactionHash(bytes: string): Promise<string> {
  return toHex(
    new Uint8Array(await crypto.subtle.digest("SHA-256", fromBase64(bytes))),
  ).toUpperCase();
}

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

export async function connectWallet(keplr: Keplr) {
  await keplr.experimentalSuggestChain(chainInfo);
  await keplr.enable(chainId);
  return readWallet(keplr);
}

export async function readWallet(keplr: Keplr) {
  const signer = await keplr.getOfflineSignerAuto(chainId, {
    preferNoSetFee: true,
  });
  const [account] = await signer.getAccounts();
  if (!account || !validAddress(account.address))
    throw new Error("Keplr 没有返回有效的钱包地址。");
  return { address: account.address, signer };
}

export type Wallet = Awaited<ReturnType<typeof readWallet>>;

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
    { gas: "200000", amount: [{ denom: "point", amount: "1" }] },
    "",
    {
      accountNumber: BigInt(account.account_number ?? "0"),
      sequence: Number(account.sequence ?? "0"),
      chainId,
    },
  );
  return TxRaw.encode(tx).finish();
}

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
