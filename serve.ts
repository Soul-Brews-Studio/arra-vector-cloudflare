/**
 * arra-vector-cloudflare: arra's Cloudflare Vectorize store (REST mode), unchanged (src/adapters/cloudflare-vectorize.ts,
 * through `createCloudflareVectorStore`), served as a `vector-proxy-v1` plugin server. arra's factory builds
 * `adapter: "cloudflare-vectorize"` as a client of it (plugin.json `vectorEngines`).
 *
 * The Workers-binding adapters (`cloudflare-worker.ts`, `vectorize.ts`: Vectorize + D1 + Workers AI) live in this repo too,
 * for code that runs inside a Worker. A binding is an object in a Worker's memory and cannot cross HTTP, so this server never uses them.
 *
 *   ARRA_PLUGIN_PORT=47913 bun serve.ts      # arra starts it itself from plugin.json `server`
 */
import { createCloudflareVectorStore } from './src/adapters/cloudflare.ts';
import { createProxyHandler } from './src/proxy-server.ts';
import { loadSettings, type Settings } from './src/settings.ts';

export function createService(settings: Settings, version = 'dev') {
  return createProxyHandler({
    engine: 'cloudflare-vectorize', defaultCollection: settings.collection, version,
    create: (collection) => createCloudflareVectorStore(collection, { embeddingModel: settings.embeddingModel }),
  });
}

if (import.meta.main) {
  const server = Bun.serve({
    hostname: '127.0.0.1', port: Number(process.env.ARRA_PLUGIN_PORT ?? process.env.PORT ?? 0),
    fetch: createService(loadSettings()),
  });
  console.log(`[arra-vector-cloudflare] listening on ${server.hostname}:${server.port}`);
}
