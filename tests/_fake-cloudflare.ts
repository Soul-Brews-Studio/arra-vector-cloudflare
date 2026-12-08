/** api.cloudflare.com in memory: Workers AI embeddings and Vectorize indexes. Everything else goes to the real fetch (the test's own local servers). */
const realFetch = globalThis.fetch;
export interface Seen { method: string; path: string; auth: string | null; type: string | null; body: any }
export const cf = {
  seen: [] as Seen[],
  indexes: new Map<string, Map<string, { id: string; values: number[]; metadata: Record<string, any> }>>(),
  reset() { this.seen = []; this.indexes = new Map(); },
};
const result = (value: unknown, status = 200) => Response.json({ success: status < 400, result: value }, { status });
const ACCOUNT = 'https://api.cloudflare.com/client/v4/accounts/acct';

export function installFakeCloudflare() {
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith('https://api.cloudflare.com/')) return realFetch(input, init);
    const headers = new Headers(init?.headers);
    const raw = init?.body ? String(init.body) : '';
    const type = headers.get('content-type');
    const body = !raw ? undefined : type === 'application/x-ndjson' ? raw.split('\n').map((line) => JSON.parse(line)) : JSON.parse(raw);
    const path = url.slice(ACCOUNT.length);
    cf.seen.push({ method: init?.method ?? 'GET', path, auth: headers.get('authorization'), type, body });
    const ai = path.match(/^\/ai\/run\/(.+)$/);
    if (ai) return result({ shape: [body.text.length, 3], data: body.text.map((t: string) => [t.length, t.includes('alpha') ? 5 : 1, 1]) });
    if (path === '/vectorize/v2/indexes' && init?.method === 'POST') { cf.indexes.set(body.name, new Map()); return result({ name: body.name }); }
    const m = path.match(/^\/vectorize\/v2\/indexes\/([^/]+)(\/.*)?$/);
    if (!m) return new Response('unknown route', { status: 404 });
    const index = cf.indexes.get(m[1]);
    if (!index) return new Response('index not found', { status: 404 });
    switch (`${init?.method ?? 'GET'} ${m[2] ?? ''}`) {
      case 'GET ': return result({ name: m[1], vectorsCount: index.size });
      case 'DELETE ': cf.indexes.delete(m[1]); return result({});
      case 'POST /upsert': for (const v of body) index.set(v.id, v); return result({ mutationId: 'm1' });
      case 'POST /getByIds': return result(body.ids.map((id: string) => index.get(id)).filter(Boolean));
      case 'POST /query': {
        const score = (v: number[]) => v.reduce((s, n, i) => s + n * body.vector[i], 0) / 100;
        const matches = [...index.values()]
          .filter((v) => !body.filter || Object.entries(body.filter).every(([k, f]: [string, any]) => v.metadata[k] === f.$eq))
          .sort((a, b) => score(b.values) - score(a.values)).slice(0, body.topK)
          .map((v) => ({ id: v.id, score: score(v.values), metadata: v.metadata }));
        return result({ count: matches.length, matches });
      }
    }
    return new Response('unknown', { status: 404 });
  }) as typeof fetch;
  return () => { globalThis.fetch = realFetch; };
}
