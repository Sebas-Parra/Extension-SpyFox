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
 *   4. Llamamos a analyzeEmail() (analyzer.js) -> puntaje y nivel al instante.
 *   5. Insertamos un CHIP compacto en la cabecera del mensaje, junto al
 *      remitente (nunca empuja el cuerpo). Al pulsarlo se abre el panel de
 *      detalle (consola de seguridad) flotante. Si el correo es rojo, una
 *      sola vez por correo se abre un resumen y, mientras sea rojo, los
 *      enlaces del cuerpo piden confirmación. Si Gmail no ofrece la
 *      cabecera, el chip va en una tira de una línea sobre el cuerpo.
 *   6. Automáticamente pedimos a la IA local (background.js) una segunda
 *      opinión; cuando responde, se suma al puntaje y el chip se actualiza.
 *   7. Guardamos el resultado en el historial (chrome.storage.local).
 *   8. Red comunitaria: la organización es el dominio de la cuenta de Gmail
 *      abierta. Se consulta cuántos miembros reportaron al remitente; al
 *      pulsar "Reportar a la comunidad" se envía su huella. En la bandeja,
 *      los remitentes confirmados se etiquetan como "Engaño" y se atenúan.
 *
 * El contenido del correo nunca sale del equipo: la IA corre en Chrome o en
 * Ollama (localhost) y a la comunidad solo viajan huellas SHA-256 de correos.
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
    vistos: 'spyfoxVistos',           // [[clave, nivel], ...] para no contar dos veces
    cuenta: 'spyfoxCuenta',           // { email, org } de la cuenta de Gmail abierta
    resumenVisto: 'spyfoxResumenVisto', // [clave, ...] correos rojos cuyo resumen ya se mostró
    panel: 'spyfoxPanelInstitucional', // reportes (sin contenido) que ve el Panel institucional (panel.html)
    proceso: 'spyfoxProceso'          // paso a paso del último análisis (proceso.html)
  };
  const ORG_POR_DEFECTO = 'espe.edu.ec';
  const RECARGA_CONFIRMADOS_MS = 60000;
  const MAX_PANEL = 50;
  const MAX_HISTORIAL = 20;
  const MAX_VISTOS = 1000;
  const MAX_RESUMENES = 500;
  const ESPERA_MS = 300; // espera tras el último cambio del HTML antes de analizar

  const TITULOS = {
    verde: 'Correo confiable',
    amarillo: 'Revisa con cuidado',
    rojo: 'Posible engaño'
  };

  // Selectores de Gmail (si Gmail cambia su HTML, solo hay que tocar aquí)
  const SEL = {
    cuerpo: 'div.a3s',                                 // cuerpo de un correo abierto
    mensaje: 'div.adn, div[data-message-id]',          // contenedor de un mensaje
    remitente: 'span.gD[email], h3 span[email]',       // nombre + atributo email
    asunto: 'h2.hP',                                   // asunto del hilo
    fila: 'tr.zA',                                     // fila de la bandeja
    filaRemitente: 'span.zF[email], span.yP[email]'    // remitente dentro de la fila
  };

  // ===== Estado en memoria =================================================

  let reportados = [];                 // emails reportados (en minúsculas)
  let miCuenta = '';                   // email de la cuenta de Gmail abierta
  let org = ORG_POR_DEFECTO;           // organización = dominio de esa cuenta
  let confirmados = new Set();         // huellas confirmadas como Engaño en la org
  let confirmadosHasta = 0;
  const cache = new Map();             // clave del correo -> { datos, reglas, ia }
  const resumenVisto = new Set();      // claves de correos rojos con resumen ya mostrado
  let abierto = null;                  // superpuesto abierto: { tipo: 'panel'|'resumen', clave, chip, nodo }
  let modal = null;                    // diálogo de enlace abierto: { fondo, enlace }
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
    const elRemitente = mensaje.querySelector(SEL.remitente) || mensaje.querySelector('[email]');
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

  /** Analiza con las reglas locales (instantáneo) y lo que sepa la comunidad */
  function analizar(datos, comunidad) {
    return analyzeEmail({
      nombre: datos.nombre,
      email: datos.email,
      asunto: datos.asunto,
      cuerpo: datos.cuerpo,
      enlaces: datos.enlaces,
      reportados: reportados,
      org: org,
      comunidad: comunidad || null
    });
  }

  // ===== Red comunitaria ===================================================

  /** Envía un mensaje a background.js y resuelve siempre con { ok, ... } */
  function enviarBG(mensaje) {
    return new Promise(function (resolver) {
      if (!extensionViva()) return resolver({ ok: false, error: 'extension' });
      try {
        chrome.runtime.sendMessage(mensaje, function (r) {
          const error = chrome.runtime.lastError;
          resolver(error || !r ? { ok: false, error: 'extension' } : r);
        });
      } catch (e) { resolver({ ok: false, error: 'extension' }); }
    });
  }

  /** Huella igual a la de comunidad.js: SHA-256 hex de "org|email" */
  async function huella(email) {
    const texto = org + '|' + String(email).trim().toLowerCase();
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
    return Array.from(new Uint8Array(buf), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  /** Lee la cuenta de Gmail abierta (título de la pestaña o botón de cuenta) */
  function detectarCuenta() {
    const patron = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
    let m = document.title.match(patron);
    if (!m) {
      const boton = document.querySelector('a[aria-label*="@"], [data-email]');
      const texto = boton ? (boton.getAttribute('data-email') || boton.getAttribute('aria-label') || '') : '';
      m = texto.match(patron);
    }
    return m ? m[0].toLowerCase() : '';
  }

  /** Si cambió la cuenta, actualiza la organización y la registra como miembro */
  function actualizarCuenta() {
    const email = detectarCuenta();
    if (!email || email === miCuenta) return;
    miCuenta = email;
    org = email.slice(email.lastIndexOf('@') + 1);
    confirmados = new Set();
    confirmadosHasta = 0;
    const cambios = {};
    cambios[CLAVES.cuenta] = { email: miCuenta, org: org };
    guardar(cambios);
    enviarBG({ tipo: 'comunidad-registrar', org: org, usuario: miCuenta });
    refrescarChips();
    cache.forEach(function (entrada) { if (!entrada.comunidad) consultarComunidad(entrada); });
  }

  /** Pregunta a la comunidad cuántos miembros reportaron al remitente */
  function consultarComunidad(entrada) {
    if (!miCuenta) return;
    enviarBG({ tipo: 'comunidad-consultar', org: org, remitente: entrada.datos.email }).then(function (r) {
      if (!r.ok) { entrada.comunidadError = r.error; return; }
      aplicarComunidad(entrada, r);
      // Un correo de una cuenta ya confirmada cuenta como "ataque frenado"
      if (r.confirmado && entrada.datos.email !== miCuenta) {
        enviarBG({ tipo: 'comunidad-impacto', org: org, usuario: miCuenta, remitente: entrada.datos.email });
      }
    });
  }

  function aplicarComunidad(entrada, r, mensajeExtra) {
    entrada.comunidad = { reportes: r.reportes, umbral: r.umbral };
    entrada.comunidadError = null;
    actualizarEntrada(entrada, mensajeExtra);
  }

  /** Reporte: guarda en este equipo y envía la huella a la comunidad */
  async function reportarALaComunidad(entrada) {
    await reportarRemitente(entrada.datos);
    if (!miCuenta) {
      actualizarEntrada(entrada, 'Reportado en este equipo. Comunidad no disponible: no se detectó tu cuenta.');
      return;
    }
    const r = await enviarBG({ tipo: 'comunidad-reportar', org: org, usuario: miCuenta, remitente: entrada.datos.email });
    if (!r.ok) {
      actualizarEntrada(entrada, 'Reportado en este equipo. Comunidad no disponible en este momento.');
      return;
    }
    confirmadosHasta = 0; // fuerza recargar la lista de la bandeja
    guardarReportePanel(entrada, r.reportes); // demo del Panel institucional (solo local, sin contenido)
    const faltan = Math.max(0, r.umbral - r.reportes);
    aplicarComunidad(entrada, r, r.confirmado
      ? 'Confirmado por ' + r.reportes + ' miembros: esta cuenta queda etiquetada como Engaño para toda tu organización.'
      : 'Reportado a tu comunidad. Falta' + (faltan === 1 ? '' : 'n') + ' ' + faltan +
        ' confirmación' + (faltan === 1 ? '' : 'es') + ' de otros miembros para etiquetarla como Engaño.');
  }

  /** Bandeja: etiqueta y atenúa las filas de remitentes confirmados */
  async function marcarBandeja() {
    if (!miCuenta) return;
    if (Date.now() > confirmadosHasta) {
      confirmadosHasta = Date.now() + RECARGA_CONFIRMADOS_MS;
      const r = await enviarBG({ tipo: 'comunidad-confirmados', org: org });
      if (r.ok) confirmados = new Set(r.huellas);
    }
    if (!confirmados.size) return;
    const filas = Array.from(document.querySelectorAll(SEL.fila));
    for (const fila of filas) {
      const elRemitente = fila.querySelector(SEL.filaRemitente);
      if (!elRemitente) continue;
      const email = (elRemitente.getAttribute('email') || '').toLowerCase();
      if (!email) continue;
      const engano = confirmados.has(await huella(email));
      fila.classList.toggle('spyfox-fila-engano', engano);
      const chip = fila.querySelector('.spyfox-chip-engano');
      if (engano && !chip) {
        const nuevo = el('span', 'spyfox-chip-engano', 'Engaño');
        nuevo.title = 'Confirmado como engaño por miembros de tu organización (SpyFox)';
        elRemitente.parentNode.insertBefore(nuevo, elRemitente);
      } else if (!engano && chip) {
        chip.remove();
      }
    }
  }

  /**
   * Resultado final de un correo = reglas + opinión de la IA.
   * Cada entrada de la caché es { datos, reglas, ia }.
   */
  function resultadoDe(entrada) {
    return SpyFoxAnalyzer.combinarConIA(entrada.reglas, entrada.ia);
  }

  // ===== IA local (automática) =============================================

  /**
   * Pide al service worker (background.js) que la IA local revise el correo.
   * Se llama sola al abrir cada correo nuevo, sin botones.
   */
  function pedirIA(entrada) {
    if (!extensionViva()) return;
    if (entrada.ia && (entrada.ia.estado === 'pendiente' || entrada.ia.estado === 'listo' ||
        entrada.ia.estado === 'desactivada')) return;

    entrada.ia = { estado: 'pendiente' };
    entrada.iaInicio = Date.now();
    redibujar(entrada);
    publicarProceso(entrada);

    const enviar = {
      tipo: 'analizar-ia',
      datos: {
        nombre: entrada.datos.nombre,
        email: entrada.datos.email,
        asunto: entrada.datos.asunto,
        cuerpo: entrada.datos.cuerpo,
        enlaces: entrada.datos.enlaces
      }
    };
    try {
      chrome.runtime.sendMessage(enviar, function (respuesta) {
        const error = chrome.runtime.lastError;
        entrada.ia = error || !respuesta
          ? { estado: 'error', error: 'No se pudo contactar al módulo de IA.' }
          : respuesta;
        entrada.iaMs = Date.now() - entrada.iaInicio;
        redibujar(entrada);
        publicarProceso(entrada);
        if (entrada.ia.estado === 'listo') registrarEnHistorial(entrada.datos, resultadoDe(entrada));
      });
    } catch (e) {
      entrada.ia = { estado: 'error', error: 'La extensión se recargó. Recarga Gmail.' };
      redibujar(entrada);
    }
  }

  // ===== Proceso en vivo (proceso.html) ====================================

  /**
   * Guarda el paso a paso del análisis de un correo para la página
   * "Proceso en vivo", que lo muestra animado mientras ocurre.
   * Se llama al abrir el correo y cada vez que cambia el estado de la IA.
   */
  function publicarProceso(entrada) {
    if (!entrada.idProceso) return; // aún no se abrió: nada que mostrar
    const datos = entrada.datos;
    const ia = entrada.ia || { estado: 'esperando' }; // la IA aún no empieza
    const final = resultadoDe(entrada);
    const proceso = {
      id: entrada.idProceso,
      abierto: entrada.abierto,
      cacheado: !!entrada.cacheado,
      datos: {
        nombre: datos.nombre,
        email: datos.email,
        dominio: entrada.reglas.dominio,
        oficial: entrada.reglas.oficial,
        asunto: datos.asunto,
        largo: datos.cuerpo.length,
        enlaces: datos.enlaces.slice(0, 6).map(function (e) {
          let destino = '';
          try { destino = new URL(e.href).hostname; } catch (err) { destino = '(no es una web)'; }
          return { texto: (e.texto || '').slice(0, 80), destino: destino };
        }),
        totalEnlaces: datos.enlaces.length
      },
      reglas: {
        score: entrada.reglas.score,
        scoreBruto: entrada.reglas.scoreBruto,
        level: entrada.reglas.level,
        reasons: entrada.reglas.reasons,
        ms: entrada.msReglas || 0
      },
      ia: {
        estado: ia.estado,
        motor: ia.motor || '',
        veredicto: ia.veredicto || '',
        confianza: ia.confianza || 0,
        suplanta_a: ia.suplanta_a || '',
        razones: ia.razones || [],
        recomendacion: ia.recomendacion || '',
        error: ia.error || '',
        inicio: entrada.iaInicio || 0,
        ms: entrada.iaMs || 0
      },
      final: { score: final.score, level: final.level, reasons: final.reasons }
    };
    const cambios = {};
    cambios[CLAVES.proceso] = proceso;
    guardar(cambios);
  }

  /** Vuelve a dibujar los chips de un correo y su panel si está abierto */
  function redibujar(entrada, mensajeExtra) {
    if (mensajeExtra !== undefined) entrada.aviso = mensajeExtra;
    document.querySelectorAll('.spyfox-chip[data-spyfox-clave="' +
        CSS.escape(entrada.datos.clave) + '"]').forEach(function (chip) {
      pintarChip(chip, entrada);
    });
    if (abierto && abierto.clave === entrada.datos.clave) refrescarSuperpuesto(entrada);
    evaluarResumen(entrada);
  }


  // ===== Interfaz: chip, panel, resumen y aviso de enlace ==============================================

  /** Atajo para crear elementos: el('div', 'spyfox-x', 'texto') */
  function el(etiqueta, clase, texto) {
    const nodo = document.createElement(etiqueta);
    if (clase) nodo.className = clase;
    if (texto !== undefined) nodo.textContent = texto;
    return nodo;
  }

  const VEREDICTOS = {
    seguro: 'No ve señales de engaño',
    sospechoso: 'Lo considera sospechoso',
    phishing: 'Lo considera un intento de phishing'
  };

  // ----- Iconos SVG en línea (sin recursos externos) -----
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function svgEl(etiqueta, atributos) {
    const nodo = document.createElementNS(SVG_NS, etiqueta);
    Object.keys(atributos).forEach(function (k) { nodo.setAttribute(k, atributos[k]); });
    return nodo;
  }

  /** Dibuja un icono decorativo: 'rojo' | 'amarillo' | 'verde' | 'x' | 'escudo' | 'usuarios' */
  function icono(nombre, clase) {
    const svg = svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' });
    svg.setAttribute('class', 'spyfox-ic' + (clase ? ' ' + clase : ''));
    const marca = { class: 'spyfox-glifo', stroke: '#fff', 'stroke-width': '2.4', 'stroke-linecap': 'round', fill: 'none' };
    if (nombre === 'rojo') {
      svg.appendChild(svgEl('path', { d: 'M8 2h8l6 6v8l-6 6H8l-6-6V8z', fill: 'currentColor' }));
      svg.appendChild(svgEl('path', Object.assign({ d: 'M12 7v6M12 16v2' }, marca)));
    } else if (nombre === 'amarillo') {
      svg.appendChild(svgEl('path', { d: 'M12 2.5 22.5 21h-21z', fill: 'currentColor' }));
      svg.appendChild(svgEl('path', Object.assign({ d: 'M12 9v6M12 17.5v1.5' }, marca)));
    } else if (nombre === 'verde') {
      svg.appendChild(svgEl('circle', { cx: '12', cy: '12', r: '10', fill: 'currentColor' }));
      svg.appendChild(svgEl('path', Object.assign({ d: 'm7.5 12.5 3 3 6-7', 'stroke-linejoin': 'round' }, marca)));
    } else if (nombre === 'x') {
      svg.appendChild(svgEl('path', { d: 'm6 6 12 12M18 6 6 18', stroke: 'currentColor',
        'stroke-width': '2.6', 'stroke-linecap': 'round', fill: 'none' }));
    } else if (nombre === 'usuarios') {
      svg.appendChild(svgEl('circle', { cx: '9', cy: '8', r: '3.5', fill: 'currentColor' }));
      svg.appendChild(svgEl('path', { d: 'M2 20c0-4 3-6 7-6s7 2 7 6z', fill: 'currentColor' }));
      svg.appendChild(svgEl('circle', { cx: '17', cy: '9', r: '2.5', fill: 'currentColor' }));
      svg.appendChild(svgEl('path', { d: 'M17 14c3 0 5 1.6 5 5h-4.5c0-2-.6-3.6-2-4.6z', fill: 'currentColor' }));
    } else { // escudo
      svg.appendChild(svgEl('path', { d: 'M12 2 4 5v6c0 5 3.4 9.3 8 11 4.6-1.7 8-6 8-11V5z', fill: 'currentColor' }));
      svg.appendChild(svgEl('path', { d: 'm8.5 12 2.5 2.5 4.5-5', fill: 'none', stroke: '#fff',
        'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }
    return svg;
  }

  const ETIQUETA_RIESGO = { rojo: 'RIESGO ALTO', amarillo: 'RIESGO MEDIO', verde: 'RIESGO BAJO' };

  /** Sección "Análisis de IA" dentro del panel */
  function crearSeccionIA(ia) {
    if (!ia || ia.estado === 'desactivada') return null;
    const seccion = el('div', 'spyfox-ia');

    if (ia.estado === 'pendiente') {
      seccion.classList.add('spyfox-ia-pendiente');
      seccion.appendChild(el('span', 'spyfox-ia-texto', 'Revisando con IA local…'));
      return seccion;
    }
    if (ia.estado === 'error') {
      seccion.classList.add('spyfox-ia-error');
      seccion.appendChild(el('span', 'spyfox-ia-texto', 'IA no disponible: ' + ia.error));
      return seccion;
    }

    const cabecera = el('div', 'spyfox-ia-cabecera');
    const rotulo = el('span', 'spyfox-seccion', 'Análisis de IA ');
    rotulo.appendChild(el('span', 'spyfox-tag', 'local'));
    cabecera.appendChild(rotulo);
    cabecera.appendChild(el('span', 'spyfox-ia-motor', ia.motor || ''));
    seccion.appendChild(cabecera);
    seccion.appendChild(el('p', 'spyfox-ia-veredicto', VEREDICTOS[ia.veredicto] +
      (ia.suplanta_a && ia.veredicto !== 'seguro'
        ? '. Cree que intenta hacerse pasar por: ' + ia.suplanta_a + '.'
        : ' (' + ia.confianza + ' % de confianza).')));
    if (ia.razones && ia.razones.length) {
      const lista = el('ul', 'spyfox-ia-razones');
      ia.razones.forEach(function (r) { lista.appendChild(el('li', '', r)); });
      seccion.appendChild(lista);
    }
    if (ia.recomendacion) {
      const recomendacion = el('p', 'spyfox-ia-recomendacion');
      recomendacion.appendChild(el('strong', '', 'Qué hacer: '));
      recomendacion.appendChild(document.createTextNode(ia.recomendacion));
      seccion.appendChild(recomendacion);
    }
    return seccion;
  }

  /** Línea de la comunidad (o null si aún no hay nada que decir) */
  function textoComunidad(entrada) {
    const c = entrada.comunidad;
    if (!c) return entrada.comunidadError ? 'No se pudo consultar los reportes de tu organización.' : null;
    const n = Math.floor(Number(c.reportes)) || 0;
    const umbral = Math.floor(Number(c.umbral)) || 0;
    if (n >= 1 && n >= umbral) return 'Confirmado como engaño por ' + n + ' miembros de tu organización.';
    if (n >= 1) return 'Reportado por ' + n + ' miembro(s) de tu organización, pendiente de confirmación.';
    return 'Sin reportes de tu organización por ahora.';
  }

  const ID_OV = 'spyfox-ov';
  const ID_TITULO = 'spyfox-ov-titulo';

  function tituloDe(nivel, confirmado) {
    return confirmado ? 'Engaño confirmado' : TITULOS[nivel];
  }

  /** Franja azul marino (nivel, título, puntaje) y medidor; se añaden a `nodo` */
  function crearCabecera(nodo, resultado, confirmado) {
    const nivel = resultado.level;
    const cabecera = el('div', 'spyfox-cabecera');

    const insignia = el('span', 'spyfox-insignia');
    insignia.appendChild(icono(confirmado ? 'usuarios' : nivel));
    insignia.appendChild(document.createTextNode(confirmado ? 'CONFIRMADO' : ETIQUETA_RIESGO[nivel]));
    cabecera.appendChild(insignia);

    const textos = el('div', 'spyfox-cab-textos');
    const titulo = el('div', 'spyfox-titulo', tituloDe(nivel, confirmado));
    titulo.id = ID_TITULO;
    titulo.setAttribute('role', 'heading');
    titulo.setAttribute('aria-level', '3');
    textos.appendChild(titulo);
    textos.appendChild(el('div', 'spyfox-cab-sub', 'SpyFox · análisis de remitente y contenido'));
    cabecera.appendChild(textos);

    const puntaje = el('div', 'spyfox-puntaje');
    puntaje.appendChild(el('span', 'spyfox-puntaje-etq', 'Puntaje'));
    const cifra = el('div', 'spyfox-puntaje-cifra');
    cifra.appendChild(el('strong', '', String(resultado.score)));
    cifra.appendChild(el('small', '', '/100'));
    puntaje.appendChild(cifra);
    cabecera.appendChild(puntaje);
    nodo.appendChild(cabecera);

    // Medidor: el relleno mide lo mismo que el puntaje
    const medidor = el('div', 'spyfox-medidor');
    medidor.setAttribute('role', 'img');
    medidor.setAttribute('aria-label', 'Puntaje ' + resultado.score + ' de 100');
    const relleno = el('i');
    relleno.style.width = Math.max(0, Math.min(100, resultado.score)) + '%';
    medidor.appendChild(relleno);
    nodo.appendChild(medidor);
  }

  /** Pie con botones y línea de estado. acciones: [{ id, texto, principal, desactivado, hacer }] */
  function crearPie(entrada, resultado, acciones) {
    const pie = el('div', 'spyfox-pie');
    const fila = el('div', 'spyfox-acciones');
    acciones.forEach(function (a) {
      const boton = el('button', 'spyfox-boton ' + (a.principal ? 'spyfox-boton-reportar' : 'spyfox-boton-ocultar'), a.texto);
      boton.type = 'button';
      boton.disabled = !!a.desactivado;
      boton.dataset.spyfoxAccion = a.id;
      boton.addEventListener('click', a.hacer);
      fila.appendChild(boton);
    });
    pie.appendChild(fila);
    const aviso = el('p', 'spyfox-aviso', entrada.aviso ||
      (resultado.reportado ? 'Ya reportaste este remitente.' : 'Aún no has reportado este correo.'));
    aviso.setAttribute('role', 'status');
    pie.appendChild(aviso);
    return pie;
  }

  function accionReportar(entrada, resultado) {
    return {
      id: 'reportar', principal: true, desactivado: resultado.reportado,
      texto: resultado.reportado ? 'Reportado a la comunidad' : 'Reportar a la comunidad',
      hacer: function (ev) { ev.currentTarget.disabled = true; reportarALaComunidad(entrada); }
    };
  }

  /** Panel de detalle (escena E): flotante, con cuerpo desplazable */
  function crearPanel(entrada) {
    const datos = entrada.datos;
    const resultado = resultadoDe(entrada);
    const nivel = resultado.level;
    const confirmado = esConfirmado(entrada, resultado);
    const nodo = el('section', 'spyfox-ov spyfox-panel spyfox-' + nivel + (confirmado ? ' spyfox-confirmado' : ''));
    nodo.id = ID_OV;
    nodo.setAttribute('role', 'dialog');
    nodo.setAttribute('aria-labelledby', ID_TITULO);
    nodo.tabIndex = -1;
    nodo.dataset.spyfoxClave = datos.clave;
    crearCabecera(nodo, resultado, confirmado);
    const cuerpo = el('div', 'spyfox-cuerpo');

    // --- Remitente: la dirección real siempre visible y grande ---
    const bloqueRemitente = el('div', 'spyfox-bloque');
    bloqueRemitente.appendChild(el('div', 'spyfox-seccion', 'Remitente'));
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
    bloqueRemitente.appendChild(lista);
    cuerpo.appendChild(bloqueRemitente);

    // --- Motivos (reglas + puntos de la IA) ---
    if (resultado.reasons.length) {
      const senales = el('div', 'spyfox-bloque spyfox-senales');
      senales.appendChild(el('div', 'spyfox-seccion', 'Motivos detectados'));
      const razones = el('ul', 'spyfox-razones');
      resultado.reasons.forEach(function (r) {
        const li = el('li');
        li.appendChild(icono('x', 'spyfox-marca'));
        li.appendChild(el('span', 'spyfox-razon', r.texto));
        const pts = el('span', 'spyfox-pts', '+' + r.puntos);
        pts.title = r.puntos + ' puntos de riesgo';
        li.appendChild(pts);
        razones.appendChild(li);
      });
      senales.appendChild(razones);
      cuerpo.appendChild(senales);
    } else {
      cuerpo.appendChild(el('p', 'spyfox-sin-alertas', resultado.oficial
        ? 'Viene del dominio oficial ' + org + ' y no encontramos señales de alerta.'
        : 'No encontramos señales de alerta. Aun así, nunca compartas tu contraseña por correo.'));
    }

    // --- Análisis de IA ---
    const seccionIA = crearSeccionIA(entrada.ia);
    if (seccionIA) cuerpo.appendChild(seccionIA);

    // --- Comunidad ---
    const textoCom = textoComunidad(entrada);
    if (textoCom) {
      const com = el('p', 'spyfox-comunidad');
      com.appendChild(icono('escudo', 'spyfox-ic-chico'));
      com.appendChild(el('span', '', textoCom));
      cuerpo.appendChild(com);
    }

    // --- Pie: acciones y firma ---
    nodo.appendChild(cuerpo);
    const pie = crearPie(entrada, resultado, [
      accionReportar(entrada, resultado),
      { id: 'cerrar', texto: 'Cerrar', hacer: function () { cerrarSuperpuesto(true); } }
    ]);
    pie.appendChild(el('p', 'spyfox-firma', 'SpyFox · el contenido no sale de este equipo'));
    nodo.appendChild(pie);
    return nodo;
  }

  /** Resumen automático de un correo rojo (escena D): veredicto y 3 motivos principales */
  function crearResumen(entrada) {
    const resultado = resultadoDe(entrada);
    const confirmado = esConfirmado(entrada, resultado);
    const nodo = el('section', 'spyfox-ov spyfox-resumen spyfox-rojo' + (confirmado ? ' spyfox-confirmado' : ''));
    nodo.id = ID_OV;
    nodo.setAttribute('role', 'alertdialog');
    nodo.setAttribute('aria-labelledby', ID_TITULO);
    nodo.setAttribute('aria-describedby', ID_OV + '-desc');
    nodo.tabIndex = -1;
    nodo.dataset.spyfoxClave = entrada.datos.clave;
    crearCabecera(nodo, resultado, confirmado);

    const cuerpo = el('div', 'spyfox-cuerpo');
    const veredicto = el('p', 'spyfox-veredicto');
    veredicto.id = ID_OV + '-desc';
    veredicto.appendChild(el('strong', '', confirmado
      ? 'Tu organización confirmó este engaño. '
      : 'Este correo parece un engaño. '));
    veredicto.appendChild(document.createTextNode('No ingreses datos ni abras enlaces.'));
    cuerpo.appendChild(veredicto);

    const principales = resultado.reasons.slice().sort(function (a, b) { return b.puntos - a.puntos; }).slice(0, 3);
    if (principales.length) {
      cuerpo.appendChild(el('div', 'spyfox-seccion', 'Principales motivos'));
      const lista = el('ol', 'spyfox-principales');
      principales.forEach(function (r) {
        const li = el('li');
        li.appendChild(el('span', 'spyfox-razon', r.texto));
        li.appendChild(el('b', 'spyfox-pts', '+' + r.puntos));
        lista.appendChild(li);
      });
      cuerpo.appendChild(lista);
    }
    nodo.appendChild(cuerpo);
    nodo.appendChild(crearPie(entrada, resultado, [
      accionReportar(entrada, resultado),
      { id: 'detalle', texto: 'Ver detalle', hacer: function () {
        const chip = abierto && abierto.chip;
        if (chip) abrirSuperpuesto(chip, entrada, 'panel', false);
      } },
      { id: 'cerrar', texto: 'Entendido', hacer: function () { cerrarSuperpuesto(true); } }
    ]));
    return nodo;
  }

  /** Recalcula las reglas de un correo (p. ej. tras reportarlo) y redibuja */
  function actualizarEntrada(entrada, mensajeExtra) {
    entrada.reglas = analizar(entrada.datos, entrada.comunidad);
    redibujar(entrada, mensajeExtra);
    registrarEnHistorial(entrada.datos, resultadoDe(entrada));
    publicarProceso(entrada); // la comunidad cambió el puntaje: la página "Proceso en vivo" lo refleja
  }

  // ----- Chip en la cabecera del mensaje -----

  /** Rojo y confirmado por la comunidad (mismo criterio que textoComunidad) */
  function esConfirmado(entrada, resultado) {
    const c = entrada.comunidad;
    if (!c || resultado.level !== 'rojo') return false;
    const n = Math.floor(Number(c.reportes)) || 0;
    const umbral = Math.floor(Number(c.umbral)) || 0;
    return n >= 1 && n >= umbral;
  }

  /** Qué muestra el chip: estado, texto visible (siempre con icono) y nombre accesible */
  function vistaChip(entrada) {
    const r = resultadoDe(entrada);
    const puntaje = 'puntaje ' + r.score + ' de 100';
    const pendiente = entrada.ia && entrada.ia.estado === 'pendiente';
    if (pendiente && r.level !== 'rojo') {
      return { estado: 'analizando', icono: null, texto: 'Analizando…',
        nombre: 'SpyFox: analizando con IA local, ' + puntaje + ' provisional' };
    }
    if (esConfirmado(entrada, r)) {
      return { estado: 'confirmado', icono: 'usuarios', texto: 'Engaño confirmado',
        nombre: 'SpyFox: engaño confirmado por tu organización, ' + puntaje };
    }
    if (r.level === 'rojo') {
      return { estado: 'rojo', icono: 'rojo', texto: 'Posible engaño · ' + r.score,
        nombre: 'SpyFox: posible engaño, ' + puntaje };
    }
    if (r.level === 'amarillo') {
      return { estado: 'amarillo', icono: 'amarillo', texto: 'Revisar · ' + r.score,
        nombre: 'SpyFox: revisar con cuidado, ' + puntaje };
    }
    return { estado: 'verde', icono: 'escudo', texto: 'Confiable',
      nombre: 'SpyFox: correo confiable, ' + puntaje };
  }

  /** Actualiza el chip en el mismo elemento (conserva el foco); no toca el DOM si nada cambió */
  function pintarChip(chip, entrada) {
    const v = vistaChip(entrada);
    const firma = v.estado + '|' + v.texto + '|' + v.nombre;
    if (chip.dataset.spyfoxVista === firma) return;
    chip.dataset.spyfoxVista = firma;
    chip.className = 'spyfox-chip spyfox-chip-' + v.estado;
    chip.setAttribute('aria-label', v.nombre + '. Abrir detalle');
    let marca;
    if (v.icono) {
      marca = icono(v.icono);
    } else {
      marca = el('span', 'spyfox-giro');
      marca.setAttribute('aria-hidden', 'true');
    }
    const flecha = el('span', 'spyfox-chip-flecha');
    flecha.setAttribute('aria-hidden', 'true');
    chip.replaceChildren(marca, el('span', 'spyfox-chip-texto', v.texto), flecha);
  }

  function crearChip() {
    const chip = el('button', 'spyfox-chip');
    chip.type = 'button';
    chip.setAttribute('aria-haspopup', 'dialog');
    chip.setAttribute('aria-expanded', 'false');
    chip.addEventListener('click', function (ev) {
      // Gmail abre/cierra el mensaje al pulsar su cabecera: aquí no debe pasar
      ev.preventDefault();
      ev.stopPropagation();
      const entrada = cache.get(chip.dataset.spyfoxClave);
      if (!entrada) return;
      if (abierto && abierto.chip === chip && abierto.tipo === 'panel') cerrarSuperpuesto(true);
      else abrirSuperpuesto(chip, entrada, 'panel', false);
    });
    chip.addEventListener('keydown', function (ev) { ev.stopPropagation(); }); // atajos de Gmail
    return chip;
  }

  function mensajeDe(cuerpo) {
    return cuerpo.closest(SEL.mensaje) || cuerpo.closest('[role="listitem"]');
  }

  /**
   * Deja un único chip por mensaje: justo después del remitente (span.gD).
   * Si no hay cabecera, va en una tira de una línea sobre el cuerpo.
   */
  function colocarChip(cuerpo, entrada) {
    const mensaje = mensajeDe(cuerpo);
    if (!mensaje) return;
    let chip = mensaje.querySelector('.spyfox-chip');
    if (!chip) chip = crearChip();
    chip.dataset.spyfoxClave = entrada.datos.clave;
    pintarChip(chip, entrada);

    const ancla = mensaje.querySelector(SEL.remitente);
    let tira = mensaje.querySelector('.spyfox-tira');
    if (ancla) {
      if (ancla.nextElementSibling !== chip) ancla.insertAdjacentElement('afterend', chip);
      if (tira) tira.remove();
    } else {
      if (!tira) {
        tira = el('div', 'spyfox-tira');
        cuerpo.parentNode.insertBefore(tira, cuerpo);
      }
      if (chip.parentNode !== tira) tira.insertBefore(chip, tira.firstChild);
      if (tira.childElementCount < 2) tira.appendChild(el('span', 'spyfox-tira-texto', 'Protección de SpyFox'));
    }
  }

  // ----- Superpuestos: panel de detalle y resumen -----

  function sinFoco() {
    const a = document.activeElement;
    return !a || a === document.body || a === document.documentElement;
  }

  function abrirSuperpuesto(chip, entrada, tipo, automatico) {
    cerrarSuperpuesto(false);
    cerrarModal(false);
    const nodo = tipo === 'resumen' ? crearResumen(entrada) : crearPanel(entrada);
    document.body.appendChild(nodo);
    abierto = { tipo: tipo, clave: entrada.datos.clave, chip: chip, nodo: nodo };
    chip.setAttribute('aria-expanded', 'true');
    chip.setAttribute('aria-controls', nodo.id);
    posicionarSuperpuesto();
    window.addEventListener('scroll', posicionarSuperpuesto, true);
    window.addEventListener('resize', posicionarSuperpuesto);
    if (!automatico) {
      nodo.focus({ preventScroll: true });
    } else if (sinFoco()) {
      // Solo si la persona no estaba enfocando otra cosa
      const entendido = nodo.querySelector('[data-spyfox-accion="cerrar"]');
      (entendido || nodo).focus({ preventScroll: true });
    }
  }

  function cerrarSuperpuesto(devolverFoco) {
    if (!abierto) return;
    const a = abierto;
    abierto = null;
    a.nodo.remove();
    a.chip.setAttribute('aria-expanded', 'false');
    a.chip.removeAttribute('aria-controls');
    window.removeEventListener('scroll', posicionarSuperpuesto, true);
    window.removeEventListener('resize', posicionarSuperpuesto);
    if (devolverFoco && a.chip.isConnected) a.chip.focus({ preventScroll: true });
  }

  /** Bajo el chip; si no cabe, encima; siempre dentro de la ventana */
  function posicionarSuperpuesto() {
    if (!abierto) return;
    if (!abierto.chip.isConnected) { cerrarSuperpuesto(false); return; }
    const r = abierto.chip.getBoundingClientRect();
    const nodo = abierto.nodo;
    const ancho = nodo.offsetWidth;
    const alto = nodo.offsetHeight;
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const SEPARACION = 10; // deja sitio a la punta que conecta el panel con el chip
    const izquierda = Math.max(8, Math.min(r.left, vw - ancho - 8));
    let arriba = r.bottom + SEPARACION;
    let lado = 'abajo';
    if (arriba + alto > vh - 8) {
      const encima = r.top - SEPARACION - alto;
      arriba = encima >= 8 ? encima : Math.max(8, vh - 8 - alto);
      lado = encima >= 8 ? 'arriba' : 'sin';
    }
    nodo.style.left = Math.round(izquierda) + 'px';
    nodo.style.top = Math.round(arriba) + 'px';
    // La punta apunta al centro del chip, sin salirse de las esquinas redondeadas
    const punta = Math.max(16, Math.min(r.left + r.width / 2 - izquierda, ancho - 16));
    nodo.style.setProperty('--spyfox-punta-x', Math.round(punta) + 'px');
    nodo.dataset.spyfoxLado = lado;
  }

  /** Reconstruye el superpuesto abierto con los datos nuevos (IA, comunidad, reporte) */
  function refrescarSuperpuesto(entrada) {
    if (!abierto) return;
    if (abierto.tipo === 'resumen' && resultadoDe(entrada).level !== 'rojo') {
      cerrarSuperpuesto(false);
      return;
    }
    const viejo = abierto.nodo;
    const habiaFoco = viejo.contains(document.activeElement);
    const accion = habiaFoco && document.activeElement.dataset
      ? document.activeElement.dataset.spyfoxAccion : null;
    const cuerpoViejo = viejo.querySelector('.spyfox-cuerpo');
    const desplazado = cuerpoViejo ? cuerpoViejo.scrollTop : 0;
    const nuevo = abierto.tipo === 'resumen' ? crearResumen(entrada) : crearPanel(entrada);
    viejo.replaceWith(nuevo);
    abierto.nodo = nuevo;
    abierto.chip.setAttribute('aria-controls', nuevo.id);
    const cuerpoNuevo = nuevo.querySelector('.spyfox-cuerpo');
    if (cuerpoNuevo) cuerpoNuevo.scrollTop = desplazado;
    posicionarSuperpuesto();
    if (habiaFoco) {
      const destino = accion && nuevo.querySelector('[data-spyfox-accion="' + accion + '"]:not(:disabled)');
      (destino || nuevo).focus({ preventScroll: true });
    }
  }

  // ----- Resumen de correos rojos: una sola vez por correo -----

  function marcarResumenVisto(clave) {
    if (resumenVisto.has(clave)) return;
    resumenVisto.add(clave);
    if (resumenVisto.size > MAX_RESUMENES) resumenVisto.delete(resumenVisto.values().next().value);
    return enFila(async function () {
      const r = await leer(CLAVES.resumenVisto);
      let lista = Array.isArray(r[CLAVES.resumenVisto]) ? r[CLAVES.resumenVisto] : [];
      if (lista.indexOf(clave) === -1) lista.push(clave);
      lista = lista.slice(-MAX_RESUMENES);
      const cambios = {};
      cambios[CLAVES.resumenVisto] = lista;
      await guardar(cambios);
    });
  }

  async function cargarResumenVisto() {
    const r = await leer(CLAVES.resumenVisto);
    (Array.isArray(r[CLAVES.resumenVisto]) ? r[CLAVES.resumenVisto] : []).forEach(function (c) {
      resumenVisto.add(String(c));
    });
  }

  /** Abre el resumen si el correo es rojo y aún no se mostró (también si la IA lo sube a rojo) */
  function evaluarResumen(entrada) {
    const clave = entrada.datos.clave;
    if (resumenVisto.has(clave)) return;
    if (resultadoDe(entrada).level !== 'rojo') return;
    if (modal) return;
    if (abierto) {
      // Si ya está mirando el detalle de este correo, no hace falta el resumen
      if (abierto.clave === clave) marcarResumenVisto(clave);
      return;
    }
    const chip = Array.from(document.querySelectorAll('.spyfox-chip[data-spyfox-clave="' +
      CSS.escape(clave) + '"]')).find(function (c) { return c.isConnected && c.getClientRects().length; });
    if (!chip) return;
    marcarResumenVisto(clave);
    abrirSuperpuesto(chip, entrada, 'resumen', true);
  }

  // ----- Aviso al pulsar enlaces de un correo rojo -----

  /** Si Gmail envolvió el enlace en google.com/url?q=..., devuelve el destino verdadero */
  function urlDestino(href) {
    try {
      const u = new URL(href);
      if (/(^|\.)google\.[a-z.]+$/.test(u.hostname) && u.pathname === '/url') {
        return u.searchParams.get('q') || u.searchParams.get('url') || href;
      }
    } catch (e) { /* href inválido: se usa tal cual */ }
    return href;
  }

  /** "https://www.Ejemplo.com/x" -> "ejemplo.com" ('' si no es http/https) */
  function hostDe(url) {
    try {
      const u = new URL(url);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      return u.hostname.toLowerCase().replace(/^www\./, '');
    } catch (e) { return ''; }
  }

  /** Dominio que el texto del enlace aparenta ('' si el texto no parece una dirección) */
  function hostDeTexto(texto) {
    const t = String(texto || '').trim().toLowerCase();
    if (!t || /\s/.test(t) || t.indexOf('@') !== -1) return '';
    if (!/^(https?:\/\/|www\.)/.test(t) && !/^([a-z0-9-]+\.)+[a-z]{2,}(\/\S*)?$/.test(t)) return '';
    return hostDe(/^https?:\/\//.test(t) ? t : 'https://' + t);
  }

  /** Datos del enlace si el evento cae sobre un enlace de un correo analizado en rojo; si no, null */
  function enlaceEnRojo(ev) {
    if (!extensionViva() || !(ev.target instanceof Element)) return null;
    const enlace = ev.target.closest('a[href]');
    if (!enlace) return null;
    const cuerpo = enlace.closest(SEL.cuerpo + '[data-spyfox-clave]');
    if (!cuerpo) return null;
    const entrada = cache.get(cuerpo.dataset.spyfoxClave);
    if (!entrada || resultadoDe(entrada).level !== 'rojo') return null;
    const destino = urlDestino(enlace.href);
    const host = hostDe(destino);
    if (!host) return null; // mailto:, tel:, etc.
    return { enlace: enlace, destino: destino, host: host };
  }

  function mostrarModalEnlace(datos) {
    cerrarSuperpuesto(false);
    cerrarModal(false);
    const enlace = datos.enlace;
    const texto = (enlace.innerText || enlace.textContent || '').trim();
    const aparente = hostDeTexto(texto) || org;

    const fondo = el('div', 'spyfox-modal-fondo');
    const dlg = el('div', 'spyfox-modal spyfox-rojo');
    dlg.setAttribute('role', 'alertdialog');
    dlg.setAttribute('aria-modal', 'true');
    dlg.setAttribute('aria-labelledby', 'spyfox-modal-titulo');
    dlg.setAttribute('aria-describedby', 'spyfox-modal-desc');
    dlg.tabIndex = -1;

    const cabecera = el('div', 'spyfox-cabecera spyfox-cabecera-modal');
    const insignia = el('span', 'spyfox-insignia');
    insignia.appendChild(icono('rojo'));
    insignia.appendChild(document.createTextNode('ENLACE PELIGROSO'));
    cabecera.appendChild(insignia);
    const titulo = el('div', 'spyfox-titulo', datos.host === aparente
      ? 'Este enlace está en un correo marcado como posible engaño'
      : 'Este enlace lleva a ' + datos.host + ', no a ' + aparente);
    titulo.id = 'spyfox-modal-titulo';
    titulo.setAttribute('role', 'heading');
    titulo.setAttribute('aria-level', '2');
    cabecera.appendChild(titulo);
    dlg.appendChild(cabecera);

    const explicacion = el('p', 'spyfox-modal-texto',
      'El correo fue marcado como posible engaño. Revisa a dónde irías realmente antes de continuar.');
    explicacion.id = 'spyfox-modal-desc';
    dlg.appendChild(explicacion);

    const comparar = el('dl', 'spyfox-comparar');
    comparar.appendChild(el('dt', '', 'Texto mostrado'));
    comparar.appendChild(el('dd', '', texto || '(sin texto)'));
    comparar.appendChild(el('dt', '', 'Destino real'));
    comparar.appendChild(el('dd', 'spyfox-destino', datos.destino));
    dlg.appendChild(comparar);

    const pie = el('div', 'spyfox-pie');
    const fila = el('div', 'spyfox-acciones');
    const volver = el('button', 'spyfox-boton spyfox-boton-reportar', 'Volver al correo');
    volver.type = 'button';
    volver.dataset.spyfoxAccion = 'volver';
    volver.addEventListener('click', function () { cerrarModal(true); });
    const seguir = el('button', 'spyfox-boton spyfox-boton-ocultar', 'Abrir de todos modos');
    seguir.type = 'button';
    seguir.dataset.spyfoxAccion = 'abrir';
    seguir.addEventListener('click', function () {
      cerrarModal(false);
      window.open(enlace.href, '_blank', 'noopener');
    });
    fila.appendChild(volver);
    fila.appendChild(seguir);
    pie.appendChild(fila);
    dlg.appendChild(pie);

    fondo.appendChild(dlg);
    document.body.appendChild(fondo);
    modal = { fondo: fondo, enlace: enlace, dlg: dlg };
    volver.focus({ preventScroll: true });
  }

  function cerrarModal(devolverFoco) {
    if (!modal) return;
    const m = modal;
    modal = null;
    m.fondo.remove();
    if (devolverFoco && m.enlace.isConnected) m.enlace.focus({ preventScroll: true });
  }

  // ----- Eventos globales (clic, teclado, navegación) -----

  function alHacerClic(ev) {
    if (modal) return;
    if (ev.type === 'click' || (ev.type === 'auxclick' && ev.button === 1)) {
      const datos = enlaceEnRojo(ev);
      if (datos) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        mostrarModalEnlace(datos);
        return;
      }
    }
    if (ev.type === 'click' && abierto && !abierto.nodo.contains(ev.target) && !abierto.chip.contains(ev.target)) {
      cerrarSuperpuesto(false);
    }
  }

  function alTeclar(ev) {
    if (ev.code === 'Escape') {
      if (modal) { ev.preventDefault(); ev.stopPropagation(); cerrarModal(true); }
      else if (abierto) { ev.stopPropagation(); cerrarSuperpuesto(true); }
      return;
    }
    if (ev.code === 'Tab' && modal) {
      const botones = Array.from(modal.dlg.querySelectorAll('button'));
      const primero = botones[0];
      const ultimo = botones[botones.length - 1];
      if (!modal.dlg.contains(document.activeElement)) { ev.preventDefault(); primero.focus(); }
      else if (ev.shiftKey && document.activeElement === primero) { ev.preventDefault(); ultimo.focus(); }
      else if (!ev.shiftKey && document.activeElement === ultimo) { ev.preventDefault(); primero.focus(); }
      return;
    }
    if ((ev.code === 'Enter' || ev.code === 'NumpadEnter') && !modal) {
      const datos = enlaceEnRojo(ev);
      if (datos) {
        ev.preventDefault();
        ev.stopPropagation();
        mostrarModalEnlace(datos);
      }
    }
  }

  /** Gmail cambió de vista: no dejamos superpuestos huérfanos */
  function alNavegar() {
    cerrarSuperpuesto(false);
    cerrarModal(false);
    programarEscaneo();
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
        // Ya lo habíamos visto pero cambió de nivel (al reportarlo o por la IA)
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
        ia: resultado.ia && resultado.ia.estado === 'listo' ? resultado.ia.veredicto : null,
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

  /** Clasifica el engaño (solo en este equipo, al reportar) según lo que pide el correo */
  function tipoDeEngano(datos) {
    const t = SpyFoxAnalyzer.normalizar(datos.asunto + ' ' + datos.cuerpo);
    if (/contrasena|clave|password|usuario y/.test(t)) return 'Robo de contraseñas';
    if (/beca|premio|sorteo|ganaste|ganador/.test(t)) return 'Beca o premio falso';
    if (/pago|pagar|pague|transferencia|deposit|matricula|valores/.test(t)) return 'Cobro falso';
    return 'Suplantación de autoridades';
  }

  /**
   * Guarda el reporte para el Panel institucional (panel.html, demo local).
   * NO guarda el asunto ni el cuerpo del correo: solo la ficha de la cuenta
   * reportada, la clasificación calculada aquí, el puntaje, las señales y los
   * sitios (solo el dominio) a los que llevan los enlaces. Nada sale del equipo.
   * `reportes` = miembros de la organización que reportaron (respuesta de la comunidad).
   */
  function guardarReportePanel(entrada, reportes) {
    const datos = entrada.datos;
    const resultado = resultadoDe(entrada);
    const ia = entrada.ia && entrada.ia.estado === 'listo' ? entrada.ia : null;
    const ahora = Date.now();
    const vistos = {};
    const enlaces = [];
    datos.enlaces.forEach(function (e) {
      try {
        const url = new URL(e.href);
        if (!/^https?:$/.test(url.protocol) || vistos[url.hostname] || enlaces.length >= 5) return;
        vistos[url.hostname] = true;
        enlaces.push({ destino: url.hostname });
      } catch (err) { /* no es una web */ }
    });

    const reporte = {
      id: 'v' + ahora.toString(36),
      clave: datos.clave,
      fecha: ahora,
      estado: 'nuevo',
      nombre: datos.nombre || datos.email,
      email: datos.email,
      suplanta: (ia && ia.suplanta_a) || '',
      tipo: tipoDeEngano(datos),
      riesgo: resultado.score,
      ia: ia ? { veredicto: ia.veredicto, confianza: ia.confianza } : null,
      reportes: Math.max(1, Math.floor(Number(reportes)) || 1),
      senales: resultado.reasons.filter(function (r) { return !r.ia; }).map(function (r) { return r.texto; }),
      enlaces: enlaces,
      historial: [{ fecha: ahora, texto: 'Reporte de la comunidad registrado desde SpyFox (botón "Reportar a la comunidad").' }]
    };

    return enFila(async function () {
      const r = await leer(CLAVES.panel);
      const lista = (r[CLAVES.panel] || []).filter(function (x) { return x.clave !== datos.clave; });
      lista.unshift(reporte);
      const cambios = {};
      cambios[CLAVES.panel] = lista.slice(0, MAX_PANEL);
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
    if (abierto && !abierto.chip.isConnected) cerrarSuperpuesto(false);
    try {
      document.querySelectorAll(SEL.cuerpo).forEach(procesarCuerpo);
    } catch (e) {
      console.debug('[SpyFox] No se pudo analizar esta vista:', e);
    }
    try {
      actualizarCuenta();
      marcarBandeja().catch(function (e) { console.debug('[SpyFox] Bandeja:', e); });
    } catch (e) {
      console.debug('[SpyFox] Comunidad:', e);
    }
  }

  function procesarCuerpo(cuerpo) {
    if (!cuerpo.isConnected || !cuerpo.parentNode) return;

    if (cuerpo.dataset.spyfox === 'hecho') {
      // Gmail pudo redibujar la cabecera y borrar nuestro chip: lo reponemos desde la caché
      const guardada = cache.get(cuerpo.dataset.spyfoxClave);
      if (guardada) {
        colocarChip(cuerpo, guardada);
        evaluarResumen(guardada);
      }
      return;
    }

    const datos = extraerDatos(cuerpo);
    if (!datos) return; // Gmail aún no termina de dibujar el correo

    // Si ya analizamos este mismo correo (p. ej. al volver atrás y abrirlo
    // de nuevo) reutilizamos el resultado y no lo contamos otra vez.
    let entrada = cache.get(datos.clave);
    if (entrada) {
      entrada.cacheado = true;
    } else {
      const inicio = performance.now();
      entrada = { datos: datos, reglas: analizar(datos, null), comunidad: null, ia: null };
      entrada.msReglas = performance.now() - inicio;
      cache.set(datos.clave, entrada);
      consultarComunidad(entrada);
      registrarEnHistorial(datos, resultadoDe(entrada));
    }
    // Cada vez que se abre el correo, la página "Proceso en vivo" lo muestra de nuevo
    entrada.abierto = Date.now();
    entrada.idProceso = datos.clave + ':' + entrada.abierto;

    cuerpo.dataset.spyfox = 'hecho';
    cuerpo.dataset.spyfoxClave = datos.clave;
    colocarChip(cuerpo, entrada);
    publicarProceso(entrada);

    // La IA revisa el correo automáticamente (si falló antes, lo reintenta)
    pedirIA(entrada);
    evaluarResumen(entrada);
  }

  /** Cuando cambia la lista de reportados (desde el popup), recalculamos los chips */
  function refrescarChips() {
    cache.forEach(function (entrada) {
      const antes = resultadoDe(entrada);
      entrada.reglas = analizar(entrada.datos, entrada.comunidad);
      const despues = resultadoDe(entrada);
      if (antes.score !== despues.score || antes.reportado !== despues.reportado) {
        entrada.aviso = undefined;
        redibujar(entrada);
        registrarEnHistorial(entrada.datos, despues);
      }
    });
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
    cerrarSuperpuesto(false);
    cerrarModal(false);
    window.removeEventListener('hashchange', alNavegar);
    document.removeEventListener('click', alHacerClic, true);
    document.removeEventListener('auxclick', alHacerClic, true);
    document.removeEventListener('keydown', alTeclar, true);
  }

  // ===== Inicio ============================================================

  async function iniciar() {
    // Avisa a la página "Proceso en vivo" que Gmail ya tiene esta versión cargada
    guardar({ spyfoxGmail: { conectado: Date.now() } });
    await cargarReportados();
    await cargarResumenVisto();

    // Avísanos si el popup quita o agrega un reportado
    try {
      chrome.storage.onChanged.addListener(function (cambios, area) {
        if (area !== 'local') return;
        if (cambios[CLAVES.resumenVisto]) {
          (cambios[CLAVES.resumenVisto].newValue || []).forEach(function (c) { resumenVisto.add(String(c)); });
        }
        if (!cambios[CLAVES.reportados]) return;
        reportados = (cambios[CLAVES.reportados].newValue || []).map(function (x) {
          return String(x.email).toLowerCase();
        });
        refrescarChips();
      });
    } catch (e) { /* extensión recargada: no pasa nada */ }

    // Observa todos los cambios del HTML de Gmail (abrir correo, volver, cambiar de carpeta)
    observador = new MutationObserver(programarEscaneo);
    observador.observe(document.body, { childList: true, subtree: true });

    // Gmail cambia la parte "#inbox/..." de la URL al navegar
    window.addEventListener('hashchange', alNavegar);

    // Aviso de enlaces (solo correos rojos), cierre con Esc y clic fuera: en fase de captura
    // para actuar antes que los controladores de Gmail
    document.addEventListener('click', alHacerClic, true);
    document.addEventListener('auxclick', alHacerClic, true);
    document.addEventListener('keydown', alTeclar, true);

    escanear();
  }

  if (document.body) iniciar();
  else document.addEventListener('DOMContentLoaded', iniciar, { once: true });
})();
