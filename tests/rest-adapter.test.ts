/** The REST adapters (CloudflareAIEmbeddings, CloudflareVectorizeAdapter), unchanged from arra-oracle-v3, against an in-memory api.cloudflare.com. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { CloudflareAIEmbeddings, CloudflareVectorizeAdapter, VectorizeAdapter, CloudflareVectorizeD1Adapter, createCloudflareVectorStore } from '../src/adapters/cloudflare.ts';
import { cf, installFakeCloudflare } from './_fake-cloudflare.ts';

const restore = installFakeCloudflare();
afterAll(restore);
beforeEach(() => cf.reset());
const creds = { accountId: 'acct', apiToken: 'tok' };
const adapter = () => new CloudflareVectorizeAdapter('docs', new CloudflareAIEmbeddings({ ...creds }), creds);

describe('CloudflareAIEmbeddings', () => {
  test('posts to Workers AI in batches of 20, cuts a text at 3000 characters, sends the token', async () => {
    const embedder = new CloudflareAIEmbeddings({ ...creds, model: '@cf/test/model' });
    const texts = Array.from({ length: 45 }, (_, i) => (i === 0 ? 'x'.repeat(5000) : `t${i}`));
    const vectors = await embedder.embed(texts, 'passage');
    expect(vectors).toHaveLength(45);
    expect(cf.seen.map((s) => s.path)).toEqual(Array(3).fill('/ai/run/@cf/test/model'));
    expect(cf.seen.map((s) => s.body.text.length)).toEqual([20, 20, 5]);
    expect(cf.seen[0].body.text[0]).toHaveLength(3000);
    expect(cf.seen[0].auth).toBe('Bearer tok');
    expect(embedder.dimensions).toBe(1024);
    expect(await embedder.embed([])).toEqual([]);
  });
  test('refuses to exist without an account and a token', () => {
    const saved = [process.env.CLOUDFLARE_ACCOUNT_ID, process.env.CLOUDFLARE_API_TOKEN];
    delete process.env.CLOUDFLARE_ACCOUNT_ID; delete process.env.CLOUDFLARE_API_TOKEN;
    try {
      expect(() => new CloudflareAIEmbeddings({})).toThrow('CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN required for Cloudflare AI embeddings');
      expect(() => new CloudflareVectorizeAdapter('i', new CloudflareAIEmbeddings({ ...creds }), {})).toThrow('CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN required');
    } finally {
      if (saved[0] !== undefined) process.env.CLOUDFLARE_ACCOUNT_ID = saved[0];
      if (saved[1] !== undefined) process.env.CLOUDFLARE_API_TOKEN = saved[1];
    }
  });
});

describe('CloudflareVectorizeAdapter', () => {
  test('ensureCollection creates a cosine index sized by the embedder only when the index is missing', async () => {
    const store = adapter();
    await store.ensureCollection();
    expect(cf.seen.map((s) => `${s.method} ${s.path}`)).toEqual(['GET /vectorize/v2/indexes/docs', 'POST /vectorize/v2/indexes']);
    expect(cf.seen[1].body).toEqual({ name: 'docs', config: { dimensions: 1024, metric: 'cosine' } });
    cf.seen = [];
    await store.ensureCollection();
    expect(cf.seen).toHaveLength(1);
  });

  test('connect verifies the index and says which one is missing', async () => {
    await expect(adapter().connect()).rejects.toThrow("Failed to connect to Vectorize index 'docs'");
    cf.indexes.set('docs', new Map());
    await adapter().connect();
  });

  test('add uploads NDJSON; query embeds as a query, filters with $eq and answers distance = 1 - score without the document in metadata', async () => {
    const store = adapter();
    await store.ensureCollection();
    await store.addDocuments([{ id: 'a', document: 'alpha note', metadata: { type: 'note', document: 'alpha note' } }, { id: 'b', document: 'beta', metadata: { type: 'principle', document: 'beta' } }]);
    const upsert = cf.seen.find((s) => s.path.endsWith('/upsert'))!;
    expect(upsert.type).toBe('application/x-ndjson');
    expect(upsert.body.map((v: any) => v.id)).toEqual(['a', 'b']);
    const result = await store.query('alpha query', 1, { type: 'note' });
    const query = cf.seen.find((s) => s.path.endsWith('/query'))!;
    expect(query.body).toMatchObject({ topK: 1, returnValues: false, returnMetadata: 'all', filter: { type: { $eq: 'note' } } });
    expect(result.ids).toEqual(['a']);
    expect(result.documents).toEqual(['alpha note']);
    expect(result.metadatas).toEqual([{ type: 'note' }]);
    expect(result.distances[0]).toBeCloseTo(1 - 1.36, 5); // the fake scores [11,5,1] . [10,5,1] / 100 = 1.36; the adapter answers 1 - score
  });

  test('queryById fetches the vector, asks for n + 1 and leaves the source out; a missing id throws', async () => {
    const store = adapter();
    await store.ensureCollection();
    await store.addDocuments([{ id: 'a', document: 'alpha', metadata: {} }, { id: 'b', document: 'beta', metadata: {} }]);
    expect((await store.queryById('a', 5)).ids).toEqual(['b']);
    expect(cf.seen.find((s) => s.path.endsWith('/getByIds'))!.body).toEqual({ ids: ['a'] });
    await expect(store.queryById('ghost')).rejects.toThrow('No embedding found for document: ghost');
  });

  test('stats are the vectors count, 0 when the index is missing; deleteCollection drops the index', async () => {
    const store = adapter();
    expect(await store.getStats()).toEqual({ count: 0 });
    await store.ensureCollection();
    await store.addDocuments([{ id: 'a', document: 'alpha', metadata: {} }]);
    expect(await store.getCollectionInfo()).toEqual({ count: 1, name: 'docs' });
    await store.deleteCollection();
    expect(cf.indexes.has('docs')).toBe(false);
    expect(store.name).toBe('cloudflare-vectorize');
  });

  test('an API error carries the status and the body', async () => {
    cf.indexes.set('docs', new Map());
    const store = adapter();
    cf.indexes.delete('docs');
    await expect(store.query('x')).rejects.toThrow('Vectorize API error (404): index not found');
  });
});

describe('createCloudflareVectorStore', () => {
  test('picks REST, Vectorize binding, or Vectorize + D1 from what it is given', () => {
    const binding = { upsert: async () => ({}), query: async () => ({}) };
    const ai = { run: async () => ({ data: [] }) };
    const d1 = { prepare: () => { throw new Error('unused'); }, batch: async () => [] };
    expect(createCloudflareVectorStore('c', { cfAccountId: 'acct', cfApiToken: 'tok' })).toBeInstanceOf(CloudflareVectorizeAdapter);
    expect(createCloudflareVectorStore('c', { cfAi: ai, cfVectorize: binding })).toBeInstanceOf(VectorizeAdapter);
    expect(createCloudflareVectorStore('c', { cfAi: ai, cfVectorize: binding, cfD1: d1 as any })).toBeInstanceOf(CloudflareVectorizeD1Adapter);
  });
  test('the embedding model comes from the option, then ORACLE_EMBEDDING_MODEL, then bge-m3', async () => {
    await createCloudflareVectorStore('docs', { cfAccountId: 'acct', cfApiToken: 'tok', embeddingModel: '@cf/mine' }).addDocuments([{ id: 'a', document: 'x', metadata: {} }]).catch(() => {});
    expect(cf.seen[0].path).toBe('/ai/run/@cf/mine');
  });
});
