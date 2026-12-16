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
 *   5. Insertamos el banner del semáforo encima del cuerpo.
 *   6. Automáticamente pedimos a la IA local (background.js) una segunda
 *      opinión; cuando responde, se suma al puntaje y el banner se actualiza.
 *   7. Guardamos el resultado en el historial (chrome.storage.local).
 *   8. Si la persona pulsa "Reportar como falso", se guarda el remitente y se
 *      abre un correo ya escrito para TICS, que ella revisa y envía.
 *
 * Nada sale del equipo: la IA corre en Chrome o en Ollama (localhost).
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
    tics: 'spyfoxTics',               // { activo, correo } para enviar reportes a TICS
    panel: 'spyfoxPanelTics',         // reportes completos que ve el panel de TICS (panel.html)
    proceso: 'spyfoxProceso'          // paso a paso del último análisis (proceso.html)
  };
  const MAX_PANEL = 50;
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
  let ajustesTics = { activo: true, correo: '' }; // se cambian desde el popup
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

  /** Analiza con las reglas locales (instantáneo) */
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

  /** Vuelve a dibujar en pantalla los banners de un correo (si están visibles) */
  function redibujar(entrada, mensajeExtra) {
    document.querySelectorAll('.spyfox-banner[data-spyfox-clave="' +
        CSS.escape(entrada.datos.clave) + '"]').forEach(function (banner) {
      banner.replaceWith(crearBanner(entrada, mensajeExtra));
    });
  }

  // ===== Reporte a TICS ====================================================

  const MAX_CONTENIDO = 1500; // caracteres del mensaje que se copian en el reporte

  /** Recorta un texto largo al final de una oración, para no cortar palabras a la mitad */
  function recortarEnOracion(texto, maximo) {
    if (texto.length <= maximo) return texto;
    const corte = texto.slice(0, maximo);
    const fin = Math.max(corte.lastIndexOf('. '), corte.lastIndexOf('.\n'), corte.lastIndexOf('! '), corte.lastIndexOf('? '));
    return (fin > maximo * 0.5 ? corte.slice(0, fin + 1) : corte.slice(0, corte.lastIndexOf(' '))) + ' […]';
  }

  /** Arma el texto del correo para TICS, redactado como lo escribiría un estudiante */
  function textoReporteTics(entrada) {
    const datos = entrada.datos;
    const resultado = resultadoDe(entrada);
    const remitente = datos.nombre && datos.nombre.toLowerCase() !== datos.email
      ? datos.nombre + ' <' + datos.email + '>'
      : datos.email;

    const lineas = [
      'Estimado equipo de TICS:',
      '',
      resultado.level === 'rojo'
        ? 'Les escribo para reportar un correo que recibí y que parece ser un intento de suplantación (phishing).'
        : 'Les escribo para reportar un correo que recibí y que me parece sospechoso.',
      '',
      'Datos del correo:',
      '- Remitente: ' + remitente,
      '- Asunto: ' + (datos.asunto || '(sin asunto)'),
      '- Riesgo estimado por SpyFox: ' + resultado.score + ' de 100',
      ''
    ];

    // Señales de las reglas, redactadas para TICS (las de la IA van aparte)
    const senales = resultado.reasons.filter(function (r) { return !r.ia; });
    if (senales.length) {
      lineas.push('Por qué lo considero sospechoso:');
      senales.forEach(function (r) { lineas.push('- ' + r.informe); });
    }
    // De la IA solo enviamos el veredicto: un modelo pequeño a veces se equivoca en los detalles
    const ia = entrada.ia;
    if (ia && ia.estado === 'listo' && ia.veredicto !== 'seguro') {
      lineas.push('- Una revisión automática con inteligencia artificial también lo clasificó como ' +
        (ia.veredicto === 'phishing' ? 'phishing.' : 'sospechoso.'));
    }
    lineas.push('');

    if (resultado.oficial) {
      lineas.push('El correo llegó desde una dirección institucional (@espe.edu.ec), así que es posible que esa cuenta haya sido comprometida.', '');
    }

    const contenido = recortarEnOracion(datos.cuerpo.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim(), MAX_CONTENIDO);
    if (contenido) {
      lineas.push('Copio a continuación el contenido del mensaje:', '', '---------- Mensaje recibido ----------', contenido,
        '--------------------------------------', '');
    }

    lineas.push(
      'Si lo necesitan, puedo reenviarles el mensaje original con sus cabeceras.',
      '',
      'Quedo pendiente de cualquier indicación.',
      '',
      'Saludos cordiales,'
    );
    return lineas.join('\n');
  }

  /**
   * Abre en una pestaña nueva un correo de Gmail ya escrito para TICS.
   * Se envía desde la misma cuenta que está abierta (/mail/u/0/, /mail/u/1/...).
   * La persona lo revisa y pulsa "Enviar": la extensión nunca envía correos sola.
   */
  function abrirReporteTics(entrada) {
    const cuenta = location.pathname.match(/^\/mail\/u\/\d+\//);
    const parametros = new URLSearchParams({
      view: 'cm',
      fs: '1',
      to: ajustesTics.correo || '',
      su: 'Reporte de posible correo falso: ' + (entrada.datos.asunto || entrada.datos.email),
      body: textoReporteTics(entrada)
    });
    window.open('https://mail.google.com' + (cuenta ? cuenta[0] : '/mail/') + '?' + parametros.toString(),
      '_blank', 'noopener');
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
    cabecera.appendChild(el('span', 'spyfox-subtitulo', 'Análisis de IA'));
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

  function crearBanner(entrada, mensajeExtra) {
    const datos = entrada.datos;
    const resultado = resultadoDe(entrada);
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

    // --- Razones (reglas + puntos de la IA) ---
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

    // --- Análisis de IA ---
    const seccionIA = crearSeccionIA(entrada.ia);
    if (seccionIA) banner.appendChild(seccionIA);

    // --- Pie: acciones y firma ---
    const pie = el('div', 'spyfox-pie');

    const botonReportar = el('button', 'spyfox-boton spyfox-boton-reportar',
      resultado.reportado ? 'Remitente reportado' : 'Reportar como falso');
    botonReportar.type = 'button';
    botonReportar.disabled = resultado.reportado;
    botonReportar.addEventListener('click', function () {
      botonReportar.disabled = true;
      // Primero abrimos el correo para TICS (debe ser justo al hacer clic,
      // si no Chrome bloquea la pestaña nueva como ventana emergente)
      let mensaje = 'Reportado. Los próximos correos de esta dirección se marcarán como sospechosos.';
      if (ajustesTics.activo) {
        abrirReporteTics(entrada);
        mensaje = ajustesTics.correo
          ? 'Reportado. Se abrió un correo para TICS en otra pestaña: revísalo y pulsa Enviar. Si puedes, adjunta el mensaje original (menú de tres puntos > Descargar mensaje).'
          : 'Reportado. Se abrió un correo para TICS: escribe su dirección y pulsa Enviar (puedes guardarla en el popup, pestaña Ajustes).';
      }
      guardarReportePanel(entrada);
      reportarRemitente(datos).then(function () {
        // Volvemos a aplicar las reglas ya con el remitente en la lista (+50 puntos)
        actualizarEntrada(entrada, mensaje);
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

    pie.appendChild(el('span', 'spyfox-firma', 'SpyFox · analizado en este equipo'));
    banner.appendChild(pie);

    return banner;
  }

  /** Recalcula las reglas de un correo (p. ej. tras reportarlo) y redibuja */
  function actualizarEntrada(entrada, mensajeExtra) {
    entrada.reglas = analizar(entrada.datos);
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

  /** Clasifica el engaño para el panel de TICS según lo que pide el correo */
  function tipoDeEngano(datos) {
    const t = SpyFoxAnalyzer.normalizar(datos.asunto + ' ' + datos.cuerpo);
    if (/contrasena|clave|password|usuario y/.test(t)) return 'Robo de contraseñas';
    if (/beca|premio|sorteo|ganaste|ganador/.test(t)) return 'Beca o premio falso';
    if (/pago|pagar|pague|transferencia|deposit|matricula|valores/.test(t)) return 'Cobro falso';
    return 'Suplantación de autoridades';
  }

  /**
   * Guarda el reporte completo para el panel de TICS (panel.html).
   * El panel escucha chrome.storage y lo muestra apenas se guarda.
   */
  function guardarReportePanel(entrada) {
    const datos = entrada.datos;
    const resultado = resultadoDe(entrada);
    const ia = entrada.ia && entrada.ia.estado === 'listo' ? entrada.ia : null;
    const ahora = Date.now();
    const enlaces = datos.enlaces.map(function (e) {
      try {
        const url = new URL(e.href);
        if (!/^https?:$/.test(url.protocol)) return null;
        return { texto: e.texto || url.hostname, destino: (url.hostname + url.pathname).replace(/\/$/, '') };
      } catch (err) { return null; }
    }).filter(Boolean).slice(0, 5);

    const reporte = {
      id: 'v' + ahora.toString(36),
      clave: datos.clave,
      fecha: ahora,
      estado: 'nuevo',
      nombre: datos.nombre || datos.email,
      email: datos.email,
      suplanta: (ia && ia.suplanta_a) || '',
      asunto: datos.asunto || '(sin asunto)',
      tipo: tipoDeEngano(datos),
      riesgo: resultado.score,
      ia: ia ? { veredicto: ia.veredicto, confianza: ia.confianza } : null,
      reportes: 1,
      senales: resultado.reasons.filter(function (r) { return !r.ia; }).map(function (r) { return r.informe; }),
      enlaces: enlaces,
      extracto: datos.cuerpo.slice(0, 1500),
      historial: [{ fecha: ahora, texto: 'Reporte recibido desde SpyFox (botón "Reportar como falso").' }]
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
      const guardada = cache.get(cuerpo.dataset.spyfoxClave);
      if (guardada) insertarBanner(cuerpo, guardada);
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
      entrada = { datos: datos, reglas: analizar(datos), ia: null };
      entrada.msReglas = performance.now() - inicio;
      cache.set(datos.clave, entrada);
      registrarEnHistorial(datos, resultadoDe(entrada));
    }
    // Cada vez que se abre el correo, la página "Proceso en vivo" lo muestra de nuevo
    entrada.abierto = Date.now();
    entrada.idProceso = datos.clave + ':' + entrada.abierto;

    cuerpo.dataset.spyfox = 'hecho';
    cuerpo.dataset.spyfoxClave = datos.clave;
    insertarBanner(cuerpo, entrada);
    publicarProceso(entrada);

    // La IA revisa el correo automáticamente (si falló antes, lo reintenta)
    pedirIA(entrada);
  }

  /** Cuando cambia la lista de reportados (desde el popup), recalculamos los banners */
  function refrescarBanners() {
    cache.forEach(function (entrada) {
      const antes = resultadoDe(entrada);
      entrada.reglas = analizar(entrada.datos);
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
    // Avisa a la página "Proceso en vivo" que Gmail ya tiene esta versión cargada
    guardar({ spyfoxGmail: { conectado: Date.now() } });
    await cargarReportados();
    const guardadoTics = await leer(CLAVES.tics);
    ajustesTics = Object.assign(ajustesTics, guardadoTics[CLAVES.tics] || {});

    // Avísanos si el popup quita o agrega un reportado
    try {
      chrome.storage.onChanged.addListener(function (cambios, area) {
        if (area !== 'local') return;
        if (cambios[CLAVES.tics]) {
          ajustesTics = Object.assign({ activo: true, correo: '' }, cambios[CLAVES.tics].newValue || {});
        }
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
