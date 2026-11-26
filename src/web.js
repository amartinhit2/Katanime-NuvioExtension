'use strict'

const os = require('os')
const { escapeHtml, formatBytes } = require('./util')

const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#7c3aed"/>
      <stop offset="1" stop-color="#06b6d4"/>
    </linearGradient>
  </defs>
  <rect width="256" height="256" rx="56" fill="#0b1020"/>
  <path d="M58 178V78h22l48 58V78h24v100h-22l-48-58v58H58Z" fill="url(#g)"/>
  <path d="M176 78h26l-26 50 26 50h-26l-13-25-13 25h-26l26-50-26-50h26l13 25 13-25Z" fill="#e2e8f0" opacity=".92"/>
</svg>`

function localAddresses(port) {
  const result = []
  const interfaces = os.networkInterfaces()
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal) continue
      result.push(`http://${entry.address}:${port}`)
    }
  }
  return [...new Set(result)]
}

function formatUptime(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0))
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (days > 0) return `${days} d ${hours} h`
  if (hours > 0) return `${hours} h ${minutes} min`
  return `${minutes} min`
}

function renderLanding({ config, manifestUrl, packageJson, running, publicMode = false, stats = null }) {
  const lan = publicMode ? [] : localAddresses(config.port)
  const limits = config.limits || {}
  const traffic = (stats && stats.traffic) || {}
  const usedBytes = Number(traffic.totalBytes) || 0
  const limitBytes = Number(traffic.globalLimitBytes) || 0
  const trafficLimitGb = limitBytes ? Math.round(limitBytes / 1024 / 1024 / 1024) : Number(limits.dailyBandwidthGb) || 0
  const perIpLimitGb = Number(limits.perIpDailyBandwidthGb) || 0
  const activeStreams = Number(stats && stats.activeStreams) || 0
  const maxStreams = Number(stats && stats.maxConcurrentStreams) || Number(limits.maxConcurrentStreamsGlobal) || 0
  const uptime = formatUptime(stats && stats.uptimeSeconds)

  const safeManifest = escapeHtml(manifestUrl)
  const stremioUrl = escapeHtml(manifestUrl.replace(/^https?:\/\//, 'stremio://'))
  const rootUrl = manifestUrl.replace(/\/manifest\.json$/, '')
  const catalogUrl = `${rootUrl}/catalog/series/katanime-series.json`
  const moviesUrl = `${rootUrl}/catalog/movie/katanime-movies.json`
  const metaUrl = `${rootUrl}/meta/series/katanime:naruto.json`
  const repoUrl = config.repoUrl ? escapeHtml(config.repoUrl) : ''
  const contact = config.contactEmail ? escapeHtml(config.contactEmail) : ''
  const trafficPercent = limitBytes ? Math.min(100, Math.round((usedBytes / limitBytes) * 100)) : 0

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Katanime Mega · Addon de anime para Nuvio y Stremio</title>
<meta name="description" content="Addon publico para Nuvio y Stremio: catalogo de anime de Katanime, fichas con previews de episodios y fuentes alojadas en Mega.">
<meta name="robots" content="index,follow">
<meta property="og:type" content="website">
<meta property="og:title" content="Katanime Mega · Addon de anime para Nuvio y Stremio">
<meta property="og:description" content="Catalogo de anime, episodios con miniatura y fuentes Mega en un solo addon.">
<meta property="og:image" content="${escapeHtml(rootUrl)}/logo.svg">
<style>
  :root{color-scheme:dark;--bg:#070b14;--card:#101827;--line:#1f2b3f;--text:#e5edf9;--muted:#92a4bd;--accent:#8b5cf6;--accent2:#22d3ee;--ok:#34d399;--warn:#fbbf24;--bad:#f87171}
  *{box-sizing:border-box}
  body{margin:0;font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;background:radial-gradient(1200px 600px at 15% -10%,#2e1065 0%,transparent 55%),radial-gradient(900px 500px at 90% 0%,#083344 0%,transparent 50%),var(--bg);color:var(--text);min-height:100vh;-webkit-font-smoothing:antialiased}
  a{color:#a5f3fc}
  .wrap{max-width:1060px;margin:0 auto;padding:40px 22px 64px}
  header{display:flex;gap:18px;align-items:center;margin-bottom:16px;flex-wrap:wrap}
  .logo{width:70px;height:70px;border-radius:18px;box-shadow:0 18px 50px rgba(124,58,237,.35)}
  h1{font-size:clamp(26px,4vw,40px);margin:0;letter-spacing:-.03em}
  .grad{background:linear-gradient(135deg,#22d3ee,#a78bfa);-webkit-background-clip:text;background-clip:text;color:transparent}
  .sub{color:var(--muted);margin:8px 0 0;font-size:15px;max-width:640px;line-height:1.55}
  .chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}
  .badge{display:inline-flex;align-items:center;gap:8px;border:1px solid var(--line);background:rgba(16,24,39,.75);padding:6px 11px;border-radius:999px;font-size:12px;color:var(--muted)}
  .dot{width:8px;height:8px;border-radius:50%;background:${running ? 'var(--ok)' : 'var(--warn)'};box-shadow:0 0 12px currentColor}
  .grid{display:grid;grid-template-columns:1.3fr .7fr;gap:18px}
  @media(max-width:880px){.grid{grid-template-columns:1fr}}
  .card{background:linear-gradient(180deg,rgba(19,29,47,.94),rgba(12,20,34,.94));border:1px solid var(--line);border-radius:18px;padding:22px;box-shadow:0 12px 40px rgba(0,0,0,.22)}
  .card h2{font-size:16px;margin:0 0 14px;letter-spacing:.01em}
  .card h2 small{color:var(--muted);font-weight:500;font-size:12px;margin-left:6px}
  .url{display:flex;gap:10px;align-items:stretch;flex-wrap:wrap}
  .url input{flex:1 1 300px;min-width:0;background:#080f1c;border:1px solid #263650;color:var(--text);border-radius:12px;padding:13px 14px;font-size:13px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
  button,.btn{cursor:pointer;border:0;border-radius:12px;padding:12px 16px;font-weight:700;color:#08111f;background:linear-gradient(135deg,var(--accent2),#a78bfa);transition:transform .12s ease,filter .12s ease;font-size:14px;text-decoration:none;display:inline-flex;align-items:center;gap:8px}
  button:hover,.btn:hover{transform:translateY(-1px);filter:brightness(1.06)}
  .btn.secondary{background:#182236;color:var(--text);border:1px solid #2a3a54}
  .actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:12px}
  .steps{margin:14px 0 0;padding:0;list-style:none;counter-reset:step}
  .steps li{counter-increment:step;display:flex;gap:12px;margin:11px 0;color:#c8d5e7;line-height:1.5;font-size:14px}
  .steps li:before{content:counter(step);flex:0 0 26px;height:26px;border-radius:50%;display:grid;place-items:center;background:#1b2540;border:1px solid #31425f;font-size:12px;color:#c4b5fd;font-weight:800}
  code{background:#0a1220;border:1px solid #1d2b42;border-radius:6px;padding:2px 6px;font-size:.88em}
  .list{display:grid;gap:10px;margin:0;padding:0;list-style:none}
  .list li{display:flex;justify-content:space-between;gap:14px;border-bottom:1px dashed #1c2940;padding-bottom:9px;font-size:14px;color:#bfcee2}
  .list li:last-child{border:0;padding-bottom:0}
  .k{color:var(--muted)}
  .ok{color:var(--ok)}.warn{color:var(--warn)}.bad{color:var(--bad)}
  .bar{height:8px;border-radius:999px;background:#0b1524;border:1px solid #1d2b42;overflow:hidden;margin-top:8px}
  .bar>span{display:block;height:100%;background:linear-gradient(90deg,#22d3ee,#a78bfa);width:${trafficPercent}%}
  .links{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
  .links a{text-decoration:none;border:1px solid #1f3a4d;background:#0a1822;padding:8px 11px;border-radius:9px;font-size:13px;color:#a5f3fc}
  .links a:hover{border-color:#22d3ee}
  .note{margin-top:16px;padding:13px 15px;border-radius:12px;border:1px solid #3b2f14;background:rgba(120,83,15,.14);color:#fde68a;font-size:13px;line-height:1.55}
  .note.blue{border-color:#164e63;background:rgba(8,145,178,.12);color:#bae6fd}
  .note.red{border-color:#7f1d1d;background:rgba(185,28,28,.12);color:#fecaca}
  .table{width:100%;border-collapse:collapse;font-size:13.5px}
  .table th,.table td{text-align:left;padding:9px 8px;border-bottom:1px dashed #1c2940;vertical-align:top}
  .table th{color:var(--muted);font-weight:600}
  .table td:last-child{text-align:right;color:#dbe7f5;white-space:nowrap}
  .cols{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:18px}
  @media(max-width:880px){.cols{grid-template-columns:1fr}}
  .foot{color:#64748b;font-size:12px;margin-top:28px;line-height:1.7}
  .foot strong{color:#94a3b8}
  .toast{position:fixed;left:50%;bottom:26px;transform:translate(-50%,20px);background:#0f1b2d;border:1px solid #2b405e;color:#d9e6f7;padding:10px 16px;border-radius:999px;font-size:13px;opacity:0;pointer-events:none;transition:.2s}
  .toast.show{opacity:1;transform:translate(-50%,0)}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <img class="logo" src="/logo.svg" alt="Katanime Mega">
    <div>
      <h1>Katanime <span class="grad">Mega</span></h1>
      <p class="sub">Addon publico para <strong>Nuvio</strong> y <strong>Stremio</strong>. Catalogo de anime de Katanime con fichas, episodios con miniatura y fuentes alojadas en Mega.</p>
      <div class="chips">
        <span class="badge"><span class="dot"></span>${running ? 'Servicio activo' : 'Servicio detenido'}</span>
        <span class="badge">v${escapeHtml(packageJson.version)}</span>
        <span class="badge">Sin registro</span>
        <span class="badge">Gratis</span>
      </div>
    </div>
  </header>

  <div class="grid">
    <section class="card">
      <h2>Instalar en Nuvio o Stremio</h2>
      <div class="url">
        <input id="manifest" readonly value="${safeManifest}" onclick="this.select()" aria-label="URL del manifest">
        <button onclick="copyManifest()">Copiar URL</button>
      </div>
      <div class="actions">
        <a class="btn" href="${stremioUrl}">Abrir en la app</a>
        <a class="btn secondary" href="${safeManifest}" target="_blank" rel="noreferrer">Ver manifest.json</a>
      </div>
      <ol class="steps">
        <li>Copia la URL del addon.</li>
        <li>Abre <strong>Nuvio → Addons → Añadir addon</strong> (o el icono <code>+</code>). En Stremio, <strong>Addons → Install from URL</strong>.</li>
        <li>Pega la URL y confirma la instalacion.</li>
        <li>En <strong>Descubrir</strong> aparecen <strong>Katanime · Series</strong> y <strong>Katanime · Peliculas</strong>.</li>
        <li>Al buscar cualquier anime aparece una seccion <strong>Katanime</strong> con los resultados.</li>
        <li>Entra en una ficha para ver los episodios con su miniatura y elige <strong>Katanime Mega</strong> al reproducir.</li>
      </ol>
      <div class="links">
        <a href="${escapeHtml(catalogUrl)}" target="_blank" rel="noreferrer">Catalogo de series</a>
        <a href="${escapeHtml(moviesUrl)}" target="_blank" rel="noreferrer">Catalogo de peliculas</a>
        <a href="${escapeHtml(metaUrl)}" target="_blank" rel="noreferrer">Ficha de ejemplo</a>
        <a href="/health" target="_blank" rel="noreferrer">Estado tecnico</a>
      </div>
    </section>

    <aside class="card">
      <h2>Estado del servicio</h2>
      <ul class="list">
        <li><span class="k">Estado</span><span class="${running ? 'ok' : 'warn'}">${running ? 'Operativo' : 'Detenido'}</span></li>
        <li><span class="k">Version</span><span>${escapeHtml(packageJson.version)}</span></li>
        <li><span class="k">Encendido</span><span>${escapeHtml(uptime)}</span></li>
        <li><span class="k">Reproducciones</span><span>${activeStreams} / ${maxStreams}</span></li>
        <li><span class="k">Trafico hoy</span><span>${escapeHtml(formatBytes(usedBytes))}${trafficLimitGb ? ` / ${trafficLimitGb} GB` : ''}</span></li>
      </ul>
      ${limitBytes ? `<div class="bar" title="Consumo diario"><span></span></div>` : ''}
      <div class="note blue" style="margin-top:16px">
        Servicio compartido y sin garantias. Los limites se aplican por conexion para que todos puedan reproducir.
      </div>
      ${lan.length ? `<h2 style="margin-top:22px">Acceso en tu red <small>LAN</small></h2>
      <div class="links">${lan.map((address) => `<a href="${escapeHtml(address)}/manifest.json" target="_blank" rel="noreferrer">${escapeHtml(address.replace(/^https?:\/\//, ''))}</a>`).join('')}</div>` : ''}
    </aside>
  </div>

  <div class="cols">
    <div class="card">
      <h2>Que incluye</h2>
      <ul class="list">
        <li><span class="k">Series</span><span>Catalogo con portada, año y estado</span></li>
        <li><span class="k">Peliculas</span><span>Catalogo separado</span></li>
        <li><span class="k">Busqueda</span><span>Seccion propia al buscar</span></li>
        <li><span class="k">Fichas</span><span>Sinopsis, fondo y episodios</span></li>
        <li><span class="k">Previews</span><span>Miniatura por episodio</span></li>
        <li><span class="k">Reproductor</span><span>Soporte de <code>Range</code></span></li>
      </ul>
      <div class="note">
        Katanime separa cada temporada en su propia ficha, asi que los episodios se muestran como <strong>Temporada 1</strong>.
      </div>
    </div>

    <div class="card">
      <h2>Como funciona</h2>
      <ul class="list">
        <li><span class="k">1</span><span>Indexa catalogo y busqueda de Katanime</span></li>
        <li><span class="k">2</span><span>Resuelve titulos con Cinemeta, Kitsu, AniList o MAL</span></li>
        <li><span class="k">3</span><span>Localiza la serie y el episodio exactos</span></li>
        <li><span class="k">4</span><span>Desencripta el enlace de Mega</span></li>
        <li><span class="k">5</span><span>Lo sirve con cache y <code>Range</code></span></li>
      </ul>
      <div class="note">
        Mega limita el ancho de banda por IP. Si ves un error <strong>509</strong>, espera o usa otra red.
      </div>
    </div>
  </div>

  <div class="card" style="margin-top:18px">
    <h2>Limites de uso <small>para mantener el servicio disponible</small></h2>
    <table class="table">
      <tr><th>Recurso</th><th>Limite</th></tr>
      <tr><td>Catalogo (por conexion)</td><td>${escapeHtml(limits.catalogPerMinute || 60)} pet./min</td></tr>
      <tr><td>Fichas (por conexion)</td><td>${escapeHtml(limits.metaPerMinute || 30)} pet./min</td></tr>
      <tr><td>Fuentes (por conexion)</td><td>${escapeHtml(limits.streamPerMinute || 40)} pet./min</td></tr>
      <tr><td>Reproducciones simultaneas</td><td>${escapeHtml(limits.maxConcurrentStreamsPerIp || 3)} por conexion · ${escapeHtml(limits.maxConcurrentStreamsGlobal || 8)} en total</td></tr>
      <tr><td>Trafico diario</td><td>${perIpLimitGb ? `${perIpLimitGb} GB por conexion` : 'Sin limite por conexion'}${trafficLimitGb ? ` · ${trafficLimitGb} GB en total` : ''}</td></tr>
      <tr><td>Busqueda</td><td>Hasta ${escapeHtml(limits.maxSearchLength || 64)} caracteres</td></tr>
    </table>
    <div class="note blue">
      Si superas un limite, el addon devuelve resultados vacios unos segundos en lugar de romper la app.
      Para el reproductor, la respuesta es <code>429</code> con <code>Retry-After</code>.
    </div>
  </div>

  <div class="card" style="margin-top:18px">
    <h2>Aviso legal y uso responsable</h2>
    <div class="note red">
      <strong>Este servicio no aloja contenido.</strong> Solo indexa enlaces publicos de Katanime y los reproduce
      desde Mega a traves de un proxy propio. No se sube, almacena ni distribuye ningun archivo.
    </div>
    <ul class="list" style="margin-top:16px">
      <li><span class="k">Titularidad</span><span>Todo el contenido pertenece a sus autores y licenciantes.</span></li>
      <li><span class="k">Uso</span><span>Personal y privado. No se permite revender ni automatizar descargas masivas.</span></li>
      <li><span class="k">Garantias</span><span>Servicio "tal cual", sin disponibilidad ni soporte garantizados.</span></li>
      <li><span class="k">Bloqueos</span><span>Se puede limitar o bloquear trafico para proteger la infraestructura.</span></li>
      <li><span class="k">Afiliacion</span><span>Sin relacion con Katanime, Nuvio, Stremio ni Mega.</span></li>
    </ul>
    <div class="note">
      ${contact
        ? `Si eres titular de derechos y quieres retirar un enlace, escribe a <strong>${contact}</strong>.`
        : 'Si eres titular de derechos y quieres retirar un enlace, contacta a traves del repositorio del proyecto.'}
      Cumple la legislacion de tu pais antes de usar el servicio.
    </div>
    ${repoUrl ? `<div class="actions"><a class="btn secondary" href="${repoUrl}" target="_blank" rel="noreferrer">Ver codigo en GitHub</a></div>` : ''}
  </div>

  <p class="foot">
    <strong>Katanime Mega</strong> · addon de codigo abierto para Nuvio y Stremio.
    No aloja archivos: solo enlaza lo que Katanime publica en Mega.
    ${publicMode ? 'Instancia publica con limites de uso.' : 'Instancia autoalojada.'}
  </p>
</div>
<div class="toast" id="toast">URL copiada</div>
<script>
async function copyManifest() {
  const input = document.getElementById('manifest')
  const text = input.value
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    input.select()
    document.execCommand('copy')
  }
  const toast = document.getElementById('toast')
  toast.classList.add('show')
  setTimeout(() => toast.classList.remove('show'), 1400)
}
</script>
</body>
</html>`
}

module.exports = { LOGO_SVG, localAddresses, renderLanding }
