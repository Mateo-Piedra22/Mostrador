//! Interfaz web móvil embebida (100% offline, cero CDN, CSP estricta sin `unsafe-inline`).

/// HTML para Vía A (HTTPS LAN con cámara en vivo y fallback captura de foto).
pub const HTML_VIA_A: &str = r#"<!doctype html>
<html lang="es-AR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <title>Mostrador — Escáner Móvil</title>
  <link rel="stylesheet" href="/estilos.css" />
</head>
<body data-via="a">
  <main class="contenedor">
    <header class="encabezado">
      <div class="marca">Mostrador</div>
      <span id="badge-modo" class="badge">Conectando…</span>
    </header>

    <div id="banner-aviso" class="banner oculto" role="alert"></div>

    <section id="vista-espera" class="tarjeta">
      <h1 class="titulo">Emparejamiento seguro</h1>
      <p id="estado-msg" class="texto-sec">Validando enlace del escritorio…</p>
      <div id="sas-box" class="sas oculto">
        <span class="sas-lbl">Confirmá este código en la PC</span>
        <strong id="sas-codigo" class="sas-num">----</strong>
      </div>
      <label class="campo" for="nombre-disp">Nombre de este celular</label>
      <input id="nombre-disp" class="input" type="text" maxlength="40" placeholder="Ej: Celular de mostrador" />
      <button id="btn-emparejar" class="btn btn-primario" type="button">Vincular celular</button>
    </section>

    <section id="vista-escaner" class="tarjeta oculto">
      <div class="visor-wrap">
        <video id="video" class="visor" autoplay playsinline muted></video>
        <div class="guia"></div>
      </div>
      <div class="acciones">
        <button id="btn-camara" class="btn btn-primario" type="button">Iniciar cámara</button>
        <label class="btn btn-sec" for="input-foto">
          Sacar foto (QR / código)
          <input id="input-foto" class="oculto-file" type="file" accept="image/*" capture="environment" />
        </label>
      </div>
      <div id="wrap-cantidad-conteo" class="campo-cantidad oculto">
        <label class="campo" for="input-cantidad">Cantidad contada (permite 0)</label>
        <input id="input-cantidad" class="input" type="text" inputmode="decimal" value="1" placeholder="1" />
      </div>
      <div class="manual">
        <input id="input-manual" class="input" type="text" placeholder="O escribir SKU / código" />
        <button id="btn-manual" class="btn btn-sec" type="button">Enviar</button>
      </div>
      <div id="wrap-foto-alta" class="oculto">
        <label class="btn btn-sec btn-bloque" for="input-foto-prod">
          Adjuntar foto del producto (opcional, máx 3 MB)
          <input id="input-foto-prod" class="oculto-file" type="file" accept="image/*" capture="environment" />
        </label>
        <span id="estado-foto-prod" class="texto-sec"></span>
      </div>
      <div id="resultado" class="resultado oculto" role="status" aria-live="polite"></div>
      <div id="cola-info" class="cola oculto"></div>
    </section>
  </main>
  <script src="/app.js"></script>
</body>
</html>
"#;

/// HTML para Vía B (HTTP LAN fallback captura nativa sin instalar certificado).
pub const HTML_VIA_B: &str = r#"<!doctype html>
<html lang="es-AR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <title>Mostrador — Escáner Rápido (Foto)</title>
  <link rel="stylesheet" href="/estilos.css" />
</head>
<body data-via="b">
  <main class="contenedor">
    <header class="encabezado">
      <div class="marca">Mostrador</div>
      <span id="badge-modo" class="badge">Modo foto</span>
    </header>

    <div id="banner-aviso" class="banner oculto" role="alert"></div>

    <section id="vista-espera" class="tarjeta">
      <h1 class="titulo">Emparejamiento rápido</h1>
      <p id="estado-msg" class="texto-sec">No requiere instalar certificados.</p>
      <div id="sas-box" class="sas oculto">
        <span class="sas-lbl">Confirmá este código en la PC</span>
        <strong id="sas-codigo" class="sas-num">----</strong>
      </div>
      <label class="campo" for="nombre-disp">Nombre de este celular</label>
      <input id="nombre-disp" class="input" type="text" maxlength="40" placeholder="Ej: Celular depósito" />
      <button id="btn-emparejar" class="btn btn-primario" type="button">Vincular celular</button>
    </section>

    <section id="vista-escaner" class="tarjeta oculto">
      <p class="texto-sec">Usá la cámara nativa para leer QR, EAN-13 o Code 128:</p>
      <label class="btn btn-primario btn-bloque" for="input-foto">
        Capturar código con cámara
        <input id="input-foto" class="oculto-file" type="file" accept="image/*" capture="environment" />
      </label>
      <div id="wrap-cantidad-conteo" class="campo-cantidad oculto">
        <label class="campo" for="input-cantidad">Cantidad contada (permite 0)</label>
        <input id="input-cantidad" class="input" type="text" inputmode="decimal" value="1" placeholder="1" />
      </div>
      <div class="manual">
        <input id="input-manual" class="input" type="text" placeholder="O escribir SKU / código" />
        <button id="btn-manual" class="btn btn-sec" type="button">Enviar</button>
      </div>
      <div id="wrap-foto-alta" class="oculto">
        <label class="btn btn-sec btn-bloque" for="input-foto-prod">
          Adjuntar foto del producto (opcional, máx 3 MB)
          <input id="input-foto-prod" class="oculto-file" type="file" accept="image/*" capture="environment" />
        </label>
        <span id="estado-foto-prod" class="texto-sec"></span>
      </div>
      <div id="resultado" class="resultado oculto" role="status" aria-live="polite"></div>
      <div id="cola-info" class="cola oculto"></div>
    </section>

    <section class="tarjeta cert-box">
      <h2 class="subtitulo">¿Querés cámara en vivo (Vía A)?</h2>
      <p class="texto-sec">Instalá el certificado local una sola vez en este celular:</p>
      <div class="acciones">
        <a class="btn btn-sec" href="/cert.crt">Android (.crt)</a>
        <a class="btn btn-sec" href="/mostrador-ca.mobileconfig">iPhone / iPad (.mobileconfig)</a>
      </div>
      <p class="ayuda">En iOS: Ajustes → General → Información → Confianza de certificados → activar Mostrador CA.</p>
    </section>
  </main>
  <script src="/app.js"></script>
</body>
</html>
"#;

/// Genera el HTML de arranque del puerto HTTP (`48732`): solo muestra la huella
/// SHA-256 de la CA local, permite descargar el certificado y redirige a HTTPS.
/// No expone el router API ni permite emparejar sobre HTTP plano.
#[must_use]
pub fn generar_html_bootstrap_http(
    ip_lan: &str,
    puerto_https: u16,
    huella_sha256: &str,
    nombre_comercio: &str,
) -> String {
    let nombre = escapar_html_basico(nombre_comercio);
    let ip = escapar_html_basico(ip_lan);
    let huella = escapar_html_basico(huella_sha256);
    format!(
        r##"<!doctype html>
<html lang="es-AR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <title>{nombre} — Conexión segura del escáner</title>
  <link rel="stylesheet" href="/estilos.css" />
</head>
<body data-via="bootstrap" data-ip="{ip}" data-puerto-https="{puerto_https}">
  <main class="contenedor">
    <header class="encabezado">
      <div class="marca">{nombre}</div>
      <span class="badge">Conexión segura</span>
    </header>
    <section class="tarjeta">
      <h1 class="titulo">Instalá el certificado y continuá por HTTPS</h1>
      <p class="texto-sec">Este puerto HTTP solo sirve para descargar el certificado local y saltar a HTTPS. El emparejamiento y las lecturas viajan cifrados por HTTPS.</p>
      <p class="texto-sec">Huella SHA-256 del certificado local (verificala en la PC):</p>
      <code id="huella-ca" class="huella" data-huella="{huella}">{huella}</code>
      <div class="acciones">
        <a id="link-cert" class="btn btn-sec" href="#">Certificado Android (.crt)</a>
        <a id="link-ios" class="btn btn-sec" href="#">Perfil iPhone (.mobileconfig)</a>
      </div>
      <a id="link-https" class="btn btn-primario btn-bloque" href="#">Continuar por HTTPS</a>
      <p id="estado-bootstrap" class="ayuda">Escaneá el QR desde Mostrador para obtener el token de acceso.</p>
    </section>
  </main>
  <script src="/bootstrap.js"></script>
</body>
</html>
"##
    )
}

fn escapar_html_basico(raw: &str) -> String {
    raw.chars()
        .map(|c| match c {
            '&' => "&amp;".to_string(),
            '<' => "&lt;".to_string(),
            '>' => "&gt;".to_string(),
            '"' => "&quot;".to_string(),
            '\'' => "&#39;".to_string(),
            otro => otro.to_string(),
        })
        .collect()
}

/// JavaScript del bootstrap HTTP: toma el token del fragmento `#` (nunca se
/// envía en la petición inicial), arma enlaces de descarga y el salto a HTTPS.
pub const JS_BOOTSTRAP: &str = r#"
(function () {
  "use strict";
  var hashRaw = window.location.hash ? window.location.hash.slice(1).trim() : "";
  var token = hashRaw ? decodeURIComponent(hashRaw) : "";
  var linkCert = document.getElementById("link-cert");
  var linkIos = document.getElementById("link-ios");
  var linkHttps = document.getElementById("link-https");
  var estado = document.getElementById("estado-bootstrap");
  var ip = document.body.getAttribute("data-ip") || window.location.hostname;
  var puertoHttp = window.location.port || "48732";
  var puertoHttps = document.body.getAttribute("data-puerto-https") || "48731";
  function setHref(el, url) {
    if (el) el.setAttribute("href", url);
  }
  if (!token) {
    if (estado) estado.textContent = "Falta el token del QR. Volvé a escanearlo desde Mostrador.";
    if (linkCert) linkCert.classList.add("oculto");
    if (linkIos) linkIos.classList.add("oculto");
    if (linkHttps) linkHttps.classList.add("oculto");
    return;
  }
  var tokenQ = encodeURIComponent(token);
  setHref(linkCert, "http://" + ip + ":" + puertoHttp + "/cert.crt?t=" + tokenQ);
  setHref(linkIos, "http://" + ip + ":" + puertoHttp + "/mostrador-ca.mobileconfig?t=" + tokenQ);
  setHref(linkHttps, "https://" + ip + ":" + puertoHttps + "/s#" + tokenQ);
  if (estado) {
    estado.textContent = "Verificá la huella SHA-256 en la PC antes de instalar el certificado.";
  }
  if (window.history && window.history.replaceState) {
    window.history.replaceState(null, "", window.location.pathname);
  }
})();
"#;

/// CSS embebido sincronizado con los tokens `obsidiana` de `src/estilos/tokens.css`, objetivos táctiles `>= 48px`.
pub const CSS_MOVIL: &str = r#"
:root{color-scheme:dark light;--bg:#0b0f17;--card:#111827;--line:#5c6f8b;--fg:#f8fafc;--muted:#cbd5e1;--accent:#2563eb;--accent-fg:#ffffff;--ok:#10b981;--err:#ef4444;--warn:#fcd34d;--warn-bg:#451a03;--visor-bg:#080b12;--guia:#60a5fa}
*{box-sizing:border-box}
body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--fg);min-height:100dvh}
.contenedor{max-width:480px;margin:0 auto;padding:16px;display:flex;flex-direction:column;gap:12px}
.encabezado{display:flex;align-items:center;justify-content:space-between;gap:8px}
.marca{font-size:1.15rem;font-weight:700}
.badge{padding:4px 10px;border-radius:999px;background:var(--card);border:1px solid var(--line);font-size:.82rem;color:var(--muted)}
.tarjeta{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:12px}
.titulo{margin:0;font-size:1.15rem}
.subtitulo{margin:0;font-size:1rem}
.texto-sec,.ayuda{margin:0;color:var(--muted);font-size:.9rem;line-height:1.4}
.ayuda{font-size:.82rem}
.campo{font-size:.85rem;color:var(--muted)}
.campo-cantidad{display:flex;flex-direction:column;gap:4px}
.input{width:100%;min-height:48px;padding:10px 12px;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--fg);font-size:1rem}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:10px 14px;border-radius:10px;border:1px solid var(--line);font-size:.95rem;font-weight:600;cursor:pointer;text-decoration:none;text-align:center}
.btn-primario{background:var(--accent);color:var(--accent-fg);border-color:var(--accent)}
.btn-sec{background:var(--bg);color:var(--fg)}
.btn-bloque{width:100%}
.acciones{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.manual{display:grid;grid-template-columns:1fr auto;gap:8px}
.visor-wrap{position:relative;width:100%;aspect-ratio:4/3;background:var(--visor-bg);border-radius:10px;overflow:hidden;border:1px solid var(--line)}
.visor{width:100%;height:100%;object-fit:cover}
.guia{position:absolute;inset:18% 12%;border:2px solid var(--guia);border-radius:10px;pointer-events:none}
.sas{display:flex;flex-direction:column;align-items:center;gap:4px;padding:12px;border-radius:10px;background:var(--bg);border:1px solid var(--accent)}
.sas-lbl{font-size:.82rem;color:var(--muted)}
.sas-num{font-size:2rem;letter-spacing:.25em;font-variant-numeric:tabular-nums}
.resultado{padding:12px;border-radius:10px;border:1px solid var(--line);background:var(--bg);font-size:.95rem;line-height:1.4}
.resultado.ok{border-color:var(--ok)}
.resultado.err{border-color:var(--err)}
.cola{font-size:.85rem;color:var(--warn)}
.banner{padding:10px 12px;border-radius:10px;border:1px solid var(--warn);background:var(--warn-bg);color:var(--warn);font-size:.9rem;line-height:1.4}
.oculto,.oculto-file{display:none}
.cert-box{gap:10px}
.huella{font-family:ui-monospace,monospace;word-break:break-all;font-size:.82rem;line-height:1.35;padding:10px;border-radius:10px;background:var(--bg);border:1px solid var(--line);color:var(--fg)}
"#;

/// JavaScript plano embebido (cero `innerHTML`, cero eval, token solo en fragmento `#` → `sessionStorage`).
pub const JS_MOVIL: &str = r#"
(function () {
  "use strict";
  var via = document.body.getAttribute("data-via") || "a";
  var K_PAIR = "mst_pair_token";
  var K_DEV = "mst_dev_token";
  var K_ID = "mst_dev_id";
  var K_COLA = "mst_cola_pendiente";

  var hashRaw = window.location.hash ? window.location.hash.slice(1).trim() : "";
  if (hashRaw) {
    sessionStorage.setItem(K_PAIR, hashRaw);
    if (window.history && window.history.replaceState) {
      window.history.replaceState(null, "", window.location.pathname);
    }
  }

  var badgeModo = document.getElementById("badge-modo");
  var vistaEspera = document.getElementById("vista-espera");
  var vistaEscaner = document.getElementById("vista-escaner");
  var estadoMsg = document.getElementById("estado-msg");
  var sasBox = document.getElementById("sas-box");
  var sasCodigo = document.getElementById("sas-codigo");
  var nombreDisp = document.getElementById("nombre-disp");
  var btnEmparejar = document.getElementById("btn-emparejar");
  var btnCamara = document.getElementById("btn-camara");
  var video = document.getElementById("video");
  var inputFoto = document.getElementById("input-foto");
  var wrapCantidadConteo = document.getElementById("wrap-cantidad-conteo");
  var inputCantidad = document.getElementById("input-cantidad");
  var inputManual = document.getElementById("input-manual");
  var btnManual = document.getElementById("btn-manual");
  var wrapFotoAlta = document.getElementById("wrap-foto-alta");
  var inputFotoProd = document.getElementById("input-foto-prod");
  var estadoFotoProd = document.getElementById("estado-foto-prod");
  var resultado = document.getElementById("resultado");
  var colaInfo = document.getElementById("cola-info");
  var bannerAviso = document.getElementById("banner-aviso");

  var modoActual = "pos_venta";
  var ultimoCodigo = "";
  var ultimoTs = 0;
  var streamActivo = null;
  var scanTimer = null;
  var pollTimer = null;
  var wakeLock = null;
  var fallosRed = 0;
  var avisoSegundos = 0;
  var bannerTimer = null;
  var imagenAltaBase64 = null;
  var sesionGen = 0;
  var drenandoCola = false;
  var colaReintentar = false;
  var canvas = document.createElement("canvas");
  var ctxAudio = null;

  var ETIQUETAS_MODO = {
    pos_venta: "Venta POS",
    consulta_precio: "Consulta precio",
    conteo_rapido: "Conteo rápido",
    alta_catalogo: "Alta catálogo"
  };

  function beep(ok) {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!ctxAudio) ctxAudio = new AC();
      var osc = ctxAudio.createOscillator();
      var gain = ctxAudio.createGain();
      osc.type = "sine";
      osc.frequency.value = ok ? 920 : 280;
      gain.gain.value = 0.08;
      osc.connect(gain);
      gain.connect(ctxAudio.destination);
      osc.start();
      osc.stop(ctxAudio.currentTime + (ok ? 0.08 : 0.18));
    } catch (_e) {}
  }

  function mostrarResultado(texto, esOk) {
    resultado.classList.remove("oculto", "ok", "err");
    resultado.classList.add(esOk ? "ok" : "err");
    resultado.textContent = texto;
    if (navigator.vibrate) navigator.vibrate(esOk ? 40 : [60, 40, 60]);
    beep(esOk);
  }

  function actualizarModoUi(modo) {
    modoActual = modo;
    badgeModo.textContent = ETIQUETAS_MODO[modo] || modo;
    if (wrapCantidadConteo) {
      if (modo === "conteo_rapido") {
        wrapCantidadConteo.classList.remove("oculto");
      } else {
        wrapCantidadConteo.classList.add("oculto");
      }
    }
    if (modo === "alta_catalogo") {
      wrapFotoAlta.classList.remove("oculto");
    } else {
      wrapFotoAlta.classList.add("oculto");
      imagenAltaBase64 = null;
      estadoFotoProd.textContent = "";
    }
  }

  function parsearCantidadMilli(raw) {
    var txt = String(raw == null ? "" : raw).trim().replace(",", ".");
    if (!txt) return null;
    if (!/^\d+(\.\d{1,3})?$/.test(txt)) return null;
    var partes = txt.split(".");
    var enteros = parseInt(partes[0], 10);
    var decStr = (partes[1] || "") + "000";
    var dec = parseInt(decStr.slice(0, 3), 10);
    var total = enteros * 1000 + dec;
    if (!isFinite(total) || total < 0 || total > 100000000) return null;
    return total;
  }

  function formatearCantidadMilli(milli) {
    var ent = Math.floor(milli / 1000);
    var dec = milli % 1000;
    if (dec === 0) return String(ent);
    var frac = String(dec);
    while (frac.length < 3) frac = "0" + frac;
    frac = frac.replace(/0+$/, "");
    return String(ent) + "," + frac;
  }

  function leerCola() {
    try {
      var raw = localStorage.getItem(K_COLA);
      return raw ? JSON.parse(raw) : [];
    } catch (_e) {
      return [];
    }
  }

  function guardarCola(lista) {
    try {
      localStorage.setItem(K_COLA, JSON.stringify(lista));
    } catch (_e) {}
    if (lista.length > 0) {
      colaInfo.classList.remove("oculto");
      colaInfo.textContent = "Sin conexión: " + lista.length + " lectura(s) en cola local.";
    } else {
      colaInfo.classList.add("oculto");
      colaInfo.textContent = "";
    }
  }

  function generarClave() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return "mst-" + Date.now() + "-" + Math.floor(Math.random() * 1000000);
  }

  function liberarWakeLock() {
    if (wakeLock && wakeLock.release) {
      try {
        var p = wakeLock.release();
        if (p && p.catch) p.catch(function () {});
      } catch (_e) {}
    }
    wakeLock = null;
  }

  function pintarBannerAviso() {
    if (!bannerAviso) return;
    var seg = Math.max(0, avisoSegundos);
    bannerAviso.textContent = "El escáner se corta en " + seg + " s. Volvé a escanear el QR o pedile a la caja que extienda la sesión.";
  }

  function mostrarBannerAviso(segundos) {
    if (!bannerAviso) return;
    avisoSegundos = Math.max(0, Math.floor(segundos || 0));
    bannerAviso.classList.remove("oculto");
    pintarBannerAviso();
    if (!bannerTimer) {
      bannerTimer = setInterval(function () {
        if (avisoSegundos > 0) avisoSegundos -= 1;
        pintarBannerAviso();
      }, 1000);
    }
  }

  function ocultarBannerAviso() {
    if (bannerTimer) {
      clearInterval(bannerTimer);
      bannerTimer = null;
    }
    avisoSegundos = 0;
    if (bannerAviso) {
      bannerAviso.classList.add("oculto");
      bannerAviso.textContent = "";
    }
  }

  function detenerEscaneoYLimpiar(mensaje) {
    sesionGen += 1;
    if (scanTimer) {
      clearInterval(scanTimer);
      scanTimer = null;
    }
    if (streamActivo) {
      streamActivo.getTracks().forEach(function (t) { t.stop(); });
      streamActivo = null;
    }
    if (video) video.srcObject = null;
    liberarWakeLock();
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    ocultarBannerAviso();
    sessionStorage.removeItem(K_DEV);
    sessionStorage.removeItem(K_ID);
    sessionStorage.removeItem(K_PAIR);
    localStorage.removeItem(K_DEV);
    localStorage.removeItem(K_ID);
    if (btnCamara) btnCamara.textContent = "Iniciar cámara";
    if (btnEmparejar) btnEmparejar.disabled = false;
    if (vistaEscaner) vistaEscaner.classList.add("oculto");
    if (vistaEspera) vistaEspera.classList.remove("oculto");
    if (sasBox) sasBox.classList.add("oculto");
    if (estadoMsg) estadoMsg.textContent = mensaje;
  }

  function authHeaders(extra) {
    var h = extra || {};
    var tok = sessionStorage.getItem(K_DEV) || "";
    if (tok) h["Authorization"] = "Bearer " + tok;
    return h;
  }

  function fetchApi(url, opts) {
    var opciones = opts || {};
    opciones.headers = authHeaders(opciones.headers || {});
    return fetch(url, opciones).then(function (resp) {
      return resp.json().catch(function () { return {}; }).then(function (data) {
        var payload = data || {};
        if (resp.status === 401) {
          detenerEscaneoYLimpiar("Este celular fue revocado desde Mostrador. Volvé a escanear el QR para vincularlo de nuevo.");
        } else if (resp.status === 410 || payload.codigo === "SESION_EXPIRADA") {
          detenerEscaneoYLimpiar("La sesión del escáner venció. Volvé a escanear el QR en Mostrador.");
        } else if (resp.status === 503) {
          detenerEscaneoYLimpiar("El servidor de escáner móvil se detuvo en Mostrador. Volvé a iniciarlo y escaneá el QR.");
        }
        return { status: resp.status, ok: resp.ok, data: payload };
      });
    });
  }

  function enviarLecturaPayload(item, desdeCola) {
    return fetchApi("/api/lectura", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(item)
    }).then(function (res) {
      var data = res.data;
      if (!res.ok || !data.ok) {
        var err = new Error(data.error || ("HTTP " + res.status));
        err.status = res.status;
        err.codigo = data.codigo || "";
        throw err;
      }
      if (data.producto && data.producto.encontrado) {
        var p = data.producto;
        var pesos = (p.precio_centavos / 100).toFixed(2).replace(".", ",");
        mostrarResultado(p.nombre + " (" + p.sku + ") — $" + pesos + " · " + p.stock_estado, true);
      } else if (data.producto && !data.producto.encontrado) {
        mostrarResultado("No se encontró producto para " + item.codigo, false);
      } else if (!desdeCola) {
        mostrarResultado(data.mensaje || ("Enviado: " + item.codigo), true);
      }
      return true;
    });
  }

  function drenarCola() {
    if (!sessionStorage.getItem(K_DEV)) return;
    if (drenandoCola) {
      colaReintentar = true;
      return;
    }
    var cola = leerCola();
    if (!cola.length) return;
    drenandoCola = true;
    colaReintentar = false;
    var primero = cola[0];
    var claveEnVuelo = primero && primero.idempotency_key ? primero.idempotency_key : "";
    enviarLecturaPayload(primero, true).then(function () {
      // Quitar únicamente el ítem confirmado por idempotency_key (sin perder ítems nuevos ni duplicar envíos).
      var resto = leerCola().filter(function (entry) {
        return entry && entry.idempotency_key !== claveEnVuelo;
      });
      guardarCola(resto);
      drenandoCola = false;
      if (resto.length > 0 || colaReintentar) {
        colaReintentar = false;
        drenarCola();
      }
    }).catch(function (err) {
      drenandoCola = false;
      colaReintentar = false;
      // N-P1-18: conservar la cola ante 401/410/503 o fallos de red para reanudar luego.
      // Solo descartar el elemento ante errores deterministas de validación (400/413/422)
      // para evitar que un registro inválido bloquee la cola indefinidamente.
      if (err && (err.status === 400 || err.status === 413 || err.status === 422)) {
        var restoErr = leerCola().filter(function (entry) {
          return entry && entry.idempotency_key !== claveEnVuelo;
        });
        guardarCola(restoErr);
        mostrarResultado("Se descartó una lectura inválida en cola: " + (err.message || ("HTTP " + err.status)), false);
        if (restoErr.length > 0) drenarCola();
      }
    });
  }

  function enviarCodigo(codigoRaw) {
    var codigo = (codigoRaw || "").trim();
    if (!codigo) return;
    var ahora = Date.now();
    if (codigo === ultimoCodigo && (ahora - ultimoTs) < 1200) return;
    ultimoCodigo = codigo;
    ultimoTs = ahora;

    var qtyMilli = 1000;
    if (modoActual === "conteo_rapido") {
      qtyMilli = parsearCantidadMilli(inputCantidad ? inputCantidad.value : "1");
      if (qtyMilli === null) {
        mostrarResultado("Cantidad inválida. Ingresá un número mayor o igual a 0 (hasta 3 decimales).", false);
        return;
      }
    }

    var item = {
      idempotency_key: generarClave(),
      codigo: codigo,
      cantidad_milli: qtyMilli,
      imagen_base64: modoActual === "alta_catalogo" ? imagenAltaBase64 : null
    };
    enviarLecturaPayload(item, false).then(function () {
      if (modoActual === "conteo_rapido" && inputCantidad) {
        inputCantidad.value = "1";
      }
      if (modoActual === "alta_catalogo") {
        imagenAltaBase64 = null;
        estadoFotoProd.textContent = "";
      }
      drenarCola();
    }).catch(function (err) {
      if (err && (err.status === 401 || err.status === 410 || err.status === 503)) {
        if (err.status === 410) {
          detenerEscaneoYLimpiar("La sesión del escáner venció. Volvé a escanear el QR en Mostrador.");
        } else if (err.status === 401) {
          detenerEscaneoYLimpiar("Este celular fue revocado desde Mostrador. Volvé a escanear el QR para vincularlo de nuevo.");
        } else {
          detenerEscaneoYLimpiar("El servidor de escáner móvil se detuvo en Mostrador. Volvé a iniciarlo y escaneá el QR.");
        }
        return;
      }
      if (err && (err.status === 400 || err.status === 413 || err.status === 422)) {
        mostrarResultado("Error: " + (err.message || "lectura inválida"), false);
        return;
      }
      if (modoActual === "conteo_rapido" && !item.imagen_base64) {
        var cola = leerCola();
        cola.push(item);
        guardarCola(cola);
        mostrarResultado("Guardado en cola local (" + formatearCantidadMilli(qtyMilli) + "): " + codigo, true);
        if (inputCantidad) inputCantidad.value = "1";
      } else {
        mostrarResultado("Error: " + (err && err.message ? err.message : "sin conexión"), false);
      }
    });
  }

  function decodificarBlob(blob) {
    return fetchApi("/api/decodificar-imagen", {
      method: "POST",
      headers: { "Content-Type": blob.type || "image/jpeg" },
      body: blob
    }).then(function (res) {
      if (res.status === 401 || res.status === 410 || res.status === 503) return;
      var data = res.data;
      if (!res.ok || !data.ok) throw new Error(data.error || "No se pudo leer la imagen");
      if (data.codigos && data.codigos.length > 0) {
        enviarCodigo(data.codigos[0]);
      } else {
        mostrarResultado("No se detectó ningún QR o código de barras en la foto.", false);
      }
    }).catch(function (err) {
      mostrarResultado("Error decodificando foto: " + (err && err.message ? err.message : "fallo"), false);
    });
  }

  function solicitarEstado() {
    if (!sessionStorage.getItem(K_DEV)) return;
    fetchApi("/api/estado")
      .then(function (res) {
        fallosRed = 0;
        var codigo = res.data.codigo || "";
        if (res.status === 401 || res.status === 410 || codigo === "SESION_EXPIRADA" || res.status === 503) {
          return;
        }
        if (!res.ok) {
          estadoMsg.textContent = res.data.error || ("Error del servidor (" + res.status + ").");
          return;
        }
        actualizarModoUi(res.data.modo);
        if (codigo === "AVISO_CORTE" || res.data.aviso_corte) {
          var restantes = typeof res.data.segundos_restantes === "number" ? res.data.segundos_restantes : 0;
          mostrarBannerAviso(restantes);
        } else {
          ocultarBannerAviso();
        }
        if (res.data.estado === "aprobado") {
          vistaEspera.classList.add("oculto");
          vistaEscaner.classList.remove("oculto");
          drenarCola();
        } else {
          estadoMsg.textContent = "Esperando aprobación en la pantalla de Mostrador…";
        }
      })
      .catch(function () {
        fallosRed += 1;
        if (fallosRed >= 4) {
          detenerEscaneoYLimpiar("Se perdió la conexión con Mostrador en la red Wi-Fi. Verificá la red y volvé a escanear el QR.");
        }
      });
  }

  function iniciarPolling() {
    if (pollTimer) clearInterval(pollTimer);
    solicitarEstado();
    pollTimer = setInterval(solicitarEstado, 1500);
  }

  btnEmparejar.addEventListener("click", function () {
    var pairToken = sessionStorage.getItem(K_PAIR) || "";
    if (!pairToken) {
      estadoMsg.textContent = "Falta el token del QR. Volvé a escanearlo desde Mostrador.";
      return;
    }
    btnEmparejar.disabled = true;
    fetch("/api/emparejar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: pairToken,
        nombre_dispositivo: (nombreDisp.value || "").trim() || "Celular"
      })
    }).then(function (r) {
      return r.json().then(function (d) { return { ok: r.ok, data: d }; });
    }).then(function (res) {
      btnEmparejar.disabled = false;
      if (!res.ok || !res.data.ok) {
        estadoMsg.textContent = res.data.error || "No se pudo emparejar.";
        return;
      }
      sesionGen += 1;
      sessionStorage.setItem(K_DEV, res.data.dispositivo_token);
      sessionStorage.setItem(K_ID, res.data.dispositivo_id);
      sasCodigo.textContent = res.data.codigo_sas;
      sasBox.classList.remove("oculto");
      actualizarModoUi(res.data.modo);
      estadoMsg.textContent = "Aprobá este dispositivo desde Mostrador.";
      fallosRed = 0;
      iniciarPolling();
    }).catch(function () {
      btnEmparejar.disabled = false;
      estadoMsg.textContent = "No se pudo contactar con Mostrador en la red Wi-Fi.";
    });
  });

  if (btnCamara && video) {
    btnCamara.addEventListener("click", function () {
      if (streamActivo) {
        if (scanTimer) clearInterval(scanTimer);
        scanTimer = null;
        streamActivo.getTracks().forEach(function (t) { t.stop(); });
        streamActivo = null;
        liberarWakeLock();
        btnCamara.textContent = "Iniciar cámara";
        return;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        mostrarResultado("Este navegador no permite cámara en vivo acá. Usá 'Sacar foto'.", false);
        return;
      }
      var gen = sesionGen;
      navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } }
      }).then(function (stream) {
        if (gen !== sesionGen || !sessionStorage.getItem(K_DEV)) {
          stream.getTracks().forEach(function (t) { t.stop(); });
          return;
        }
        streamActivo = stream;
        video.srcObject = stream;
        btnCamara.textContent = "Detener cámara";
        if (navigator.wakeLock && navigator.wakeLock.request) {
          navigator.wakeLock.request("screen").then(function (wl) {
            if (gen !== sesionGen || !sessionStorage.getItem(K_DEV)) {
              if (wl && wl.release) wl.release().catch(function () {});
              return;
            }
            wakeLock = wl;
          }).catch(function () {});
        }
        if ("BarcodeDetector" in window) {
          var det = new window.BarcodeDetector({
            formats: ["qr_code", "ean_13", "ean_8", "upc_a", "code_128", "data_matrix"]
          });
          scanTimer = setInterval(function () {
            if (video.readyState < 2) return;
            det.detect(video).then(function (cods) {
              if (cods && cods.length > 0 && cods[0].rawValue) {
                enviarCodigo(cods[0].rawValue);
              }
            }).catch(function () {});
          }, 260);
        } else {
          // Fallback automático para iOS Safari / Firefox: decodificación pure-Rust en servidor LAN.
          scanTimer = setInterval(function () {
            if (video.readyState < 2) return;
            var w = Math.min(video.videoWidth || 640, 800);
            var h = Math.round(((video.videoHeight || 480) * w) / (video.videoWidth || 640));
            canvas.width = w;
            canvas.height = h;
            var c = canvas.getContext("2d");
            if (!c) return;
            c.drawImage(video, 0, 0, w, h);
            canvas.toBlob(function (blob) {
              if (!blob || gen !== sesionGen || !sessionStorage.getItem(K_DEV)) return;
              fetchApi("/api/decodificar-imagen", {
                method: "POST",
                headers: { "Content-Type": "image/jpeg" },
                body: blob
              }).then(function (res) {
                if (!res.ok || !res.data || !res.data.ok) return;
                if (res.data.codigos && res.data.codigos.length > 0) {
                  enviarCodigo(res.data.codigos[0]);
                }
              }).catch(function () {});
            }, "image/jpeg", 0.72);
          }, 750);
        }
      }).catch(function (err) {
        var nombre = err && err.name ? err.name : "";
        if (nombre === "NotAllowedError" || nombre === "PermissionDeniedError") {
          mostrarResultado("Permiso de cámara denegado. Habilitá la cámara para este sitio en el navegador o usá 'Sacar foto'.", false);
        } else if (nombre === "NotFoundError" || nombre === "DevicesNotFoundError") {
          mostrarResultado("No se encontró ninguna cámara en este celular. Usá 'Sacar foto'.", false);
        } else if (nombre === "SecurityError") {
          mostrarResultado("El navegador bloqueó la cámara por certificado o seguridad (Vía A). Instalá la CA de Mostrador o usá la Vía B / 'Sacar foto'.", false);
        } else {
          mostrarResultado("No se pudo abrir la cámara (" + (nombre || "error") + "). Usá 'Sacar foto'.", false);
        }
      });
    });
  }

  if (inputFoto) {
    inputFoto.addEventListener("change", function () {
      var f = inputFoto.files && inputFoto.files[0];
      if (!f) return;
      if (f.size > 6 * 1024 * 1024) {
        mostrarResultado("La foto supera el límite de 6 MB.", false);
        inputFoto.value = "";
        return;
      }
      decodificarBlob(f);
      inputFoto.value = "";
    });
  }

  if (inputFotoProd) {
    inputFotoProd.addEventListener("change", function () {
      var f = inputFotoProd.files && inputFotoProd.files[0];
      if (!f) return;
      if (f.size > 3 * 1024 * 1024) {
        mostrarResultado("La foto del producto no puede superar 3 MB.", false);
        inputFotoProd.value = "";
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        imagenAltaBase64 = typeof reader.result === "string" ? reader.result : null;
        estadoFotoProd.textContent = imagenAltaBase64 ? "Foto lista para enviar con el próximo código." : "";
      };
      reader.onerror = function () {
        estadoFotoProd.textContent = "No se pudo leer la foto.";
      };
      reader.readAsDataURL(f);
    });
  }

  btnManual.addEventListener("click", function () {
    enviarCodigo(inputManual.value);
    inputManual.value = "";
  });
  inputManual.addEventListener("keydown", function (ev) {
    if (ev.key === "Enter") {
      ev.preventDefault();
      enviarCodigo(inputManual.value);
      inputManual.value = "";
    }
  });

  if (via === "b") badgeModo.textContent = "Modo foto (HTTP)";
  if (sessionStorage.getItem(K_DEV)) {
    iniciarPolling();
  } else if (sessionStorage.getItem(K_PAIR)) {
    estadoMsg.textContent = "Listo para vincular. Tocá 'Vincular celular'.";
  } else {
    estadoMsg.textContent = "Escaneá el QR desde Mostrador para obtener un enlace válido.";
  }
  guardarCola(leerCola());
})();
"#;

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;

    fn extraer_vars_hex(bloque: &str) -> BTreeMap<String, String> {
        let mut mapa = BTreeMap::new();
        for segmento in bloque.split([';', '\n', '{', '}']) {
            let limpio = segmento.trim();
            if !limpio.starts_with("--") {
                continue;
            }
            let Some((clave, valor_raw)) = limpio.split_once(':') else {
                continue;
            };
            let valor_sin_comentario = valor_raw.split("/*").next().unwrap_or(valor_raw).trim();
            if valor_sin_comentario.starts_with('#') {
                mapa.insert(
                    clave.trim().to_string(),
                    valor_sin_comentario.to_ascii_lowercase(),
                );
            }
        }
        mapa
    }

    #[test]
    fn css_movil_coincide_exactamente_con_tokens_obsidiana() -> Result<(), String> {
        let tokens_css = include_str!("../../../src/estilos/tokens.css");
        let selector = ":root[data-theme=\"obsidiana\"] {";
        let inicio_obs = tokens_css.find(selector).ok_or_else(|| {
            "No se encontró :root[data-theme=\"obsidiana\"] en tokens.css.".to_string()
        })? + selector.len();
        let resto_obs = tokens_css
            .get(inicio_obs..)
            .ok_or_else(|| "Rango inválido en tokens.css.".to_string())?;
        let fin_obs = resto_obs
            .find('}')
            .ok_or_else(|| "Falta cierre del bloque obsidiana en tokens.css.".to_string())?;
        let bloque_obs = resto_obs
            .get(..fin_obs)
            .ok_or_else(|| "Bloque obsidiana inválido en tokens.css.".to_string())?;
        let tokens_obs = extraer_vars_hex(bloque_obs);

        let inicio_root = CSS_MOVIL
            .find(":root{")
            .ok_or_else(|| "No se encontró :root{} en CSS_MOVIL.".to_string())?
            + ":root{".len();
        let resto_root = CSS_MOVIL
            .get(inicio_root..)
            .ok_or_else(|| "Rango inválido en CSS_MOVIL.".to_string())?;
        let fin_root = resto_root
            .find('}')
            .ok_or_else(|| "Falta cierre de :root{} en CSS_MOVIL.".to_string())?;
        let bloque_root = resto_root
            .get(..fin_root)
            .ok_or_else(|| "Bloque :root{} inválido en CSS_MOVIL.".to_string())?;
        let cuerpo_sin_root = resto_root
            .get(fin_root + 1..)
            .ok_or_else(|| "Falta cuerpo CSS después de :root{}.".to_string())?;

        // Ninguna regla fuera de :root puede contener literales hex sueltos.
        assert!(
            !cuerpo_sin_root.contains('#'),
            "CSS_MOVIL no debe contener colores hex fuera de :root{{}}."
        );

        let vars_movil = extraer_vars_hex(bloque_root);
        let mapeo: &[(&str, &str)] = &[
            ("--bg", "--bg"),
            ("--card", "--surface"),
            ("--line", "--line"),
            ("--fg", "--ink"),
            ("--muted", "--ink-muted"),
            ("--accent", "--accent"),
            ("--accent-fg", "--accent-ink"),
            ("--ok", "--ok"),
            ("--err", "--err"),
            ("--warn", "--warn-text"),
            ("--warn-bg", "--warn-soft"),
            ("--visor-bg", "--sidebar-bg"),
            ("--guia", "--focus-ring"),
        ];

        assert_eq!(vars_movil.len(), mapeo.len());
        for (var_movil, token_css) in mapeo {
            let hex_movil = vars_movil
                .get(*var_movil)
                .ok_or_else(|| format!("Falta {var_movil} en CSS_MOVIL."))?;
            let hex_token = tokens_obs
                .get(*token_css)
                .ok_or_else(|| format!("Falta {token_css} en tokens.css obsidiana."))?;
            assert_eq!(
                hex_movil, hex_token,
                "Desfase entre CSS_MOVIL {var_movil} ({hex_movil}) y tokens.css {token_css} ({hex_token})."
            );
        }
        Ok(())
    }

    #[test]
    fn js_movil_drenar_cola_serializado_por_idempotency_key() {
        assert!(JS_MOVIL.contains("var drenandoCola = false;"));
        assert!(JS_MOVIL.contains("entry.idempotency_key !== claveEnVuelo"));
        assert!(!JS_MOVIL.contains("leerCola().slice(1)"));
    }
}
