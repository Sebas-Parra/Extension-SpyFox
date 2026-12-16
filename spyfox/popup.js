/*
 * SpyFox · popup.js
 * ---------------------------------------------------------------
 * Ventana que aparece al hacer clic en el ícono de SpyFox.
 * Lee chrome.storage.local y muestra:
 *   - Contadores: analizados, sospechosos (amarillo + rojo) y reportados.
 *   - Los últimos 20 correos analizados.
 *   - La lista de remitentes reportados, con opción de quitarlos.
 *   - Los ajustes: correo de TICS para los reportes, y la IA local.
 * Se construye con textContent (nunca innerHTML) por seguridad.
 */
(function () {
  'use strict';

  const CLAVES = {
    historial: 'spyfoxHistorial',
    reportados: 'spyfoxReportados',
    contadores: 'spyfoxContadores',
    vistos: 'spyfoxVistos'
  };
  const NOMBRE_NIVEL = { verde: 'Confiable', amarillo: 'Revisar', rojo: 'Falso' };
  const CLAVE_IA = 'spyfoxIA';
  const CLAVE_TICS = 'spyfoxTics';
  const TICS_POR_DEFECTO = { activo: true, correo: '' };
  const IA_POR_DEFECTO = { activa: true, modelo: 'qwen2.5:3b' };
  const NOMBRE_IA = { seguro: 'IA: seguro', sospechoso: 'IA: sospechoso', phishing: 'IA: phishing' };

  const $ = function (id) { return document.getElementById(id); };

  function el(etiqueta, clase, texto) {
    const nodo = document.createElement(etiqueta);
    if (clase) nodo.className = clase;
    if (texto !== undefined) nodo.textContent = texto;
    return nodo;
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
      li.appendChild(el('span', 'nivel nivel-' + h.nivel, NOMBRE_NIVEL[h.nivel] || h.nivel));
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
    ['historial', 'reportados', 'ia'].forEach(function (nombre) {
      $('tab-' + nombre).setAttribute('aria-selected', String(nombre === cual));
      $('panel-' + nombre).hidden = nombre !== cual;
    });
    if (cual === 'ia') comprobarIA();
  }
  $('tab-historial').addEventListener('click', function () { mostrarPestana('historial'); });
  $('tab-reportados').addEventListener('click', function () { mostrarPestana('reportados'); });
  $('tab-ia').addEventListener('click', function () { mostrarPestana('ia'); });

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

  // ----- Reportes a TICS -----

  function leerAjustesTics(listo) {
    chrome.storage.local.get(CLAVE_TICS, function (r) {
      listo(Object.assign({}, TICS_POR_DEFECTO, r[CLAVE_TICS] || {}));
    });
  }

  function guardarAjustesTics(cambios, alTerminar) {
    leerAjustesTics(function (actuales) {
      const guardar = {};
      guardar[CLAVE_TICS] = Object.assign(actuales, cambios);
      chrome.storage.local.set(guardar, alTerminar);
    });
  }

  leerAjustesTics(function (ajustes) {
    $('tics-activo').checked = ajustes.activo;
    $('tics-correo').value = ajustes.correo;
  });
  // Páginas para la presentación, en una pestaña nueva
  $('btn-panel').addEventListener('click', function () {
    chrome.tabs.create({ url: chrome.runtime.getURL('panel.html') });
  });
  $('btn-proceso').addEventListener('click', function () {
    chrome.tabs.create({ url: chrome.runtime.getURL('proceso.html') });
  });

  $('tics-activo').addEventListener('change', function () {
    guardarAjustesTics({ activo: $('tics-activo').checked });
  });
  $('form-tics').addEventListener('submit', function (e) {
    e.preventDefault();
    const campo = $('tics-correo');
    const aviso = $('tics-aviso');
    const correo = campo.value.trim();
    if (correo && !campo.checkValidity()) {
      aviso.textContent = 'Esa dirección no parece válida.';
      return;
    }
    guardarAjustesTics({ correo: correo }, function () {
      aviso.textContent = correo ? 'Guardado. Los reportes irán a ' + correo + '.' : 'Dirección borrada.';
    });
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
    if (area === 'local' && !cambios[CLAVE_IA] && !cambios[CLAVE_TICS]) cargar();
  });

  cargar();
})();
