/** The plugin repo's own shape: manifest, settings, the service's refusal, and "the adapter is arra's, unchanged". */
import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createService } from '../serve.ts';
import { status } from '../index.ts';
import { loadSettings } from '../src/settings.ts';

const root = join(import.meta.dir, '..');
const manifest = JSON.parse(readFileSync(join(root, 'plugin.json'), 'utf8'));
const sha = (path: string) => createHash('sha256').update(readFileSync(join(root, path))).digest('hex');

/** Copied from arra-oracle-v3 43983c53 (src/vector/...). Verbatim: a change here is a change to the engine. */
const COPIED: Record<string, string> = {
  'src/adapters/cloudflare-vectorize.ts': 'eeab51852a17e61b6af94dada79af5e38f7fe89913792efeca5adf17e76a4f95', // 324 lines: over 250 on purpose, it is arra's file
  'src/adapters/cloudflare-worker.ts': '60ddab975e37bd1172c458ce7493b28c774c0fea61625d9a50657217806c7166',
  'src/adapters/cloudflare.ts': '33dd8f76c8b926518a82ef027aae59e01acfbed7ea9d008d98bc7cca25452692',
  'src/adapters/vectorize.ts': '6da790cc8380835e3a6eaa91814b3beb2a1134517c92478e599280d33d552021',
  'src/db/vector-schema.ts': '379a30a1deb07af7148269940f9ca90711a88ce6e7ec077e9419f5ea27edc8b9',
  'src/adapter.ts': '76ff16832bac07ac03e51e71e5efc26f77183eb5c5066f59e2f8a0be7f7385d6',
  'src/types.ts': '070b2abe9b17af86a368cebc615d59e99ec4928e5dc08f29b8386254ff76e7d2', // lines 1-19 of src/vector/types.ts
};

describe('plugin.json', () => {
  test('declares the engine, the server and the status route the way arra reads them', () => {
    expect(manifest.name).toBe('arra-vector-cloudflare');
    expect(manifest.vectorEngines).toEqual([{ name: 'cloudflare-vectorize', protocol: 'vector-proxy-v1' }]);
    expect(manifest.server).toMatchObject({ command: 'bun', args: ['serve.ts'], healthPath: '/health' });
    expect(manifest.apiRoutes[0]).toMatchObject({ path: '/api/plugins/arra-vector-cloudflare/status', handler: 'status' });
    expect(existsSync(join(root, manifest.entry))).toBe(true);
    expect(typeof status).toBe('function');
  });
  test('config has no secret: a key never sits in a file', () => {
    expect(JSON.stringify(manifest.config)).not.toMatch(/key|token|secret/i);
    expect(Object.keys(manifest.configSchema.properties)).toEqual(expect.arrayContaining(Object.keys(manifest.config)));
  });
});

describe('the copied adapter files are unchanged', () => {
  test.each(Object.entries(COPIED))('%s matches the pinned sha256', (path, expected) => {
    expect(sha(path)).toBe(expected);
  });
});

describe('size and imports', () => {
  test('every file of ours is at most 250 lines (the copied ones are exempt, they are the original files) and nothing imports arra core', () => {
    const files: string[] = [];
    const walk = (dir: string) => { for (const name of readdirSync(dir)) { if (name === 'node_modules' || name === '.git') continue; const p = join(dir, name); statSync(p).isDirectory() ? walk(p) : files.push(p); } };
    walk(root);
    for (const file of files.filter((f) => /\.(ts|json|md)$/.test(f) && !f.endsWith('bun.lock'))) {
      const rel = file.slice(root.length + 1);
      if (rel in COPIED) continue;
      expect([rel, readFileSync(file, 'utf8').split('\n').length <= 250]).toEqual([rel, true]);
    }
    // an `@/x` import must be a file of this repo (tsconfig maps `@/*` to `src/*`), never arra core
    for (const file of files.filter((f) => f.endsWith('.ts') && !f.includes('/tests/'))) {
      for (const [, target] of readFileSync(file, 'utf8').matchAll(/from ['"]@\/([^'"]+)['"]/g)) expect([file.slice(root.length + 1), target, existsSync(join(root, 'src', target))]).toEqual([file.slice(root.length + 1), target, true]);
    }
  });
});

describe('settings and the service', () => {
  const write = (config: unknown) => { const dir = mkdtempSync(join(tmpdir(), 'arra-vcf-')); const path = join(dir, 'plugin.json'); writeFileSync(path, JSON.stringify({ config })); return path; };
  test('the config block, then the environment on top; bad values name the field', () => {
    expect(loadSettings(write({ embeddingModel: '@cf/mine', collection: 'docs' }), {})).toEqual({ embeddingModel: '@cf/mine', collection: 'docs' });
    expect(loadSettings(write({ embeddingModel: '@cf/mine' }), { ORACLE_EMBEDDING_MODEL: '@cf/env', ORACLE_VECTOR_COLLECTION: 'c2' })).toEqual({ embeddingModel: '@cf/env', collection: 'c2' });
    expect(() => loadSettings(write({ embeddingModel: 5 }), {})).toThrow('config.embeddingModel must be a non-empty string');
    expect(() => loadSettings(write({ collection: '../x' }), {})).toThrow('config.collection must match');
    expect(loadSettings(join(root, 'plugin.json'), {})).toEqual({ embeddingModel: undefined, collection: 'oracle_knowledge' });
  });
  test('status names which variables are set and never prints a value', () => {
    const saved = { id: process.env.CLOUDFLARE_ACCOUNT_ID, token: process.env.CLOUDFLARE_API_TOKEN };
    process.env.CLOUDFLARE_ACCOUNT_ID = 'acct-secret-id'; process.env.CLOUDFLARE_API_TOKEN = 'tok-secret-value';
    try {
      const answer = status();
      expect(answer).toMatchObject({ engine: 'cloudflare-vectorize', ready: true, accountId: 'set (CLOUDFLARE_ACCOUNT_ID)', apiToken: 'set (CLOUDFLARE_API_TOKEN)' });
      expect(JSON.stringify(answer)).not.toMatch(/secret/);
      delete process.env.CLOUDFLARE_ACCOUNT_ID; delete process.env.CF_ACCOUNT_ID;
      expect(status()).toMatchObject({ ready: false, accountId: 'not set' });
    } finally {
      if (saved.id === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID; else process.env.CLOUDFLARE_ACCOUNT_ID = saved.id;
      if (saved.token === undefined) delete process.env.CLOUDFLARE_API_TOKEN; else process.env.CLOUDFLARE_API_TOKEN = saved.token;
    }
  });
  test('the service is a vector-proxy-v1 handler for the cloudflare-vectorize engine', async () => {
    const handler = createService({ collection: 'c' }, '1.2.3');
    expect(await (await handler(new Request('http://plugin.test/health'))).json()).toEqual({ status: 'ok', name: 'cloudflare-vectorize', version: '1.2.3', protocol: 'vector-proxy-v1', collection: 'c', ready: false });
  });
});
