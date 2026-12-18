import { app } from '#src/app.js'
import { PMTiles, TileType } from 'pmtiles'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const init = vi.hoisted(() => vi.fn())
vi.mock('#src/providers/storage/tigris-main/index.js', () => ({
  initTigrisMain: init,
  getTigrisMain: async () => ({ S3: {} }),
}))

beforeEach(() => {
  vi.stubEnv('PMTILES_WORLD_BUCKET', 'test')
  vi.stubEnv('PMTILES_WORLD_PATH', 'world.pmtiles')
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

it.each(['bad/0/0', '1/1.5/0', '1/-1/0', '1/2/0', '2/1/4', '27/0/0', '1/0/1e0'])('rejects invalid tile %s before storage initialization', async (path) => {
  init.mockClear()
  const response = await app.request(`/world/${path}`)
  expect(response.status).toBe(400)
  expect(init).not.toHaveBeenCalled()
})

function mockArchive() {
  vi.spyOn(PMTiles.prototype, 'getHeader').mockResolvedValue({
    tileType: TileType.Mvt,
    minZoom: 1,
    maxZoom: 10,
  } as Awaited<ReturnType<PMTiles['getHeader']>>)
  return vi.spyOn(PMTiles.prototype, 'getZxy').mockResolvedValue(undefined)
}

it('skips tile reads outside the archive zoom range', async () => {
  const read = mockArchive()
  expect((await app.request('/world/0/0/0')).status).toBe(404)
  expect(read).not.toHaveBeenCalled()
})

it('returns an empty 204 for a missing tile', async () => {
  const read = mockArchive()
  const response = await app.request('/world/1/1/0')
  expect(read).toHaveBeenCalledWith(1, 1, 0, expect.any(AbortSignal))
  expect(response.status).toBe(204)
  expect(response.body).toBeNull()
})

it('serves binary tiles with a quoted entity tag', async () => {
  mockArchive().mockResolvedValue({ data: new Uint8Array([1, 2, 3]).buffer })
  const response = await app.request('/world/1/0/1')
  expect(response.status).toBe(200)
  expect(response.headers.get('ETag')).toMatch(/^"[0-9a-f]{64}"$/)
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
})

it('revalidates tiles for strong, weak, list and wildcard validators', async () => {
  mockArchive().mockResolvedValue({ data: new Uint8Array([1, 2, 3]).buffer })
  const path = '/world/1/0/1'
  const original = await app.request(path)
  const tag = original.headers.get('etag')!
  for (const validator of [tag, `W/${tag}`, `"other", W/${tag}`, '*']) {
    const response = await app.request(path, { headers: { 'If-None-Match': validator } })
    expect(response.status).toBe(304)
    expect(response.body).toBeNull()
    expect(response.headers.get('etag')).toBe(tag)
    expect(response.headers.get('cache-control')).toBe(original.headers.get('cache-control'))
  }
  expect((await app.request(path, { headers: { 'If-None-Match': '"other"' } })).status).toBe(200)
})

it('keeps missing tiles empty on wildcard requests', async () => {
  mockArchive()
  const response = await app.request('/world/1/0/1', { headers: { 'If-None-Match': '*' } })
  expect(response.status).toBe(204)
})
