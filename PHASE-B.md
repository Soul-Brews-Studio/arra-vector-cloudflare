# PHASE-B for arra-vector-cloudflare (arra-oracle-v3 #3143)

Shared blockers (collection not carried by `vector-proxy-v1`, per-collection settings, the embedder guard, the adapter-name validation fix) and the admin-routes card are in
`arra-vector-qdrant/PHASE-B.md`: do those first. Lines below are in arra-oracle-v3 `43983c53`.

## Do this before deleting anything: the Cloudflare embedder is used by other engines

`src/vector/embeddings.ts:235` does `require('./adapters/cloudflare-vectorize.ts')` for `CloudflareAIEmbeddings` when `ORACLE_EMBEDDER=cloudflare-ai` and `scripts/bge-m3-drift-benchmark.ts:1`
imports it directly. Any engine, not only Vectorize, can embed with Workers AI. Extract the class (about 60 lines, `cloudflare-vectorize.ts:22-81`) into
`src/vector/providers/` (or the existing Cloudflare provider file) and point `embeddings.ts:235` at it, with `tests/vector/embeddings-provider-cloudflare.test.ts` green, in a PR of its own. The plugin keeps its own copy.

## Core removals

| what | where |
|---|---|
| delete | `src/vector/adapters/cloudflare-vectorize.ts` (324), `cloudflare-worker.ts` (244), `cloudflare.ts` (71), `vectorize.ts` (178) |
| `factory.ts` | import `:9` (the type imports too); `case 'cloudflare-vectorize'` `:67-69`; `cfAccountId`/`cfApiToken`/`cfAi`/`cfVectorize`/`cfD1`/`cfD1Table` fields `:30-32,38,158-159` |
| `src/vector/engine-names.ts:2` | drop `'cloudflare-vectorize'`; add `'cloudflare-vectorize': { plugin: 'arra-vector-cloudflare', repo: 'Soul-Brews-Studio/arra-vector-cloudflare' }` to `MOVED_VECTOR_ENGINES` (`src/vector/engine-moved.ts`) |
| `src/db/vector-schema.ts` (40) and `schema.ts:234` | `oracleVectorDocuments` and `vectorDocumentsTable` are used only by `cloudflare-worker.ts`; `sqliteVec*Table` are used by sqlite-vec: keep the file, drop the two exports if unused (`rg "vectorDocumentsTable|oracleVectorDocuments" src workers`) |
| `src/vector/proxy-server.ts:86` | `cloudflare-vectorize` in `vectorDbType` falls to the default branch afterwards: drop it |
| scripts and guards | `scripts/bge-m3-drift-benchmark.ts:1` imports `CloudflareAIEmbeddings` (point it at the extracted embedder); `tests/build/file-size.test.ts:37` drop the `cloudflare-vectorize.ts: 324` entry; `tests/build/embedder-single-path.test.ts:27-29` re-check |
| tests | move `tests/vector/vectorize-adapter.test.ts`, `tests/vector/cloudflare-worker-vector.test.ts`, `tests/vector/factory-cloudflare-vectorize.test.ts` (already ported, see `tests/` here); `tests/integration/mcp-worker-db-vector.test.ts` imports the binding adapters: decide whether it stays in core with a vendored copy or becomes a plugin test |
| Worker bundle | `wrangler.jsonc:9` main is `workers/mcp/src/index.ts`; `rg "src/vector|@/vector" workers` finds no import of a vector module, so the Worker bundle is not affected (checked 2026-12-08). Verify with `bun run build` and the workers tests (`tests/workers/`) |
| docs | `docs/RETIRED.md` row (restore: `git checkout <last-commit> -- src/vector/adapters/cloudflare*.ts src/vector/adapters/vectorize.ts`, or install the plugin); one line in `docs/design/plugin-embedder-vector.md` |

## Behaviour to decide

- Binding mode (`cfVectorize`, `cfD1`, `cfAi`) is a per-call object, only meaningful inside a Worker; after the move it is available to code that imports this repo's adapters, not through `vector-server.json`. Say so in the RETIRED row.
- The REST adapter's `connect()` verifies the index and throws when it is missing; `ensureCollection()` creates it, but the proxy server (core's and ours alike) calls `connect()` first. A new index must exist before first use. Unchanged behaviour: do not "fix" it here.
