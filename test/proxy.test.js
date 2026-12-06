'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('events')
const {
  ProxyService,
  isPrivateIp,
  normalizeUpstreamHeaders,
  rewritePlaylist
} = require('../src/proxy')
const { signToken } = require('../src/util')

const SECRET = 'test-secret'

function service(overrides = {}) {
  return new ProxyService({
    config: {
      secret: SECRET,
      requestTimeoutMs: 5000,
      tokenTtlHours: 1,
      proxyTokenTtlHours: 1,
      katanime: { userAgent: 'test-agent' },
      ...overrides
    },
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    lookup: async (host) => {
      if (host === 'private.example.com') return [{ address: '10.0.0.1', family: 4 }]
      if (host === 'public.example.com') return [{ address: '93.184.216.34', family: 4 }]
      return [{ address: '93.184.216.34', family: 4 }]
    }
  })
}

test('isPrivateIp bloquea rangos privados y reservados', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '0.0.0.0', '::1', 'fc00::1', 'fe80::1', '::ffff:192.168.1.1']) {
    assert.equal(isPrivateIp(ip), true, ip)
  }
  for (const ip of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:4700:4700::1111']) {
    assert.equal(isPrivateIp(ip), false, ip)
  }
})

test('normalizeUpstreamHeaders conserva solo cabeceras permitidas', () => {
  const headers = normalizeUpstreamHeaders({
    Referer: 'https://example.com/',
    Origin: 'https://example.com',
    'User-Agent': 'ua',
    Cookie: 'a=1',
    Authorization: 'Bearer secret',
    'X-Evil': 'x',
    'Accept-Language': 'es-ES',
    Range: 'bytes=0-1'
  })
  assert.deepEqual(headers, {
    referer: 'https://example.com/',
    origin: 'https://example.com',
    'user-agent': 'ua',
    cookie: 'a=1',
    'accept-language': 'es-ES'
  })

  assert.deepEqual(normalizeUpstreamHeaders({ Referer: 'x\r\nInjected: 1' }), { referer: 'x  Injected: 1' })
})

test('rewritePlaylist reescribe variantes, segmentos y URIs de etiquetas', () => {
  const playlist = [
    '#EXTM3U',
    '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"',
    '#EXT-X-STREAM-INF:BANDWIDTH=1000',
    'variant.m3u8',
    '#EXT-X-MAP:URI="https://other.example.com/init.mp4"',
    'segment1.ts',
    '#EXT-X-KEY:METHOD=AES-128,URI="data:text/plain;base64,AAAA"'
  ].join('\n')

  const seen = []
  const output = rewritePlaylist(playlist, 'https://cdn.example.com/path/master.m3u8', (uri, base) => {
    if (/^(data|blob|javascript):/i.test(uri)) return null
    const absolute = new URL(uri, base).toString()
    seen.push(absolute)
    return `/proxy/${Buffer.from(absolute).toString('base64url')}`
  })

  assert.deepEqual(seen, [
    'https://cdn.example.com/path/key.bin',
    'https://cdn.example.com/path/variant.m3u8',
    'https://other.example.com/init.mp4',
    'https://cdn.example.com/path/segment1.ts'
  ])
  assert.match(output, /URI="\/proxy\/[A-Za-z0-9_-]+"/)
  assert.match(output, /^\/proxy\/[A-Za-z0-9_-]+$/m)
  assert.match(output, /URI="data:text\/plain;base64,AAAA"/)
})

test('createToken y verifyToken firman y validan el destino', () => {
  const proxy = service()
  const token = proxy.createToken({
    url: 'https://cdn.example.com/video.mp4',
    headers: { Referer: 'https://example.com/' },
    name: 'video.mp4',
    type: 'mp4'
  })
  const payload = proxy.verifyToken(token)
  assert.equal(payload.u, 'https://cdn.example.com/video.mp4')
  assert.equal(payload.h.referer, 'https://example.com/')
  assert.equal(payload.n, 'video.mp4')
  assert.equal(payload.t, 'mp4')

  assert.equal(proxy.verifyToken(`${token}x`), null)
  assert.equal(proxy.verifyToken(signToken({ u: 'https://example.com/x', e: Date.now() - 1 }, SECRET)), null)
  assert.throws(() => proxy.createToken({ url: 'file:///etc/passwd' }), /no permitida/)
})

test('assertSafeUrl rechaza hosts privados y acepta publicos', async () => {
  const proxy = service()
  const safe = await proxy.assertSafeUrl('https://public.example.com/video.mp4')
  assert.equal(safe.hostname, 'public.example.com')

  await assert.rejects(proxy.assertSafeUrl('https://private.example.com/video.mp4'), /red privada/)
  await assert.rejects(proxy.assertSafeUrl('http://127.0.0.1/video.mp4'), /red privada/)
  await assert.rejects(proxy.assertSafeUrl('http://localhost/video.mp4'), /Host no permitido/)
  await assert.rejects(proxy.assertSafeUrl('file:///etc/passwd'), /Protocolo no permitido/)
})

test('fetchUpstream valida cada redireccion antes de seguirla', async () => {
  const proxy = service({
    // El lookup publico se usa en el primer salto; la redireccion apunta a loopback.
  })
  proxy.fetchImpl = async () => new Response(null, {
    status: 302,
    headers: { location: 'http://127.0.0.1/private' }
  })

  await assert.rejects(
    proxy.fetchUpstream('https://public.example.com/video.mp4'),
    /red privada/
  )
})

function mockResponse() {
  const res = new EventEmitter()
  res.headers = {}
  res.status = 0
  res.body = Buffer.alloc(0)
  res.destroyed = false
  res.writableEnded = false
  res.writeHead = (status, headers = {}) => {
    res.status = status
    res.headers = headers
  }
  res.write = (chunk) => {
    res.body = Buffer.concat([res.body, Buffer.from(chunk)])
    return true
  }
  res.end = (chunk) => {
    if (chunk) res.body = Buffer.concat([res.body, Buffer.from(chunk)])
    res.writableEnded = true
  }
  res.destroy = () => { res.destroyed = true }
  return res
}

function mockRequest(method = 'GET', headers = {}) {
  return { method, headers, once() {}, off() {} }
}

test('mimeFor reconoce listas HLS aunque el origen no de el Content-Type', () => {
  const proxy = service()
  assert.equal(proxy.mimeFor('', 'master.m3u8', 'https://cdn.example.com/master.m3u8'), 'application/vnd.apple.mpegurl')
  assert.equal(proxy.mimeFor('application/octet-stream', 'x', 'https://cdn.example.com/seg.ts'), 'video/mp2t')
})

test('serve no reenvia Content-Length cuando el cuerpo venia comprimido', async () => {
  const proxy = service()
  proxy.fetchImpl = async () => new Response('abc', {
    status: 200,
    headers: {
      'content-type': 'video/mp4',
      'content-length': '999',
      'content-encoding': 'gzip'
    }
  })

  const res = mockResponse()
  await proxy.serve(mockRequest(), res, { u: 'https://public.example.com/video.mp4', h: {}, n: 'video.mp4', t: 'mp4' })

  assert.equal(res.status, 200)
  assert.equal(res.headers['Content-Type'], 'video/mp4')
  assert.equal(res.headers['Content-Length'], undefined)
  assert.equal(res.body.toString('utf8'), 'abc')
})

test('serve conserva Content-Range cuando el origen responde 416', async () => {
  const proxy = service()
  proxy.fetchImpl = async () => new Response('', {
    status: 416,
    headers: {
      'content-range': 'bytes */1000',
      'accept-ranges': 'bytes'
    }
  })

  const res = mockResponse()
  await proxy.serve(mockRequest('GET', { range: 'bytes=2000-3000' }), res, {
    u: 'https://public.example.com/video.mp4',
    h: {},
    n: 'video.mp4',
    t: 'mp4'
  })

  assert.equal(res.status, 416)
  assert.equal(res.headers['Content-Range'], 'bytes */1000')
  assert.equal(res.headers['Accept-Ranges'], 'bytes')
})
