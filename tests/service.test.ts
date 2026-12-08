/** serve.ts's createService: the settings reach the adapter (no arra, an in-memory Cloudflare). */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { createService } from '../serve.ts';
import { cf, installFakeCloudflare } from './_fake-cloudflare.ts';

const restore = installFakeCloudflare();
const saved = { id: process.env.CLOUDFLARE_ACCOUNT_ID, token: process.env.CLOUDFLARE_API_TOKEN };
process.env.CLOUDFLARE_ACCOUNT_ID = 'acct'; process.env.CLOUDFLARE_API_TOKEN = 'tok';
afterAll(() => {
  restore();
  if (saved.id === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID; else process.env.CLOUDFLARE_ACCOUNT_ID = saved.id;
  if (saved.token === undefined) delete process.env.CLOUDFLARE_API_TOKEN; else process.env.CLOUDFLARE_API_TOKEN = saved.token;
});
beforeEach(() => cf.reset());
const add = (handler: ReturnType<typeof createService>, headers: Record<string, string> = {}) => handler(new Request('http://plugin.test/vectors/add', {
  method: 'POST', headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify({ documents: [{ id: 'a', document: 'alpha', metadata: {} }] }),
}));

describe('createService', () => {
  test('embeddingModel from the settings is the Workers AI model; without one it is bge-m3', async () => {
    cf.indexes.set('oracle_knowledge', new Map());
    expect((await add(createService({ embeddingModel: '@cf/mine', collection: 'oracle_knowledge' }))).status).toBe(200);
    expect(cf.seen.find((s) => s.path.startsWith('/ai/run/'))!.path).toBe('/ai/run/@cf/mine');
    cf.reset(); cf.indexes.set('oracle_knowledge', new Map());
    await add(createService({ collection: 'oracle_knowledge' }));
    expect(cf.seen.find((s) => s.path.startsWith('/ai/run/'))!.path).toBe('/ai/run/@cf/baai/bge-m3');
  });

  test('x-arra-collection is the Vectorize index; a missing index is the adapter\'s own error, as a 500', async () => {
    cf.indexes.set('bge_m3', new Map());
    expect((await add(createService({ collection: 'oracle_knowledge' }), { 'x-arra-collection': 'bge_m3' })).status).toBe(200);
    expect(cf.indexes.get('bge_m3')!.size).toBe(1);
    const missing = await add(createService({ collection: 'nope' }));
    expect([missing.status, await missing.text()]).toEqual([500, "Failed to connect to Vectorize index 'nope': Vectorize API error (404): index not found"]);
  });
});
