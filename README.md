# hono-object-storage-pmtiles-server ![TypeScript heart icon](https://img.shields.io/badge/♡-%23007ACC.svg?logo=typescript&logoColor=white)

Serve vector tiles from a private [PMTiles](https://github.com/protomaps/PMTiles) archive using [Hono](https://hono.dev/) and Tigris. The server reads ranges from object storage and keeps credentials out of the browser.

## Run locally

Use Node.js 22.12 or newer and the pnpm version in `package.json`. Set `TIGRIS_MAIN_KEY_ID` and `TIGRIS_MAIN_KEY_SECRET` in your environment using read-only credentials. Set `PMTILES_WORLD_BUCKET` to the bucket name and `PMTILES_WORLD_PATH` to the archive's object key.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm build
node dist/index.mjs
```

## Tile requests

`GET /world/:z/:x/:y` accepts integer XYZ coordinates at zoom 0 through 26. Both axes start at zero and must be less than 2 raised to the zoom level.

| Status | Meaning |
| --- | --- |
| 200 | Vector tile with a one-year immutable cache lifetime |
| 204 | No tile at these coordinates |
| 304 | Cached tile matches `If-None-Match`. The response retains its ETag and cache policy without sending the tile again. |
| 400 | Malformed or out-of-bounds coordinates |
| 404 | Zoom outside the archive's range |

Use a new URL when replacing an archive so cached tiles can expire independently.

## Benchmarking

Choose zoom levels covered by your archive. Use the same coordinates and storage access method across servers. Record missing tiles separately from successful reads.

```js
async function fetchTile(domain, z, x, y) {
  const response = await fetch(`https://${domain}/world/${z}/${x}/${y}`, { cache: 'no-store' })
  if (response.status !== 200 && response.status !== 204)
    throw new Error(`Unexpected HTTP status ${response.status}`)
  await response.arrayBuffer()
  return response.status
}

const z = 4
const tiles = Array.from({ length: 500 }, () => [
  z,
  Math.floor(Math.random() * 2 ** z),
  Math.floor(Math.random() * 2 ** z),
])

async function benchmark(domain) {
  const start = performance.now()
  const statuses = await Promise.all(tiles.map(([z, x, y]) => fetchTile(domain, z, x, y)))
  return { ms: performance.now() - start, missing: statuses.filter(status => status === 204).length }
}
```

## Historical results

The original test ran on a shared 1x Fly.io machine with 512 MB of RAM. It sampled coordinates up to 99 at zoom levels 0–4, so most requests were outside the tile grid. It also timed requests before reading the response bodies and used different storage credentials for each server. These numbers cannot establish relative tile throughput.

Martin's results:
```
Fetched 500 tiles in 10455.10 ms
Fetched 500 tiles in 13348.80 ms
Fetched 500 tiles in 13815.40 ms
Fetched 500 tiles in 11839.60 ms
Fetched 500 tiles in 16080.70 ms
Fetched 500 tiles in 22558.40 ms
Fetched 500 tiles in 4051.30 ms
Fetched 500 tiles in 4672.30 ms
Fetched 500 tiles in 3815.60 ms
Fetched 500 tiles in 4101.00 ms
```
Somewhere at the middle a few requests started to fail and then the server went dead from OOM and come back processing a bit faster for some reason idk.  
Base memory: 88-89 MB  
Peak: maxed and died from OOM.  
Firecracker load: 0.2  

Node's results:
```
Fetched 500 tiles in 2175.10 ms
Fetched 500 tiles in 1417.80 ms
Fetched 500 tiles in 1248.80 ms
Fetched 500 tiles in 1344.10 ms
Fetched 500 tiles in 1248.20 ms
Fetched 500 tiles in 1279.30 ms
Fetched 500 tiles in 1376.80 ms
Fetched 500 tiles in 1599.60 ms
Fetched 500 tiles in 1166.70 ms
Fetched 500 tiles in 1176.50 ms
```
Base memory: 160.5 MB  
Peak: 182.5 MB  
Firecracker load: it's so low it doesn't even display any load, when increasing the test to 1000 parallel tiles the max load is 0.1.  
