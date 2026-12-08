/**
 * Settings: the `config` block of plugin.json, checked here (arra checks it against `configSchema` too), with
 * environment overrides. The Cloudflare account id and API token are read from CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN
 * (or CF_ACCOUNT_ID / CF_API_TOKEN) by the adapter itself: they never sit in a file.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Settings {
  /** Workers AI embedding model; default is the adapter's `@cf/baai/bge-m3` (1024 dimensions). */
  embeddingModel?: string;
  /** The Vectorize index a request without `x-arra-collection` means (an index is named like its collection). */
  collection: string;
}

export const DEFAULT_COLLECTION = 'oracle_knowledge'; // arra src/const.ts COLLECTION_NAME

export function loadSettings(path = join(import.meta.dir, '..', 'plugin.json'), env: Record<string, string | undefined> = process.env): Settings {
  const config = (JSON.parse(readFileSync(path, 'utf8')).config ?? {}) as Record<string, unknown>;
  const model = env.ORACLE_EMBEDDING_MODEL || config.embeddingModel || undefined;
  if (model !== undefined && (typeof model !== 'string' || !model.trim())) throw new Error(`config.embeddingModel must be a non-empty string, got: ${JSON.stringify(model)}`);
  const collection = env.ORACLE_VECTOR_COLLECTION || config.collection || DEFAULT_COLLECTION;
  if (typeof collection !== 'string' || !/^[A-Za-z0-9_.-]{1,128}$/.test(collection)) throw new Error(`config.collection must match [A-Za-z0-9_.-]{1,128}, got: ${JSON.stringify(collection)}`);
  return { embeddingModel: model?.trim(), collection };
}
