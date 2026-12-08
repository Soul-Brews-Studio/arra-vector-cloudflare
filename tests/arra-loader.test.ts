/**
 * Through arra's real loader and factory (ARRA_SRC): `adapter: "qdrant"` resolves to this plugin's engine when the plugin
 * is loaded. Phase A (core still has its own qdrant): the loader refuses our name, core's built-in wins. Phase B is
 * simulated by taking "qdrant" off arra's built-in list for the test; PHASE-B.md says what that edit is in core.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createService } from '../serve.ts';
import { ARRA_SRC, arra } from './_arra.ts';
import { cf, installFakeCloudflare } from './_fake-cloudflare.ts';

const root = join(import.meta.dir, '..');
const NAME = 'arra-vector-cloudflare';
const PREFIX = `/api/plugins/${NAME}/server`;

const restoreFetch = installFakeCloudflare(); // the unchanged adapters talk to an in-memory api.cloudflare.com

describe.skipIf(!ARRA_SRC)('arra loads the plugin and the factory resolves adapter "cloudflare-vectorize"', () => {
  let plugins: string;
  let host: ReturnType<typeof Bun.serve>;
  const builtin: string[] = [];
  let names: any;

  beforeAll(async () => {
    plugins = mkdtempSync(join(tmpdir(), 'arra-vq-plugins-'));
    cpSync(root, join(plugins, NAME), { recursive: true, filter: (src) => !/node_modules|\.git(\/|$)/.test(src) });
    names = await arra('vector/engine-names.ts');
    builtin.push(...names.BUILTIN_VECTOR_ENGINES);
    process.env.CLOUDFLARE_ACCOUNT_ID = 'acct'; process.env.CLOUDFLARE_API_TOKEN = 'tok';
    // arra's server forwards /api/plugins/<name>/server/* to the plugin's own server: do the same, in this process
    const service = createService({ collection: 'oracle_knowledge' });
    host = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (request) => {
      const url = new URL(request.url);
      return url.pathname.startsWith(PREFIX) ? service(new Request(`${url.origin}${url.pathname.slice(PREFIX.length)}${url.search}`, request)) : new Response('not found', { status: 404 });
    } });
  });
  afterEach(async () => {
    cf.reset();
    names.BUILTIN_VECTOR_ENGINES.splice(0, names.BUILTIN_VECTOR_ENGINES.length, ...builtin);
    const registry = await arra('vector/engine-registry.ts');
    for (const engine of registry.listVectorEngines()) registry.unregisterVectorEngine(engine.name);
  });
  afterAll(() => { restoreFetch(); delete process.env.CLOUDFLARE_ACCOUNT_ID; delete process.env.CLOUDFLARE_API_TOKEN; host?.stop(true); if (plugins) rmSync(plugins, { recursive: true, force: true }); });

  async function load(warnings: string[] = []) {
    const { loadUnifiedPlugins } = await arra('plugins/unified-loader.ts');
    const { syncPluginVectorEngines } = await arra('plugins/vector-engine-registration.ts');
    const runtime = await loadUnifiedPlugins({ dirs: [plugins], warn: (m: string) => warnings.push(m) });
    return { runtime, sync: () => syncPluginVectorEngines(runtime.vectorEngines, { baseUrl: `http://127.0.0.1:${host.port}` }) };
  }

  test('today (core keeps its own qdrant): the loader refuses our name, the plugin does not load and core\'s adapter serves "qdrant"', async () => {
    const warnings: string[] = [];
    const { runtime } = await load(warnings);
    expect(runtime.pluginCount).toBe(0);
    expect(warnings.join('\n')).toContain('vectorEngines.cloudflare-vectorize is a built-in engine name');
    const { createVectorStore } = await arra('vector/factory.ts');
    const { CloudflareVectorizeAdapter } = await arra('vector/adapters/cloudflare-vectorize.ts');
    expect(createVectorStore({ type: 'cloudflare-vectorize', collectionName: 'docs', embeddingProvider: 'ollama' })).toBeInstanceOf(CloudflareVectorizeAdapter);
    const { registerVectorEngine } = await arra('vector/engine-registry.ts');
    expect(() => registerVectorEngine({ name: 'cloudflare-vectorize', plugin: NAME, create: () => { throw new Error('unused'); } })).toThrow('is built in');
  });

  test('once core stops claiming the name: the plugin loads, registers "qdrant", and the factory builds the plugin\'s engine', async () => {
    names.BUILTIN_VECTOR_ENGINES.splice(names.BUILTIN_VECTOR_ENGINES.indexOf('cloudflare-vectorize'), 1); // phase B, step 1
    const { runtime, sync } = await load();
    expect(runtime.pluginCount).toBe(1);
    expect(runtime.servers.map((s: any) => s.plugin)).toEqual([NAME]);
    expect(runtime.vectorEngines.map((e: any) => [e.plugin, e.engine.name, e.routePrefix])).toEqual([[NAME, 'cloudflare-vectorize', PREFIX]]);
    expect(sync()).toEqual({ registered: ['cloudflare-vectorize'], skipped: [], removed: [] });
    const { createVectorStore } = await arra('vector/factory.ts');
    const { getVectorEngine } = await arra('vector/engine-registry.ts');
    expect(getVectorEngine('cloudflare-vectorize').plugin).toBe(NAME);
    const store = createVectorStore({ type: 'cloudflare-vectorize', collectionName: 'docs' });
    expect(store.name).toBe('cloudflare-vectorize');
    expect((store as any).endpoint).toBe(`http://127.0.0.1:${host.port}${PREFIX}`);
    const { CloudflareVectorizeAdapter } = await arra('vector/adapters/cloudflare-vectorize.ts');
    expect(store).not.toBeInstanceOf(CloudflareVectorizeAdapter);
  });

  test('end to end: arra\'s proxy client, the plugin server, the unchanged adapters, an in-memory Cloudflare', async () => {
    names.BUILTIN_VECTOR_ENGINES.splice(names.BUILTIN_VECTOR_ENGINES.indexOf('cloudflare-vectorize'), 1);
    (await load()).sync();
    const { createVectorStore } = await arra('vector/factory.ts');
    const store = createVectorStore({ type: 'cloudflare-vectorize', collectionName: 'oracle_knowledge' });
    cf.indexes.set('oracle_knowledge', new Map()); // as in core: the adapter's connect() verifies the index, it does not create it (ensureCollection does, after)
    await store.connect(); // GET /health of the plugin server: no Cloudflare call yet
    await store.addDocuments([
      { id: 'a', document: 'alpha note', metadata: { type: 'note', document: 'alpha note' } },
      { id: 'b', document: 'beta', metadata: { type: 'principle', document: 'beta' } },
    ]); // the server verifies the index (GET), embeds with Workers AI, upserts NDJSON
    expect(await store.getStats()).toEqual({ count: 2 });
    const hits = await store.query('alpha query', 1, { type: 'note' });
    expect(hits.ids).toEqual(['a']);
    expect(hits.documents).toEqual(['alpha note']);
    expect(hits.metadatas).toEqual([{ type: 'note' }]);
    expect([...cf.indexes.keys()]).toEqual(['oracle_knowledge']);
    expect(cf.seen.every((s) => s.auth === 'Bearer tok')).toBe(true);
    await store.deleteCollection();
    expect(cf.indexes.has('oracle_knowledge')).toBe(false);
  });

  // The plugin side takes x-arra-collection (tests/proxy-server.test.ts); arra's ProxyVectorAdapter does not send it yet: PHASE-B.md item 1.
  test.todo('a collection other than the default reaches the plugin (needs core to send the collection)');

  test('uninstall: a reload without the plugin unregisters the engine, and the factory falls back to the switch', async () => {
    names.BUILTIN_VECTOR_ENGINES.splice(names.BUILTIN_VECTOR_ENGINES.indexOf('cloudflare-vectorize'), 1);
    const { runtime, sync } = await load();
    sync();
    const registry = await arra('vector/engine-registry.ts');
    expect(registry.registeredVectorEngineNames()).toEqual(['cloudflare-vectorize']);
    rmSync(join(plugins, NAME), { recursive: true, force: true });
    await runtime.reload();
    const { syncPluginVectorEngines } = await arra('plugins/vector-engine-registration.ts');
    expect(syncPluginVectorEngines(runtime.vectorEngines).removed).toEqual(['cloudflare-vectorize']);
    expect(registry.registeredVectorEngineNames()).toEqual([]);
    cpSync(root, join(plugins, NAME), { recursive: true, filter: (src) => !/node_modules|\.git(\/|$)/.test(src) }); // for the next test
  });
});
