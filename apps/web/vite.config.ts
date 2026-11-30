import { defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Same-origin proxy for the QoreChain testnet API (/api/qore/*) and the
 * Diana EVM JSON-RPC (/api/qore-evm/*).
 * Implemented as plain Node fetch middleware instead of http-proxy: in this
 * sandbox, direct TLS from http-proxy fails (egress proxy), while Node's
 * global fetch honours the environment proxy and reaches the API fine.
 * The Vercel deployment uses vercel.json rewrites for the same paths, so
 * production never depends on this middleware.
 *
 * Why /api/qore-evm exists at all: the DecisionLog anchor reads used to
 * fetch https://evm-testnet.qore.host directly from the browser, and
 * that direct fetch fails intermittently with
 * net::ERR_TUNNEL_CONNECTION_FAILED in sandboxed browsers (the egress
 * proxy rejects the CONNECT tunnel) — 12 identical console errors in
 * one Playwright run, 0 in the VM's own Chrome. Routing the eth_call
 * through the same-origin proxy removes the browser's only direct
 * external fetch; the page degrades to RECORDED anchors if the proxy
 * itself fails, never to a console error.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

const PROXY_ROUTES = [
  { prefix: '/api/qore/', target: 'https://api-testnet.qore.host' },
  // No trailing slash: the RPC root is posted to bare '/api/qore-evm'.
  { prefix: '/api/qore-evm', target: 'https://evm-testnet.qore.host' },
  // CometBFT tx_search (the Attack Lab + dashboard lab read the
  // stranger's / agent's txs through it). Production already rewrites
  // /api/qore-rpc/* in vercel.json; without this the lab's tx_search
  // fails in local dev while the dashboard silently shows "not-revoked".
  { prefix: '/api/qore-rpc/', target: 'https://rpc-testnet.qore.host' },
] as const;

function qoreProxy(): Plugin {
  const handler = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = req.url ?? '';
    const route = PROXY_ROUTES.find((r) => url.startsWith(r.prefix));
    if (!route) {
      next();
      return;
    }
    const rest = url.slice(route.prefix.length);
    const target = `${route.target}${rest === '' ? '' : rest.startsWith('/') ? rest : `/${rest}`}`;
    try {
      // POST bodies (the EVM eth_call) are forwarded as-is; GETs keep
      // the old accept-only behaviour.
      let body: Buffer | undefined;
      if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        body = Buffer.concat(chunks);
      }
      const upstream = await fetch(target, {
        method: req.method,
        headers: {
          accept: 'application/json',
          ...(req.headers['content-type'] ? { 'content-type': req.headers['content-type'] } : {}),
        },
        ...(body && body.length > 0 ? { body } : {}),
      });
      const out = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(upstream.status, {
        'content-type': upstream.headers.get('content-type') ?? 'application/json',
      });
      res.end(out);
    } catch {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'upstream unreachable' }));
    }
  };
  return {
    name: 'qore-proxy',
    configureServer(server: ViteDevServer) {
      server.middlewares.use(handler as never);
    },
    configurePreviewServer(server: PreviewServer) {
      server.middlewares.use(handler as never);
    },
  };
}

export default defineConfig({
  plugins: [react(), qoreProxy()],
  server: { port: 5173 },
});
