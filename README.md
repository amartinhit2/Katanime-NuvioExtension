# Katanime Mega

Addon para **Nuvio** y **Stremio** que busca los episodios de anime publicados en
[Katanime](https://katanime.net/), [AnimeYT](https://animeyt.cc/) y [AnimeAV1](https://animeav1.com/) y los expone
como fuentes seleccionables desde **Mega**, **VOE**, **FileMoon**, **Mp4Upload**,
**Streamtape**, **LuluStream**, **Hexupload**, **Doodstream** y **Mediafire**.

El addon no aloja contenido. Solo lee la pagina publica, desencripta el enlace del
reproductor y sirve el video a traves de tu propio servidor con soporte de `Range`
para pausar, buscar y reanudar. Los enlaces HLS se reescriben para pasar tambien
por el proxy.

---

## Caracteristicas

- Se instala como un addon estandar de Stremio/Nuvio mediante una URL de manifest.
- Incluye un **catalogo propio de Katanime** con series y peliculas, visible en
  Descubrir y en la busqueda de Nuvio/Stremio.
- Cada ficha muestra sinopsis, portada, fondo y la lista de episodios con miniatura.
- Aparece como una fuente mas en la lista de reproductores del episodio o pelicula.
- Fuentes soportadas: **Mega**, **VOE**, **FileMoon**, **Mp4Upload**,
  **Streamtape**, **LuluStream**, **Hexupload**, **Doodstream**, **Mediafire**,
  **AnimeYT** y **AnimeAV1**.
- Integra **AnimeYT** como proveedor adicional: busca la serie o pelicula, localiza
  el episodio y agrega sus reproductores (Mega, MP4/HLS directos y hosts conocidos)
  a la misma lista de fuentes de Katanime.
- Integra **AnimeAV1** como proveedor adicional: usa su API SvelteKit (`__data.json`)
  para obtener embeds (HLS, Voe, Byse, MP4Upload) y descargas (Mega, 1Fichier, MP4Upload),
  y los expone como fuentes reproducibles.
- Soporta IDs de **Cinemeta/IMDb** (`tt...`), **Kitsu**, **MyAnimeList**, **AniList**
  y **TMDB**.
- Resuelve temporadas por nombre, por numero absoluto y por partes/cours.
- Traduce titulos ingleses a romaji con AniList, Kitsu o Jikan para encontrar
  entradas de Katanime como `Shingeki no Kyojin` a partir de `Attack on Titan`.
- Proxy propio multi-host con `HTTP Range`, CORS, `Content-Type` correcto,
  reescritura de listas HLS y proteccion SSRF.
- Cache en memoria de busquedas, metadatos, episodios y enlaces extraidos.
- Pagina de inicio publica en español con estado del servicio, instrucciones de
  instalacion, limites de uso, aviso legal y boton de copiar la URL.
- Proteccion contra abuso: limites por IP y globales, concurrencia acotada,
  cuota diaria de trafico persistida y endpoints de depuracion ocultos.
- Funciona en Windows, Linux y macOS con Node.js.
- Incluye `Dockerfile` y un `docker-compose.yml` endurecido (sin privilegios,
  solo lectura, limites de CPU/RAM) para un mini PC o servidor Linux con
  Tailscale Funnel.

---

## Requisitos

- **Node.js 20 o superior** (probado con Node 22).
- `npm` incluido con Node.
- Conexion a Internet para Katanime, AniList/Kitsu, Mega y los hosts de video.
- El dispositivo donde uses Nuvio debe poder abrir la URL del addon.
- Docker y Docker Compose son opcionales; solo hacen falta si vas a desplegarlo
  en un servidor Linux.

No hace falta API key para IMDb, Kitsu, AniList ni MAL. La API key de TMDB es
opcional y solo se usa cuando Nuvio envia un ID `tmdb:...`.

---

## Instalacion

### Windows

1. Instala Node.js desde <https://nodejs.org/> o usa una version portable.
2. Ejecuta `install.bat` (doble clic o desde una consola).
3. Ejecuta `start.bat`.
4. Abre <http://127.0.0.1:7000/> en el navegador.

### Linux / macOS

```bash
chmod +x install.sh start.sh
./install.sh
./start.sh
```

### Instalacion manual

```bash
npm install --omit=dev
cp config.example.json config.json
npm start
```

### Node portable en Windows

Si no quieres instalar Node globalmente, descarga el ZIP de Node, descomprimelo y
arranca el addon con la ruta completa:

```bat
"C:\ruta\a\node\node.exe" src\index.js
```

Para que `start.bat` lo encuentre, agrega la carpeta de Node al `PATH` o edita el
script para usar la ruta completa.

---

## Configuracion

Al instalar se crea `config.json` a partir de `config.example.json`. El archivo no
se sube al repositorio (esta en `.gitignore`).

| Campo | Por defecto | Descripcion |
| --- | --- | --- |
| `port` | `7000` | Puerto HTTP del addon. |
| `host` | `0.0.0.0` | Interfaz de escucha. `0.0.0.0` permite acceso desde la LAN. |
| `publicUrl` | vacio | URL publica o de LAN que se usara en el manifest y en los enlaces. Si esta vacio se deduce de la peticion. |
| `publicMode` | `false` | Modo publico: oculta IPs internas, bloquea `/api/*` sin token y muestra avisos de uso. Se activa solo si `publicUrl` tiene valor. |
| `adminToken` | vacio | Token para `/api/resolve`, `/api/test` y `/health?verbose`. Sin el, esas rutas quedan ocultas en modo publico. |
| `repoUrl` | vacio | Enlace al repositorio que se muestra en la pagina publica. |
| `contactEmail` | vacio | Contacto para retiradas de contenido en la pagina publica. |
| `secret` | vacio | Clave para firmar los enlaces del proxy. Si esta vacio se genera en `.data/secret`. |
| `language` | `es-ES,es;q=0.9` | Cabecera `Accept-Language` para las peticiones a Katanime. |
| `maxStreams` | `8` | Maximo de fuentes devueltas por episodio. |
| `maxCandidates` | `5` | Maximo de coincidencias de Katanime que se evaluan. |
| `maxSearchQueries` | `5` | Maximo de busquedas por titulo. |
| `maxSlugProbes` | `5` | Maximo de slugs que se prueban directamente. |
| `maxEpisodePages` | `60` | Maximo de paginas de episodios (25 por pagina) al generar una ficha. |
| `tokenTtlHours` | `12` | Horas de validez de los enlaces `/mega/...`. |
| `proxyTokenTtlHours` | `12` | Horas de validez de los enlaces `/proxy/...`. |
| `proxyDnsCacheMs` | `300000` | Milisegundos de cache DNS usada por el guard SSRF del proxy. |
| `enrichAliases` | `true` | Completa titulos alternativos con AniList/Kitsu/Jikan. |
| `includeWebFallback` | `true` | Si no hay fuentes, devuelve un enlace web a Katanime. |
| `includeAnimeYt` | `true` | Agrega las fuentes de AnimeYT a cada episodio o pelicula. |
| `includeAnimeAv1` | `true` | Agrega las fuentes de AnimeAV1 a cada episodio o pelicula. |
| `verifyMegaFiles` | `true` | Comprueba nombre y tamano del archivo en Mega antes de devolverlo. |
| `requestTimeoutMs` | `15000` | Timeout de las peticiones HTTP salientes. |
| `tmdbApiKey` | vacio | API key o token Bearer de TMDB para IDs `tmdb:...`. |
| `katanime.baseUrl` | `https://katanime.net` | URL base del sitio. |
| `animeyt.baseUrl` | `https://animeyt.cc` | URL base de AnimeYT. |
| `animeav1.baseUrl` | `https://animeav1.com` | URL base de AnimeAV1. |
| `mega.maxConnections` | `1` | Conexiones simultaneas por descarga de Mega. |

### Limites (`limits`)

Se aplican por IP y por instancia. Con `limits.enabled: false` se desactivan
todos (no recomendado en modo publico).

| Campo | Por defecto | Descripcion |
| --- | --- | --- |
| `catalogPerMinute` | `60` | Peticiones de catalogo por IP y minuto. |
| `metaPerMinute` | `30` | Fichas por IP y minuto. |
| `streamPerMinute` | `40` | Fuentes por IP y minuto. |
| `megaPerMinute` | `120` | Peticiones al proxy `/mega` por IP y minuto. |
| `proxyPerMinute` | `1200` | Peticiones al proxy `/proxy` por IP y minuto (listas y segmentos HLS). |
| `apiPerMinute` | `10` | Peticiones a `/api/*` (solo admin). |
| `pagePerMinute` | `120` | Pagina, manifest y health por IP y minuto. |
| `globalPerMinute` | `600` | Techo global de peticiones por minuto. |
| `maxConcurrentJobs` | `6` | Scraping/resolucion simultanea en toda la instancia. |
| `maxConcurrentStreamsGlobal` | `8` | Reproducciones simultaneas totales. |
| `maxConcurrentStreamsPerIp` | `3` | Reproducciones simultaneas por IP. |
| `dailyBandwidthGb` | `60` | Trafico diario total antes de cortar `/mega` y `/proxy` (`0` = sin limite). |
| `perIpDailyBandwidthGb` | `20` | Trafico diario por IP (`0` = sin limite). |
| `maxSearchLength` | `64` | Longitud maxima del parametro `search`. |
| `maxSkip` | `1000` | Tope de paginacion del catalogo. |
| `trustProxy` | `true` | Usa `X-Forwarded-For` (necesario con Tailscale Funnel). |
| `maxConnections` | `200` | Conexiones TCP simultaneas del servidor HTTP. |

### Variables de entorno

Tienen prioridad sobre `config.json`:

| Variable | Equivale a |
| --- | --- |
| `PORT` | `port` |
| `HOST` | `host` |
| `PUBLIC_URL` | `publicUrl` |
| `PUBLIC_MODE` | `publicMode` (`true`/`false`) |
| `ADMIN_TOKEN` | `adminToken` |
| `REPO_URL` | `repoUrl` |
| `CONTACT_EMAIL` | `contactEmail` |
| `DAILY_BANDWIDTH_GB` | `limits.dailyBandwidthGb` |
| `PER_IP_DAILY_BANDWIDTH_GB` | `limits.perIpDailyBandwidthGb` |
| `MAX_CONCURRENT_STREAMS` | `limits.maxConcurrentStreamsGlobal` |
| `RATE_LIMIT_DISABLED` | Desactiva todos los limites si tiene valor. |
| `SECRET` | `secret` |
| `TMDB_API_KEY` | `tmdbApiKey` |
| `LOG_LEVEL` | `debug`, `info`, `warn` o `error` |

Ejemplo en Linux/macOS:

```bash
PUBLIC_URL="https://mi-addon.example.com" npm start
```

---

## Instalar en Nuvio

1. Arranca el addon y confirma que <http://127.0.0.1:7000/manifest.json> responde.
2. Copia la URL del manifest que aparece en la pagina de inicio.
   - En el mismo PC: `http://127.0.0.1:7000/manifest.json`
   - En una TV, movil o tablet: `http://IP-DE-TU-PC:7000/manifest.json`
3. En Nuvio abre **Addons → Añadir addon** y pega la URL.
4. Instala el addon.
5. En **Descubrir** veras los catalogos **Katanime · Series** y
   **Katanime · Peliculas**.
6. Al buscar un anime, Nuvio consultara el catalogo y mostrara una seccion de
   **Katanime** con los resultados.
7. Abre una ficha para ver la sinopsis y los episodios con su miniatura. Al
   reproducir, elige una fuente **Katanime Mega**, **Katanime VOE**,
   **Katanime FileMoon**, etc. en la lista de reproductores.
8. Para animes que ya tengas en la biblioteca de Nuvio (Cinemeta, MAL, etc.),
   el addon sigue funcionando como fuente sin pasar por el catalogo.

Para consultar las IPs de tu red, mira la pagina de inicio del addon o ejecuta
`ipconfig` en Windows / `ip addr` en Linux.

### Permitir el acceso desde la LAN (Windows)

La primera vez, Windows puede preguntar si permites Node en la red. Acepta para
redes privadas. Tambien puedes crear una regla como administrador:

```bat
netsh advfirewall firewall add rule name="Katanime Mega 7000" dir=in action=allow protocol=TCP localport=7000
```

---

## Catalogo de Katanime

El addon declara dos catalogos con busqueda:

| Catalogo | Tipo | ID |
| --- | --- | --- |
| Katanime · Series | `series` | `katanime-series` |
| Katanime · Peliculas | `movie` | `katanime-movies` |

Las fichas usan IDs propios con el prefijo `katanime:`:

- Ficha: `katanime:<slug>`, por ejemplo `katanime:jujutsu-kaisen-2nd-season`.
- Episodio: `katanime:<slug>:1:<numero>`, por ejemplo
  `katanime:jujutsu-kaisen-2nd-season:1:1`.
- Pelicula: `katanime:<slug>` con tipo `movie`.

Katanime separa cada temporada en su propia ficha (`...-2nd-season`,
`...-3rd-season`, etc.), asi que el catalogo muestra cada una como una entrada
independiente y sus episodios como Temporada 1.

Puedes probar los endpoints a mano:

```bash
curl "http://127.0.0.1:7000/catalog/series/katanime-series.json"
curl "http://127.0.0.1:7000/catalog/series/katanime-series/search=naruto.json"
curl "http://127.0.0.1:7000/catalog/movie/katanime-movies.json?skip=21"
curl "http://127.0.0.1:7000/meta/series/katanime:naruto.json"
curl "http://127.0.0.1:7000/stream/series/katanime:naruto:1:1.json"
```

---

## Docker en un mini PC con Debian

El addon esta preparado para ejecutarse en Docker. El contenedor escucha en el
puerto `7000` y guarda el secreto que firma los enlaces en el volumen
`katanime-data`, para que no cambie al reiniciar.

### 0. Permisos de Docker

Si `docker compose` devuelve:

```text
permission denied while trying to connect to the docker API at unix:///var/run/docker.sock
```

tu usuario no esta en el grupo `docker`. Añadelo y aplica el cambio:

```bash
sudo usermod -aG docker "$USER"
newgrp docker
docker ps
```

Tambien puedes cerrar sesion y volver a entrar por SSH. Si no quieres cambiar
permisos, usa `sudo docker compose ...` en todos los comandos.

Añadir un usuario al grupo `docker` equivale a darle permisos de root sobre el
sistema; en un servidor personal es lo habitual, pero tenlo en cuenta.

### 1. Copiar el proyecto al mini PC

No copies `node_modules` (Docker lo instala dentro de la imagen) ni `.data` (el
secreto se genera en el volumen). Copia solo lo necesario.

La opcion mas sencilla es usar tu home, sin `sudo`:

```bash
ssh admin@mini-pc "mkdir -p ~/nuvioExtension"
scp -r src package.json package-lock.json Dockerfile docker-compose.yml .dockerignore .env.example config.example.json README.md admin@mini-pc:~/nuvioExtension/
```

Si quieres usar `/opt`, primero crea la carpeta con permisos para tu usuario:

```bash
ssh -t admin@mini-pc "sudo mkdir -p /opt/nuvioExtension && sudo chown admin:admin /opt/nuvioExtension"
scp -r src package.json package-lock.json Dockerfile docker-compose.yml .dockerignore .env.example config.example.json README.md admin@mini-pc:/opt/nuvioExtension/
```

El error `scp: stat remote: No such file or directory` suele aparecer cuando el
usuario no puede escribir en el destino (por ejemplo `/opt`) o cuando la carpeta
remota no existe.

Si `scp -r` te da problemas en Windows, puedes empaquetar todo y descomprimirlo
en el servidor:

```bat
tar --exclude=node_modules --exclude=.data -czf nuvioExtension.tar.gz nuvioExtension
scp nuvioExtension.tar.gz admin@mini-pc:~/
ssh aladmin@mini-pc "tar -xzf ~/nuvioExtension.tar.gz"
```

### 2. Configurar

En el mini PC:

```bash
cd ~/nuvioExtension
cp .env.example .env
nano .env
```

Si copiaste el proyecto a `/opt`, usa `cd /opt/nuvioExtension`.

Ajusta al menos:

```env
TZ=Europe/Madrid
PUBLIC_URL=http://100.x.y.z:7000
```

`100.x.y.z` es la IP de Tailscale del mini PC (`tailscale ip -4`). Si vas a usar
Tailscale Serve con HTTPS, pon en `PUBLIC_URL` la URL `https://...ts.net`.

### 3. Arrancar

```bash
docker compose up -d --build
docker compose logs -f
```

Comprueba que responde:

```bash
curl http://127.0.0.1:7000/health
```

Comandos utiles:

```bash
docker compose ps
docker compose restart
docker compose down
docker compose up -d --build   # actualizar tras cambiar el codigo
```

### 4. Instalar en Nuvio

```text
http://100.x.y.z:7000/manifest.json
```

o, si usas Tailscale Serve:

```text
https://mini-pc.tailxxxx.ts.net/manifest.json
```

El contenedor publica el puerto `7000` en el host. Si solo quieres acceso por
Tailscale y no por la LAN, cambia en `docker-compose.yml`:

```yaml
ports:
  - "127.0.0.1:7000:7000"
```

y usa Tailscale Serve para entrar por HTTPS. Tailscale Serve hace de proxy desde
la interfaz de Tailscale a `http://127.0.0.1:7000`.

Para cambiar opciones avanzadas (`maxStreams`, `verifyMegaFiles`, etc.), copia
`config.example.json` a `config.json` en el host y descomenta el volumen de
`config.json` en `docker-compose.yml`.

### 5. Actualizar

Copia los archivos nuevos y reconstruye:

```bash
docker compose up -d --build
```

La configuracion de `.env` y el volumen `katanime-data` se conservan.

---

## Acceso remoto

Nuvio debe poder descargar el manifest y el video desde el dispositivo donde se
reproduce. Si no estas en la misma red, necesitas una de estas opciones.

### Tailscale (recomendado)

#### Directo por IP, sin HTTPS

1. Instala Tailscale en el servidor y en el dispositivo con Nuvio.
2. Inicia sesion con la misma cuenta.
3. Obtén la IP del servidor con `tailscale ip -4`.
4. Usa la IP o el nombre MagicDNS:
   `http://100.x.y.z:7000/manifest.json`
5. Fija la URL en `config.json` o `.env`:

```json
{ "publicUrl": "http://100.x.y.z:7000" }
```

#### HTTPS con Tailscale Serve

Si Nuvio o la TV no aceptan una URL HTTP, Tailscale puede terminar HTTPS por ti:

1. Activa **MagicDNS** y **HTTPS Certificates** en la pagina DNS de la admin de
   Tailscale.
2. En el mini PC:

```bash
tailscale serve --bg 7000
tailscale serve status
```

3. Usa la URL que muestra el comando, con este formato:

```text
https://mini-pc.tailxxxx.ts.net/manifest.json
```

4. Pon esa misma URL en `PUBLIC_URL` (en `.env` o `config.json`) y reinicia el
   addon:

```bash
docker compose up -d
```

Para desactivar el proxy HTTPS:

```bash
tailscale serve reset
```

El dispositivo donde uses Nuvio debe tener Tailscale activo y estar en tu tailnet.
Si la TV no permite instalar Tailscale, usa la seccion de Funnel.

### Tailscale Funnel (acceso publico)

Funnel publica el addon en Internet con HTTPS y sin abrir puertos en el router.
Es la opcion pensada para una instancia publica.

1. Activa **HTTPS Certificates** y **Funnel** en la pagina DNS de la admin de
   Tailscale.
2. En el mini PC:

```bash
tailscale funnel --bg 7000
tailscale funnel status
```

3. Copia la URL que muestra el comando y ponla en `.env`:

```env
PUBLIC_URL=https://mini-pc.tailxxxx.ts.net
PUBLIC_MODE=true
ADMIN_TOKEN=cambia-esto-por-un-token-largo
```

4. Reinicia el contenedor:

```bash
docker compose up -d
```

Funnel solo publica en los puertos `443`, `8443` y `10000`, siempre con HTTPS. El
addon sigue escuchando en `7000` en local y Funnel hace el salto.

Para desactivarlo: `tailscale funnel reset`.

> Con Funnel, cualquiera que tenga la URL puede instalar el addon. Deja los
> limites activos y no pongas `ADMIN_TOKEN` en la pagina publica.

### Cloudflare Tunnel

Para una prueba rapida:

```bash
cloudflared tunnel --url http://localhost:7000
```

Copia la URL `https://...trycloudflare.com` que muestra el comando y usala como
`publicUrl`. Las URLs rapidas cambian cada vez que reinicias el tunel.

Para un tunel permanente, crea un tunel con nombre en Cloudflare, apunta el hostname
a `http://localhost:7000` y configura:

```json
{ "publicUrl": "https://addon.tudominio.com" }
```

### Abrir el puerto en el router

Redirige un puerto TCP publico al puerto `7000` del servidor y usa un DDNS. No se
recomienda exponerlo directamente sin HTTPS ni autenticacion: el addon no tiene
login y cualquiera con la URL podria usar tu proxy.

### Reverse proxy con HTTPS

Si usas Caddy, Nginx o similar, apunta el proxy a `http://127.0.0.1:7000` y define
`publicUrl` con la URL HTTPS final. El addon respeta `X-Forwarded-Proto` y
`X-Forwarded-Host`.

---

## Endpoints

| Ruta | Descripcion | Publico |
| --- | --- | --- |
| `GET /` | Pagina de inicio con la URL del manifest, estado y aviso legal. | Si |
| `GET /manifest.json` | Manifest del addon. | Si |
| `GET /catalog/series/katanime-series.json` | Catalogo de series. Acepta `search=` y `skip=` como extra. | Si |
| `GET /catalog/movie/katanime-movies.json` | Catalogo de peliculas. Acepta `search=` y `skip=` como extra. | Si |
| `GET /meta/series/katanime:<slug>.json` | Ficha con sinopsis, portada y episodios con miniatura. | Si |
| `GET /meta/movie/katanime:<slug>.json` | Ficha de una pelicula. | Si |
| `GET /stream/series/:id.json` | Fuentes de una serie. Formato: `tt123:2:1`, `kitsu:123:2:1`, `mal:21:1:1`, `anilist:16498:1:1`, `katanime:<slug>:1:1`. | Si |
| `GET /stream/movie/:id.json` | Fuentes de una pelicula. Formato: `tt5311514`, `mal:32281`, `katanime:<slug>`. | Si |
| `GET /mega/:token` | Proxy del archivo de Mega con soporte `Range`, `HEAD` y CORS. Devuelve `429` con `Retry-After` al superar un limite. | Si |
| `GET /proxy/:token` | Proxy generico para VOE, FileMoon, Mp4Upload, Streamtape, LuluStream, Hexupload, Doodstream y Mediafire. Soporta `Range`, `HEAD`, CORS y reescritura de listas HLS (claves, mapas, variantes y segmentos). | Si |
| `GET /health` | Estado minimo (sin IPs ni rutas internas). `?token=ADMIN_TOKEN` anade memoria, bloqueos, IP detectada y configuracion. | Si (basico) |
| `GET /robots.txt` | Evita que los bots indexen catalogo, meta, stream, mega, proxy y api. | Si |
| `GET /logo.svg` | Logo del addon. | Si |
| `GET /api/resolve?type=series&id=tt123:2:1&debug=1` | Resolucion con informacion de diagnostico. Devuelve `404` sin token en modo publico. | Solo admin |
| `GET /api/test?title=Attack%20on%20Titan&season=2&episode=1` | Prueba de busqueda por titulo. Devuelve `404` sin token en modo publico. | Solo admin |

En modo publico, `catalog`, `meta` y `stream` devuelven `200` con resultado
vacio y cabeceras `X-RateLimit-*` cuando se supera un limite: asi Nuvio no
interpreta el addon como roto. `/mega` y `/proxy` devuelven `429` porque el
reproductor puede esperar y reintentar.

Ejemplos:

```bash
curl "http://127.0.0.1:7000/stream/series/tt2560140:2:1.json"
curl "http://127.0.0.1:7000/stream/movie/tt5311514.json"
curl "http://127.0.0.1:7000/catalog/series/katanime-series/search=jujutsu.json"
curl "http://127.0.0.1:7000/meta/series/katanime:jujutsu-kaisen-2nd-season.json"
curl -H "Range: bytes=0-63" "http://127.0.0.1:7000/mega/TOKEN"
curl "http://127.0.0.1:7000/api/resolve?type=series&id=tt12343534:2:1&debug=1"
```

---

## Proteccion contra abuso (Tailscale Funnel)

Con Funnel la URL es publica: cualquier persona que la consiga puede instalar el
addon. Estos mecanismos evitan que eso se convierta en un problema para tu mini
PC o tu cuota de Mega:

| Riesgo | Proteccion |
| --- | --- |
| Descargas por el proxy que agotan la cuota de Mega o el ancho de banda | Cuota diaria global y por IP (`dailyBandwidthGb`, `perIpDailyBandwidthGb`), persistida en `.data/usage.json`. Ademas, maximo de reproducciones simultaneas. |
| Inundacion de peticiones (DoS) | Limites por minuto y un techo global, concurrencia acotada, timeouts de servidor y `maxConnections`. |
| Scraping masivo del catalogo | Limites de catalogo/meta/stream por IP, tope de longitud de busqueda y de paginacion, y `robots.txt`. |
| Exposicion de informacion interna | `publicMode` oculta IPs de LAN y desactiva enlaces de depuracion; `/api/*` y el `/health` detallado requieren `ADMIN_TOKEN`. |
| Fallo 0-day en Node/megajs | Contenedor `read_only`, `cap_drop: ALL`, `no-new-privileges`, `pids_limit`, `mem_limit`, `cpus` y `tmpfs` solo en `/tmp`. |

Puntos importantes:

- **No hay autenticacion en el addon**. Tailscale Funnel no pide login: la URL
  es la unica barrera. No publiques `ADMIN_TOKEN` ni rutas `/api/*` en la pagina.
- **La IP se toma de la ultima entrada de `X-Forwarded-For`**. Asi un cliente no
  puede falsificarla para evadir el limite por IP. Solo con `trustProxy: false`
  se ignoran cabeceras proxy (util si sirves directamente sin Funnel).
- **La cuota se resetea al cambiar de dia** en la zona horaria del contenedor
  (`TZ=Europe/Madrid`). Con `0` en los GB se desactiva ese limite.
- **Stremio/Nuvio toleran mal los HTTP errors**: por eso los limites en
  catalogo/meta/stream devuelven resultados vacios con `200`. Los proxies `/mega`
  y `/proxy` devuelven `429` con `Retry-After`.
- El estado publico de `/health` muestra solo version, uptime, reproducciones
  activas, trafico del dia y si los limites estan activos.

Para verificarlo tras desplegar:

```bash
curl https://TU-URL.ts.net/health
curl https://TU-URL.ts.net/health?token=ADMIN_TOKEN
curl -I https://TU-URL.ts.net/robots.txt
```

---

## Como funciona

1. **Catalogo**: indexa `/animes` y `/buscar` de Katanime. Cada ficha se genera
   con `/anime/<slug>/` y la lista completa de episodios con sus miniaturas.
2. **Metadatos**: resuelve el titulo desde Cinemeta, Kitsu, AniList, MAL o TMDB.
3. **Alias**: si el titulo de Nuvio esta en ingles, consulta AniList y despues
   Kitsu para obtener el romaji y los titulos alternativos.
4. **Busqueda**: consulta `/buscar?q=` de Katanime y prueba slugs directos como
   `/anime/shingeki-no-kyojin-season-2/`.
5. **Episodios**: obtiene el total y la lista desde `POST /anime/<slug>/eps` y
   calcula el numero de episodio segun la temporada, los offsets absolutos y las
   partes/cours.
6. **Reproductor**: abre `/capitulo/<slug>-<numero>/`, lee todos los reproductores
   y desencripta sus enlaces con AES-256-CBC.
7. **Extractores**: resuelve Mega, VOE, FileMoon, Mp4Upload, Streamtape,
   LuluStream, Hexupload, Doodstream y Mediafire en paralelo con un limite de
   tiempo. Cada host tiene su propio extractor (por ejemplo, FileMoon incluye
   challenge, attest, captcha, proof of work y descifrado AES-GCM).
8. **Proxy**: firma un token por enlace y sirve el contenido por `/mega/<token>` o
   `/proxy/<token>` con `Range`, `HEAD`, CORS y proteccion SSRF.
9. **Cache**: catalogos 15 min, busquedas 6 h, episodios 2 h, metadatos 24 h,
   atributos de Mega 2 h y enlaces extraidos 10 min.

La primera peticion de un titulo tarda normalmente entre 1 y 3 segundos. Las
siguientes suelen ser casi instantaneas gracias a la cache.

---

## Pruebas

```bash
npm test            # pruebas unitarias (sin red)
npm run test:live   # pruebas reales de fuentes contra Katanime, AniList y hosts de video
npm run test:catalog # catalogo, fichas con previews y streams directos
```

`npm run test:live` resuelve Naruto, Jujutsu Kaisen, One Piece, Attack on Titan y
la pelicula *Your Name*. Necesita conexion y puede fallar si Mega limita la IP, si
alguna fuente externa esta caida o si Katanime cambia su HTML.

Las pruebas unitarias incluyen el parser del catalogo, las fichas con previews,
los IDs `katanime:` (`test/catalog.test.js`), los extractores multi-host
(`test/extractors.test.js`) y el proxy con guard SSRF y reescritura HLS
(`test/proxy.test.js`).

---

## Solucion de problemas

### No aparecen fuentes

- Abre `/api/resolve?...&debug=1` y revisa `meta`, `candidates` y `numbers`.
- Comprueba que el anime existe en Katanime y que el titulo coincide.
- Prueba con un ID de AniList o MAL, que suelen traer mejores alias.
- Si Katanime cambio su HTML o el cifrado del reproductor, habra que actualizar
  `src/katanime.js`.
- Revisa los logs con `LOG_LEVEL=debug`.

### Error 509 o descargas lentas de Mega

Mega limita el ancho de banda por IP. Si aparece un error 509:

- Espera unas horas.
- Usa otra red o una VPN.
- Mantiene `mega.maxConnections` en `1`.
- Evita varias reproducciones simultaneas desde la misma IP.

### El video no reproduce o se queda cargando

- Algunos archivos son MKV o usan codecs que el reproductor de Nuvio no soporta.
- Comprueba que el proxy responde con `Content-Type: video/mp4` o el tipo correcto.
- Prueba con `curl -H "Range: bytes=0-63"` y verifica que devuelve `206`.
- Si el enlace caduco, vuelve a abrir el episodio para generar uno nuevo.

### Nuvio no instala el addon

- La URL debe ser accesible desde el dispositivo, no solo desde el PC.
- En Android/Google TV suele funcionar mejor una URL HTTPS. Usa Tailscale,
  Cloudflare Tunnel o un reverse proxy.
- Comprueba que `/manifest.json` abre en el navegador del dispositivo.
- Revisa que el firewall permita el puerto.

### El puerto 7000 esta en uso

Cambia `port` en `config.json` o arranca con `PORT=7100 npm start`.

### Jikan no responde

No es un problema: el enriquecimiento usa primero AniList y luego Kitsu. Jikan solo
es el ultimo respaldo.

---

## Limitaciones

- Solo devuelve las fuentes que Katanime publica en Mega, VOE, FileMoon,
  Mp4Upload, Streamtape, LuluStream, Hexupload, Doodstream y Mediafire. No busca
  en otros sitios.
- El catalogo depende del HTML de Katanime. Si cambian las tarjetas o el endpoint
  `/eps`, habra que actualizar `src/katanime.js` y `src/catalog.js`.
- Los episodios se muestran como Temporada 1 porque Katanime separa cada temporada
  en una ficha distinta.
- No extrae subtitulos externos; solo los que vengan dentro del archivo.
- La estructura de Katanime, Mega y los demas hosts puede cambiar y romper el
  scraping o los extractores.
- Los enlaces `/mega/...` y `/proxy/...` caducan segun `tokenTtlHours` y
  `proxyTokenTtlHours`.
- El rendimiento depende del ancho de banda de cada host y de tu servidor.
- Algunos hosts pueden estar caidos o bloquear la IP del servidor; en ese caso el
  addon simplemente omite esa fuente.
- En una instancia publica los limites pueden devolver resultados vacios
  temporalmente; ajusta `limits` segun el numero de usuarios reales.

---

## Aviso legal

Este proyecto es solo para uso personal y educativo. No aloja, sube ni distribuye
contenido: únicamente enlaza archivos que Katanime publica en Mega. Si publicas
una instancia con Tailscale Funnel, hazlo bajo tu responsabilidad y mantien los
limites de uso activos.

No esta afiliado a Katanime, Nuvio, Stremio ni Mega. Respeta las leyes de tu pais y
los terminos de servicio de los sitios que uses. El servicio se ofrece "tal cual",
sin garantia de disponibilidad ni soporte, y puede limitar o bloquear trafico para
proteger la infraestructura.

Si eres titular de derechos y quieres retirar un enlace, contacta con el sitio que
aloja el contenido. En una instancia publica puedes indicar tu correo en
`CONTACT_EMAIL` para que aparezca en la pagina de inicio.
