import type { Keplr } from '@keplr-wallet/types';
import { toBase64 } from '@cosmjs/encoding';
import {
  broadcastTransfer, chainId, connectWallet, getBalance, getBlock, getCommit, getStatus, getTransaction,
  getValidators, readWallet, signTransfer, transactionHash, validAddress, waitForTransaction,
  type Block, type Transaction, type Wallet,
} from './chain';
import './style.css';

declare global {
  // 只有启用 Keplr 扩展的浏览器才会注入该接口。
  interface Window { keplr?: Keplr }
}

/**
 * 按 ID 取得页面控件，并返回调用方指定的元素类型。
 * @param id 对应 web/index.html 的元素 ID。
 */
function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element: ${id}`);
  return node as T;
}

// 集中保存钱包页、区块浏览器和公共状态栏的 DOM 引用。
const ui = {
  wallet: element('wallet'), explorer: element('explorer'), walletTab: element('wallet-tab'),
  explorerTab: element('explorer-tab'), network: element('network-status'), chain: element('chain-label'),
  height: element<HTMLAnchorElement>('latest-height'), connect: element<HTMLButtonElement>('connect'),
  walletAccount: element('wallet-account'), walletStatus: element('wallet-status'),
  walletAddress: element('wallet-address'), balance: element('wallet-balance'),
  send: element<HTMLButtonElement>('send-button'), sendForm: element<HTMLFormElement>('send-form'),
  recipient: element<HTMLInputElement>('recipient'), amount: element<HTMLInputElement>('amount'),
  transfer: element('transfer-result'), search: element<HTMLFormElement>('search-form'),
  txHash: element<HTMLInputElement>('tx-hash'), detail: element('detail'), validators: element('validators'),
  blocks: element('blocks'), blocksStatus: element('blocks-status'),
};

const timeFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium' });
let wallet: Wallet | undefined; // 当前连接账户及其签名器。
let sending = false; // 签名、广播和等待确认期间禁止重复提交。
let connectionVersion = 0; // 只接受最近一次钱包连接或账户读取的结果。
let detailVersion = 0; // 只接受当前详情页的查询结果，切换路由时递增。
let statusLoading = false; // 避免定时轮询和页面切换发起重叠的状态刷新。
let networkReady = false; // 节点可访问且链 ID 匹配时允许发送。
let latestHeight = '0'; // 最近一次状态查询返回的区块高度。
let displayedHeight = '0'; // 浏览器列表已经渲染到的高度，同高度可跳过刷新。

/** 把捕获的 error 转成可显示的文本，兼容 Error 和其他抛出值。 */
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
/** 转义要拼入 innerHTML 的 value，适用于节点返回内容和用户输入。 */
const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character] ?? character);
/** 把地址或哈希 value 转成经过转义的等宽显示片段。 */
const code = (value: string) => `<code>${escape(value)}</code>`;
/** 用十进制区块高度 height 生成 route 识别的区块详情链接。 */
const blockLink = (height: string) => `#explorer/block/${encodeURIComponent(height)}`;
/** 用十六进制交易哈希 hash 生成 route 识别的交易详情链接。 */
const txLink = (hash: string) => `#explorer/tx/${encodeURIComponent(hash)}`;

/** 根据钱包连接、提交进度和节点状态更新转账按钮。 */
function updateSendButton() {
  ui.send.disabled = !wallet || sending || !networkReady;
}

/**
 * 更新钱包连接状态提示。
 * @param message 显示在钱包状态栏的文本。
 * @param failed 是否使用错误样式。
 */
function walletMessage(message: string, failed = false) {
  ui.walletStatus.textContent = message;
  ui.walletStatus.classList.toggle('error', failed);
}

/**
 * 查询并更新钱包余额，等待期间切换账户会丢弃旧结果。
 * @param current 发起查询时保存的钱包对象，用它核对账户是否已切换。
 */
async function updateBalance(current: Wallet) {
  try {
    const balance = await getBalance(current.address);
    if (wallet === current) ui.balance.textContent = `${balance} point`;
  } catch (error) {
    if (wallet === current) ui.balance.textContent = errorText(error);
  }
}

/**
 * 刷新当前钱包、余额和转账按钮状态，供连接按钮与 Keplr 账户切换事件调用。
 * @param requestConnection 为 true 时请求添加链和连接授权，为 false 时读取已授权的当前账户。
 */
async function updateWallet(requestConnection: boolean) {
  const version = ++connectionVersion;
  wallet = undefined;
  ui.connect.disabled = true;
  ui.walletAccount.hidden = true;
  updateSendButton();
  walletMessage(requestConnection ? '请在 Keplr 确认本地链和连接授权…' : '正在读取当前账户…');
  try {
    const keplr = window.keplr;
    if (!keplr) throw new Error('未检测到 Keplr。请安装并启用浏览器扩展后刷新页面。');
    const connected = requestConnection ? await connectWallet(keplr) : await readWallet(keplr);
    if (version !== connectionVersion) return;
    wallet = connected;
    ui.walletAddress.textContent = wallet.address;
    ui.balance.textContent = '正在查询…';
    ui.walletAccount.hidden = false;
    ui.connect.textContent = '重新连接';
    walletMessage('已连接 Keplr。');
    await updateBalance(connected);
  } catch (error) {
    if (version === connectionVersion) {
      ui.connect.textContent = '连接 Keplr';
      walletMessage(errorText(error), true);
    }
  } finally {
    if (version === connectionVersion) {
      ui.connect.disabled = false;
      updateSendButton();
    }
  }
}

/**
 * 在转账结果区域显示签名、广播或确认状态。
 * @param message 要展示的处理进度或结果。
 * @param hash 已计算的交易哈希，留空时省略区块浏览器链接。
 * @param failed 是否使用错误样式。
 */
function transferMessage(message: string, hash = '', failed = false) {
  ui.transfer.hidden = false;
  ui.transfer.innerHTML = `<p${failed ? ' class="error"' : ''}>${escape(message)}</p>${hash ?
    `<p>交易哈希 <a href="${txLink(hash)}">${code(hash)}</a></p>` : ''}`;
}

ui.connect.addEventListener('click', () => { void updateWallet(true); });
window.addEventListener('keplr_keystorechange', () => {
  if (wallet) void updateWallet(false);
});

// 钱包表单提交时依次校验输入、请求签名、广播并等待上链，最后刷新余额。
ui.sendForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const current = wallet;
  if (!current || sending || !networkReady) return;
  const recipient = ui.recipient.value.trim();
  const amount = ui.amount.value.trim();
  if (!validAddress(recipient)) return transferMessage('请输入有效的 cosmos1 收款地址。', '', true);
  if (!/^[1-9]\d{0,17}$/.test(amount)) return transferMessage('请输入正整数金额，最多 18 位。', '', true);

  sending = true;
  updateSendButton();
  let hash = '';
  try {
    transferMessage('请在 Keplr 核对收款地址及金额并批准签名。');
    const signed = await signTransfer(current, recipient, amount);
    // 广播前先计算哈希，等待或请求失败时仍能提供查询链接。
    hash = await transactionHash(toBase64(signed));
    transferMessage('正在广播，等待区块确认…', hash);
    await broadcastTransfer(signed);
    const tx = await waitForTransaction(hash);
    if (tx.code === 0) {
      transferMessage(`交易成功，已确认于区块 #${tx.height}。`, hash);
    } else {
      transferMessage(`区块 #${tx.height} 中的交易执行失败（代码 ${tx.code}）。${tx.log ?? ''}`, hash, true);
    }
    await updateBalance(current);
  } catch (error) {
    transferMessage(errorText(error), hash, true);
  } finally {
    sending = false;
    updateSendButton();
  }
});

/**
 * 生成最近区块列表的一行，展示高度、时间、哈希和交易数。
 * @param block 从 CometBFT 读取的区块数据。
 */
function renderBlockRow(block: Block): string {
  const { height, time } = block.block.header;
  const hash = block.block_id.hash;
  return `<tr><td><a href="${blockLink(height)}">#${escape(height)}</a></td>` +
    `<td>${escape(timeFormat.format(new Date(time)))}</td><td title="${escape(hash)}">${code(`${hash.slice(0, 12)}…`)}</td>` +
    `<td>${block.block.data.txs?.length ?? 0}</td></tr>`;
}

/**
 * 根据最新高度并行查询最近六个区块及当前验证人，更新浏览器概览。
 * @param height 节点状态返回的最新区块高度，使用十进制字符串避免大整数精度丢失。
 */
async function refreshExplorer(height: string) {
  if (height === displayedHeight || height === '0') return;
  const latest = BigInt(height);
  const count = Number(latest < 6n ? latest : 6n);
  const [blocks, validators] = await Promise.all([
    Promise.all(Array.from({ length: count }, (_, index) => getBlock(String(latest - BigInt(index))))),
    getValidators(),
  ]);
  ui.blocks.innerHTML = blocks.map(renderBlockRow).join('');
  ui.blocksStatus.textContent = '';
  ui.validators.innerHTML = validators.validators.map((validator) =>
    `${code(validator.address)} · 投票权 ${escape(validator.voting_power)}`,
  ).join('<br>');
  displayedHeight = height;
}

/** 定时查询节点并核对链 ID，更新顶部状态栏，浏览器可见时同时刷新概览。 */
async function refreshStatus() {
  if (statusLoading) return;
  statusLoading = true;
  try {
    const status = await getStatus();
    if (status.node_info.network !== chainId) throw new Error(`节点链 ID 为 ${status.node_info.network}，预期 ${chainId}。`);
    latestHeight = status.sync_info.latest_block_height;
    ui.chain.textContent = status.node_info.network;
    ui.height.textContent = `#${latestHeight}`;
    ui.height.href = blockLink(latestHeight);
    ui.network.textContent = '节点在线';
    ui.network.dataset.online = 'true';
    networkReady = true;
    if (!ui.explorer.hidden) {
      await refreshExplorer(latestHeight).catch((error) => { ui.blocksStatus.textContent = errorText(error); });
    }
  } catch (error) {
    networkReady = false;
    ui.network.textContent = '节点离线';
    ui.network.dataset.online = 'false';
    ui.blocksStatus.textContent = errorText(error);
  } finally {
    updateSendButton();
    statusLoading = false;
  }
}

/**
 * 生成交易详情，展示链上执行结果、普通转账明细及所属区块链接。
 * @param tx getTransaction 整理后的交易数据。
 */
function renderTransaction(tx: Transaction): string {
  const transfers = tx.amounts.map(({ sender, recipient, amount }) =>
    `<li><strong>${escape(amount)}</strong><p>${code(sender)} → ${code(recipient)}</p></li>`,
  ).join('');
  return `<h3>交易详情</h3><dl><dt>交易哈希</dt><dd>${code(tx.hash)}</dd>` +
    `<dt>所在区块</dt><dd><a href="${blockLink(tx.height)}">#${escape(tx.height)}</a></dd>` +
    `<dt>状态</dt><dd${tx.code ? ' class="error"' : ''}>${tx.code ? `失败（代码 ${tx.code}）` : '成功'}</dd></dl>` +
    (tx.log && tx.code ? `<p class="error">${escape(tx.log)}</p>` : '') +
    (transfers ? `<ul>${transfers}</ul>` : '<p>此交易没有普通转账消息。</p>');
}

/**
 * 生成区块详情，补查提交签名，并把区块中的原始交易转换成可点击的哈希。
 * @param block getBlock 返回的区块数据，包含区块头和 Base64 交易列表。
 */
async function renderBlock(block: Block): Promise<string> {
  const { header, data } = block.block;
  const hashes = await Promise.all((data.txs ?? []).map(transactionHash));
  const previous = header.last_block_id.hash;
  const height = BigInt(header.height);
  let confirmations = '<p>节点尚未返回提交签名。</p>';
  try {
    const commit = await getCommit(header.height);
    // CometBFT 的标记 2 表示验证人提交了针对本区块的投票。
    const signed = commit.signed_header.commit.signatures.filter((signature) => signature.block_id_flag === 2);
    if (signed.length) confirmations = `<p>提交签名 ${signed.map((signature) => code(signature.validator_address)).join(' · ')}</p>`;
  } catch {
    confirmations = '<p>暂时无法读取提交签名。</p>';
  }
  return `<h3>区块 #${escape(header.height)}</h3><dl><dt>区块哈希</dt><dd>${code(block.block_id.hash)}</dd>` +
    `<dt>上一块</dt><dd>${previous ? `<a href="${blockLink(String(height - 1n))}">${code(previous)}</a>` : '创世后的首个区块'}</dd>` +
    `<dt>区块时间</dt><dd>${escape(timeFormat.format(new Date(header.time)))}</dd>` +
    `<dt>提议验证人</dt><dd>${code(header.proposer_address)}</dd><dt>交易数</dt><dd>${hashes.length}</dd></dl>` +
    confirmations + (hashes.length ? `<ul>${hashes.map((hash) => `<li><a href="${txLink(hash)}">${code(hash)}</a></li>`).join('')}</ul>` : '');
}

/** 根据 URL 片段切换钱包和浏览器，匹配详情链接时加载对应区块或交易。 */
async function route() {
  const [section, type, value] = location.hash.slice(1).split('/');
  const version = ++detailVersion;
  const current = () => version === detailVersion;
  const explorer = section === 'explorer';
  ui.wallet.hidden = explorer;
  ui.explorer.hidden = !explorer;
  ui.walletTab.toggleAttribute('aria-current', !explorer);
  ui.explorerTab.toggleAttribute('aria-current', explorer);
  (explorer ? ui.explorerTab : ui.walletTab).setAttribute('aria-current', 'page');
  ui.detail.hidden = true;
  if (!explorer) return;
  void refreshStatus();
  if (!type || !value) return;
  ui.detail.hidden = false;
  ui.detail.textContent = '正在查询链上数据…';
  try {
    let content: string;
    if (type === 'block' && /^[1-9]\d*$/.test(value)) {
      content = await renderBlock(await getBlock(value));
    } else if (type === 'tx' && /^[0-9a-f]{64}$/i.test(value)) {
      ui.txHash.value = value;
      content = renderTransaction(await getTransaction(value));
    } else {
      throw new Error('无效的区块高度或交易哈希。');
    }
    if (current()) ui.detail.innerHTML = content;
  } catch (error) {
    if (current()) ui.detail.innerHTML = `<p class="error">${escape(errorText(error))}</p>`;
  }
}

// 搜索表单规范化并校验交易哈希，再交给同一套路由加载详情。
ui.search.addEventListener('submit', (event) => {
  event.preventDefault();
  const hash = ui.txHash.value.trim().replace(/^0x/i, '').toUpperCase();
  if (!/^[0-9A-F]{64}$/.test(hash)) {
    detailVersion++;
    ui.detail.hidden = false;
    ui.detail.innerHTML = '<p class="error">请输入 64 位十六进制交易哈希。</p>';
    return;
  }
  if (location.hash === txLink(hash)) void route();
  else location.hash = txLink(hash);
});

window.addEventListener('hashchange', () => { void route(); });
window.setInterval(() => { void refreshStatus(); }, 2_500);
void route();
void refreshStatus();
