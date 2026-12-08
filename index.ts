/** Handlers arra calls in its own process. The engine itself runs in serve.ts (plugin.json `server`). */
import { loadSettings } from './src/settings.ts';

const firstSet = (...names: string[]) => names.find((name) => process.env[name]?.trim());

/** GET /api/plugins/arra-vector-cloudflare/status: what this engine will use. Names the variables that are set, never their values. */
export function status() {
  const account = firstSet('CLOUDFLARE_ACCOUNT_ID', 'CF_ACCOUNT_ID');
  const token = firstSet('CLOUDFLARE_API_TOKEN', 'CF_API_TOKEN');
  try {
    const settings = loadSettings();
    const ready = Boolean(account && token);
    return {
      engine: 'cloudflare-vectorize', protocol: 'vector-proxy-v1', mode: 'rest', ready,
      accountId: account ? `set (${account})` : 'not set', apiToken: token ? `set (${token})` : 'not set',
      embeddingModel: settings.embeddingModel ?? '@cf/baai/bge-m3', collection: settings.collection,
      ...(ready ? {} : { error: 'set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in the environment arra runs in' }),
    };
  } catch (error) {
    return { engine: 'cloudflare-vectorize', ready: false, error: error instanceof Error ? error.message : String(error) };
  }
}
