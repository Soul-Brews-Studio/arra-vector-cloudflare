# arra-vector-cloudflare

Cloudflare Vectorize (REST API, embeddings from Workers AI) as an [arra-oracle](https://github.com/Soul-Brews-Studio/arra-oracle-v3) vector engine. arra's own `CloudflareVectorizeAdapter` (`src/adapters/cloudflare-vectorize.ts`, copied unchanged from arra-oracle-v3 `43983c53`) runs in a small plugin server that speaks `vector-proxy-v1`; arra's factory builds `adapter: "cloudflare-vectorize"` as a client of it (plugin.json `vectorEngines`). The Workers-binding adapters (Vectorize, Vectorize + D1, Workers AI) are in the repo too, unchanged, for code that runs inside a Worker.

## Install

```
maw plugin install Soul-Brews-Studio/arra-vector-cloudflare
```

Update: `maw plugin update arra-vector-cloudflare`

## Quick start

Create the Vectorize index once (dashboard or `wrangler vectorize create`; the adapter verifies it on connect), put the credentials in the environment arra runs in, and check:

```
export CLOUDFLARE_ACCOUNT_ID=...   CLOUDFLARE_API_TOKEN=...
curl http://127.0.0.1:47778/api/plugins/arra-vector-cloudflare/status
oracle_vector_set  collection=<name>  adapter=cloudflare-vectorize
```

An index is named like its collection. `CF_ACCOUNT_ID` and `CF_API_TOKEN` work as well.

| Route | What it does |
|---|---|
| `GET /api/plugins/arra-vector-cloudflare/status` | which credential variables are set (never their values), the model, `ready` |
| `GET /api/plugins/arra-vector-cloudflare/server/health` | the engine server's health (`vector-proxy-v1`) |
| `POST .../server/vectors/add` `/query`, `GET .../stats` `/export`, `DELETE .../collection` | the `vector-proxy-v1` routes arra's client calls |

## Configuration

| Key | Default | Meaning |
|---|---|---|
| `embeddingModel` | `@cf/baai/bge-m3` (1024 dimensions) | the Workers AI model; `ORACLE_EMBEDDING_MODEL` overrides |
| `collection` | `oracle_knowledge` | the index a request without `x-arra-collection` means; `ORACLE_VECTOR_COLLECTION` overrides |

The account id and the API token are read from the environment only, never from a file.

## Notes

- Moved out of core in arra-oracle-v3 #3143. While core still carries its own `cloudflare-vectorize`, this plugin is refused at load (`vectorEngines.cloudflare-vectorize is a built-in engine name`): the built-in wins. See `PHASE-B.md`.
- Only REST mode runs behind the plugin server. A Workers binding is an object inside a Worker and cannot cross HTTP, so `cfAi`, `cfVectorize` and `cfD1` are not reachable through arra's `vector-server.json`.
- `vector-proxy-v1` carries no collection name, so one engine server answers its `collection` setting unless the caller sends `x-arra-collection`. arra's client does not send it yet (`PHASE-B.md` in `arra-vector-qdrant`, blocker 1).
- `src/adapters/cloudflare-vectorize.ts` is 324 lines on purpose: it is arra's file, byte for byte. The copied files are pinned by sha256 in `tests/hygiene.test.ts`; with `ARRA_SRC` set a test compares them with arra's.
- Settings come from `plugin.json`; a value saved on the Plugins page reaches `status`, not the server process.

## Development

```
git clone https://github.com/Soul-Brews-Studio/arra-vector-cloudflare && cd arra-vector-cloudflare
bun install
just check
just test      # an in-memory Cloudflare stands in: no network
just prove     # also runs arra's loader and factory (ARRA_SRC=/path/to/arra-oracle-v3); the checkout needs src/vector/engine-registry.ts (arra-oracle-v3 delta or later)
```
