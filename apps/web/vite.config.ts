import { defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Same-origin proxy for the QoreChain testnet API (/api/qore/*).
 * Implemented as plain Node fetch middleware instead of http-proxy: in this
 * sandbox, direct TLS from http-proxy fails (egress proxy), while Node's
 * global fetch honours the environment proxy and reaches the API fine.
 * The Vercel deployment uses vercel.json rewrites for the same path, so
 * production never depends on this middleware.
 */
function qoreProxy(): Plugin {
  const handler = async (
    req: { url?: string },
    res: { writeHead: (code: number, headers: Record<string, string>) => void; end: (body: string | Buffer) => void },
    next: () => void,
  ) => {
    const url = req.url ?? '';
    if (!url.startsWith('/api/qore/')) {
      next();
      return;
    }
    const target = `https://api-testnet.qore.host${url.replace(/^\/api\/qore/, '')}`;
    try {
      const upstream = await fetch(target, { headers: { accept: 'application/json' } });
      const body = Buffer.from(await upstream.arrayBuffer());
      res.writeHead(upstream.status, {
        'content-type': upstream.headers.get('content-type') ?? 'application/json',
      });
      res.end(body);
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
