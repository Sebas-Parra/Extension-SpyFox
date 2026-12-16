/*
 * SpyFox · popup.js
 * ---------------------------------------------------------------
 * Ventana que aparece al hacer clic en el ícono de SpyFox.
 * Lee chrome.storage.local y muestra:
 *   - Contadores: analizados, sospechosos (amarillo + rojo) y reportados.
 *   - Los últimos 20 correos analizados.
 *   - La lista de remitentes reportados, con opción de quitarlos.
 *   - Comunidad: KPIs individuales y de la organización (desde background.js).
 *   - Los ajustes de la IA local.
 * Se construye con textContent (nunca innerHTML) por seguridad.
 */
(function () {
  'use strict';

  const CLAVES = {
    historial: 'spyfoxHistorial',
    reportados: 'spyfoxReportados',
    contadores: 'spyfoxContadores',
    vistos: 'spyfoxVistos',
    cuenta: 'spyfoxCuenta'
  };
  const NOMBRE_NIVEL = { verde: 'Confiable', amarillo: 'Revisar', rojo: 'Falso' };
  const CLAVE_IA = 'spyfoxIA';
  const IA_POR_DEFECTO = { activa: true, modelo: 'qwen2.5:3b' };
  const NOMBRE_IA = { seguro: 'IA: seguro', sospechoso: 'IA: sospechoso', phishing: 'IA: phishing' };

  const $ = function (id) { return document.getElementById(id); };

  function el(etiqueta, clase, texto) {
    const nodo = document.createElement(etiqueta);
    if (clase) nodo.className = clase;
    if (texto !== undefined) nodo.textContent = texto;
    return nodo;
  }

  /** Icono SVG decorativo del nivel (la píldora también lleva texto) */
  function iconoNivel(nivel) {
    const NS = 'http://www.w3.org/2000/svg';
    const nodo = function (etiqueta, atributos) {
      const n = document.createElementNS(NS, etiqueta);
      Object.keys(atributos).forEach(function (k) { n.setAttribute(k, atributos[k]); });
      return n;
    };
    const svg = nodo('svg', { viewBox: '0 0 24 24', class: 'ic', 'aria-hidden': 'true', focusable: 'false' });
    const marca = { stroke: '#fff', 'stroke-width': '2.4', 'stroke-linecap': 'round', fill: 'none' };
    if (nivel === 'rojo') {
      svg.appendChild(nodo('path', { d: 'M8 2h8l6 6v8l-6 6H8l-6-6V8z', fill: 'currentColor' }));
      svg.appendChild(nodo('path', Object.assign({ d: 'M12 7v6M12 16v2' }, marca)));
    } else if (nivel === 'amarillo') {
      svg.appendChild(nodo('path', { d: 'M12 2.5 22.5 21h-21z', fill: 'currentColor' }));
      svg.appendChild(nodo('path', Object.assign({ d: 'M12 9v6M12 17.5v1.5' }, marca)));
    } else {
      svg.appendChild(nodo('circle', { cx: '12', cy: '12', r: '10', fill: 'currentColor' }));
      svg.appendChild(nodo('path', Object.assign({ d: 'm7.5 12.5 3 3 6-7', 'stroke-linejoin': 'round' }, marca)));
    }
    return svg;
  }

  function formatearFecha(ms) {
    try {
      return new Date(ms).toLocaleString('es-EC', { dateStyle: 'short', timeStyle: 'short' });
    } catch (e) {
      return new Date(ms).toLocaleString();
    }
  }

  // ----- Pintar la información -----

  function pintar(datos) {
    const historial = datos[CLAVES.historial] || [];
    const reportados = datos[CLAVES.reportados] || [];
    const contadores = datos[CLAVES.contadores] || { analizados: 0, sospechosos: 0 };

    $('cnt-analizados').textContent = contadores.analizados;
    $('cnt-sospechosos').textContent = Math.max(0, contadores.sospechosos);
    $('cnt-reportados').textContent = reportados.length;

    // Historial
    const lista = $('lista-historial');
    lista.replaceChildren();
    historial.forEach(function (h) {
      const li = el('li', 'item');
      const pastilla = el('span', 'nivel nivel-' + h.nivel);
      pastilla.appendChild(iconoNivel(h.nivel));
      pastilla.appendChild(document.createTextNode(NOMBRE_NIVEL[h.nivel] || h.nivel));
      li.appendChild(pastilla);
      const info = el('div', 'info');
      info.appendChild(el('div', 'asunto', h.asunto || '(sin asunto)'));
      info.appendChild(el('div', 'remitente', h.email));
      info.appendChild(el('div', 'fecha', formatearFecha(h.fecha) + ' · riesgo ' + h.score + '/100' +
        (h.ia ? ' · ' + NOMBRE_IA[h.ia] : '')));
      li.appendChild(info);
      lista.appendChild(li);
    });
    $('vacio-historial').hidden = historial.length > 0;
    $('btn-limpiar').hidden = historial.length === 0;

    // Reportados
    const listaR = $('lista-reportados');
    listaR.replaceChildren();
    reportados.forEach(function (r) {
      const li = el('li', 'item');
      const info = el('div', 'info');
      info.appendChild(el('div', 'asunto', r.email));
      if (r.nombre) info.appendChild(el('div', 'remitente', 'Se presentaba como: ' + r.nombre));
      info.appendChild(el('div', 'fecha', 'Reportado el ' + formatearFecha(r.fecha)));
      li.appendChild(info);
      const quitar = el('button', 'quitar', 'Quitar');
      quitar.type = 'button';
      quitar.title = 'Quitar de la lista de reportados';
      quitar.addEventListener('click', function () { quitarReportado(r.email); });
      li.appendChild(quitar);
      listaR.appendChild(li);
    });
    $('vacio-reportados').hidden = reportados.length > 0;
  }

  function cargar() {
    chrome.storage.local.get(Object.values(CLAVES), pintar);
  }

  // ----- Acciones -----

  function quitarReportado(email) {
    chrome.storage.local.get(CLAVES.reportados, function (r) {
      const lista = (r[CLAVES.reportados] || []).filter(function (x) { return x.email !== email; });
      const cambios = {};
      cambios[CLAVES.reportados] = lista;
      chrome.storage.local.set(cambios); // Gmail se entera por storage.onChanged
    });
  }

  $('btn-limpiar').addEventListener('click', function () {
    if (!confirm('¿Borrar el historial y los contadores? La lista de reportados se mantiene.')) return;
    chrome.storage.local.remove([CLAVES.historial, CLAVES.contadores, CLAVES.vistos]);
  });

  // ----- Pestañas -----

  function mostrarPestana(cual) {
    ['historial', 'reportados', 'comunidad', 'ia'].forEach(function (nombre) {
      $('tab-' + nombre).setAttribute('aria-selected', String(nombre === cual));
      $('panel-' + nombre).hidden = nombre !== cual;
    });
    if (cual === 'ia') comprobarIA();
    if (cual === 'comunidad') cargarComunidad();
  }
  $('tab-historial').addEventListener('click', function () { mostrarPestana('historial'); });
  $('tab-reportados').addEventListener('click', function () { mostrarPestana('reportados'); });
  $('tab-comunidad').addEventListener('click', function () { mostrarPestana('comunidad'); });
  $('tab-ia').addEventListener('click', function () { mostrarPestana('ia'); });

  // ----- Comunidad -----

  function kpi(numero, etiqueta) {
    const caja = el('div', 'kpi');
    caja.appendChild(el('span', 'etq', etiqueta));
    caja.appendChild(el('span', 'num', String(numero)));
    return caja;
  }

  function comunidadNoDisponible(texto) {
    $('com-datos').hidden = true;
    $('com-estado').hidden = false;
    $('com-estado').textContent = texto;
  }

  function pintarComunidad(org, r) {
    const minimo = (typeof SPYFOX_CONFIG !== 'undefined' && SPYFOX_CONFIG.minMiembrosKpis) || 2;
    $('com-estado').hidden = true;
    $('com-datos').hidden = false;
    $('com-org').textContent = org;
    $('sub-org').textContent = org;

    const individual = $('com-individual');
    individual.replaceChildren(kpi(r.misReportes, 'Mis reportes'), kpi(r.misConfirmados, 'Confirmados'));
    const protegidos = $('com-protegidos');
    protegidos.replaceChildren(
      document.createTextNode('Tus reportes protegieron a '),
      el('strong', '', r.protegidos + ' compañeros'));

    const kpisOrg = $('com-org-kpis');
    const aviso = $('com-org-aviso');
    if (r.miembros < minimo) {
      kpisOrg.hidden = true;
      aviso.hidden = false;
      aviso.textContent = 'Se mostrarán cuando tu organización tenga al menos ' + minimo + ' miembros';
    } else {
      kpisOrg.hidden = false;
      aviso.hidden = true;
      kpisOrg.replaceChildren(
        kpi(r.ataquesFrenados, 'Ataques frenados'),
        kpi(r.cuentasEtiquetadas, 'Cuentas etiquetadas como Engaño'),
        kpi(r.miembros, 'Miembros con SpyFox'));
    }
  }

  function cargarComunidad() {
    chrome.storage.local.get(CLAVES.cuenta, function (r) {
      const cuenta = r[CLAVES.cuenta];
      if (!cuenta || !cuenta.email || !cuenta.org) {
        comunidadNoDisponible('Abre Gmail con tu correo institucional para unirte a tu organización.');
        return;
      }
      $('sub-org').textContent = cuenta.org;
      comunidadNoDisponible('Cargando…');
      chrome.runtime.sendMessage({ tipo: 'comunidad-kpis', org: cuenta.org, usuario: cuenta.email }, function (resp) {
        if (chrome.runtime.lastError || !resp || !resp.ok) {
          comunidadNoDisponible('Comunidad no disponible');
          return;
        }
        pintarComunidad(cuenta.org, resp);
      });
    });
  }

  // El subtítulo muestra la organización detectada (si la hay)
  chrome.storage.local.get(CLAVES.cuenta, function (r) {
    const cuenta = r[CLAVES.cuenta];
    if (cuenta && cuenta.org) $('sub-org').textContent = cuenta.org;
  });

  // ----- IA local -----

  function leerAjustesIA(listo) {
    chrome.storage.local.get(CLAVE_IA, function (r) {
      listo(Object.assign({}, IA_POR_DEFECTO, r[CLAVE_IA] || {}));
    });
  }

  function guardarAjustesIA(cambios) {
    leerAjustesIA(function (actuales) {
      const guardar = {};
      guardar[CLAVE_IA] = Object.assign(actuales, cambios);
      chrome.storage.local.set(guardar, comprobarIA);
    });
  }

  /** Pregunta a background.js si la IA local está lista */
  function comprobarIA() {
    const estado = $('estado-ia');
    estado.className = 'estado-ia';
    estado.textContent = 'Comprobando…';
    chrome.runtime.sendMessage({ tipo: 'estado-ia' }, function (r) {
      if (chrome.runtime.lastError || !r) {
        estado.textContent = 'No se pudo consultar el módulo de IA.';
        estado.classList.add('mal');
        return;
      }
      estado.textContent = r.texto;
      estado.classList.add(r.ok ? 'bien' : 'mal');
    });
  }

  // ----- Páginas para la presentación (pestaña nueva) -----

  $('btn-panel').addEventListener('click', function () {
    chrome.tabs.create({ url: chrome.runtime.getURL('panel.html') });
  });
  $('btn-proceso').addEventListener('click', function () {
    chrome.tabs.create({ url: chrome.runtime.getURL('proceso.html') });
  });

  // ----- Ajustes de IA -----

  leerAjustesIA(function (ajustes) {
    $('ia-activa').checked = ajustes.activa;
    $('ia-modelo').value = ajustes.modelo;
  });
  $('ia-activa').addEventListener('change', function () {
    guardarAjustesIA({ activa: $('ia-activa').checked });
  });
  $('form-modelo').addEventListener('submit', function (e) {
    e.preventDefault();
    const modelo = $('ia-modelo').value.trim();
    if (modelo) guardarAjustesIA({ modelo: modelo });
  });

  // Si algo cambia mientras el popup está abierto, se actualiza solo
  chrome.storage.onChanged.addListener(function (cambios, area) {
    if (area === 'local' && !cambios[CLAVE_IA]) cargar();
  });

  cargar();
})();
