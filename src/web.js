'use strict'

const os = require('os')
const { escapeHtml } = require('./util')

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

function renderLanding({ config, manifestUrl, packageJson, running }) {
  const lan = localAddresses(config.port)
  const publicReady = Boolean(config.publicUrl)
  const tmdbReady = Boolean(config.tmdbApiKey)
  const safeManifest = escapeHtml(manifestUrl)
  const rootUrl = manifestUrl.replace(/\/manifest\.json$/, '')
  const testUrl = `${rootUrl}/stream/series/tt0409591:1:1.json`
  const catalogUrl = `${rootUrl}/catalog/series/katanime-series.json`
  const moviesUrl = `${rootUrl}/catalog/movie/katanime-movies.json`
  const metaUrl = `${rootUrl}/meta/series/katanime:naruto.json`

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Katanime Mega · Addon para Nuvio</title>
<style>
  :root{color-scheme:dark;--bg:#070b14;--card:#101827;--card2:#0c1422;--line:#1f2b3f;--text:#e5edf9;--muted:#92a4bd;--accent:#8b5cf6;--accent2:#22d3ee;--ok:#34d399;--warn:#fbbf24}
  *{box-sizing:border-box}
  body{margin:0;font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;background:radial-gradient(1200px 600px at 15% -10%,#2e1065 0%,transparent 55%),radial-gradient(900px 500px at 90% 0%,#083344 0%,transparent 50%),var(--bg);color:var(--text);min-height:100vh}
  .wrap{max-width:1040px;margin:0 auto;padding:42px 22px 60px}
  header{display:flex;gap:18px;align-items:center;margin-bottom:30px}
  .logo{width:72px;height:72px;border-radius:18px;box-shadow:0 18px 50px rgba(124,58,237,.35)}
  h1{font-size:clamp(26px,4vw,40px);margin:0;letter-spacing:-.03em}
  .sub{color:var(--muted);margin:6px 0 0;font-size:15px}
  .badge{display:inline-flex;align-items:center;gap:8px;border:1px solid var(--line);background:rgba(16,24,39,.75);padding:6px 11px;border-radius:999px;font-size:12px;color:var(--muted);margin-top:10px}
  .dot{width:8px;height:8px;border-radius:50%;background:${running ? 'var(--ok)' : 'var(--warn)'};box-shadow:0 0 12px currentColor}
  .grid{display:grid;grid-template-columns:1.25fr .75fr;gap:18px}
  @media(max-width:820px){.grid{grid-template-columns:1fr}}
  .card{background:linear-gradient(180deg,rgba(19,29,47,.94),rgba(12,20,34,.94));border:1px solid var(--line);border-radius:18px;padding:22px;box-shadow:0 12px 40px rgba(0,0,0,.22)}
  .card h2{font-size:16px;margin:0 0 14px;letter-spacing:.01em}
  .url{display:flex;gap:10px;align-items:stretch;flex-wrap:wrap}
  .url input{flex:1 1 320px;min-width:0;background:#080f1c;border:1px solid #263650;color:var(--text);border-radius:12px;padding:13px 14px;font-size:14px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
  button{cursor:pointer;border:0;border-radius:12px;padding:13px 17px;font-weight:700;color:#08111f;background:linear-gradient(135deg,var(--accent2),#a78bfa);transition:transform .12s ease,filter .12s ease}
  button:hover{transform:translateY(-1px);filter:brightness(1.06)}
  button.secondary{background:#182236;color:var(--text);border:1px solid #2a3a54}
  .steps{margin:0;padding:0;list-style:none;counter-reset:step}
  .steps li{counter-increment:step;display:flex;gap:12px;margin:12px 0;color:#c8d5e7;line-height:1.45}
  .steps li:before{content:counter(step);flex:0 0 26px;height:26px;border-radius:50%;display:grid;place-items:center;background:#1b2540;border:1px solid #31425f;font-size:12px;color:#c4b5fd;font-weight:800}
  code{background:#0a1220;border:1px solid #1d2b42;border-radius:6px;padding:2px 6px;font-size:.9em}
  .list{display:grid;gap:10px;margin:0;padding:0;list-style:none}
  .list li{display:flex;justify-content:space-between;gap:12px;border-bottom:1px dashed #1c2940;padding-bottom:9px;font-size:14px;color:#bfcee2}
  .list li:last-child{border:0;padding-bottom:0}
  .k{color:var(--muted)}
  .ok{color:var(--ok)}.warn{color:var(--warn)}
  .links{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
  .links a{color:#a5f3fc;text-decoration:none;border:1px solid #1f3a4d;background:#0a1822;padding:8px 11px;border-radius:9px;font-size:13px}
  .links a:hover{border-color:#22d3ee}
  .note{margin-top:18px;padding:14px 16px;border-radius:12px;border:1px solid #3b2f14;background:rgba(120,83,15,.14);color:#fde68a;font-size:13px;line-height:1.5}
  .foot{color:#64748b;font-size:12px;margin-top:26px;line-height:1.6}
  .toast{position:fixed;left:50%;bottom:26px;transform:translate(-50%,20px);background:#0f1b2d;border:1px solid #2b405e;color:#d9e6f7;padding:10px 16px;border-radius:999px;font-size:13px;opacity:0;pointer-events:none;transition:.2s}
  .toast.show{opacity:1;transform:translate(-50%,0)}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <img class="logo" src="/logo.svg" alt="Logo">
    <div>
      <h1>Katanime <span style="background:linear-gradient(135deg,#22d3ee,#a78bfa);-webkit-background-clip:text;background-clip:text;color:transparent">Mega</span></h1>
      <p class="sub">Catalogo de Katanime con episodios y previews, ademas de fuentes alojadas en Mega para Nuvio/Stremio.</p>
      <span class="badge"><span class="dot"></span>${running ? 'Servidor activo' : 'Servidor detenido'} · v${escapeHtml(packageJson.version)}</span>
    </div>
  </header>

  <div class="grid">
    <section class="card">
      <h2>Instalar en Nuvio</h2>
      <div class="url">
        <input id="manifest" readonly value="${safeManifest}" onclick="this.select()">
        <button onclick="copyManifest()">Copiar URL</button>
      </div>
      <ol class="steps">
        <li>Copia la URL del addon. Debe ser accesible desde el dispositivo donde usas Nuvio.</li>
        <li>Abre <strong>Nuvio → Addons → Añadir addon</strong> (o el icono <code>+</code>).</li>
        <li>Pega la URL y confirma la instalación.</li>
        <li>En <strong>Descubrir</strong> veras los catalogos <strong>Katanime · Series</strong> y <strong>Katanime · Peliculas</strong>.</li>
        <li>Al buscar cualquier anime aparecera una seccion <strong>Katanime</strong> con sus resultados.</li>
        <li>Entra en una ficha para ver los episodios con su miniatura y elige <strong>Katanime Mega</strong> al reproducir.</li>
      </ol>
      <div class="links">
        <a href="${safeManifest}" target="_blank" rel="noreferrer">Ver manifest.json</a>
        <a href="${escapeHtml(catalogUrl)}" target="_blank" rel="noreferrer">Catalogo de series</a>
        <a href="${escapeHtml(moviesUrl)}" target="_blank" rel="noreferrer">Catalogo de peliculas</a>
        <a href="${escapeHtml(metaUrl)}" target="_blank" rel="noreferrer">Ficha de Naruto</a>
        <a href="${escapeHtml(testUrl)}" target="_blank" rel="noreferrer">Probar Naruto S1E1</a>
        <a href="/health" target="_blank" rel="noreferrer">Estado del servidor</a>
      </div>
      <div class="note">
        Si Nuvio está en otro dispositivo (TV, tablet, telefono), usa la IP de tu red local en la URL.
        Para acceso remoto necesitas un tunel (Cloudflare Tunnel, Tailscale) o abrir el puerto en el router.
      </div>
    </section>

    <aside class="card">
      <h2>Servidor</h2>
      <ul class="list">
        <li><span class="k">Version</span><span>${escapeHtml(packageJson.version)}</span></li>
        <li><span class="k">Node</span><span>${escapeHtml(process.version)}</span></li>
        <li><span class="k">Puerto</span><span>${escapeHtml(config.port)}</span></li>
        <li><span class="k">URL publica</span><span class="${publicReady ? 'ok' : 'warn'}">${publicReady ? 'Configurada' : 'No configurada'}</span></li>
        <li><span class="k">TMDB</span><span class="${tmdbReady ? 'ok' : 'warn'}">${tmdbReady ? 'API key configurada' : 'Sin API key'}</span></li>
        <li><span class="k">Fuentes max.</span><span>${escapeHtml(config.maxStreams)}</span></li>
      </ul>
      ${lan.length ? `<h2 style="margin-top:22px">URLs de tu red</h2>
      <div class="links">${lan.map((address) => `<a href="${escapeHtml(address)}/manifest.json" target="_blank" rel="noreferrer">${escapeHtml(address.replace(/^https?:\/\//, ''))}</a>`).join('')}</div>` : ''}
    </aside>
  </div>

  <div class="card" style="margin-top:18px">
    <h2>Catalogo y busqueda</h2>
    <ul class="list">
      <li><span class="k">Series</span><span>Listado de anime con portada, año y estado, con paginacion.</span></li>
      <li><span class="k">Peliculas</span><span>Catalogo separado para las peliculas de Katanime.</span></li>
      <li><span class="k">Busqueda</span><span>Al buscar en Nuvio aparece una seccion de Katanime con los resultados.</span></li>
      <li><span class="k">Fichas</span><span>Sinopsis, portada, fondo y episodios con miniatura y numero.</span></li>
    </ul>
    <div class="note">
      Katanime separa cada temporada en su propia ficha, asi que los episodios se muestran como Temporada 1.
      Las miniaturas se cargan directamente desde Katanime.
    </div>
  </div>

  <div class="card" style="margin-top:18px">
    <h2>Como funciona</h2>
    <ul class="list">
      <li><span class="k">1.</span><span>Indexa los catalogos y la busqueda de Katanime, con portadas y previews de episodios.</span></li>
      <li><span class="k">2.</span><span>Resuelve el titulo del anime desde Cinemeta, Kitsu, MAL, AniList o TMDB.</span></li>
      <li><span class="k">3.</span><span>Busca la serie y el episodio en Katanime, incluyendo temporadas con nombres especiales.</span></li>
      <li><span class="k">4.</span><span>Desencripta el enlace del reproductor y obtiene el archivo de Mega.</span></li>
      <li><span class="k">5.</span><span>Lo sirve por tu propio servidor con soporte de <code>Range</code> para poder buscar y pausar.</span></li>
    </ul>
    <div class="note">
      Mega limita el ancho de banda por IP. Si aparece un error 509, espera o usa otra red/VPN.
      El addon no aloja contenido: solo enlaza lo que Katanime publica en Mega.
    </div>
  </div>

  <p class="foot">
    Uso personal. Este proyecto no esta afiliado a Katanime, Nuvio ni Mega.
    Verifica las leyes de tu pais antes de usar el contenido.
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
