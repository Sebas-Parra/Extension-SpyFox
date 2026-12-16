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
 *   5. Insertamos el banner (consola de seguridad) encima del cuerpo.
 *   6. Automáticamente pedimos a la IA local (background.js) una segunda
 *      opinión; cuando responde, se suma al puntaje y el banner se actualiza.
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
    cuenta: 'spyfoxCuenta'            // { email, org } de la cuenta de Gmail abierta
  };
  const ORG_POR_DEFECTO = 'espe.edu.ec';
  const RECARGA_CONFIRMADOS_MS = 60000;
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
    refrescarBanners();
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
    redibujar(entrada);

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
        redibujar(entrada);
        if (entrada.ia.estado === 'listo') registrarEnHistorial(entrada.datos, resultadoDe(entrada));
      });
    } catch (e) {
      entrada.ia = { estado: 'error', error: 'La extensión se recargó. Recarga Gmail.' };
      redibujar(entrada);
    }
  }

  /** Vuelve a dibujar en pantalla los banners de un correo (si están visibles) */
  function redibujar(entrada, mensajeExtra) {
    document.querySelectorAll('.spyfox-banner[data-spyfox-clave="' +
        CSS.escape(entrada.datos.clave) + '"]').forEach(function (banner) {
      banner.replaceWith(crearBanner(entrada, mensajeExtra));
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

  /** Dibuja un icono decorativo: 'rojo' | 'amarillo' | 'verde' | 'x' | 'escudo' */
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
    } else { // escudo
      svg.appendChild(svgEl('path', { d: 'M12 2 4 5v6c0 5 3.4 9.3 8 11 4.6-1.7 8-6 8-11V5z', fill: 'currentColor' }));
      svg.appendChild(svgEl('path', { d: 'm8.5 12 2.5 2.5 4.5-5', fill: 'none', stroke: '#fff',
        'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }
    return svg;
  }

  const ETIQUETA_RIESGO = { rojo: 'RIESGO ALTO', amarillo: 'RIESGO MEDIO', verde: 'RIESGO BAJO' };

  /** Sección "Análisis de IA" dentro del banner */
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

  function crearBanner(entrada, mensajeExtra) {
    const datos = entrada.datos;
    const resultado = resultadoDe(entrada);
    const nivel = resultado.level;
    const banner = el('section', 'spyfox-banner spyfox-' + nivel);
    banner.setAttribute('role', nivel === 'verde' ? 'status' : 'alert');
    banner.setAttribute('aria-label', 'Análisis de SpyFox: ' + TITULOS[nivel]);
    banner.dataset.spyfoxClave = datos.clave;
    banner.dataset.spyfoxScore = String(resultado.score);

    // --- Franja azul marino: nivel (icono + texto), título y puntaje ---
    const cabecera = el('div', 'spyfox-cabecera');

    const insignia = el('span', 'spyfox-insignia');
    insignia.appendChild(icono(nivel));
    insignia.appendChild(document.createTextNode(ETIQUETA_RIESGO[nivel]));
    cabecera.appendChild(insignia);

    const textos = el('div', 'spyfox-cab-textos');
    const titulo = el('div', 'spyfox-titulo', TITULOS[nivel]);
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
    banner.appendChild(cabecera);

    // Medidor: el relleno mide lo mismo que el puntaje
    const medidor = el('div', 'spyfox-medidor');
    medidor.setAttribute('role', 'img');
    medidor.setAttribute('aria-label', 'Puntaje ' + resultado.score + ' de 100');
    const relleno = el('i');
    relleno.style.width = Math.max(0, Math.min(100, resultado.score)) + '%';
    medidor.appendChild(relleno);
    banner.appendChild(medidor);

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
    const pie = el('div', 'spyfox-pie');
    const acciones = el('div', 'spyfox-acciones');

    const botonReportar = el('button', 'spyfox-boton spyfox-boton-reportar',
      resultado.reportado ? 'Reportado a la comunidad' : 'Reportar a la comunidad');
    botonReportar.type = 'button';
    botonReportar.disabled = resultado.reportado;
    botonReportar.addEventListener('click', function () {
      botonReportar.disabled = true;
      reportarALaComunidad(entrada);
    });
    acciones.appendChild(botonReportar);

    const cerrar = el('button', 'spyfox-boton spyfox-boton-ocultar', 'Ocultar aviso');
    cerrar.type = 'button';
    cerrar.addEventListener('click', function () {
      const cuerpoCorreo = banner.nextElementSibling;
      if (cuerpoCorreo && cuerpoCorreo.dataset) cuerpoCorreo.dataset.spyfox = 'cerrado';
      banner.remove();
    });
    acciones.appendChild(cerrar);
    pie.appendChild(acciones);

    const aviso = el('p', 'spyfox-aviso', mensajeExtra ||
      (resultado.reportado ? 'Ya reportaste este remitente.' : 'Aún no has reportado este correo.'));
    aviso.setAttribute('role', 'status');
    pie.appendChild(aviso);

    pie.appendChild(el('p', 'spyfox-firma', 'SpyFox · el contenido no sale de este equipo'));
    cuerpo.appendChild(pie);
    banner.appendChild(cuerpo);

    return banner;
  }

  /** Recalcula las reglas de un correo (p. ej. tras reportarlo) y redibuja */
  function actualizarEntrada(entrada, mensajeExtra) {
    entrada.reglas = analizar(entrada.datos, entrada.comunidad);
    redibujar(entrada, mensajeExtra);
    registrarEnHistorial(entrada.datos, resultadoDe(entrada));
  }

  function insertarBanner(cuerpo, entrada) {
    const anterior = cuerpo.previousElementSibling;
    if (anterior && anterior.classList.contains('spyfox-banner')) anterior.remove();
    cuerpo.parentNode.insertBefore(crearBanner(entrada), cuerpo);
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
    try {
      actualizarCuenta();
      marcarBandeja().catch(function (e) { console.debug('[SpyFox] Bandeja:', e); });
    } catch (e) {
      console.debug('[SpyFox] Comunidad:', e);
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
      const guardada = cache.get(cuerpo.dataset.spyfoxClave);
      if (guardada) insertarBanner(cuerpo, guardada);
      return;
    }

    const datos = extraerDatos(cuerpo);
    if (!datos) return; // Gmail aún no termina de dibujar el correo

    // Si ya analizamos este mismo correo (p. ej. al volver atrás y abrirlo
    // de nuevo) reutilizamos el resultado y no lo contamos otra vez.
    let entrada = cache.get(datos.clave);
    if (!entrada) {
      entrada = { datos: datos, reglas: analizar(datos, null), comunidad: null, ia: null };
      cache.set(datos.clave, entrada);
      consultarComunidad(entrada);
      registrarEnHistorial(datos, resultadoDe(entrada));
    }

    cuerpo.dataset.spyfox = 'hecho';
    cuerpo.dataset.spyfoxClave = datos.clave;
    insertarBanner(cuerpo, entrada);

    // La IA revisa el correo automáticamente (si falló antes, lo reintenta)
    pedirIA(entrada);
  }

  /** Cuando cambia la lista de reportados (desde el popup), recalculamos los banners */
  function refrescarBanners() {
    cache.forEach(function (entrada) {
      const antes = resultadoDe(entrada);
      entrada.reglas = analizar(entrada.datos, entrada.comunidad);
      const despues = resultadoDe(entrada);
      if (antes.score !== despues.score || antes.reportado !== despues.reportado) {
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
    window.removeEventListener('hashchange', programarEscaneo);
  }

  // ===== Inicio ============================================================

  async function iniciar() {
    await cargarReportados();

    // Avísanos si el popup quita o agrega un reportado
    try {
      chrome.storage.onChanged.addListener(function (cambios, area) {
        if (area !== 'local') return;
        if (!cambios[CLAVES.reportados]) return;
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
