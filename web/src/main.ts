import type { Keplr } from '@keplr-wallet/types';
import { toBase64 } from '@cosmjs/encoding';
import {
  broadcastTransfer, chainId, connectWallet, getBalance, getBlock, getCommit, getStatus, getTransaction,
  getValidators, readWallet, signTransfer, transactionHash, validAddress, waitForTransaction,
  type Block, type Transaction, type Wallet,
} from './chain';
import './style.css';

declare global {
  interface Window { keplr?: Keplr }
}

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element: ${id}`);
  return node as T;
}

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
let wallet: Wallet | undefined;
let sending = false;
let connectionVersion = 0;
let detailVersion = 0;
let statusLoading = false;
let networkReady = false;
let latestHeight = '0';
let displayedHeight = '0';

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character] ?? character);
const code = (value: string) => `<code>${escape(value)}</code>`;
const blockLink = (height: string) => `#explorer/block/${encodeURIComponent(height)}`;
const txLink = (hash: string) => `#explorer/tx/${encodeURIComponent(hash)}`;

function updateSendButton() {
  ui.send.disabled = !wallet || sending || !networkReady;
}

function walletMessage(message: string, failed = false) {
  ui.walletStatus.textContent = message;
  ui.walletStatus.classList.toggle('error', failed);
}

async function updateBalance(current: Wallet) {
  try {
    const balance = await getBalance(current.address);
    if (wallet === current) ui.balance.textContent = `${balance} point`;
  } catch (error) {
    if (wallet === current) ui.balance.textContent = errorText(error);
  }
}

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

function transferMessage(message: string, hash = '', failed = false) {
  ui.transfer.hidden = false;
  ui.transfer.innerHTML = `<p${failed ? ' class="error"' : ''}>${escape(message)}</p>${hash ?
    `<p>交易哈希 <a href="${txLink(hash)}">${code(hash)}</a></p>` : ''}`;
}

ui.connect.addEventListener('click', () => { void updateWallet(true); });
window.addEventListener('keplr_keystorechange', () => {
  if (wallet) void updateWallet(false);
});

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

function renderBlockRow(block: Block): string {
  const { height, time } = block.block.header;
  const hash = block.block_id.hash;
  return `<tr><td><a href="${blockLink(height)}">#${escape(height)}</a></td>` +
    `<td>${escape(timeFormat.format(new Date(time)))}</td><td title="${escape(hash)}">${code(`${hash.slice(0, 12)}…`)}</td>` +
    `<td>${block.block.data.txs?.length ?? 0}</td></tr>`;
}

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

async function renderBlock(block: Block): Promise<string> {
  const { header, data } = block.block;
  const hashes = await Promise.all((data.txs ?? []).map(transactionHash));
  const previous = header.last_block_id.hash;
  const height = BigInt(header.height);
  let confirmations = '<p>节点尚未返回提交签名。</p>';
  try {
    const commit = await getCommit(header.height);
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
