/**
 * SpyFox - proceso.js
 * -------------------
 * Muestra, paso a paso y de forma visual, cómo SpyFox analizó el último correo
 * abierto en Gmail. content.js publica los datos en chrome.storage
 * (clave spyfoxProceso) al abrir el correo y cada vez que la IA avanza.
 *
 * Los pasos de las reglas ocurren en milisegundos: aquí se muestran más lento
 * a propósito para que el público los siga. La IA se muestra en tiempo real.
 * Los textos largos quedan en el "title" (se ven al pasar el mouse).
 */
(function () {
  'use strict';

  const CLAVE = 'spyfoxProceso';
  const PUNTOS = window.SpyFoxAnalyzer.PUNTOS;
  const NS = 'http://www.w3.org/2000/svg';

  // ===== Iconos (SVG de línea, 24x24) ======================================
  // Cada icono es una lista de figuras: 'p:' = path, 'c:' = círculo, 'r:' = rectángulo
  const ICONOS = {
    mail: ['r:2,4,20,16,2', 'p:m22 7-10 6L2 7'],
    shield: ['p:M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z'],
    shieldCheck: ['p:M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z', 'p:m9 12 2 2 4-4'],
    gauge: ['p:M3.3 18a10 10 0 1 1 17.4 0', 'p:m12 14 4-5', 'c:12,14,1.5'],
    cpu: ['r:6,6,12,12,2', 'r:9.5,9.5,5,5,1', 'p:M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4'],
    semaforo: ['r:7,2,10,20,3', 'c:12,7,1.6', 'c:12,12,1.6', 'c:12,17,1.6'],
    user: ['c:12,8,4', 'p:M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1'],
    badge: ['r:3,5,18,14,2', 'c:9,12,2', 'p:M14 10h4M14 14h3'],
    copy: ['r:8,8,12,12,2', 'p:M4 16V6a2 2 0 0 1 2-2h10'],
    shuffle: ['p:M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5'],
    scissors: ['c:6,6,3', 'c:6,18,3', 'p:M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12'],
    clock: ['c:12,12,10', 'p:M12 6v6l4 2'],
    key: ['c:7.5,15.5,4.5', 'p:m10.7 12.3 9.8-9.8M17 5l3 3M14.5 7.5l2.5 2.5'],
    flag: ['p:M4 22V3M4 3h13l-2.5 4.5L17 12H4'],
    link: ['p:M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7', 'p:M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7'],
    text: ['p:M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'p:M14 2v6h6M8 13h8M8 17h5'],
    send: ['p:M22 2 11 13M22 2l-7 20-4-9-9-4z'],
    eye: ['p:M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7z', 'c:12,12,3'],
    checkCircle: ['c:12,12,10', 'p:m8 12 3 3 5-6'],
    plusCircle: ['c:12,12,10', 'p:M12 8v8M8 12h8'],
    check: ['p:M5 12.5 10 17 19 7'],
    alert: ['p:M12 3 2 21h20z', 'p:M12 10v4M12 17.5v.5'],
    arrow: ['p:M5 12h14M13 6l6 6-6 6'],
    lock: ['r:4,11,16,10,2', 'p:M8 11V7a4 4 0 0 1 8 0v4'],
    chevron: ['p:m9 6 6 6-6 6']
  };

  function icono(nombre) {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'ico');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    (ICONOS[nombre] || []).forEach(function (figura) {
      const tipo = figura.slice(0, 1);
      const datos = figura.slice(2);
      let nodo;
      if (tipo === 'p') {
        nodo = document.createElementNS(NS, 'path');
        nodo.setAttribute('d', datos);
      } else if (tipo === 'c') {
        const [cx, cy, r] = datos.split(',');
        nodo = document.createElementNS(NS, 'circle');
        nodo.setAttribute('cx', cx); nodo.setAttribute('cy', cy); nodo.setAttribute('r', r);
      } else {
        const [x, y, w, h, rx] = datos.split(',');
        nodo = document.createElementNS(NS, 'rect');
        nodo.setAttribute('x', x); nodo.setAttribute('y', y);
        nodo.setAttribute('width', w); nodo.setAttribute('height', h); nodo.setAttribute('rx', rx);
      }
      svg.appendChild(nodo);
    });
    return svg;
  }

  // ===== Textos ==============================================================

  // Las 8 reglas: nombre corto en la tarjeta; la pregunta completa al pasar el mouse
  const REGLAS = [
    { id: 'NOMBRE_ESPE', icono: 'badge', nombre: 'Nombre falso de tu organización', pregunta: '¿El nombre dice ser de tu organización, pero el correo no es de su dominio oficial?' },
    { id: 'DOMINIO_PARECIDO', icono: 'copy', nombre: 'Dominio imitado', pregunta: '¿El remitente o un enlace usan un dominio que imita al de tu organización?' },
    { id: 'ENLACE_ENGANOSO', icono: 'shuffle', nombre: 'Enlace engañoso', pregunta: '¿Algún enlace muestra una dirección y lleva a otra?' },
    { id: 'ACORTADOR_O_IP', icono: 'scissors', nombre: 'Enlace oculto', pregunta: '¿Hay enlaces acortados (bit.ly...) o con dirección numérica?' },
    { id: 'URGENCIA', icono: 'clock', nombre: 'Urgencia o amenaza', pregunta: '¿Te presiona con urgencia o amenazas?' },
    { id: 'DATOS_SENSIBLES', icono: 'key', nombre: 'Pide clave o dinero', pregunta: '¿Pide contraseña, dinero o datos personales?' },
    { id: 'REPORTADO', icono: 'flag', nombre: 'Ya reportado', pregunta: '¿Ya habías reportado a este remitente?' },
    { id: 'COMUNIDAD', ids: ['COMUNIDAD_CONFIRMADO', 'COMUNIDAD_PENDIENTE'], icono: 'flag', nombre: 'Reportado por la comunidad', pregunta: '¿Otros miembros de tu organización reportaron a este remitente?' }
  ];

  // Las 5 etapas del riel superior
  const ETAPAS = [
    { icono: 'mail', texto: 'Lee' },
    { icono: 'shield', texto: 'Señales' },
    { icono: 'gauge', texto: 'Riesgo' },
    { icono: 'cpu', texto: 'IA' },
    { icono: 'semaforo', texto: 'Decide' }
  ];

  // Los 7 pasos internos de la IA
  const PASOS_IA = [
    { icono: 'cpu', rotulo: 'Motor', titulo: 'Elige el motor de IA' },
    { icono: 'shieldCheck', rotulo: 'Verifica', titulo: 'Verifica datos antes de preguntar' },
    { icono: 'text', rotulo: 'Instruye', titulo: 'Le explica qué buscar' },
    { icono: 'send', rotulo: 'Envía', titulo: 'Envía el correo' },
    { icono: 'eye', rotulo: 'Lee', titulo: 'La IA lee el correo' },
    { icono: 'checkCircle', rotulo: 'Revisa', titulo: 'Revisa la respuesta' },
    { icono: 'plusCircle', rotulo: 'Puntúa', titulo: 'Convierte en puntos' }
  ];

  const TITULOS = { verde: 'Correo confiable', amarillo: 'Revisa con cuidado', rojo: 'Posible correo falso' };
  const COLOR = { verde: 'verde', amarillo: 'ambar', rojo: 'rojo' };
  const VEREDICTOS = { phishing: 'Phishing', sospechoso: 'Sospechoso', seguro: 'Seguro' };
  const COLOR_VEREDICTO = { phishing: 'rojo', sospechoso: 'ambar', seguro: 'verde' };

  const $ = function (id) { return document.getElementById(id); };

  let actual = null;        // último proceso recibido
  let corrida = 0;          // cada animación nueva cancela la anterior
  let llegoAlPasoIA = false;
  let reloj = null;         // cronómetro mientras la IA piensa
  let pasoIAElegido = null; // paso de la IA que el presentador tocó (null = el actual)

  // ===== Utilidades =========================================================

  /** Crea un elemento con atributos e hijos (texto o nodos), sin innerHTML */
  function el(etiqueta, atributos, hijos) {
    const nodo = document.createElement(etiqueta);
    Object.entries(atributos || {}).forEach(function ([clave, valor]) {
      if (valor == null) return;
      if (clave === 'texto') nodo.textContent = valor;
      else if (clave.startsWith('on')) nodo.addEventListener(clave.slice(2), valor);
      else nodo.setAttribute(clave, valor);
    });
    (hijos || []).forEach(function (h) { if (h != null && h !== false) nodo.append(h); });
    return nodo;
  }

  function chip(texto, clase, nombreIcono) {
    return el('span', { class: 'chip ' + clase }, [nombreIcono ? icono(nombreIcono) : null, texto]);
  }

  function svgEl(tipo, attrs) {
    const n = document.createElementNS(NS, tipo);
    Object.entries(attrs).forEach(function ([k, v]) { n.setAttribute(k, v); });
    return n;
  }

  function factor() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 0.2;
    return Number($('velocidad').value) || 1;
  }

  /** Espera (ajustada a la velocidad) y dice si la animación sigue vigente */
  function espera(ms, mia) {
    return new Promise(function (resolver) {
      setTimeout(function () { resolver(mia === corrida); }, ms * factor());
    });
  }

  function segundos(ms) {
    return (ms / 1000).toLocaleString('es', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' s';
  }

  /** Saca las palabras entre comillas de una explicación ("urgente", "24 horas"...) */
  function palabrasClave(texto) {
    const encontradas = [];
    const patron = /"([^"]{1,40})"/g;
    let m;
    while ((m = patron.exec(String(texto))) && encontradas.length < 3) encontradas.push(m[1]);
    return encontradas;
  }

  function iniciales(nombre, email) {
    const partes = (nombre || email || '?').replace(/[^\p{L}\s]/gu, ' ').trim().split(/\s+/);
    return ((partes[0] || '?')[0] + (partes[1] ? partes[1][0] : '')).toUpperCase();
  }

  function contenido(paso, nodos) {
    const caja = $('c-' + paso);
    caja.replaceChildren.apply(caja, nodos.filter(Boolean));
    caja.classList.remove('aparece');
    void caja.offsetWidth; // reinicia la animación de aparición
    caja.classList.add('aparece');
  }

  function marcar(paso, estado, texto) {
    const seccion = $('paso-' + paso);
    seccion.dataset.estado = estado;
    seccion.querySelector('.estado-paso').textContent = texto || '';
    // Riel superior
    const etapa = document.querySelector('.riel .etapa[data-paso="' + paso + '"]');
    if (etapa) etapa.dataset.estado = estado;
    const tramo = document.querySelector('.riel .tramo[data-paso="' + paso + '"]');
    if (tramo) tramo.dataset.estado = estado === 'listo' ? 'listo' : '';
  }

  function estadoGeneral(texto, clase) {
    const e = $('estado-general');
    e.textContent = texto;
    e.className = 'estado-general' + (clase ? ' ' + clase : '');
  }

  // ===== Riel superior =====================================================

  function crearRiel() {
    const riel = $('riel');
    const hijos = [];
    ETAPAS.forEach(function (etapa, i) {
      if (i > 0) hijos.push(el('span', { class: 'tramo', 'data-paso': String(i) }));
      hijos.push(el('div', { class: 'etapa', 'data-paso': String(i + 1), 'data-estado': 'espera' }, [
        el('span', { class: 'circulo' }, [icono(etapa.icono)]),
        el('span', { class: 'texto-etapa', texto: etapa.texto })
      ]));
    });
    riel.replaceChildren.apply(riel, hijos);
  }

  // ===== Paso 1: lo que ves frente a lo que es ==============================

  function pintarLectura(p) {
    const d = p.datos;
    const filas = d.enlaces.map(function (e) {
      const texto = (e.texto || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
      const mismo = texto.toLowerCase().includes(e.destino.toLowerCase());
      return el('div', { class: 'enlace-fila' }, [
        el('div', { class: 'pastilla', title: e.texto }, [icono('link'), el('span', { texto: texto || '(sin texto)' })]),
        el('span', { class: 'flecha' }, [icono('arrow')]),
        el('div', { class: 'pastilla ' + (mismo ? 'bien' : 'peligro'), title: e.destino }, [
          icono(mismo ? 'check' : 'alert'), el('span', { class: 'mono', texto: e.destino })
        ])
      ]);
    });

    contenido(1, [
      el('div', { class: 'remitente' }, [
        el('div', { class: 'avatar', texto: iniciales(d.nombre, d.email) }),
        el('div', {}, [
          el('div', { class: 'nombre', texto: d.nombre || '(sin nombre)' }),
          el('div', { class: 'real' }, [
            el('span', { class: 'mono', texto: d.email }),
            d.oficial ? chip('Dominio oficial', 'verde', 'check') : chip('No es de tu organización', 'rojo', 'alert')
          ])
        ])
      ]),
      el('div', { class: 'asunto', title: 'Asunto' }, [icono('mail'), el('span', { texto: d.asunto || '(sin asunto)' })]),
      filas.length ? el('div', { class: 'etiqueta-mini', texto: 'Enlaces' }) : null,
      filas.length ? el('div', { class: 'cabecera-enlaces' }, [el('span', { texto: 'Lo que dice' }), el('span'), el('span', { texto: 'A dónde lleva' })]) : null
    ].concat(filas, [
      el('div', { class: 'stats' }, [
        el('span', {}, [icono('text'), d.largo.toLocaleString('es') + ' caracteres']),
        el('span', {}, [icono('link'), d.totalEnlaces + (d.totalEnlaces === 1 ? ' enlace' : ' enlaces')])
      ])
    ]));
  }

  // ===== Paso 2: las 8 señales ==============================================

  async function animarReglas(p, mia) {
    const tarjetas = REGLAS.map(function (r) {
      return el('li', { class: 'senal', 'data-estado': 'pendiente', title: r.pregunta }, [
        el('span', { class: 'icono-senal' }, [icono(r.icono)]),
        el('span', { class: 'nombre-senal', texto: r.nombre }),
        el('span', { class: 'marca-senal' }),
        el('span', { class: 'palabras' })
      ]);
    });
    const total = el('span', { class: 'grande num', texto: '0' });
    contenido(2, [
      el('ul', { class: 'senales' }, tarjetas),
      el('div', { class: 'contador-reglas' }, [el('span', { texto: 'Puntos de las señales' }), total])
    ]);

    let suma = 0;
    for (let i = 0; i < REGLAS.length; i++) {
      const tarjeta = tarjetas[i];
      const marca = tarjeta.querySelector('.marca-senal');
      tarjeta.dataset.estado = 'revisando';
      marca.replaceChildren(el('span', { class: 'girando' }));
      if (!(await espera(420, mia))) return false;

      const encontradas = p.reglas.reasons.filter(function (x) { return (REGLAS[i].ids || [REGLAS[i].id]).includes(x.regla); });
      if (encontradas.length) {
        const puntos = encontradas.reduce(function (s, x) { return s + x.puntos; }, 0);
        suma += puntos;
        tarjeta.dataset.estado = 'si';
        marca.replaceChildren('+' + puntos);
        const explicacion = encontradas.map(function (x) { return x.texto; }).join(' ');
        tarjeta.title = REGLAS[i].pregunta + '\n\n' + explicacion;
        const palabras = tarjeta.querySelector('.palabras');
        palabrasClave(explicacion).forEach(function (w) { palabras.append(el('span', { texto: w })); });
      } else {
        tarjeta.dataset.estado = 'no';
        marca.replaceChildren(icono('check'));
      }
      total.textContent = String(suma);
    }
    return true;
  }

  // ===== Paso 3: velocímetro ================================================

  function puntoArco(t, r) {
    const angulo = Math.PI - t * Math.PI; // t=0 izquierda, t=1 derecha
    return [160 + r * Math.cos(angulo), 150 - r * Math.sin(angulo)];
  }

  function arco(desde, hasta, color) {
    const r = 120;
    const [x1, y1] = puntoArco(desde, r);
    const [x2, y2] = puntoArco(hasta, r);
    return svgEl('path', { d: 'M' + x1 + ' ' + y1 + ' A' + r + ' ' + r + ' 0 0 1 ' + x2 + ' ' + y2, stroke: color, 'stroke-width': 24, fill: 'none' });
  }

  function pintarRiesgo(p) {
    const r = p.reglas;
    const svg = svgEl('svg', { viewBox: '0 0 320 200', role: 'img', 'aria-label': 'Riesgo por señales: ' + r.score + ' de 100' });
    svg.append(arco(0, 0.3, '#8fd19e'), arco(0.3, 0.6, '#f2cf6b'), arco(0.6, 1, '#ec8b83'));
    [[0, '0'], [0.3, '30'], [0.6, '60'], [1, '100']].forEach(function ([t, texto]) {
      const [x, y] = puntoArco(t, 140);
      const etiqueta = svgEl('text', { x: x, y: y + (t === 0 || t === 1 ? 16 : 0), 'text-anchor': 'middle', class: 'marca-escala' });
      etiqueta.textContent = texto;
      svg.append(etiqueta);
    });
    const aguja = svgEl('g', { class: 'aguja', style: 'transform: rotate(-90deg)' });
    aguja.append(
      svgEl('path', { d: 'M155 150 L160 46 L165 150 Z', fill: '#1f2328' }),
      svgEl('circle', { cx: 160, cy: 150, r: 11, fill: '#1f2328' })
    );
    svg.append(aguja);
    const valor = svgEl('text', { x: 160, y: 196, 'text-anchor': 'middle', class: 'valor num' });
    valor.textContent = String(r.score);
    svg.append(valor);

    contenido(3, [
      el('div', { class: 'medidor' }, [svg]),
      el('div', { class: 'pie-medidor' }, [
        chip(TITULOS[r.level], COLOR[r.level]),
        el('span', { title: 'Tiempo que tardaron las reglas' }, [icono('clock'), ' ' + Math.max(1, Math.round(r.ms)) + ' ms']),
        r.scoreBruto > 100 ? el('span', { texto: '(sumaban ' + r.scoreBruto + ', máximo 100)' }) : null
      ])
    ]);
    // Giramos la aguja después de dibujarla para que se vea el recorrido
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        aguja.style.transform = 'rotate(' + (-90 + Math.min(r.score, 100) * 1.8) + 'deg)';
      });
    });
  }

  // ===== Paso 4: la IA =======================================================

  function detenerReloj() {
    clearInterval(reloj);
    reloj = null;
  }

  /** Estado de cada uno de los 7 pasos internos según lo que se sabe de la IA */
  function estadosIA(ia) {
    if (ia.estado === 'listo') return PASOS_IA.map(function () { return 'listo'; });
    if (ia.estado === 'error') return ['listo', 'listo', 'listo', 'listo', 'error', 'espera', 'espera'];
    return ['listo', 'listo', 'listo', 'listo', 'activo', 'espera', 'espera'];
  }

  /** Contenido de la tarjeta explicativa para el paso interno i */
  function explicacionIA(i, p) {
    const ia = p.ia;
    const d = p.datos;
    const listo = ia.estado === 'listo';
    switch (i) {
      case 0:
        return [el('p', { texto: 'IA integrada de Chrome o, si no hay, Ollama en esta computadora.' }),
          el('div', { class: 'chips' }, [
            listo ? chip(ia.motor, 'marca', 'cpu') : chip('localhost:11434', 'dato', 'cpu'),
            chip('Sin internet', 'verde', 'lock')
          ])];
      case 1:
        return [el('p', { texto: 'Le pasa hechos ya comprobados para que no se confunda:' }),
          el('div', { class: 'chips' }, [
            d.oficial ? chip(d.dominio + ': oficial', 'verde', 'check') : chip(d.dominio + ': no oficial', 'rojo', 'alert')
          ].concat(d.enlaces.slice(0, 3).map(function (e) { return chip('enlace → ' + e.destino, 'dato', 'link'); })))];
      case 2:
        return [el('p', { texto: 'Qué señales buscar. El correo va como dato: si trae órdenes, la IA las ignora.' }),
          el('div', { class: 'chips' }, REGLAS.slice(0, 6).map(function (r) { return chip(r.nombre, 'dato', r.icono); }))];
      case 3:
        return [el('p', { texto: 'Exige una respuesta con este formato fijo:' }),
          el('div', { class: 'chips' }, ['veredicto', 'confianza 0-100', 'a quién imita', '3 razones', 'recomendación']
            .map(function (t) { return chip(t, 'dato'); }))];
      case 4:
        if (ia.estado === 'error') return [el('div', { class: 'error' }, [icono('alert'), el('span', { texto: ia.error })])];
        if (listo) return [el('div', { class: 'cronometro' }, [icono('clock'), segundos(ia.ms || 0)])];
        return [el('div', { class: 'cronometro' }, [
          el('span', { class: 'num', id: 'cronometro-ia' }),
          el('span', { class: 'puntos-carga', 'aria-hidden': 'true' }, [el('i'), el('i'), el('i')])
        ])];
      case 5:
        return [el('p', { texto: 'Comprueba que la respuesta tenga el formato pedido.' }),
          el('div', { class: 'chips' }, [listo ? chip('Formato correcto', 'verde', 'check') : chip('Pendiente', 'gris')])];
      default: {
        const escala = [
          ['Phishing ≥60 %', PUNTOS.IA_PHISHING, 'rojo', ia.veredicto === 'phishing' && ia.confianza >= 60],
          ['Phishing <60 %', PUNTOS.IA_SOSPECHOSO, 'rojo', ia.veredicto === 'phishing' && ia.confianza < 60],
          ['Sospechoso ≥60 %', PUNTOS.IA_SOSPECHOSO, 'ambar', ia.veredicto === 'sospechoso' && ia.confianza >= 60],
          ['Sospechoso <60 %', PUNTOS.IA_DUDA, 'ambar', ia.veredicto === 'sospechoso' && ia.confianza < 60],
          ['Seguro', 0, 'verde', ia.veredicto === 'seguro']
        ];
        return [el('p', { texto: 'La IA solo puede sumar puntos, nunca restar.' }),
          el('div', { class: 'chips' }, escala.map(function ([texto, pts, color, aplica]) {
            return chip(texto + '  +' + pts, color + (listo ? (aplica ? ' aplicada' : ' apagada') : ''));
          }))];
      }
    }
  }

  function pintarIA(p) {
    const ia = p.ia;
    detenerReloj();

    if (ia.estado === 'desactivada') {
      marcar(4, 'listo', 'Desactivada');
      contenido(4, [el('div', { class: 'error' }, [icono('alert'), el('span', { texto: 'IA desactivada en Ajustes: decide solo con las señales.' })])]);
      return;
    }

    const estados = estadosIA(ia);
    let enCurso = estados.indexOf('activo');
    if (enCurso < 0) enCurso = estados.indexOf('error');
    if (enCurso < 0) enCurso = PASOS_IA.length - 1;
    const elegido = pasoIAElegido === null ? enCurso : pasoIAElegido;

    const flujo = el('ol', { class: 'flujo' }, PASOS_IA.map(function (paso, i) {
      return el('li', { 'data-estado': estados[i], class: i === elegido ? 'elegido' : null }, [
        el('button', {
          type: 'button', class: 'nodo', title: paso.titulo, 'aria-label': (i + 1) + '. ' + paso.titulo,
          onclick: function () { pasoIAElegido = i; pintarIA(actual); }
        }, [icono(paso.icono)]),
        el('span', { class: 'rotulo', texto: paso.rotulo })
      ]);
    }));

    const explicacion = el('div', { class: 'explicacion' + (estados[elegido] === 'activo' ? ' activo' : '') }, [
      el('span', { class: 'icono-grande' }, [icono(PASOS_IA[elegido].icono)]),
      el('div', {}, [el('h3', { texto: (elegido + 1) + '. ' + PASOS_IA[elegido].titulo })].concat(explicacionIA(elegido, p)))
    ]);

    const bloques = [flujo, explicacion];
    if (ia.estado === 'listo') {
      bloques.push(respuestaIA(ia));
      marcar(4, 'listo', 'Respondió en ' + segundos(ia.ms || 0));
    } else if (ia.estado === 'error') {
      marcar(4, 'listo', 'No disponible');
    } else {
      marcar(4, 'activo', 'Pensando…');
      estadoGeneral('La IA está revisando el correo', 'trabajando');
    }
    contenido(4, bloques);

    // Cronómetro en vivo mientras la IA piensa
    const crono = $('cronometro-ia');
    if (crono) {
      const actualizar = function () { crono.textContent = ia.inicio ? segundos(Date.now() - ia.inicio) : '…'; };
      actualizar();
      reloj = setInterval(actualizar, 100);
    }
  }

  /** Anillo de confianza + veredicto + razones */
  function respuestaIA(ia) {
    const radio = 44;
    const largo = 2 * Math.PI * radio;
    const color = { phishing: '#b3261e', sospechoso: '#c98a00', seguro: '#1e7e34' }[ia.veredicto] || '#1f2328';
    const arcoAnillo = svgEl('circle', { cx: 52, cy: 52, r: radio, fill: 'none', stroke: color, 'stroke-width': 10, 'stroke-linecap': 'round',
      'stroke-dasharray': largo, 'stroke-dashoffset': largo, class: 'arco' });
    const svg = svgEl('svg', { viewBox: '0 0 104 104', 'aria-hidden': 'true' });
    svg.append(svgEl('circle', { cx: 52, cy: 52, r: radio, fill: 'none', stroke: '#eceef1', 'stroke-width': 10 }), arcoAnillo);
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { arcoAnillo.setAttribute('stroke-dashoffset', largo * (1 - ia.confianza / 100)); });
    });

    return el('div', { class: 'respuesta-ia' }, [
      el('div', { class: 'anillo', title: 'Confianza de la IA en su veredicto' }, [
        svg, el('div', { class: 'centro' }, [el('strong', { class: 'num', texto: ia.confianza + '%' }), el('span', { texto: 'confianza' })])
      ]),
      el('div', {}, [
        el('div', { class: 'veredicto-ia' }, [
          chip(VEREDICTOS[ia.veredicto] || ia.veredicto, COLOR_VEREDICTO[ia.veredicto] || 'gris', ia.veredicto === 'seguro' ? 'check' : 'alert'),
          ia.suplanta_a ? chip('Imita a: ' + ia.suplanta_a, 'dato', 'user') : null
        ]),
        ia.razones.length ? el('ul', { class: 'razones' }, ia.razones.map(function (r) {
          return el('li', {}, [icono('chevron'), el('span', { texto: r })]);
        })) : null
      ])
    ]);
  }

  function iaTermino(p) {
    return ['listo', 'error', 'desactivada'].includes(p.ia.estado);
  }

  // ===== Paso 5: ecuación y semáforo ========================================

  function caja(valor, etiqueta, nombreIcono, clase) {
    return el('div', { class: 'caja' + (clase ? ' ' + clase : '') }, [
      el('strong', { class: 'num', texto: valor }),
      el('span', {}, [nombreIcono ? icono(nombreIcono) : null, etiqueta])
    ]);
  }

  function pintarFinal(p) {
    const puntosIA = p.final.reasons.filter(function (r) { return r.regla === 'IA'; })
      .reduce(function (s, r) { return s + r.puntos; }, 0);
    const conIA = p.ia.estado === 'listo';
    const nivel = p.final.level;

    marcar(5, 'listo', 'Chip mostrado en Gmail');
    estadoGeneral('Análisis terminado', 'listo');
    contenido(5, [
      el('div', { class: 'decision' }, [
        el('div', {}, [
          el('div', { class: 'ecuacion' }, [
            caja(String(p.reglas.score), 'señales', 'shield'),
            el('span', { class: 'operador', texto: '+' }),
            caja(conIA ? '+' + puntosIA : '—', conIA ? 'IA' : 'sin IA', 'cpu'),
            el('span', { class: 'operador', texto: '=' }),
            caja(String(p.final.score), p.reglas.score + puntosIA > 100 ? 'final (máx.)' : 'final', null, 'final ' + nivel)
          ]),
          el('div', { class: 'titulo-final ' + nivel, texto: TITULOS[nivel] }),
          el('p', { class: 'nota-final' }, [icono('lock'), 'La IA solo suma: un correo no puede engañarla para parecer seguro.'])
        ]),
        el('div', { class: 'semaforo', role: 'img', 'aria-label': 'Semáforo en ' + nivel }, ['rojo', 'amarillo', 'verde'].map(function (c) {
          return el('i', { class: c + (c === nivel ? ' on' : '') });
        }))
      ])
    ]);
  }

  // ===== Animación completa =================================================

  async function animar(p) {
    const mia = ++corrida;
    llegoAlPasoIA = false;
    pasoIAElegido = null;
    detenerReloj();
    $('vacio').hidden = true;
    $('riel').hidden = false;
    $('rejilla').hidden = false;
    $('btn-repetir').disabled = false;
    [1, 2, 3, 4, 5].forEach(function (n) { marcar(n, 'espera', ''); $('c-' + n).replaceChildren(); });
    estadoGeneral(p.cacheado ? 'Repitiendo un correo ya analizado' : 'Analizando un correo nuevo', 'trabajando');

    marcar(1, 'activo', 'Leyendo…');
    if (!(await espera(500, mia))) return;
    pintarLectura(p);
    marcar(1, 'listo', 'Listo');
    if (!(await espera(800, mia))) return;

    marcar(2, 'activo', 'Revisando…');
    if (!(await animarReglas(p, mia))) return;
    marcar(2, 'listo', p.reglas.reasons.length + ' de ' + REGLAS.length);
    if (!(await espera(500, mia))) return;

    marcar(3, 'activo', 'Calculando…');
    if (!(await espera(300, mia))) return;
    pintarRiesgo(p);
    marcar(3, 'listo', 'Listo');
    if (!(await espera(1200, mia))) return;

    llegoAlPasoIA = true;
    pintarIA(actual);
    if (iaTermino(actual)) {
      if (!(await espera(800, mia))) return;
      pintarFinal(actual);
    } else {
      marcar(5, 'espera', 'Esperando a la IA');
    }
  }

  /** Llega un cambio desde content.js */
  function recibir(p) {
    if (!p) return;
    const esNuevo = !actual || actual.id !== p.id;
    actual = p;
    if (esNuevo) {
      animar(p);
      return;
    }
    // Mismo correo: solo avanzó la IA
    if (llegoAlPasoIA) {
      pasoIAElegido = null;
      pintarIA(p);
      if (iaTermino(p)) {
        const mia = corrida;
        espera(600, mia).then(function (sigue) { if (sigue) pintarFinal(actual); });
      }
    }
  }

  // ===== Conexión con Gmail ================================================

  // ¿Gmail ya tiene cargada la versión actual de SpyFox?
  function revisarConexion() {
    chrome.storage.local.get(['spyfoxGmail', 'spyfoxInstalado'], function (d) {
      const aviso = $('conexion');
      if (!aviso) return;
      const gmail = d.spyfoxGmail && d.spyfoxGmail.conectado;
      const bien = gmail && gmail >= (d.spyfoxInstalado || 0);
      aviso.hidden = false;
      aviso.className = 'conexion ' + (bien ? 'bien' : 'mal');
      aviso.replaceChildren(icono(bien ? 'check' : 'alert'),
        bien ? 'Gmail conectado. Abre un correo.' : 'Recarga Gmail (F5) para conectarlo.');
    });
  }

  // ===== Inicio =============================================================

  document.querySelectorAll('[data-icono]').forEach(function (n) { n.replaceChildren(icono(n.dataset.icono)); });
  crearRiel();
  $('btn-repetir').addEventListener('click', function () { if (actual) animar(actual); });

  chrome.storage.local.get(CLAVE, function (datos) { recibir(datos[CLAVE]); });
  chrome.storage.onChanged.addListener(function (cambios, area) {
    if (area !== 'local') return;
    if (cambios[CLAVE]) recibir(cambios[CLAVE].newValue);
    if (cambios.spyfoxGmail || cambios.spyfoxInstalado) revisarConexion();
  });
  revisarConexion();
})();
