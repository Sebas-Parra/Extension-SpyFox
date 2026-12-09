/*
 * SpyFox · content.js
 * ---------------------------------------------------------------
 * Se ejecuta dentro de Gmail (https://mail.google.com/*).
 *
 * Flujo:
 *   1. Gmail es una "aplicación de una sola página": al abrir un correo
 *      NO recarga la página, solo cambia el HTML. Por eso usamos un
 *      MutationObserver que nos avisa cada vez que el HTML cambia.
 *   2. Buscamos los cuerpos de correo abiertos (div.a3s).
 *   3. De cada correo extraemos: nombre visible, dirección real,
 *      asunto, texto y enlaces.
 *   4. Llamamos a analyzeEmail() (analyzer.js) -> puntaje y nivel.
 *   5. Insertamos el banner del semáforo encima del cuerpo.
 *   6. Guardamos el resultado en el historial (chrome.storage.local).
 *
 * Nada sale del navegador: no hay peticiones a servidores.
 * La interfaz se construye con createElement/textContent (nunca
 * innerHTML) para que un asunto o nombre malicioso no pueda inyectar HTML.
 */
(function () {
  'use strict';

  // Evita que el script se ejecute dos veces en la misma pestaña
  if (window.__spyfoxCargado) return;
  window.__spyfoxCargado = true;

  // ===== Configuración =====================================================

  const CLAVES = {
    historial: 'spyfoxHistorial',     // últimos correos analizados
    reportados: 'spyfoxReportados',   // remitentes reportados como falsos
    contadores: 'spyfoxContadores',   // { analizados, sospechosos }
    vistos: 'spyfoxVistos'            // [[clave, nivel], ...] para no contar dos veces
  };
  const MAX_HISTORIAL = 20;
  const MAX_VISTOS = 1000;
  const ESPERA_MS = 300; // espera tras el último cambio del HTML antes de analizar

  const TITULOS = {
    verde: 'Correo confiable',
    amarillo: 'Revisa con cuidado',
    rojo: 'Posible correo falso'
  };

  // Selectores de Gmail (si Gmail cambia su HTML, solo hay que tocar aquí)
  const SEL = {
    cuerpo: 'div.a3s',                                 // cuerpo de un correo abierto
    mensaje: 'div.adn, div[data-message-id]',          // contenedor de un mensaje
    remitente: 'span.gD[email], h3 span[email]',       // nombre + atributo email
    asunto: 'h2.hP'                                    // asunto del hilo
  };

  // ===== Estado en memoria =================================================

  let reportados = [];                 // emails reportados (en minúsculas)
  const cache = new Map();             // clave del correo -> { datos, resultado }
  let temporizador = null;
  let observador = null;

  // ===== chrome.storage con protección =====================================
  // Si la extensión se recarga mientras Gmail sigue abierto, las llamadas a
  // chrome.* fallan ("Extension context invalidated"). Lo comprobamos antes.

  function extensionViva() {
    try { return !!(chrome.runtime && chrome.runtime.id); } catch (e) { return false; }
  }

  function leer(claves) {
    return new Promise(function (resolver) {
      if (!extensionViva()) return resolver({});
      try {
        chrome.storage.local.get(claves, function (r) {
          void chrome.runtime.lastError; // marcamos el error como leído
          resolver(r || {});
        });
      } catch (e) { resolver({}); }
    });
  }

  function guardar(objeto) {
    return new Promise(function (resolver) {
      if (!extensionViva()) return resolver();
      try {
        chrome.storage.local.set(objeto, function () {
          void chrome.runtime.lastError;
          resolver();
        });
      } catch (e) { resolver(); }
    });
  }

  // Las escrituras se hacen en fila, una tras otra, para que dos correos
  // analizados a la vez no se pisen el historial.
  let fila = Promise.resolve();
  function enFila(tarea) {
    fila = fila.then(tarea).catch(function (e) { console.debug('[SpyFox]', e); });
    return fila;
  }

  // ===== Extracción de datos del correo ====================================

  /** Hash corto de un texto (para crear un identificador cuando Gmail no da uno) */
  function hash(texto) {
    let h = 5381;
    for (let i = 0; i < texto.length; i++) h = ((h << 5) + h + texto.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }

  /**
   * Lee del HTML de Gmail toda la información del correo cuyo cuerpo es `cuerpo`.
   * Devuelve null si todavía no está completo (Gmail lo sigue dibujando).
   */
  function extraerDatos(cuerpo) {
    const mensaje = cuerpo.closest(SEL.mensaje) || cuerpo.closest('[role="listitem"]');
    if (!mensaje) return null;

    // Remitente: el atributo "email" tiene la dirección REAL,
    // el texto/atributo "name" es solo el nombre que eligió quien envía.
    const elRemitente = mensaje.querySelector(SEL.remitente);
    if (!elRemitente) return null;
    const email = (elRemitente.getAttribute('email') || '').trim().toLowerCase();
    if (!email) return null;
    const nombre = (elRemitente.getAttribute('name') || elRemitente.textContent || '').trim();

    // Asunto: está una sola vez arriba del hilo
    const zona = cuerpo.closest('[role="main"]') || document;
    const elAsunto = zona.querySelector(SEL.asunto) || document.querySelector(SEL.asunto);
    const asunto = elAsunto ? elAsunto.textContent.trim() : '';

    const texto = (cuerpo.innerText || cuerpo.textContent || '').trim();

    // Enlaces: texto que ve el usuario + destino real (href)
    const enlaces = Array.from(cuerpo.querySelectorAll('a[href]')).map(function (a) {
      return { texto: (a.innerText || a.textContent || '').trim(), href: a.href };
    });

    // Identificador del mensaje: Gmail lo pone en data-message-id / data-legacy-message-id
    const id = mensaje.getAttribute('data-message-id') ||
      mensaje.getAttribute('data-legacy-message-id') ||
      (mensaje.querySelector('[data-message-id]') || { getAttribute: function () { return ''; } })
        .getAttribute('data-message-id');
    const clave = id || ('h' + hash(email + '|' + asunto + '|' + texto.slice(0, 300)));

    return { clave: clave, nombre: nombre, email: email, asunto: asunto, cuerpo: texto, enlaces: enlaces };
  }

  function analizar(datos) {
    return analyzeEmail({
      nombre: datos.nombre,
      email: datos.email,
      asunto: datos.asunto,
      cuerpo: datos.cuerpo,
      enlaces: datos.enlaces,
      reportados: reportados
    });
  }

  // ===== Interfaz: el banner ===============================================

  /** Atajo para crear elementos: el('div', 'spyfox-x', 'texto') */
  function el(etiqueta, clase, texto) {
    const nodo = document.createElement(etiqueta);
    if (clase) nodo.className = clase;
    if (texto !== undefined) nodo.textContent = texto;
    return nodo;
  }

  function crearBanner(datos, resultado, mensajeExtra) {
    const nivel = resultado.level;
    const banner = el('section', 'spyfox-banner spyfox-' + nivel);
    banner.setAttribute('role', nivel === 'verde' ? 'status' : 'alert');
    banner.setAttribute('aria-label', 'Análisis de SpyFox: ' + TITULOS[nivel]);
    banner.dataset.spyfoxClave = datos.clave;
    banner.dataset.spyfoxScore = String(resultado.score);

    // --- Cabecera: semáforo, título y nivel de riesgo ---
    const cabecera = el('div', 'spyfox-cabecera');

    // Semáforo de tres luces (rojo, amarillo, verde); solo se enciende la del nivel
    const semaforo = el('span', 'spyfox-semaforo');
    semaforo.setAttribute('aria-hidden', 'true');
    ['rojo', 'amarillo', 'verde'].forEach(function (luz) {
      semaforo.appendChild(el('span', 'spyfox-luz' + (luz === nivel ? ' spyfox-luz-on' : '')));
    });
    cabecera.appendChild(semaforo);

    const titulo = el('div', 'spyfox-titulo', TITULOS[nivel]);
    titulo.setAttribute('role', 'heading');
    titulo.setAttribute('aria-level', '3');
    cabecera.appendChild(titulo);

    const riesgo = el('div', 'spyfox-riesgo', 'Riesgo ');
    riesgo.appendChild(el('strong', '', String(resultado.score)));
    riesgo.appendChild(document.createTextNode(' de 100'));
    cabecera.appendChild(riesgo);
    banner.appendChild(cabecera);

    // --- Datos del remitente: la dirección real siempre visible y grande ---
    const lista = el('dl', 'spyfox-datos');
    lista.appendChild(el('dt', '', 'Remitente real'));
    const correo = el('dd', 'spyfox-email');
    const arroba = datos.email.lastIndexOf('@');
    correo.appendChild(document.createTextNode(datos.email.slice(0, arroba + 1)));
    correo.appendChild(el('span', resultado.oficial ? 'spyfox-dominio-ok' : 'spyfox-dominio-ext',
      datos.email.slice(arroba + 1)));
    lista.appendChild(correo);
    if (datos.nombre && datos.nombre.toLowerCase() !== datos.email) {
      lista.appendChild(el('dt', '', 'Nombre mostrado'));
      lista.appendChild(el('dd', 'spyfox-nombre', datos.nombre));
    }
    banner.appendChild(lista);

    // --- Razones ---
    if (resultado.reasons.length) {
      const senales = el('div', 'spyfox-senales');
      senales.appendChild(el('div', 'spyfox-subtitulo',
        { rojo: 'Por qué parece falso', amarillo: 'Qué conviene revisar', verde: 'Detalles menores' }[nivel]));
      const razones = el('ul', 'spyfox-razones');
      resultado.reasons.forEach(function (r) {
        const li = el('li');
        li.appendChild(el('span', 'spyfox-razon', r.texto));
        const pts = el('span', 'spyfox-pts', '+' + r.puntos);
        pts.title = r.puntos + ' puntos de riesgo';
        li.appendChild(pts);
        razones.appendChild(li);
      });
      senales.appendChild(razones);
      banner.appendChild(senales);
    } else {
      banner.appendChild(el('p', 'spyfox-sin-alertas', resultado.oficial
        ? 'Viene del dominio oficial espe.edu.ec y no encontramos señales de alerta.'
        : 'No encontramos señales de alerta. Aun así, nunca compartas tu contraseña por correo.'));
    }

    // --- Pie: acciones y firma ---
    const pie = el('div', 'spyfox-pie');

    const botonReportar = el('button', 'spyfox-boton spyfox-boton-reportar',
      resultado.reportado ? 'Remitente reportado' : 'Reportar como falso');
    botonReportar.type = 'button';
    botonReportar.disabled = resultado.reportado;
    botonReportar.addEventListener('click', function () {
      botonReportar.disabled = true;
      reportarRemitente(datos).then(function () {
        // Volvemos a analizar ya con el remitente en la lista (+50 puntos).
        // Buscamos el banner actual por si storage.onChanged ya lo redibujó.
        const actual = document.querySelector(
          '.spyfox-banner[data-spyfox-clave="' + CSS.escape(datos.clave) + '"]') || banner;
        actualizarBanner(actual, datos,
          'Reportado. Los próximos correos de esta dirección se marcarán como sospechosos.');
      });
    });
    pie.appendChild(botonReportar);

    const cerrar = el('button', 'spyfox-boton spyfox-boton-ocultar', 'Ocultar aviso');
    cerrar.type = 'button';
    cerrar.addEventListener('click', function () {
      const cuerpo = banner.nextElementSibling;
      if (cuerpo && cuerpo.dataset) cuerpo.dataset.spyfox = 'cerrado';
      banner.remove();
    });
    pie.appendChild(cerrar);

    const aviso = el('span', 'spyfox-aviso', mensajeExtra || '');
    aviso.setAttribute('role', 'status');
    pie.appendChild(aviso);

    pie.appendChild(el('span', 'spyfox-firma', 'SpyFox · analizado en este navegador'));
    banner.appendChild(pie);

    return banner;
  }

  /** Reemplaza un banner existente con un análisis nuevo */
  function actualizarBanner(bannerViejo, datos, mensajeExtra) {
    const resultado = analizar(datos);
    cache.set(datos.clave, { datos: datos, resultado: resultado });
    const nuevo = crearBanner(datos, resultado, mensajeExtra);
    if (bannerViejo.isConnected) bannerViejo.replaceWith(nuevo);
    registrarEnHistorial(datos, resultado);
  }

  function insertarBanner(cuerpo, datos, resultado) {
    const anterior = cuerpo.previousElementSibling;
    if (anterior && anterior.classList.contains('spyfox-banner')) anterior.remove();
    cuerpo.parentNode.insertBefore(crearBanner(datos, resultado), cuerpo);
  }

  // ===== Almacenamiento: historial, contadores y reportados ================

  function registrarEnHistorial(datos, resultado) {
    return enFila(async function () {
      const r = await leer([CLAVES.historial, CLAVES.contadores, CLAVES.vistos]);
      let historial = r[CLAVES.historial] || [];
      const contadores = r[CLAVES.contadores] || { analizados: 0, sospechosos: 0 };
      let vistos = r[CLAVES.vistos] || [];

      const sospechoso = resultado.level !== 'verde';
      const previo = vistos.find(function (v) { return v[0] === datos.clave; });

      if (!previo) {
        // Correo nuevo: cuenta en los totales
        contadores.analizados++;
        if (sospechoso) contadores.sospechosos++;
        vistos.push([datos.clave, resultado.level]);
        if (vistos.length > MAX_VISTOS) vistos = vistos.slice(-MAX_VISTOS);
      } else if ((previo[1] !== 'verde') !== sospechoso) {
        // Ya lo habíamos visto pero cambió de nivel (p. ej. al reportarlo)
        contadores.sospechosos += sospechoso ? 1 : -1;
        previo[1] = resultado.level;
      } else {
        previo[1] = resultado.level;
      }

      // El historial guarda solo lo necesario (nunca el cuerpo del correo)
      historial = historial.filter(function (h) { return h.clave !== datos.clave; });
      historial.unshift({
        clave: datos.clave,
        nombre: datos.nombre,
        email: datos.email,
        asunto: datos.asunto,
        nivel: resultado.level,
        score: resultado.score,
        fecha: Date.now()
      });
      historial = historial.slice(0, MAX_HISTORIAL);

      const cambios = {};
      cambios[CLAVES.historial] = historial;
      cambios[CLAVES.contadores] = contadores;
      cambios[CLAVES.vistos] = vistos;
      await guardar(cambios);
    });
  }

  function reportarRemitente(datos) {
    return enFila(async function () {
      const r = await leer(CLAVES.reportados);
      const lista = r[CLAVES.reportados] || [];
      if (!lista.some(function (x) { return x.email === datos.email; })) {
        lista.unshift({ email: datos.email, nombre: datos.nombre, fecha: Date.now() });
      }
      reportados = lista.map(function (x) { return x.email; });
      const cambios = {};
      cambios[CLAVES.reportados] = lista;
      await guardar(cambios);
    });
  }

  async function cargarReportados() {
    const r = await leer(CLAVES.reportados);
    reportados = (r[CLAVES.reportados] || []).map(function (x) { return String(x.email).toLowerCase(); });
  }

  // ===== Escaneo de la página ==============================================

  function escanear() {
    if (!extensionViva()) { detener(); return; }
    try {
      document.querySelectorAll(SEL.cuerpo).forEach(procesarCuerpo);
    } catch (e) {
      console.debug('[SpyFox] No se pudo analizar esta vista:', e);
    }
  }

  function procesarCuerpo(cuerpo) {
    if (!cuerpo.isConnected || !cuerpo.parentNode) return;
    const estado = cuerpo.dataset.spyfox;
    if (estado === 'cerrado') return; // el usuario cerró el banner

    const tieneBanner = cuerpo.previousElementSibling &&
      cuerpo.previousElementSibling.classList.contains('spyfox-banner');

    if (estado === 'hecho') {
      if (tieneBanner) return;
      // Gmail redibujó y borró nuestro banner: lo reponemos desde la caché
      const guardado = cache.get(cuerpo.dataset.spyfoxClave);
      if (guardado) insertarBanner(cuerpo, guardado.datos, guardado.resultado);
      return;
    }

    const datos = extraerDatos(cuerpo);
    if (!datos) return; // Gmail aún no termina de dibujar el correo

    // Si ya analizamos este mismo correo (p. ej. al volver atrás y abrirlo
    // de nuevo) reutilizamos el resultado y no lo contamos otra vez.
    let guardado = cache.get(datos.clave);
    if (!guardado) {
      guardado = { datos: datos, resultado: analizar(datos) };
      cache.set(datos.clave, guardado);
      registrarEnHistorial(datos, guardado.resultado);
    }

    cuerpo.dataset.spyfox = 'hecho';
    cuerpo.dataset.spyfoxClave = datos.clave;
    insertarBanner(cuerpo, guardado.datos, guardado.resultado);
  }

  /** Cuando cambia la lista de reportados (desde el popup), recalculamos los banners visibles */
  function refrescarBanners() {
    document.querySelectorAll('.spyfox-banner').forEach(function (banner) {
      const guardado = cache.get(banner.dataset.spyfoxClave);
      if (!guardado) return;
      const nuevo = analizar(guardado.datos);
      if (String(nuevo.score) === banner.dataset.spyfoxScore &&
          nuevo.reportado === guardado.resultado.reportado) return; // nada cambió
      actualizarBanner(banner, guardado.datos);
    });
    // Los correos en caché que no están en pantalla se recalcularán al abrirse
    cache.forEach(function (g) { g.resultado = analizar(g.datos); });
  }

  /** "Debounce": espera a que Gmail termine de cambiar el HTML antes de analizar */
  function programarEscaneo() {
    clearTimeout(temporizador);
    temporizador = setTimeout(escanear, ESPERA_MS);
  }

  function detener() {
    if (observador) observador.disconnect();
    observador = null;
    clearTimeout(temporizador);
    window.removeEventListener('hashchange', programarEscaneo);
  }

  // ===== Inicio ============================================================

  async function iniciar() {
    await cargarReportados();

    // Avísanos si el popup quita o agrega un reportado
    try {
      chrome.storage.onChanged.addListener(function (cambios, area) {
        if (area !== 'local' || !cambios[CLAVES.reportados]) return;
        reportados = (cambios[CLAVES.reportados].newValue || []).map(function (x) {
          return String(x.email).toLowerCase();
        });
        refrescarBanners();
      });
    } catch (e) { /* extensión recargada: no pasa nada */ }

    // Observa todos los cambios del HTML de Gmail (abrir correo, volver, cambiar de carpeta)
    observador = new MutationObserver(programarEscaneo);
    observador.observe(document.body, { childList: true, subtree: true });

    // Gmail cambia la parte "#inbox/..." de la URL al navegar
    window.addEventListener('hashchange', programarEscaneo);

    escanear();
  }

  if (document.body) iniciar();
  else document.addEventListener('DOMContentLoaded', iniciar, { once: true });
})();
