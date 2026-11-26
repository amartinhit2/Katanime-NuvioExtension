# Katanime Mega

Addon para **Nuvio** y **Stremio** que busca los episodios de anime publicados en
[Katanime](https://katanime.net/) y los expone como fuentes seleccionables cuando
el archivo esta alojado en **Mega**.

El addon no aloja contenido. Solo lee la pagina publica, desencripta el enlace del
reproductor y sirve el archivo de Mega a traves de tu propio servidor con soporte
de `Range` para pausar, buscar y reanudar.

---

## Caracteristicas

- Se instala como un addon estandar de Stremio/Nuvio mediante una URL de manifest.
- Incluye un **catalogo propio de Katanime** con series y peliculas, visible en
  Descubrir y en la busqueda de Nuvio/Stremio.
- Cada ficha muestra sinopsis, portada, fondo y la lista de episodios con miniatura.
- Aparece como una fuente mas en la lista de reproductores del episodio o pelicula.
- Soporta IDs de **Cinemeta/IMDb** (`tt...`), **Kitsu**, **MyAnimeList**, **AniList**
  y **TMDB**.
- Resuelve temporadas por nombre, por numero absoluto y por partes/cours.
- Traduce titulos ingleses a romaji con AniList, Kitsu o Jikan para encontrar
  entradas de Katanime como `Shingeki no Kyojin` a partir de `Attack on Titan`.
- Proxy propio para Mega con `HTTP Range`, CORS y `Content-Type` correcto.
- Cache en memoria de busquedas, metadatos, episodios y atributos de Mega.
- Pagina de inicio con la URL del manifest, URLs de la red local y boton de copiar.
- Funciona en Windows, Linux y macOS con Node.js.
- Incluye `Dockerfile` y `docker-compose.yml` para dejarlo funcionando en un
  mini PC o servidor Linux con Tailscale.

---

## Requisitos

- **Node.js 20 o superior** (probado con Node 22).
- `npm` incluido con Node.
- Conexion a Internet para Katanime, AniList/Kitsu y Mega.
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
| `secret` | vacio | Clave para firmar los enlaces del proxy. Si esta vacio se genera en `.data/secret`. |
| `language` | `es-ES,es;q=0.9` | Cabecera `Accept-Language` para las peticiones a Katanime. |
| `maxStreams` | `3` | Maximo de fuentes devueltas por episodio. |
| `maxCandidates` | `5` | Maximo de coincidencias de Katanime que se evaluan. |
| `maxSearchQueries` | `5` | Maximo de busquedas por titulo. |
| `maxSlugProbes` | `5` | Maximo de slugs que se prueban directamente. |
| `maxEpisodePages` | `60` | Maximo de paginas de episodios (25 por pagina) al generar una ficha. |
| `tokenTtlHours` | `12` | Horas de validez de los enlaces `/mega/...`. |
| `enrichAliases` | `true` | Completa titulos alternativos con AniList/Kitsu/Jikan. |
| `includeWebFallback` | `true` | Si no hay Mega, devuelve un enlace web a Katanime. |
| `verifyMegaFiles` | `true` | Comprueba nombre y tamano del archivo en Mega antes de devolverlo. |
| `requestTimeoutMs` | `15000` | Timeout de las peticiones HTTP salientes. |
| `tmdbApiKey` | vacio | API key o token Bearer de TMDB para IDs `tmdb:...`. |
| `katanime.baseUrl` | `https://katanime.net` | URL base del sitio. |
| `mega.maxConnections` | `1` | Conexiones simultaneas por descarga de Mega. |

### Variables de entorno

Tienen prioridad sobre `config.json`:

| Variable | Equivale a |
| --- | --- |
| `PORT` | `port` |
| `HOST` | `host` |
| `PUBLIC_URL` | `publicUrl` |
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
   reproducir, elige **Katanime Mega** en la lista de reproductores.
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
ssh aladmin@mini-pc "mkdir -p ~/nuvioExtension"
scp -r src package.json package-lock.json Dockerfile docker-compose.yml .dockerignore .env.example config.example.json README.md aladmin@mini-pc:~/nuvioExtension/
```

Si quieres usar `/opt`, primero crea la carpeta con permisos para tu usuario:

```bash
ssh -t aladmin@mini-pc "sudo mkdir -p /opt/nuvioExtension && sudo chown aladmin:aladmin /opt/nuvioExtension"
scp -r src package.json package-lock.json Dockerfile docker-compose.yml .dockerignore .env.example config.example.json README.md aladmin@mini-pc:/opt/nuvioExtension/
```

El error `scp: stat remote: No such file or directory` suele aparecer cuando el
usuario no puede escribir en el destino (por ejemplo `/opt`) o cuando la carpeta
remota no existe.

Si `scp -r` te da problemas en Windows, puedes empaquetar todo y descomprimirlo
en el servidor:

```bat
tar --exclude=node_modules --exclude=.data -czf nuvioExtension.tar.gz nuvioExtension
scp nuvioExtension.tar.gz aladmin@mini-pc:~/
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
Si la TV no permite instalar Tailscale, usa Cloudflare Tunnel o Tailscale Funnel
(ten en cuenta que Funnel publica el addon en Internet).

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

| Ruta | Descripcion |
| --- | --- |
| `GET /` | Pagina de inicio con la URL del manifest y estado. |
| `GET /manifest.json` | Manifest del addon. |
| `GET /catalog/series/katanime-series.json` | Catalogo de series. Acepta `search=` y `skip=` como extra. |
| `GET /catalog/movie/katanime-movies.json` | Catalogo de peliculas. Acepta `search=` y `skip=` como extra. |
| `GET /meta/series/katanime:<slug>.json` | Ficha con sinopsis, portada y episodios con miniatura. |
| `GET /meta/movie/katanime:<slug>.json` | Ficha de una pelicula. |
| `GET /stream/series/:id.json` | Fuentes de una serie. Formato: `tt123:2:1`, `kitsu:123:2:1`, `mal:21:1:1`, `anilist:16498:1:1`, `katanime:<slug>:1:1`. |
| `GET /stream/movie/:id.json` | Fuentes de una pelicula. Formato: `tt5311514`, `mal:32281`, `katanime:<slug>`. |
| `GET /mega/:token` | Proxy del archivo de Mega con soporte `Range`, `HEAD` y CORS. |
| `GET /api/resolve?type=series&id=tt123:2:1&debug=1` | Resolucion con informacion de diagnostico. |
| `GET /api/test?title=Attack%20on%20Titan&season=2&episode=1` | Prueba la busqueda por titulo sin depender de Nuvio. |
| `GET /health` | Estado, version, memoria y configuracion basica. |
| `GET /logo.svg` | Logo del addon. |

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
6. **Reproductor**: abre `/capitulo/<slug>-<numero>/`, lee los reproductores y
   desencripta el enlace de Mega con AES-256-CBC.
7. **Mega**: `megajs` obtiene nombre y tamano del archivo. El addon firma un token
   y sirve el contenido por `/mega/<token>` con `Range`.
8. **Cache**: catalogos 15 min, busquedas 6 h, episodios 2 h, metadatos 24 h,
   atributos de Mega 2 h.

La primera peticion de un titulo tarda normalmente entre 1 y 3 segundos. Las
siguientes suelen ser casi instantaneas gracias a la cache.

---

## Pruebas

```bash
npm test            # pruebas unitarias (sin red)
npm run test:live   # pruebas reales de fuentes contra Katanime, AniList y Mega
npm run test:catalog # catalogo, fichas con previews y streams directos
```

`npm run test:live` resuelve Naruto, Jujutsu Kaisen, One Piece, Attack on Titan y
la pelicula *Your Name*. Necesita conexion y puede fallar si Mega limita la IP o si
Katanime cambia su HTML.

Las pruebas unitarias incluyen el parser del catalogo, las fichas con previews y
los IDs `katanime:` (`test/catalog.test.js`).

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

- Solo devuelve las fuentes que Katanime publica, normalmente Mega. No busca en
  otros sitios.
- El catalogo depende del HTML de Katanime. Si cambian las tarjetas o el endpoint
  `/eps`, habra que actualizar `src/katanime.js` y `src/catalog.js`.
- Los episodios se muestran como Temporada 1 porque Katanime separa cada temporada
  en una ficha distinta.
- No extrae subtitulos externos; solo los que vengan dentro del archivo.
- La estructura de Katanime y Mega puede cambiar y romper el scraping.
- Los enlaces `/mega/...` caducan segun `tokenTtlHours`.
- El rendimiento depende del ancho de banda de Mega y de tu servidor.

---

## Aviso legal

Este proyecto es solo para uso personal y educativo. No aloja, sube ni distribuye
contenido: únicamente enlaza archivos que Katanime publica en Mega.

No esta afiliado a Katanime, Nuvio, Stremio ni Mega. Respeta las leyes de tu pais y
los terminos de servicio de los sitios que uses. Si eres titular de derechos y
consideras que se enlaza contenido no autorizado, contacta con el sitio que aloja
el contenido.
