import { describe, expect, it, vi } from 'vitest';
import {
  DIANA_EVM_CHAIN_ID,
  QOREX_RDNS,
  WalletError,
  chainStatusFromEvmChainId,
  connectWallet,
  isQorexDetail,
  pickWalletSource,
  type Eip1193Provider,
  type Eip6963ProviderDetail,
  type QorexWindow,
} from './wallet';

function evmProvider(overrides: Partial<{ accounts: string[]; chainId: string; request: Eip1193Provider['request'] }> = {}): Eip1193Provider {
  const request: Eip1193Provider['request'] =
    overrides.request ??
    (async ({ method }: { method: string }) => {
      if (method === 'eth_requestAccounts') return overrides.accounts ?? ['0xAbC1230000000000000000000000000000000001'];
      if (method === 'eth_chainId') return overrides.chainId ?? '0x2648';
      return null;
    });
  return { request };
}

function qorexDetail(provider: Eip1193Provider, rdns: string = QOREX_RDNS): Eip6963ProviderDetail {
  return { info: { uuid: 'qorex-1', name: 'QoreX', icon: '', rdns }, provider };
}

function fakeWindow(partial: Partial<QorexWindow> = {}): QorexWindow {
  const listeners = new Map<string, Array<(e: unknown) => void>>();
  return {
    addEventListener: (type, fn) => {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener: (type, fn) => {
      listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== fn));
    },
    dispatchEvent: (event) => {
      const type = (event as { type?: string }).type;
      if (type) for (const fn of listeners.get(type) ?? []) fn(event);
      return true;
    },
    ...partial,
  };
}

describe('isQorexDetail', () => {
  it('matches only rdns network.qore.qorex', () => {
    expect(isQorexDetail(qorexDetail(evmProvider()))).toBe(true);
    expect(isQorexDetail(qorexDetail(evmProvider(), 'io.metamask'))).toBe(false);
    expect(isQorexDetail(undefined)).toBe(false);
  });
});

describe('pickWalletSource — detection order', () => {
  it('prefers the EIP-6963 QoreX announcement over window.qorex.evm', () => {
    const via6963 = evmProvider();
    const viaWindow = evmProvider();
    const picked = pickWalletSource([qorexDetail(via6963)], fakeWindow({ qorex: { evm: viaWindow } }));
    expect(picked.source).toBe('eip6963');
    expect(picked.provider).toBe(via6963);
    expect(picked.walletName).toBe('QoreX');
  });

  it('ignores a non-QoreX EIP-6963 wallet and falls back to window.qorex.evm', () => {
    const other = qorexDetail(evmProvider(), 'io.metamask');
    const qorexEvm = evmProvider();
    const picked = pickWalletSource([other], fakeWindow({ qorex: { evm: qorexEvm }, ethereum: evmProvider() }));
    expect(picked.source).toBe('qorex-evm');
    expect(picked.provider).toBe(qorexEvm);
  });

  it('uses the native lane alone when no EVM provider exists', () => {
    const picked = pickWalletSource([], fakeWindow({ qorex: { native: {} } }));
    expect(picked.source).toBe('qorex-native');
    expect(picked.walletName).toBe('QoreX');
  });

  it('treats window.ethereum as some other wallet, never as QoreX', () => {
    const eth = evmProvider();
    const picked = pickWalletSource([], fakeWindow({ ethereum: eth }));
    expect(picked.source).toBe('ethereum-fallback');
    expect(picked.provider).toBe(eth);
    expect(picked.walletName).not.toBe('QoreX');
  });

  it('reports none when nothing is injected', () => {
    expect(pickWalletSource([], fakeWindow()).source).toBe('none');
  });
});

describe('chainStatusFromEvmChainId', () => {
  it('9800 (0x2648) is Diana testnet and OK', () => {
    const s = chainStatusFromEvmChainId('0x2648');
    expect(s.chainId).toBe(DIANA_EVM_CHAIN_ID);
    expect(s.ok).toBe(true);
    expect(s.label).toMatch(/Diana testnet/);
  });

  it('9801 is mainnet and not OK for this testnet app', () => {
    const s = chainStatusFromEvmChainId('0x2649');
    expect(s.chainId).toBe(9801);
    expect(s.ok).toBe(false);
    expect(s.label).toMatch(/mainnet/);
  });

  it('an unknown chain is not OK', () => {
    expect(chainStatusFromEvmChainId('0x1').ok).toBe(false);
    expect(chainStatusFromEvmChainId(undefined).ok).toBe(false);
  });
});

describe('connectWallet', () => {
  it('connects via EIP-6963 and reads the qor1 address from the native lane', async () => {
    const provider = evmProvider();
    const win = fakeWindow({
      qorex: {
        evm: provider,
        native: {
          enable: vi.fn(async () => undefined),
          getKey: vi.fn(async () => ({ bech32Address: 'qor1h3y6anqt9ptsft95xeuvluqvdy7909f4lk9prn', algo: 'secp256k1' })),
        },
      },
    });
    // The fake window answers requestProvider with a QoreX announcement.
    const origDispatch = win.dispatchEvent!;
    win.dispatchEvent = (event) => {
      const out = origDispatch(event);
      if ((event as { type?: string }).type === 'eip6963:requestProvider') {
        win.dispatchEvent?.({ type: 'eip6963:announceProvider', detail: qorexDetail(provider) } as never);
      }
      return out;
    };
    const conn = await connectWallet(win, { announceTimeoutMs: 10 });
    expect(conn.source).toBe('eip6963');
    expect(conn.walletName).toBe('QoreX');
    expect(conn.evmAddress).toMatch(/^0x/);
    expect(conn.nativeAddress).toBe('qor1h3y6anqt9ptsft95xeuvluqvdy7909f4lk9prn');
    expect(conn.chainOk).toBe(true);
    expect(conn.chainLabel).toMatch(/Diana testnet/);
    expect(win.qorex?.native?.enable).toHaveBeenCalledWith('qorechain-diana');
  });

  it('falls back to window.qorex.evm when no EIP-6963 announcement arrives', async () => {
    const conn = await connectWallet(fakeWindow({ qorex: { evm: evmProvider() } }), { announceTimeoutMs: 10 });
    expect(conn.source).toBe('qorex-evm');
    expect(conn.evmAddress).toMatch(/^0x/);
    expect(conn.chainOk).toBe(true);
  });

  it('connects native-only when there is no EVM provider', async () => {
    const conn = await connectWallet(
      fakeWindow({
        qorex: {
          native: {
            enable: async () => undefined,
            getKey: async () => ({ bech32Address: 'qor1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }),
          },
        },
      }),
      { announceTimeoutMs: 10 },
    );
    expect(conn.source).toBe('qorex-native');
    expect(conn.evmAddress).toBeUndefined();
    expect(conn.nativeAddress).toMatch(/^qor1/);
    expect(conn.chainOk).toBe(false); // no EVM lane to read a chain id from
  });

  it('keeps the EVM connection when the native lane refuses', async () => {
    const conn = await connectWallet(
      fakeWindow({
        qorex: {
          evm: evmProvider(),
          native: {
            enable: async () => {
              throw Object.assign(new Error('rejected'), { code: 4001 });
            },
            getKey: async () => ({ bech32Address: 'qor1x' }),
          },
        },
      }),
      { announceTimeoutMs: 10 },
    );
    expect(conn.evmAddress).toMatch(/^0x/);
    expect(conn.nativeAddress).toBeUndefined();
  });

  it('throws not-detected when no wallet is injected', async () => {
    await expect(connectWallet(fakeWindow(), { announceTimeoutMs: 10 })).rejects.toMatchObject({
      kind: 'not-detected',
    });
    try {
      await connectWallet(fakeWindow(), { announceTimeoutMs: 10 });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(WalletError);
      expect((e as Error).message).toMatch(/No wallet detected/);
    }
  });

  it('times out instead of hanging forever when the wallet never answers', async () => {
    const provider = evmProvider({
      request: () => new Promise(() => undefined), // never resolves
    });
    await expect(
      connectWallet(fakeWindow({ qorex: { evm: provider } }), { announceTimeoutMs: 10, connectTimeoutMs: 50 }),
    ).rejects.toMatchObject({ kind: 'timeout', message: expect.stringMatching(/didn't answer/) });
  });

  it('still connects when the wallet answers slowly but inside the timeout', async () => {
    const provider = evmProvider({
      request: async ({ method }: { method: string }) => {
        await new Promise((r) => setTimeout(r, 30));
        if (method === 'eth_requestAccounts') return ['0xAbC1230000000000000000000000000000000001'];
        if (method === 'eth_chainId') return '0x2648';
        return null;
      },
    });
    const conn = await connectWallet(fakeWindow({ qorex: { evm: provider } }), {
      announceTimeoutMs: 10,
      connectTimeoutMs: 500,
    });
    expect(conn.evmAddress).toMatch(/^0x/);
    expect(conn.chainOk).toBe(true);
  });

  it('throws rejected (4001) when the user refuses in the wallet', async () => {
    const provider = evmProvider({
      request: async () => {
        throw Object.assign(new Error('User rejected'), { code: 4001 });
      },
    });
    await expect(connectWallet(fakeWindow({ qorex: { evm: provider } }), { announceTimeoutMs: 10 })).rejects.toMatchObject({
      kind: 'rejected',
    });
  });

  it('reports mainnet as the wrong network, not as a failure', async () => {
    const conn = await connectWallet(fakeWindow({ qorex: { evm: evmProvider({ chainId: '0x2649' }) } }), {
      announceTimeoutMs: 10,
    });
    expect(conn.chainOk).toBe(false);
    expect(conn.chainLabel).toMatch(/mainnet/);
    expect(conn.evmAddress).toMatch(/^0x/);
  });
});

describe('waitForNativeLane — poll-retry for late injection', () => {
  it('resolves when the native lane appears after page load', async () => {
    const win = fakeWindow({ qorex: {} });
    const { waitForNativeLane } = await import('./wallet');
    const lane = { enable: async () => undefined, getKey: async () => ({ bech32Address: 'qor1late' }) };
    setTimeout(() => {
      win.qorex = { native: lane };
    }, 120);
    await expect(waitForNativeLane(win, 1500, 50)).resolves.toBe(lane);
  });

  it('resolves undefined after the timeout when nothing injects', async () => {
    const { waitForNativeLane } = await import('./wallet');
    await expect(waitForNativeLane(fakeWindow(), 120, 50)).resolves.toBeUndefined();
  });
});

describe('auto-reconnect', () => {
  it('saves and loads the connection kind, and clears it', async () => {
    const { saveReconnectPreference, loadReconnectPreference, clearReconnectPreference } = await import('./wallet');
    clearReconnectPreference();
    expect(loadReconnectPreference()).toBeNull();
    saveReconnectPreference('eip6963');
    expect(loadReconnectPreference()).toBe('eip6963');
    saveReconnectPreference('ethereum-fallback'); // not reconnectable, ignored
    expect(loadReconnectPreference()).toBe('eip6963');
    clearReconnectPreference();
    expect(loadReconnectPreference()).toBeNull();
  });

  it('silently resumes with eth_accounts only — no prompt, no eth_requestAccounts', async () => {
    const { saveReconnectPreference, silentReconnect } = await import('./wallet');
    const requested: string[] = [];
    const provider = evmProvider({
      request: async ({ method }: { method: string }) => {
        requested.push(method);
        if (method === 'eth_accounts') return ['0xAbC1230000000000000000000000000000000001'];
        if (method === 'eth_chainId') return '0x2648';
        return null;
      },
    });
    saveReconnectPreference('eip6963');
    const conn = await silentReconnect(
      fakeWindow({
        qorex: {
          evm: provider,
          native: {
            enable: async () => undefined,
            getKey: async () => ({ bech32Address: 'qor1h3y6anqt9ptsft95xeuvluqvdy7909f4lk9prn' }),
          },
        },
      }),
    );
    expect(conn?.evmAddress).toMatch(/^0x/);
    expect(conn?.nativeAddress).toMatch(/^qor1/);
    expect(conn?.chainOk).toBe(true);
    expect(requested).not.toContain('eth_requestAccounts');
    expect(requested).toContain('eth_accounts');
  });

  it('returns null when the site is no longer approved (eth_accounts empty)', async () => {
    const { saveReconnectPreference, silentReconnect, clearReconnectPreference } = await import('./wallet');
    saveReconnectPreference('eip6963');
    const conn = await silentReconnect(
      fakeWindow({ qorex: { evm: evmProvider({ accounts: [] }) } }),
    );
    expect(conn).toBeNull();
    clearReconnectPreference();
  });
});

describe('human errors', () => {
  it('a user refusal says nothing changed', async () => {
    const provider = evmProvider({
      request: async () => {
        throw Object.assign(new Error('User rejected'), { code: 4001 });
      },
    });
    await expect(connectWallet(fakeWindow({ qorex: { evm: provider } }), { announceTimeoutMs: 10 })).rejects.toMatchObject({
      kind: 'rejected',
      message: 'You closed the wallet without connecting. Nothing changed.',
    });
  });
});
