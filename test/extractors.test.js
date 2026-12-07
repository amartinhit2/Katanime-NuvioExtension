'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('crypto')
const {
  decodeVoeConfig,
  decryptFilemoonPlayback,
  detectHost,
  filemoonKey,
  findMediaUrls,
  hostLabel,
  parseDoodstream,
  parseMediafire,
  parseMp4Upload,
  parseSourcesJson,
  parseStreamtape,
  parseVoeConfigFromHtml,
  pickFilemoonSource,
  solvePow,
  typeForUrl,
  unpackPacker
} = require('../src/extractors')

function rot13(value) {
  return String(value).replace(/[a-zA-Z]/g, (char) => {
    const base = char <= 'Z' ? 65 : 97
    return String.fromCharCode((char.charCodeAt(0) - base + 13) % 26 + base)
  })
}

function encodeVoeConfig(config) {
  const base64 = Buffer.from(JSON.stringify(config), 'utf8').toString('base64')
  const reversed = [...base64].reverse().join('')
  const shifted = [...reversed].map((char) => String.fromCharCode(char.charCodeAt(0) + 3)).join('')
  const encoded = Buffer.from(shifted, 'binary').toString('base64')
  return rot13(encoded)
}

test('decodeVoeConfig recupera la configuracion del reproductor VOE', () => {
  const config = {
    source: 'https://cdn.example.com/master.m3u8?token=abc',
    direct_access_url: 'https://cdn.example.com/video.mp4?token=abc',
    title: '3331_01.mp4'
  }
  assert.deepEqual(decodeVoeConfig(encodeVoeConfig(config)), config)

  const html = `<html><script type="application/json">["${encodeVoeConfig(config)}"]</script></html>`
  assert.deepEqual(parseVoeConfigFromHtml(html), config)
})

test('parseMp4Upload extrae el src del player', () => {
  const html = '<script>player.src({ type: "video/mp4", src: "https://a4.mp4upload.com:183/d/abc/video.mp4" });</script>'
  assert.deepEqual(parseMp4Upload(html), {
    url: 'https://a4.mp4upload.com:183/d/abc/video.mp4',
    type: 'mp4'
  })
})

test('parseMediafire extrae el boton de descarga', () => {
  const html = '<a class="input popsok" href="https://download1591.mediafire.com/abc/7ry/3331_01.mp4" id="downloadButton" rel="nofollow">Download</a>'
  assert.deepEqual(parseMediafire(html), {
    url: 'https://download1591.mediafire.com/abc/7ry/3331_01.mp4',
    type: 'mp4'
  })
})

test('parseStreamtape reconstruye el enlace get_video', () => {
  const html = '<div id="robotlink" style="display:none;">//streamtape.com/get_video?id=abc&amp;expires=1&amp;ip=1&amp;token=xyz</div>'
  assert.deepEqual(parseStreamtape(html), {
    url: 'https://streamtape.com/get_video?id=abc&expires=1&ip=1&token=xyz',
    type: 'mp4'
  })
})

test('parseDoodstream extrae pass_md5 y token', () => {
  const html = "var pass = '/pass_md5/abc/def'; var token = 'token123';"
  assert.deepEqual(parseDoodstream(html), { pass: '/pass_md5/abc/def', token: 'token123' })
  assert.equal(parseDoodstream('<html></html>'), null)
})

test('unpackPacker descomprime el formato Dean Edwards', () => {
  assert.equal(unpackPacker('0 1 2', 2, 3, ['hola', 'mundo', '']), 'hola mundo 2')
  assert.equal(unpackPacker('0-1', 10, 2, ['video', '']), 'video-1')
})

test('findMediaUrls encuentra URLs absolutas y protocol-relative', () => {
  const html = 'a="https:\\/\\/cdn.example.com\\/a.m3u8?x=1"; b="//cdn.example.com/b.mp4"; c="https://cdn.example.com/c.ts"'
  assert.deepEqual(findMediaUrls(html), [
    'https://cdn.example.com/a.m3u8?x=1',
    'https://cdn.example.com/b.mp4'
  ])
})

test('parseSourcesJson lee el bloque sources', () => {
  const html = 'player.setup({ sources: [{ file: "https://cdn.example.com/video.mp4", type: "video/mp4" }] })'
  assert.deepEqual(parseSourcesJson(html), {
    url: 'https://cdn.example.com/video.mp4',
    type: 'mp4'
  })
})

test('solvePow resuelve el proof of work propio de FileMoon', () => {
  // Vector real aceptado por el servidor de FileMoon.
  assert.equal(solvePow('649221622184420f896515d92dffdf5a', 16), '4973')
})

test('filemoonKey elige las dos partes segun la version', () => {
  const parts = Array.from({ length: 30 }, (_, index) => Buffer.alloc(16, index + 1).toString('base64'))
  const key = filemoonKey({ version: 16, key_parts: parts })
  assert.equal(key.length, 32)
  assert.deepEqual(key.subarray(0, 16), Buffer.alloc(16, 16))
  assert.deepEqual(key.subarray(16), Buffer.alloc(16, 15))
})

test('decryptFilemoonPlayback descifra AES-256-GCM', () => {
  const parts = Array.from({ length: 30 }, (_, index) => Buffer.alloc(16, index + 1).toString('base64'))
  const key = Buffer.concat([
    Buffer.alloc(16, 16),
    Buffer.alloc(16, 15)
  ])
  const iv = crypto.randomBytes(12)
  const config = { sources: [{ url: 'https://cdn.example.com/master.m3u8', height: 1080 }] }
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(config), 'utf8'), cipher.final()])
  const payload = Buffer.concat([ciphertext, cipher.getAuthTag()])

  const decrypted = decryptFilemoonPlayback({
    version: 16,
    key_parts: parts,
    iv: iv.toString('base64'),
    payload: payload.toString('base64')
  })
  assert.deepEqual(decrypted, config)
})

test('pickFilemoonSource elige la mejor calidad', () => {
  const source = pickFilemoonSource([
    { url: 'https://cdn/360.m3u8', height: 360, bitrate_kbps: 500 },
    { url: 'https://cdn/1080.m3u8', height: 1080, bitrate_kbps: 1400 },
    { url: 'https://cdn/720.m3u8', height: 720, bitrate_kbps: 900 }
  ])
  assert.equal(source.url, 'https://cdn/1080.m3u8')
})

test('detectHost reconoce los hosts soportados', () => {
  assert.equal(detectHost('https://mega.nz/file/abc#key', 'Mega'), 'mega')
  assert.equal(detectHost('https://voe.sx/e/abc', 'VOE'), 'voe')
  assert.equal(detectHost('https://bysetayico.com/e/abc/', 'FileMoon'), 'filemoon')
  assert.equal(detectHost('https://www.mp4upload.com/embed-abc.html', 'Mp4Upload'), 'mp4upload')
  assert.equal(detectHost('https://streamtape.com/e/abc', 'Streamtape'), 'streamtape')
  assert.equal(detectHost('https://luluvdo.com/e/abc', 'LuluStream'), 'lulustream')
  assert.equal(detectHost('https://hexupload.net/embed-abc', 'Hexupload'), 'hexupload')
  assert.equal(detectHost('https://dsvplay.com/e/abc', 'Doodstream'), 'doodstream')
  assert.equal(detectHost('https://mediafire.com/file/abc/', 'Mediafire'), 'mediafire')
  assert.equal(detectHost('https://example.com/video.mp4', 'Otro'), 'external')
  // "Omega" no debe confundirse con Mega.
  assert.equal(detectHost('https://archive.org/download/x/y.mp4', 'Omega'), 'external')
})

test('hostLabel y typeForUrl devuelven etiquetas utiles', () => {
  assert.equal(hostLabel('voe'), 'VOE')
  assert.equal(hostLabel('desconocido'), 'Enlace')
  assert.equal(typeForUrl('https://cdn.example.com/master.m3u8?x=1'), 'hls')
  assert.equal(typeForUrl('https://cdn.example.com/video.mp4'), 'mp4')
})
