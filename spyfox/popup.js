/*
 * SpyFox · popup.js
 * ---------------------------------------------------------------
 * Ventana que aparece al hacer clic en el ícono de SpyFox.
 * Lee chrome.storage.local y muestra:
 *   - Contadores: analizados, sospechosos (amarillo + rojo) y reportados.
 *   - Los últimos 20 correos analizados.
 *   - La lista de remitentes reportados, con opción de quitarlos.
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
      info.appendChild(el('div', 'fecha', formatearFecha(h.fecha) + ' · riesgo ' + h.score + '/100'));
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
    const esHistorial = cual === 'historial';
    $('tab-historial').setAttribute('aria-selected', String(esHistorial));
    $('tab-reportados').setAttribute('aria-selected', String(!esHistorial));
    $('panel-historial').hidden = !esHistorial;
    $('panel-reportados').hidden = esHistorial;
  }
  $('tab-historial').addEventListener('click', function () { mostrarPestana('historial'); });
  $('tab-reportados').addEventListener('click', function () { mostrarPestana('reportados'); });

  // Si algo cambia mientras el popup está abierto, se actualiza solo
  chrome.storage.onChanged.addListener(function (cambios, area) {
    if (area === 'local') cargar();
  });

  cargar();
})();
