'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')

const {
  Guard,
  RateLimiter,
  Semaphore,
  UsageBudget,
  clientIp,
  localDayKey,
  normalizeIp,
  toBytesFromGb
} = require('../src/guard')

function fakeRequest(headers = {}, remoteAddress = '10.0.0.5') {
  return { headers, socket: { remoteAddress } }
}

test('normalizeIp limpia IPv4 mapeadas, corchetes y puertos', () => {
  assert.equal(normalizeIp('::ffff:203.0.113.9'), '203.0.113.9')
  assert.equal(normalizeIp('203.0.113.9:443'), '203.0.113.9')
  assert.equal(normalizeIp('[2001:db8::1]:443'), '2001:db8::1')
  assert.equal(normalizeIp('::1'), '127.0.0.1')
  assert.equal(normalizeIp('fe80::1%eth0'), 'fe80::1')
  assert.equal(normalizeIp(''), '')
})

test('clientIp usa la ultima IP de X-Forwarded-For (no falsificable)', () => {
  const req = fakeRequest({ 'x-forwarded-for': '1.2.3.4, 198.51.100.7' }, '127.0.0.1')
  assert.equal(clientIp(req, { trustProxy: true }), '198.51.100.7')
})

test('clientIp ignora las cabeceras si trustProxy esta desactivado', () => {
  const req = fakeRequest({ 'x-forwarded-for': '1.2.3.4' }, '::ffff:192.168.1.10')
  assert.equal(clientIp(req, { trustProxy: false }), '192.168.1.10')
})

test('RateLimiter permite hasta el limite y luego bloquea con reintento', () => {
  const limiter = new RateLimiter()
  for (let index = 0; index < 3; index += 1) {
    assert.equal(limiter.consume('k', 3, 60000).allowed, true)
  }
  const blocked = limiter.consume('k', 3, 60000)
  assert.equal(blocked.allowed, false)
  assert.equal(blocked.remaining, 0)
  assert.ok(blocked.retryAfterSeconds >= 1)
})

test('RateLimiter recarga tokens con el tiempo', () => {
  const limiter = new RateLimiter()
  const original = Date.now
  try {
    let now = 1000000
    Date.now = () => now
    for (let index = 0; index < 2; index += 1) limiter.consume('k', 2, 1000)
    assert.equal(limiter.consume('k', 2, 1000).allowed, false)
    now += 1000
    assert.equal(limiter.consume('k', 2, 1000).allowed, true)
  } finally {
    Date.now = original
  }
})

test('RateLimiter recorta el mapa cuando supera maxKeys', () => {
  const limiter = new RateLimiter({ maxKeys: 1000 })
  for (let index = 0; index < 2000; index += 1) limiter.consume(`k${index}`, 5, 60000)
  assert.ok(limiter.buckets.size <= 1000)
})

test('Semaphore entrega el turno al siguiente sin liberar la cuenta', async () => {
  const semaphore = new Semaphore(1)
  assert.equal(semaphore.tryAcquire(), true)
  assert.equal(semaphore.tryAcquire(), false)

  const waiting = semaphore.acquire(1000)
  semaphore.release()
  assert.equal(await waiting, true)
  assert.equal(semaphore.active, 1)

  semaphore.release()
  assert.equal(semaphore.active, 0)
})

test('Semaphore expira la espera cuando no hay hueco', async () => {
  const semaphore = new Semaphore(1)
  semaphore.tryAcquire()
  assert.equal(await semaphore.acquire(20), false)
  semaphore.release()
})

test('UsageBudget aplica el limite global y por IP', () => {
  const budget = new UsageBudget({ file: null, dailyBytes: 100, perIpBytes: 50 })
  assert.equal(budget.canStream('a').ok, true)
  budget.add('a', 40)
  assert.equal(budget.canStream('a').ok, true)
  budget.add('a', 20)
  assert.deepEqual(budget.canStream('a'), { ok: false, scope: 'ip' })
  assert.equal(budget.canStream('b').ok, true)
  budget.add('b', 50)
  assert.deepEqual(budget.canStream('c'), { ok: false, scope: 'global' })
})

test('UsageBudget persiste el consumo del dia y lo descarta al cambiar de dia', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'katanime-budget-'))
  const file = path.join(dir, 'usage.json')
  const today = localDayKey()

  fs.writeFileSync(file, JSON.stringify({ day: today, total: 1234, ips: { '1.2.3.4': 1234 } }))
  const budget = new UsageBudget({ file, dailyBytes: 0, perIpBytes: 0 })
  assert.equal(budget.total, 1234)
  assert.equal(budget.byIp.get('1.2.3.4'), 1234)

  const stale = new UsageBudget({ file: null, dailyBytes: 0 })
  stale.day = '2000-01-01'
  stale.total = 99
  stale.rollover()
  assert.equal(stale.total, 0)
  assert.equal(stale.day, today)

  fs.rmSync(dir, { recursive: true, force: true })
})

test('toBytesFromGb convierte y trata valores invalidos como cero', () => {
  assert.equal(toBytesFromGb(1), 1024 * 1024 * 1024)
  assert.equal(toBytesFromGb(0), 0)
  assert.equal(toBytesFromGb(-5), 0)
  assert.equal(toBytesFromGb('x'), 0)
})

function buildGuard(overrides = {}) {
  return new Guard({
    config: {
      publicMode: true,
      limits: {
        enabled: true,
        catalogPerMinute: 2,
        metaPerMinute: 2,
        streamPerMinute: 2,
        megaPerMinute: 2,
        apiPerMinute: 2,
        pagePerMinute: 2,
        globalPerMinute: 1000,
        maxConcurrentStreamsGlobal: 2,
        maxConcurrentStreamsPerIp: 1,
        dailyBandwidthGb: 0,
        perIpDailyBandwidthGb: 0,
        jobWaitMs: 10,
        ...overrides
      }
    },
    logger: { warn() {}, info() {}, debug() {}, error() {} },
    usageFile: null
  })
}

test('Guard limita por regla y por IP', () => {
  const guard = buildGuard()
  assert.equal(guard.check('catalog', '1.1.1.1').allowed, true)
  assert.equal(guard.check('catalog', '1.1.1.1').allowed, true)
  const blocked = guard.check('catalog', '1.1.1.1')
  assert.equal(blocked.allowed, false)
  assert.equal(blocked.rule, 'catalog')
  assert.equal(guard.check('catalog', '2.2.2.2').allowed, true)
  assert.ok(guard.stats().blocked.rate >= 1)
})

test('Guard aplica el maximo de reproducciones simultaneas por IP', () => {
  const guard = buildGuard()
  const first = guard.beginStream('1.1.1.1')
  assert.equal(first.ok, true)
  const second = guard.beginStream('1.1.1.1')
  assert.equal(second.ok, false)
  assert.equal(second.reason, 'concurrency')
  first.release()
  const third = guard.beginStream('1.1.1.1')
  assert.equal(third.ok, true)
  third.release()
  assert.equal(guard.stats().activeStreams, 0)
})

test('Guard corta la reproduccion al superar el trafico del dia', () => {
  const guard = buildGuard()
  guard.budget.dailyBytes = 10
  guard.addBytes('1.1.1.1', 10)
  const lease = guard.beginStream('1.1.1.1')
  assert.equal(lease.ok, false)
  assert.equal(lease.reason, 'bandwidth')
  assert.equal(lease.scope, 'global')
})

test('Guard usa un fichero de consumo por defecto y permite desactivarlo con null', () => {
  const logger = { warn() {}, info() {}, debug() {}, error() {} }
  const withDefault = new Guard({ config: {}, logger })
  assert.ok(withDefault.budget.file)
  assert.match(withDefault.budget.file, /usage\.json$/)

  const disabled = new Guard({ config: {}, logger, usageFile: null })
  assert.equal(disabled.budget.file, null)
})

test('Guard se puede desactivar sin romper las comprobaciones', () => {
  const guard = buildGuard({ enabled: false })
  for (let index = 0; index < 10; index += 1) {
    assert.equal(guard.check('catalog', '1.1.1.1').allowed, true)
  }
  assert.equal(guard.beginStream('1.1.1.1').ok, true)
  assert.equal(guard.stats().enabled, false)
})
