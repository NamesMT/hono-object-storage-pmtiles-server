import type { AddressInfo } from 'node:net'
import { Buffer } from 'node:buffer'
import { createServer } from 'node:http'
import { app } from '#src/app.js'
import awsLite from '@aws-lite/client'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

const storage = vi.hoisted(() => ({ client: undefined as unknown }))
vi.mock('#src/providers/storage/tigris-main/index.js', () => ({
  initTigrisMain: async () => {},
  getTigrisMain: async () => storage.client,
}))

/** An uncompressed archive holding only tile 0/0/0. */
function makeArchive(tile: Uint8Array) {
  // Entry count, then tile ID, run length, length and offset + 1 of the entry.
  const directory = Buffer.from([1, 0, 1, tile.byteLength, 1])
  const metadata = Buffer.from('{}')
  const metadataOffset = 127 + directory.byteLength
  const tileOffset = metadataOffset + metadata.byteLength
  const header = Buffer.alloc(127)
  header.write('PMTiles')
  header[7] = 3
  const fields = [127, directory.byteLength, metadataOffset, metadata.byteLength, tileOffset, 0, tileOffset, tile.byteLength, 1, 1, 1]
  fields.forEach((value, index) => header.writeBigUInt64LE(BigInt(value), 8 + index * 8))
  header.set([1, 1, 1, 1], 96) // clustered, no internal compression, no tile compression, MVT
  return Buffer.concat([header, directory, metadata, tile])
}

const tile = new Uint8Array([26, 3, 1, 2, 3])
let archive = makeArchive(tile)
let etag = '"archive"'
const ranges: string[] = []
const server = createServer((req, res) => {
  const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range!)!
  const body = archive.subarray(+start, +end + 1)
  ranges.push(req.headers.range!)
  if (req.headers['if-match'] && req.headers['if-match'] !== etag)
    return res.writeHead(412).end()
  res.writeHead(206, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': body.byteLength,
    'Content-Range': `bytes ${start}-${+start + body.byteLength - 1}/${archive.byteLength}`,
    'ETag': etag,
  }).end(body)
})

beforeAll(async () => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  vi.stubEnv('PMTILES_WORLD_BUCKET', 'test')
  vi.stubEnv('PMTILES_WORLD_PATH', 'world.pmtiles')
  storage.client = await awsLite({
    region: 'auto',
    endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    plugins: [import('@aws-lite/s3')],
    accessKeyId: 'test',
    secretAccessKey: 'test',
  })
})

afterAll(() => {
  vi.unstubAllEnvs()
  server.close()
})

it('serves a small tile read from object storage', async () => {
  const response = await app.request('/world/0/0/0')
  expect(response.status).toBe(200)
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(tile)
  expect(ranges).toEqual(['bytes=0-16383', `bytes=${archive.byteLength - tile.byteLength}-${archive.byteLength - 1}`])
})

it('serves the new tile after the archive is replaced', async () => {
  const replaced = new Uint8Array([26, 4, 9, 8, 7, 6])
  archive = makeArchive(replaced)
  etag = '"replaced"'

  const response = await app.request('/world/0/0/0')
  expect(response.status).toBe(200)
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(replaced)
})
