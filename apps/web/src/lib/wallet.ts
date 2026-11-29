/**
 * Shared wallet module for Clawback — QoreX detection and connect.
 *
 * Sources (read 29 Nov 2026, docs.qorechain.io/qorex/dapp-integration/
 * and the @qorechain/qorex-types package):
 * - QoreX announces itself with EIP-6963, rdns `network.qore.qorex`.
 * - It exposes `window.qorex.evm` (EIP-1193) and `window.qorex.native`
 *   (Cosmos lane: enable + getKey, bech32 `qor1...` address). The
 *   native lane is read through the official helper `getQorexNative()`
 *   where it applies, with a direct read as fallback for builds whose
 *   native lane has enable/getKey but no signDirect yet. The extension
 *   can inject a moment after the page loads, so the native lane is
 *   polled for ~1.5 s instead of read once.
 * - QoreX NEVER sets `window.ethereum` (extension). The in-app browser
 *   sets it only when no other wallet has. So `window.ethereum` is a
 *   last-resort fallback for some other wallet — never assumed to be QoreX.
 * - Testnet is chain `qorechain-diana`, EVM chain id 9800 (0x2648).
 *   A dApp cannot switch the network; the user switches in QoreX.
 * - A site can NEVER request MsgGrant of MsgGrant / MsgExec: QoreX
 *   refuses with "QoreX: <type> is managed by the wallet itself, not by
 *   a website". Grants happen on QoreX's own screens. This module never
 *   asks for a grant and never signs anything. (The agent's own
 *   authority, per the project plan, is a GenericAuthorization for
 *   /cosmos.authz.v1beta1.MsgRevoke that the owner signs in QoreX —
 *   the agent then submits MsgExec{MsgRevoke} itself.)
 * - Auto-reconnect is silent: it only reads `eth_accounts` (which never
 *   opens a window) and the native key. It never calls
 *   `eth_requestAccounts` or `enable` on its own.
 *
 * Detection order: EIP-6963 (rdns match) → window.qorex.evm →
 * window.qorex.native (native-only) → window.ethereum (other wallet).
 */

import {
  getQorexNative,
  QORECHAIN_MAINNET_EVM_CHAIN_ID as PKG_MAINNET_EVM_CHAIN_ID,
  QORECHAIN_TESTNET_CHAIN_ID as PKG_DIANA_CHAIN_ID,
  QORECHAIN_TESTNET_EVM_CHAIN_ID as PKG_DIANA_EVM_CHAIN_ID,
  QOREX_RDNS as PKG_QOREX_RDNS,
} from '@qorechain/qorex-types';

export const QOREX_RDNS = PKG_QOREX_RDNS;
export const QOREX_WALLET_NAME = 'QoreX';
export const DIANA_CHAIN_ID = PKG_DIANA_CHAIN_ID;
export const DIANA_EVM_CHAIN_ID = PKG_DIANA_EVM_CHAIN_ID;
export const MAINNET_EVM_CHAIN_ID = PKG_MAINNET_EVM_CHAIN_ID;

export type WalletSource = 'eip6963' | 'qorex-evm' | 'qorex-native' | 'ethereum-fallback' | 'none';

/** Minimal EIP-1193 provider surface used here. */
export interface Eip1193Provider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, handler: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, handler: (...args: unknown[]) => void) => void;
}

export interface Eip6963ProviderDetail {
  info: { uuid: string; name: string; icon: string; rdns: string };
  provider: Eip1193Provider;
}

/** Minimal native-lane surface used here (Keplr-style, not a drop-in). */
export interface QorexNative {
  enable?: (chainId: string) => Promise<void>;
  getKey?: (chainId: string) => Promise<{ bech32Address: string; algo?: string; name?: string }>;
  capabilities?: string[];
  /** The QoreChain path for a dApp transaction: QoreX shows the messages,
   * adds the hybrid secp256k1 + ML-DSA-87 signature and broadcasts. */
  signAndBroadcast?: (request: {
    chainId: string;
    messages: { typeUrl: string; value: Uint8Array | number[] | string }[];
    memo?: string;
    gasLimit?: number | string;
  }) => Promise<{ txHash: string; code: number; height?: number; shield?: string }>;
}

/**
 * Read the native lane through the official `getQorexNative()` helper
 * when this is the real browser window, with a direct read as fallback
 * for builds whose native lane has enable/getKey but no signDirect yet
 * (the helper requires both getKey and signDirect). Test fakes are plain
 * objects, never the real window, so they always take the direct path.
 */
export function getNativeLane(win: QorexWindow): QorexNative | undefined {
  const realWindow = (globalThis as unknown as { window?: unknown }).window;
  if (realWindow !== undefined && (win as unknown) === realWindow) {
    try {
      const viaHelper = getQorexNative() as unknown as QorexNative | undefined;
      if (viaHelper) return viaHelper;
    } catch {
      // Fall through to the direct read below.
    }
  }
  const direct = win.qorex?.native;
  return direct && typeof direct.getKey === 'function' ? direct : undefined;
}

/**
 * Poll for the native lane: the extension can inject a moment after the
 * page loads. Resolves with the lane as soon as it appears, or undefined
 * after `timeoutMs` (~1.5 s by default).
 */
export function waitForNativeLane(
  win: QorexWindow,
  timeoutMs = 1500,
  intervalMs = 100,
): Promise<QorexNative | undefined> {
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = () => {
      const lane = getNativeLane(win);
      if (lane || Date.now() - start >= timeoutMs) resolve(lane);
      else setTimeout(tick, intervalMs);
    };
    tick();
  });
}

/** Re-read the native key without opening the wallet (no enable call).
 * Used on focus / visibility change to pick up an account switch. */
export async function refreshNativeAddress(win: QorexWindow): Promise<string | undefined> {
  const native = getNativeLane(win);
  if (!native?.getKey) return undefined;
  try {
    const key = await native.getKey(DIANA_CHAIN_ID);
    return typeof key?.bech32Address === 'string' && key.bech32Address.startsWith('qor1')
      ? key.bech32Address
      : undefined;
  } catch {
    return undefined;
  }
}

const RECONNECT_STORAGE_KEY = 'clawback.wallet.reconnect.v1';

const RECONNECTABLE: WalletSource[] = ['eip6963', 'qorex-evm', 'qorex-native'];

/** Remember which kind of connection the user chose, so the page can
 * silently resume it. Only the connection kind is stored — no address. */
export function saveReconnectPreference(source: WalletSource): void {
  try {
    if (RECONNECTABLE.includes(source)) {
      localStorage.setItem(RECONNECT_STORAGE_KEY, JSON.stringify({ source }));
    }
  } catch {
    // Private mode or blocked storage: reconnect just does not persist.
  }
}

export function loadReconnectPreference(): WalletSource | null {
  try {
    const raw = localStorage.getItem(RECONNECT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { source?: unknown };
    return typeof parsed.source === 'string' && RECONNECTABLE.includes(parsed.source as WalletSource)
      ? (parsed.source as WalletSource)
      : null;
  } catch {
    return null;
  }
}

export function clearReconnectPreference(): void {
  try {
    localStorage.removeItem(RECONNECT_STORAGE_KEY);
  } catch {
    // Nothing to clear.
  }
}

export interface QorexWindow {
  qorex?: { evm?: Eip1193Provider; native?: QorexNative };
  ethereum?: Eip1193Provider;
  addEventListener?: (type: string, listener: (e: unknown) => void) => void;
  removeEventListener?: (type: string, listener: (e: unknown) => void) => void;
  dispatchEvent?: (event: unknown) => boolean;
  CustomEvent?: new (type: string, opts?: { detail?: unknown }) => unknown;
}

export interface WalletConnection {
  source: Exclude<WalletSource, 'none'>;
  walletName: string;
  /** EVM address (0x…), when an EVM provider connected. */
  evmAddress?: string;
  /** Native bech32 address (qor1…), when the native lane connected. */
  nativeAddress?: string;
  /** EVM chain id number, when read from the provider. */
  chainId?: number;
  chainLabel: string;
  /** True only when the EVM lane reports Diana testnet (9800). */
  chainOk: boolean;
}

export type WalletFailureKind = 'not-detected' | 'rejected' | 'failed' | 'timeout';

export class WalletError extends Error {
  kind: WalletFailureKind;
  constructor(kind: WalletFailureKind, message: string) {
    super(message);
    this.name = 'WalletError';
    this.kind = kind;
  }
}

export function isQorexDetail(detail: Eip6963ProviderDetail | undefined | null): boolean {
  return detail?.info?.rdns === QOREX_RDNS;
}

/**
 * Collect EIP-6963 announcements already fired plus any that arrive
 * within `timeoutMs` after dispatching `eip6963:requestProvider`.
 * Pure over the injected window shape, so tests can pass a fake.
 */
export function collectEip6963Providers(
  win: QorexWindow,
  timeoutMs = 400,
): Promise<Eip6963ProviderDetail[]> {
  return new Promise((resolve) => {
    const found = new Map<string, Eip6963ProviderDetail>();
    const onAnnounce = (event: unknown) => {
      const detail = (event as { detail?: Eip6963ProviderDetail })?.detail;
      if (detail?.info?.rdns) found.set(detail.info.rdns, detail);
    };
    win.addEventListener?.('eip6963:announceProvider', onAnnounce);
    try {
      const Ctor = win.CustomEvent ?? (globalThis as unknown as { CustomEvent?: typeof win.CustomEvent }).CustomEvent;
      if (win.dispatchEvent && Ctor) win.dispatchEvent(new Ctor('eip6963:requestProvider'));
      else if (win.dispatchEvent) win.dispatchEvent({ type: 'eip6963:requestProvider' });
    } catch {
      // A window that cannot dispatch still yields what was announced.
    }
    setTimeout(() => {
      win.removeEventListener?.('eip6963:announceProvider', onAnnounce);
      resolve([...found.values()]);
    }, timeoutMs);
  });
}

export interface PickedSource {
  source: WalletSource;
  provider?: Eip1193Provider;
  walletName: string;
}

/**
 * Pick the best available provider. QoreX by EIP-6963 rdns first, then
 * window.qorex.evm, then the native lane alone, then any window.ethereum
 * (labelled as some other wallet — never QoreX).
 */
export function pickWalletSource(details: Eip6963ProviderDetail[], win: QorexWindow): PickedSource {
  const qorex6963 = details.find(isQorexDetail);
  if (qorex6963) return { source: 'eip6963', provider: qorex6963.provider, walletName: QOREX_WALLET_NAME };
  if (win.qorex?.evm) return { source: 'qorex-evm', provider: win.qorex.evm, walletName: QOREX_WALLET_NAME };
  if (win.qorex?.native) return { source: 'qorex-native', walletName: QOREX_WALLET_NAME };
  if (win.ethereum) return { source: 'ethereum-fallback', provider: win.ethereum, walletName: 'Browser wallet' };
  return { source: 'none', walletName: '' };
}

export interface ChainStatus {
  chainId?: number;
  label: string;
  ok: boolean;
}

/** Parse an EIP-1193 chain id (hex string like "0x2648", or a number). */
export function chainStatusFromEvmChainId(chainId: unknown): ChainStatus {
  const n =
    typeof chainId === 'string'
      ? chainId.startsWith('0x')
        ? parseInt(chainId, 16)
        : parseInt(chainId, 10)
      : typeof chainId === 'number'
        ? chainId
        : NaN;
  if (!Number.isFinite(n)) return { label: 'Chain unknown', ok: false };
  if (n === DIANA_EVM_CHAIN_ID) return { chainId: n, label: 'Diana testnet (EVM 9800)', ok: true };
  if (n === MAINNET_EVM_CHAIN_ID) {
    return { chainId: n, label: 'QoreChain mainnet (EVM 9801) — switch to Diana testnet in QoreX', ok: false };
  }
  return { chainId: n, label: `Chain ${n} — not Diana testnet`, ok: false };
}

function isUserRejection(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const err = e as { code?: unknown; message?: string };
  return err.code === 4001 || /rejected|denied|user closed/i.test(err.message ?? '');
}

function firstAccount(value: unknown): string | undefined {
  if (Array.isArray(value) && typeof value[0] === 'string' && value[0]) return value[0];
  return undefined;
}

/**
 * How long eth_requestAccounts may go unanswered before the connect
 * gives up (D5, harsh QA 29 Nov 2026): the old code awaited it
 * forever, so a sleeping, locked or broken wallet left the button
 * stuck on "Waiting for the wallet…" with no message and no retry.
 * 20 s is long enough for a healthy wallet popup + unlock, short
 * enough that a dead wallet fails loudly instead of hanging the page.
 * The native enable() call is deliberately NOT timed out: unlocking
 * a locked wallet can legitimately take longer than this.
 */
export const CONNECT_TIMEOUT_MS = 20_000;

function withTimeout<T>(promise: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(onTimeout()), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/**
 * Connect: detect QoreX, ask for the EVM account (when an EVM provider
 * exists), then best-effort ask the native lane for the qor1… address
 * (enable + getKey on qorechain-diana). A missing native lane is not a
 * failure — the EVM address still connects — but without a qor1…
 * address the dashboard cannot auto-read that account's authz grants.
 */
export async function connectWallet(
  win: QorexWindow,
  opts: { announceTimeoutMs?: number; connectTimeoutMs?: number } = {},
): Promise<WalletConnection> {
  const details = await collectEip6963Providers(win, opts.announceTimeoutMs ?? 400);
  const picked = pickWalletSource(details, win);
  if (picked.source === 'none') {
    throw new WalletError(
      'not-detected',
      'No wallet detected in this browser. Install QoreX (extension or app) and open this page from it, then try again.',
    );
  }

  let evmAddress: string | undefined;
  let chain: ChainStatus = { label: 'Chain unknown', ok: false };
  if (picked.provider) {
    try {
      const timeoutMs = opts.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
      const accounts = await withTimeout(
        picked.provider.request({ method: 'eth_requestAccounts' }),
        timeoutMs,
        () =>
          new WalletError(
            'timeout',
            `The wallet didn't answer in ${Math.round(timeoutMs / 1000)} seconds — check the extension (it may be locked, asleep or broken) and try again.`,
          ),
      );
      evmAddress = firstAccount(accounts);
      const chainId = await picked.provider.request({ method: 'eth_chainId' }).catch(() => undefined);
      chain = chainStatusFromEvmChainId(chainId);
    } catch (e) {
      if (e instanceof WalletError) throw e;
      if (isUserRejection(e)) {
        throw new WalletError('rejected', 'You closed the wallet without connecting. Nothing changed.');
      }
      throw new WalletError(
        'failed',
        `Connection failed: ${e instanceof Error ? e.message : 'the wallet did not answer.'}`,
      );
    }
  }

  // Native lane: best effort, polled — the extension can inject a moment
  // after the page loads. enable() opens the wallet when locked; a refusal
  // here (4001) must not wipe out a good EVM connection. A non-QoreX
  // fallback wallet has no native lane to wait for, so skip the poll.
  let nativeAddress: string | undefined;
  const native =
    picked.source === 'ethereum-fallback' ? undefined : await waitForNativeLane(win, 1500);
  if (native?.enable && native?.getKey) {
    try {
      await native.enable(DIANA_CHAIN_ID);
      const key = await native.getKey(DIANA_CHAIN_ID);
      if (typeof key?.bech32Address === 'string' && key.bech32Address.startsWith('qor1')) {
        nativeAddress = key.bech32Address;
      }
    } catch {
      // Native lane unavailable for this account (e.g. coin-60-only
      // account, or the user refused the native approval). EVM-only
      // connection still stands; the UI says so plainly.
    }
  }

  if (!evmAddress && !nativeAddress) {
    throw new WalletError('failed', 'Connection failed: the wallet connected but returned no address.');
  }

  const connection: WalletConnection = {
    source: picked.source,
    walletName: picked.walletName,
    evmAddress,
    nativeAddress,
    chainId: chain.chainId,
    chainLabel: chain.label,
    chainOk: chain.ok,
  };
  saveReconnectPreference(connection.source);
  return connection;
}

/**
 * Silently resume a previous connection on page load. Reads only:
 * `eth_accounts` (never opens a window, returns [] until the site is
 * approved) and the native key without enable. Never prompts. Returns
 * null when there is nothing to resume, the site is no longer approved,
 * or the wallet is gone — the page then behaves as not connected.
 */
export async function silentReconnect(win: QorexWindow): Promise<WalletConnection | null> {
  const preferred = loadReconnectPreference();
  if (!preferred) return null;
  try {
    const details = await collectEip6963Providers(win, 400);
    const picked = pickWalletSource(details, win);
    if (picked.source === 'none') return null;
    // Resume only the same kind of connection the user chose (an
    // EIP-6963 QoreX may also answer as window.qorex.evm — same wallet).
    const sameKind =
      picked.source === preferred || (preferred === 'eip6963' && picked.source === 'qorex-evm');
    if (!sameKind) return null;

    let evmAddress: string | undefined;
    let chain: ChainStatus = { label: 'Chain unknown', ok: false };
    if (picked.provider) {
      evmAddress = firstAccount(await picked.provider.request({ method: 'eth_accounts' }));
      if (!evmAddress) return null;
      const chainId = await picked.provider.request({ method: 'eth_chainId' }).catch(() => undefined);
      chain = chainStatusFromEvmChainId(chainId);
    }

    const nativeAddress = await refreshNativeAddress(win);
    if (!evmAddress && !nativeAddress) return null;
    return {
      source: picked.source,
      walletName: picked.walletName,
      evmAddress,
      nativeAddress,
      chainId: chain.chainId,
      chainLabel: chain.label,
      chainOk: chain.ok,
    };
  } catch {
    return null;
  }
}
