'use strict';

// ===== Datos ficticios ======================================================

// Los datos de demostración se escribieron como si "ahora" fuera BASE_DEMO;
// al abrir el panel se corren todas sus fechas para que parezcan recientes.
const BASE_DEMO = new Date('2026-12-14T14:10:00').getTime();
let AHORA = new Date();
const DESFASE = AHORA.getTime() - BASE_DEMO;
const DOMINIO_OFICIAL = 'espe.edu.ec';
const CLAVE_PANEL = 'spyfoxPanelTics'; // la misma clave que usa content.js
const DIA_MS = 86400000;

// Reportes de demostración por día (los últimos 14 días; el último es hoy)
const DIARIO = [9, 7, 11, 8, 6, 10, 12, 10, 14, 9, 13, 16, 25, 27];

const REPORTES = [
  {
    id: 'R-1048', fecha: '2026-12-14T13:52', estado: 'nuevo',
    nombre: 'Ing. Carlos Pérez', email: 'perez.docente@gmail.com', suplanta: 'Docente',
    asunto: 'Material del curso - URGENTE', tipo: 'Cobro falso',
    riesgo: 100, ia: { veredicto: 'phishing', confianza: 95 }, reportes: 23,
    senales: [
      'El nombre visible es "Ing. Carlos Pérez", pero la dirección real no pertenece a espe.edu.ec.',
      'Solicita dinero y datos personales ("pago", "transferencia", "cédula").',
      'Usa un tono de urgencia o amenaza ("urgente", "hasta las 6 pm").'
    ],
    enlaces: [],
    extracto: 'Estimados estudiantes:\nDeben realizar el pago de $15 por transferencia y enviar una foto de su cédula hasta las 6 pm para recibir el material del segundo parcial. Quien no lo haga no podrá rendir el examen.'
  },
  {
    id: 'R-1047', fecha: '2026-12-14T13:20', estado: 'revision',
    nombre: 'Mesa de Ayuda TICS', email: 'soporte@espe-edu.com', suplanta: 'TICS',
    asunto: 'Su cuenta será suspendida en 24 horas', tipo: 'Robo de contraseñas',
    riesgo: 100, ia: { veredicto: 'phishing', confianza: 90 }, reportes: 41,
    senales: [
      'El dominio del remitente (espe-edu.com) imita al dominio oficial espe.edu.ec.',
      'Un enlace muestra la dirección miespe.espe.edu.ec, pero en realidad dirige a espe-edu.com.',
      'Usa un tono de urgencia o amenaza ("será suspendida", "24 horas").',
      'Solicita datos personales o credenciales ("usuario y contraseña").'
    ],
    enlaces: [{ texto: 'miespe.espe.edu.ec', destino: 'espe-edu.com/login' }],
    extracto: 'Estimado usuario:\nDetectamos actividad inusual en su cuenta. Su cuenta será suspendida en 24 horas si no confirma su usuario y contraseña en el siguiente enlace: miespe.espe.edu.ec'
  },
  {
    id: 'R-1046', fecha: '2026-12-14T11:05', estado: 'nuevo',
    nombre: 'Unidad de Tecnologías de la Información', email: 'practicante.redes@espe.edu.ec', suplanta: 'TICS',
    asunto: 'URGENTE - ACTUALIZACIÓN OBLIGATORIA DE DATOS', tipo: 'Robo de contraseñas',
    riesgo: 100, ia: { veredicto: 'sospechoso', confianza: 80 }, reportes: 17,
    senales: [
      'Contiene un enlace hacia actualiza-espe.site, un dominio que imita al oficial y podría alojar una página clonada.',
      'Un enlace muestra la dirección miespe.espe.edu.ec, pero en realidad dirige a actualiza-espe.site.',
      'Usa un tono de urgencia o amenaza ("urgente", "será suspendida", "24 horas").',
      'Solicita datos personales o credenciales ("usuario y contraseña").'
    ],
    enlaces: [{ texto: 'miespe.espe.edu.ec', destino: 'actualiza-espe.site/datos' }],
    extracto: 'Estimad@ usuari@:\nNos encontramos realizando tareas de mantenimiento a nuestras bases de datos. Su cuenta será suspendida en 24 horas. Para volver a acceder por favor confirme su usuario y contraseña aquí: miespe.espe.edu.ec'
  },
  {
    id: 'R-1045', fecha: '2026-12-14T09:40', estado: 'revision',
    nombre: 'Bienestar Estudiantil ESPE', email: 'becas.espe@outlook.com', suplanta: 'Bienestar Estudiantil',
    asunto: 'Beca socioeconómica aprobada: confirme sus datos', tipo: 'Beca o premio falso',
    riesgo: 85, ia: { veredicto: 'phishing', confianza: 88 }, reportes: 12,
    senales: [
      'La dirección becas.espe@outlook.com intenta parecer institucional, pero no pertenece a espe.edu.ec.',
      'Usa un acortador de enlaces (bit.ly) que oculta el destino real.',
      'Solicita datos personales o credenciales ("cédula", "número de cuenta").'
    ],
    enlaces: [{ texto: 'Confirmar mis datos', destino: 'bit.ly/beca-espe-2026' }],
    extracto: 'Felicitaciones, su beca socioeconómica fue aprobada. Para recibir el depósito confirme su número de cédula y su cuenta bancaria antes del viernes.'
  },
  {
    id: 'R-1044', fecha: '2026-12-13T17:15', estado: 'bloqueado',
    nombre: 'Tesorería ESPE', email: 'tesoreria.espe@hotmail.com', suplanta: 'Tesorería',
    asunto: 'Valores pendientes de matrícula', tipo: 'Cobro falso',
    riesgo: 90, ia: { veredicto: 'phishing', confianza: 92 }, reportes: 19,
    senales: [
      'La dirección tesoreria.espe@hotmail.com intenta parecer institucional, pero no pertenece a espe.edu.ec.',
      'Un enlace apunta directamente a una dirección IP (190.12.45.8) en lugar de un dominio.',
      'Solicita dinero ("pago", "valores pendientes").'
    ],
    enlaces: [{ texto: 'pagos.espe.edu.ec', destino: '190.12.45.8/pago' }],
    extracto: 'Registramos valores pendientes en su matrícula. Realice el pago hoy para evitar la anulación de su inscripción.'
  },
  {
    id: 'R-1043', fecha: '2026-12-13T15:02', estado: 'bloqueado',
    nombre: 'Secretaría Académica', email: 'notificaciones@espee.edu.ec', suplanta: 'Secretaría Académica',
    asunto: 'Notas del segundo parcial publicadas', tipo: 'Robo de contraseñas',
    riesgo: 75, ia: { veredicto: 'sospechoso', confianza: 70 }, reportes: 8,
    senales: [
      'El dominio del remitente (espee.edu.ec) imita al dominio oficial espe.edu.ec.',
      'Un enlace muestra "Ver notas", pero dirige a espee.edu.ec.'
    ],
    enlaces: [{ texto: 'Ver notas', destino: 'espee.edu.ec/notas' }],
    extracto: 'Las notas del segundo parcial ya están disponibles. Inicie sesión con su cuenta institucional para revisarlas.'
  },
  {
    id: 'R-1042', fecha: '2026-12-13T10:30', estado: 'revision',
    nombre: 'Rectorado ESPE', email: 'rectorado.espe@gmail.com', suplanta: 'Autoridades',
    asunto: 'Comunicado oficial: encuesta obligatoria', tipo: 'Suplantación de autoridades',
    riesgo: 60, ia: { veredicto: 'sospechoso', confianza: 65 }, reportes: 5,
    senales: [
      'El nombre visible es "Rectorado ESPE", pero la dirección real no pertenece a espe.edu.ec.',
      'Usa un tono de urgencia o amenaza ("obligatoria").'
    ],
    enlaces: [{ texto: 'Responder encuesta', destino: 'forms-espe.com/encuesta' }],
    extracto: 'Por disposición del Rectorado, todos los estudiantes deben completar la siguiente encuesta obligatoria con sus datos personales.'
  },
  {
    id: 'R-1041', fecha: '2026-12-12T18:45', estado: 'descartado',
    nombre: 'Coordinación de Software', email: 'coordinacion.software@espe.edu.ec', suplanta: '',
    asunto: 'Cambio de aula para el examen', tipo: 'Falso positivo',
    riesgo: 15, ia: { veredicto: 'seguro', confianza: 90 }, reportes: 2,
    senales: ['Usa un tono de urgencia o amenaza ("urgente").'],
    enlaces: [],
    extracto: 'Les informamos que el examen del jueves se tomará en el aula 302. Es urgente que lo tengan en cuenta.'
  },
  {
    id: 'R-1040', fecha: '2026-12-12T09:12', estado: 'bloqueado',
    nombre: 'Sorteo ESPE 2026', email: 'premios@sorteos-universitarios.com', suplanta: 'Autoridades',
    asunto: 'Ganaste una laptop: reclámala hoy', tipo: 'Beca o premio falso',
    riesgo: 70, ia: { veredicto: 'phishing', confianza: 85 }, reportes: 9,
    senales: [
      'La dirección premios@sorteos-universitarios.com intenta parecer institucional, pero no pertenece a espe.edu.ec.',
      'Solicita dinero ("pago de envío").'
    ],
    enlaces: [{ texto: 'Reclamar premio', destino: 'sorteos-universitarios.com/reclamo' }],
    extracto: 'Felicidades, fuiste seleccionado en el sorteo de fin de año. Solo debes cubrir el pago de envío de $9,99 hoy.'
  },
  {
    id: 'R-1039', fecha: '2026-12-11T16:30', estado: 'bloqueado',
    nombre: 'Soporte Microsoft ESPE', email: 'soporte.office365@outlook.com', suplanta: 'TICS',
    asunto: 'Su buzón está lleno', tipo: 'Robo de contraseñas',
    riesgo: 85, ia: { veredicto: 'phishing', confianza: 93 }, reportes: 27,
    senales: [
      'El nombre visible es "Soporte Microsoft ESPE", pero la dirección real no pertenece a espe.edu.ec.',
      'Usa un acortador de enlaces (tinyurl.com) que oculta el destino real.',
      'Solicita datos personales o credenciales ("contraseña").'
    ],
    enlaces: [{ texto: 'Ampliar almacenamiento', destino: 'tinyurl.com/espe-buzon' }],
    extracto: 'Su buzón alcanzó el 99 % de su capacidad. Ingrese su contraseña para ampliar el almacenamiento y no perder sus correos.'
  },
  {
    id: 'R-1038', fecha: '2026-12-10T08:20', estado: 'bloqueado',
    nombre: 'Ing. Andrea Mendoza', email: 'ing.mendoza.espe@gmail.com', suplanta: 'Docente',
    asunto: 'Pago de laboratorio - último día', tipo: 'Cobro falso',
    riesgo: 100, ia: { veredicto: 'phishing', confianza: 96 }, reportes: 14,
    senales: [
      'La dirección ing.mendoza.espe@gmail.com intenta parecer institucional, pero no pertenece a espe.edu.ec.',
      'Solicita dinero ("pago", "depósito").',
      'Usa un tono de urgencia o amenaza ("último día").'
    ],
    enlaces: [],
    extracto: 'Recuerden que hoy es el último día para depositar $20 del uso del laboratorio. Envíen el comprobante a este correo.'
  }
];

const CAMPANAS = [
  { nombre: 'Falsa suspensión de cuenta', detalle: 'Imita a TICS y pide la contraseña', correos: 3, estudiantes: 85, desde: '11 dic', estado: 'activa' },
  { nombre: 'Cobros a nombre de docentes', detalle: 'Pide pagos por material o laboratorio', correos: 3, estudiantes: 56, desde: '10 dic', estado: 'activa' },
  { nombre: 'Becas y premios falsos', detalle: 'Pide cédula, cuenta bancaria o un pago', correos: 2, estudiantes: 21, desde: '12 dic', estado: 'contenida' },
  { nombre: 'Notas en un sitio clonado', detalle: 'Lleva a un inicio de sesión falso', correos: 1, estudiantes: 8, desde: '13 dic', estado: 'contenida' }
];

const ESTADOS = {
  nuevo: { texto: 'Nuevo', clase: 'azul' },
  revision: { texto: 'En revisión', clase: 'ambar' },
  bloqueado: { texto: 'Bloqueado', clase: 'verde' },
  descartado: { texto: 'Falso positivo', clase: 'gris' }
};

// Fechas de la demo relativas a hoy
REPORTES.forEach(function (r) { r.fecha = new Date(r.fecha).getTime() + DESFASE; });

// Reportes reales que llegan desde SpyFox (chrome.storage)
let EN_VIVO = [];
const recienLlegados = new Set();
function todos() { return EN_VIVO.concat(REPORTES); }

// Historial de acciones de cada reporte (se arma al inicio y crece con las acciones)
REPORTES.forEach(function (r) {
  const fecha = new Date(r.fecha);
  r.historial = [{ fecha: fecha, texto: 'Primer reporte recibido desde SpyFox.' }];
  if (r.reportes > 1) {
    r.historial.push({ fecha: new Date(fecha.getTime() + 25 * 60000), texto: (r.reportes - 1) + ' estudiantes más reportaron el mismo correo.' });
  }
  if (r.estado === 'revision') r.historial.push({ fecha: new Date(fecha.getTime() + 40 * 60000), texto: 'Equipo TICS empezó la revisión.' });
  if (r.estado === 'bloqueado') r.historial.push({ fecha: new Date(fecha.getTime() + 95 * 60000), texto: 'Remitente bloqueado en el correo institucional.' });
  if (r.estado === 'descartado') r.historial.push({ fecha: new Date(fecha.getTime() + 60 * 60000), texto: 'Marcado como falso positivo: el correo es legítimo.' });
});

// ===== Utilidades ===========================================================

/** Crea un elemento con atributos e hijos (texto o nodos), sin usar innerHTML */
function el(etiqueta, atributos, hijos) {
  const nodo = document.createElement(etiqueta);
  Object.entries(atributos || {}).forEach(function ([clave, valor]) {
    if (valor == null) return;
    if (clave === 'texto') nodo.textContent = valor;
    else if (clave.startsWith('on')) nodo.addEventListener(clave.slice(2), valor);
    else nodo.setAttribute(clave, valor);
  });
  (hijos || []).forEach(function (h) { if (h != null) nodo.append(h); });
  return nodo;
}

function chip(texto, clase) { return el('span', { class: 'chip ' + clase, texto: texto }); }

function dominioDe(email) { return email.split('@')[1]; }
function esInstitucional(email) { return dominioDe(email) === DOMINIO_OFICIAL; }

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function hora(fecha) { return new Date(fecha).toTimeString().slice(0, 5); }

/** "hace 18 min", "hace 3 h", "ayer 17:15" o "12 dic 09:12" */
function fechaRelativa(fecha) {
  fecha = new Date(fecha);
  if (AHORA - fecha < 60000) return 'ahora mismo';
  const minutos = Math.round((AHORA - fecha) / 60000);
  if (minutos < 60) return 'hace ' + minutos + ' min';
  const mismoDia = fecha.toDateString() === AHORA.toDateString();
  if (mismoDia) return 'hace ' + Math.round(minutos / 60) + ' h';
  const ayer = new Date(AHORA); ayer.setDate(ayer.getDate() - 1);
  if (fecha.toDateString() === ayer.toDateString()) return 'ayer ' + hora(fecha);
  return fecha.getDate() + ' ' + MESES[fecha.getMonth()] + ' ' + hora(fecha);
}

function nivelRiesgo(puntos) {
  if (puntos >= 60) return { clave: 'alto', texto: 'Alto', clase: 'rojo' };
  if (puntos >= 30) return { clave: 'medio', texto: 'Medio', clase: 'ambar' };
  return { clave: 'bajo', texto: 'Bajo', clase: 'verde' };
}

function chipIA(ia) {
  if (!ia) return chip('Sin IA', 'gris');
  const clase = ia.veredicto === 'phishing' ? 'rojo' : ia.veredicto === 'sospechoso' ? 'ambar' : 'verde';
  const texto = ia.veredicto === 'phishing' ? 'Phishing' : ia.veredicto === 'sospechoso' ? 'Sospechoso' : 'Seguro';
  return chip(texto + ' ' + ia.confianza + ' %', clase);
}

let temporizadorToast = null;
function avisar(texto) {
  const toast = document.getElementById('toast');
  toast.textContent = texto;
  toast.classList.add('visible');
  clearTimeout(temporizadorToast);
  temporizadorToast = setTimeout(function () { toast.classList.remove('visible'); }, 3200);
}

// ===== Indicadores ==========================================================

/** Reportes por día: los de demostración más los que llegaron en vivo */
function diario() {
  const dias = DIARIO.slice();
  const hoy = new Date(AHORA); hoy.setHours(0, 0, 0, 0);
  EN_VIVO.forEach(function (r) {
    const dia = new Date(r.fecha); dia.setHours(0, 0, 0, 0);
    const indice = dias.length - 1 - Math.round((hoy - dia) / DIA_MS);
    if (indice >= 0 && indice < dias.length) dias[indice] += r.reportes;
  });
  return dias;
}

function fechaDia(indice) {
  const d = new Date(AHORA.getTime() - (DIARIO.length - 1 - indice) * DIA_MS);
  return d;
}

function pintarKpis() {
  const DIARIO = diario();
  const total = DIARIO.reduce(function (a, b) { return a + b; }, 0);
  const semanaActual = DIARIO.slice(7).reduce(function (a, b) { return a + b; }, 0);
  const semanaAnterior = DIARIO.slice(0, 7).reduce(function (a, b) { return a + b; }, 0);
  const cambio = Math.round((semanaActual - semanaAnterior) / semanaAnterior * 100);
  const pendientes = todos().filter(function (r) { return r.estado === 'nuevo' || r.estado === 'revision'; });
  const bloqueados = todos().filter(function (r) { return r.estado === 'bloqueado'; }).length;
  const comprometidas = pendientes.filter(function (r) { return esInstitucional(r.email); }).length;

  const datos = [
    { etiqueta: 'Reportes de estudiantes', valor: total, detalle: [el('span', { class: 'sube', texto: '+' + cambio + ' %' }), ' esta semana'] },
    { etiqueta: 'Correos falsos distintos', valor: todos().filter(function (r) { return r.estado !== 'descartado'; }).length, detalle: ['Agrupados por remitente y asunto'] },
    { etiqueta: 'Pendientes de revisión', valor: pendientes.length, detalle: [comprometidas ? comprometidas + ' desde cuenta institucional' : 'Ninguno desde cuentas @espe'], destacado: true },
    { etiqueta: 'Remitentes bloqueados', valor: bloqueados, detalle: ['En los últimos 14 días'] },
    { etiqueta: 'Tiempo medio hasta bloquear', valor: '1 h 40 min', detalle: ['Desde el primer reporte'] }
  ];
  const contenedor = document.getElementById('kpis');
  contenedor.replaceChildren.apply(contenedor, datos.map(function (d) {
    return el('div', { class: 'tarjeta kpi' + (d.destacado ? ' destacado' : '') }, [
      el('div', { class: 'etiqueta', texto: d.etiqueta }),
      el('div', { class: 'valor num', texto: String(d.valor) }),
      el('div', { class: 'kpi-nota' }, d.detalle)
    ]);
  }));
  document.getElementById('nota-semana').textContent =
    'Esta semana: ' + semanaActual + ' · semana anterior: ' + semanaAnterior;
}

// ===== Gráfico de reportes por día (SVG) ====================================

function pintarGrafico() {
  const DIARIO = diario();
  const NS = 'http://www.w3.org/2000/svg';
  const ancho = 640, alto = 220, izq = 30, abajo = 26, arriba = 16;
  const maximo = Math.ceil(Math.max.apply(null, DIARIO) / 10) * 10;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 ' + ancho + ' ' + alto);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Reportes por día en los últimos 14 días: ' + DIARIO.join(', '));

  function nodo(tipo, attrs, texto) {
    const n = document.createElementNS(NS, tipo);
    Object.entries(attrs).forEach(function ([k, v]) { n.setAttribute(k, v); });
    if (texto != null) n.textContent = texto;
    svg.appendChild(n);
    return n;
  }
  const altoUtil = alto - abajo - arriba;
  for (let v = 0; v <= maximo; v += 10) {
    const y = arriba + altoUtil - v / maximo * altoUtil;
    nodo('line', { class: 'guia', x1: izq, x2: ancho, y1: y, y2: y });
    nodo('text', { class: 'eje', x: izq - 8, y: y + 4, 'text-anchor': 'end' }, String(v));
  }
  const paso = (ancho - izq) / DIARIO.length;
  DIARIO.forEach(function (n, i) {
    const h = n / maximo * altoUtil;
    const x = izq + i * paso + paso * 0.18;
    const w = paso * 0.64;
    const y = arriba + altoUtil - h;
    const esHoy = i === DIARIO.length - 1;
    const barra = nodo('rect', { class: 'barra-dia' + (esHoy ? ' hoy' : ''), x: x, y: y, width: w, height: h, rx: 3 });
    const titulo = document.createElementNS(NS, 'title');
    const fecha = fechaDia(i);
    titulo.textContent = fecha.getDate() + ' ' + MESES[fecha.getMonth()] + ': ' + n + ' reportes';
    barra.appendChild(titulo);
    nodo('text', { class: 'valor-barra', x: x + w / 2, y: y - 4, 'text-anchor': 'middle' }, String(n));
    nodo('text', { class: 'eje', x: x + w / 2, y: alto - 8, 'text-anchor': 'middle' }, String(fecha.getDate()));
  });
  const inicio = fechaDia(0);
  document.getElementById('rango').textContent = 'Del ' + inicio.getDate() + ' ' + MESES[inicio.getMonth()] +
    ' al ' + AHORA.getDate() + ' ' + MESES[AHORA.getMonth()] + ' de ' + AHORA.getFullYear();
  document.getElementById('leyenda-hoy').textContent = 'Hoy (hasta las ' + hora(AHORA) + ')';
  document.getElementById('grafico').replaceChildren(svg);
}

// ===== Tipos de engaño ======================================================

function pintarTipos() {
  const suma = {};
  todos().forEach(function (r) {
    if (r.estado === 'descartado') return;
    suma[r.tipo] = (suma[r.tipo] || 0) + r.reportes;
  });
  const filas = Object.entries(suma).sort(function (a, b) { return b[1] - a[1]; });
  const maximo = filas[0][1];
  const lista = document.getElementById('tipos');
  lista.replaceChildren.apply(lista, filas.map(function ([tipo, n]) {
    return el('li', {}, [
      el('div', { class: 'fila' }, [el('span', { texto: tipo }), el('span', { class: 'num', texto: String(n) })]),
      el('div', { class: 'pista' }, [el('div', { class: 'relleno', style: 'width:' + (n / maximo * 100) + '%' })])
    ]);
  }));
}

// ===== Campañas =============================================================

function pintarCampanas() {
  const lista = document.getElementById('campanas');
  lista.replaceChildren.apply(lista, CAMPANAS.map(function (c) {
    return el('li', {}, [
      el('div', { class: 'texto' }, [
        el('strong', { texto: c.nombre }),
        el('div', { class: 'meta', texto: c.detalle + ' · ' + c.correos + (c.correos === 1 ? ' correo' : ' correos') +
          ' · ' + c.estudiantes + ' estudiantes · desde el ' + c.desde })
      ]),
      c.estado === 'activa' ? chip('Activa', 'rojo') : chip('Contenida', 'verde')
    ]);
  }));
}

// ===== Dominios =============================================================

function pintarDominios() {
  const porDominio = {};
  todos().forEach(function (r) {
    if (r.estado === 'descartado') return;
    const d = dominioDe(r.email);
    const actual = porDominio[d] || (porDominio[d] = { reportes: 0, bloqueado: true });
    actual.reportes += r.reportes;
    if (r.estado !== 'bloqueado') actual.bloqueado = false;
  });
  const filas = Object.entries(porDominio).sort(function (a, b) { return b[1].reportes - a[1].reportes; }).slice(0, 6);
  const tbody = document.getElementById('dominios');
  tbody.replaceChildren.apply(tbody, filas.map(function ([dominio, info]) {
    const gratuito = ['gmail.com', 'outlook.com', 'hotmail.com'].includes(dominio);
    const tipo = dominio === DOMINIO_OFICIAL ? 'Cuenta institucional comprometida'
      : gratuito ? 'Correo gratuito' : 'Imita a la ESPE';
    let estado;
    if (gratuito || dominio === DOMINIO_OFICIAL) estado = chip('Por cuenta', 'gris');
    else estado = info.bloqueado ? chip('Bloqueado', 'verde') : chip('Sin bloquear', 'rojo');
    return el('tr', {}, [
      el('td', {}, [el('span', { class: 'enlace-falso', texto: dominio })]),
      el('td', { class: dominio === DOMINIO_OFICIAL ? 'institucional' : '', texto: tipo }),
      el('td', { class: 'derecha num', texto: String(info.reportes) }),
      el('td', {}, [estado])
    ]);
  }));
}

// ===== Tabla de reportes ====================================================

let seleccionado = null;

function reportesFiltrados() {
  const texto = document.getElementById('buscar').value.trim().toLowerCase();
  const estado = document.getElementById('filtro-estado').value;
  const riesgo = document.getElementById('filtro-riesgo').value;
  const orden = document.getElementById('orden').value;
  return todos().filter(function (r) {
    if (estado && r.estado !== estado) return false;
    if (riesgo && nivelRiesgo(r.riesgo).clave !== riesgo) return false;
    if (texto && !(r.nombre + ' ' + r.email + ' ' + r.asunto).toLowerCase().includes(texto)) return false;
    return true;
  }).sort(function (a, b) {
    if (orden === 'reportes') return b.reportes - a.reportes;
    if (orden === 'riesgo') return b.riesgo - a.riesgo;
    return new Date(b.fecha) - new Date(a.fecha);
  });
}

function pintarTabla() {
  const lista = reportesFiltrados();
  const tbody = document.querySelector('#tabla-reportes tbody');
  document.getElementById('conteo-tabla').textContent = lista.length + ' de ' + todos().length + ' correos';
  if (!lista.length) {
    tbody.replaceChildren(el('tr', {}, [el('td', { colspan: '7', class: 'vacio', texto: 'Ningún correo coincide con los filtros.' })]));
    return;
  }
  tbody.replaceChildren.apply(tbody, lista.map(function (r) {
    const nivel = nivelRiesgo(r.riesgo);
    const estado = ESTADOS[r.estado];
    const clases = [seleccionado === r ? 'activa' : '', recienLlegados.has(r.claveVivo) ? 'recien' : ''].join(' ').trim();
    return el('tr', { class: clases, onclick: function () { abrirDetalle(r); } }, [
      el('td', { class: 'num', texto: fechaRelativa(r.fecha) }),
      el('td', {}, [
        el('div', { class: 'remitente-nombre' }, [r.nombre, r.vivo ? chip('En vivo', 'vivo') : null]),
        el('div', { class: 'remitente-email', texto: r.email }),
        esInstitucional(r.email) && r.estado !== 'descartado' ? el('div', { class: 'institucional', texto: 'Cuenta institucional' }) : null
      ]),
      el('td', {}, [el('button', { class: 'boton-asunto', type: 'button', texto: r.asunto,
        onclick: function (e) { e.stopPropagation(); abrirDetalle(r); } })]),
      el('td', {}, [chip(nivel.texto + ' ' + r.riesgo, nivel.clase)]),
      el('td', {}, [chipIA(r.ia)]),
      el('td', { class: 'derecha num', texto: String(r.reportes) }),
      el('td', {}, [chip(estado.texto, estado.clase)])
    ]);
  }));
}

// ===== Panel de detalle =====================================================

let ultimoFoco = null;

function abrirDetalle(r) {
  seleccionado = r;
  ultimoFoco = document.activeElement;
  pintarDetalle();
  pintarTabla();
  document.getElementById('velo').classList.add('abierto');
  const panel = document.getElementById('detalle');
  panel.classList.add('abierto');
  panel.setAttribute('aria-hidden', 'false');
  document.getElementById('cerrar').focus();
}

function cerrarDetalle() {
  seleccionado = null;
  document.getElementById('velo').classList.remove('abierto');
  const panel = document.getElementById('detalle');
  panel.classList.remove('abierto');
  panel.setAttribute('aria-hidden', 'true');
  pintarTabla();
  if (ultimoFoco && document.contains(ultimoFoco)) ultimoFoco.focus();
}

function seccion(titulo, contenido) {
  return el('section', {}, [el('h4', { texto: titulo })].concat(contenido));
}

function pintarDetalle() {
  const r = seleccionado;
  if (!r) return;
  const nivel = nivelRiesgo(r.riesgo);
  const estado = ESTADOS[r.estado];
  const institucional = esInstitucional(r.email);

  document.getElementById('detalle-titulo').replaceChildren(
    el('span', { class: 'id', texto: r.id + ' · ' + fechaRelativa(r.fecha) + (r.vivo ? ' · En vivo desde SpyFox' : '') }), r.asunto);

  const cuerpo = [];
  cuerpo.push(el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, [
    chip('Riesgo ' + nivel.texto.toLowerCase() + ' ' + r.riesgo, nivel.clase),
    chipIA(r.ia),
    chip(estado.texto, estado.clase)
  ]));

  if (institucional && r.estado !== 'descartado') {
    cuerpo.push(el('div', { class: 'alerta-cuenta', texto:
      'El correo salió de una cuenta @espe.edu.ec. Es probable que esa cuenta esté comprometida: conviene suspenderla y forzar el cambio de contraseña.' }));
  }

  cuerpo.push(seccion('Remitente', [el('dl', {}, [
    el('dt', { texto: 'Dirección real' }), el('dd', {}, [el('span', { class: 'enlace-falso', texto: r.email })]),
    el('dt', { texto: 'Nombre mostrado' }), el('dd', { texto: r.nombre }),
    el('dt', { texto: 'Se hace pasar por' }), el('dd', { texto: r.suplanta || 'Nadie (correo legítimo)' }),
    el('dt', { texto: 'Tipo de engaño' }), el('dd', { texto: r.tipo }),
    el('dt', { texto: 'Lo reportaron' }), el('dd', { class: 'num', texto: r.reportes + (r.reportes === 1 ? ' estudiante' : ' estudiantes') })
  ])]));

  cuerpo.push(seccion('Señales detectadas por SpyFox', [
    el('ul', {}, r.senales.map(function (s) { return el('li', { texto: s }); }))
  ]));

  if (r.enlaces.length) {
    cuerpo.push(seccion('Enlaces del correo', [
      el('ul', {}, r.enlaces.map(function (e) {
        return el('li', { class: 'enlace-falso' }, [
          'Muestra "' + e.texto + '" → lleva a ',
          el('span', { class: 'destino', texto: e.destino })
        ]);
      }))
    ]));
  }

  cuerpo.push(seccion('Contenido del mensaje', [el('blockquote', { texto: r.extracto })]));

  cuerpo.push(seccion('Historial', [
    el('ul', { class: 'historial' }, r.historial.map(function (h) {
      return el('li', {}, [el('time', { texto: fechaRelativa(h.fecha) }), el('span', { texto: h.texto })]);
    }))
  ]));

  document.getElementById('detalle-cuerpo').replaceChildren.apply(document.getElementById('detalle-cuerpo'), cuerpo);
  pintarAcciones();
}

/** Cambia el estado del reporte, deja constancia en el historial y actualiza todo */
function registrarAccion(nuevoEstado, textoHistorial, mensaje) {
  const r = seleccionado;
  if (nuevoEstado) r.estado = nuevoEstado;
  r.historial.push({ fecha: Date.now(), texto: textoHistorial });
  if (r.vivo) guardarCambioVivo(r);
  pintarTodo();
  avisar(mensaje + ' (simulado)');
}

/** Guarda el nuevo estado de un reporte en vivo para que no se pierda al recargar */
function guardarCambioVivo(r) {
  chrome.storage.local.get(CLAVE_PANEL, function (datos) {
    const lista = (datos[CLAVE_PANEL] || []).map(function (x) {
      return x.id === r.claveVivo ? Object.assign({}, x, { estado: r.estado, historial: r.historial }) : x;
    });
    const cambios = {};
    cambios[CLAVE_PANEL] = lista;
    chrome.storage.local.set(cambios);
  });
}

function pintarAcciones() {
  const r = seleccionado;
  const acciones = [];
  const cerrado = r.estado === 'bloqueado' || r.estado === 'descartado';
  const institucional = esInstitucional(r.email);
  const dominio = dominioDe(r.email);
  const gratuito = ['gmail.com', 'outlook.com', 'hotmail.com'].includes(dominio);

  if (institucional) {
    acciones.push(el('button', { class: 'boton primario', type: 'button', texto: 'Suspender cuenta y cambiar contraseña',
      disabled: cerrado ? '' : null,
      onclick: function () { registrarAccion('bloqueado', 'Cuenta ' + r.email + ' suspendida; se forzó el cambio de contraseña.', 'Cuenta suspendida'); } }));
  } else {
    acciones.push(el('button', { class: 'boton primario', type: 'button',
      texto: gratuito ? 'Bloquear remitente' : 'Bloquear dominio ' + dominio,
      onclick: function () {
        registrarAccion('bloqueado', (gratuito ? 'Remitente ' + r.email : 'Dominio ' + dominio) + ' bloqueado en el correo institucional.',
          gratuito ? 'Remitente bloqueado' : 'Dominio bloqueado');
      } }));
  }
  acciones.push(el('button', { class: 'boton', type: 'button', texto: 'Avisar a los estudiantes',
    onclick: function () {
      registrarAccion(null, 'Se envió una alerta a la comunidad universitaria sobre este correo.', 'Alerta enviada a los estudiantes');
    } }));
  if (r.estado === 'nuevo') {
    acciones.push(el('button', { class: 'boton', type: 'button', texto: 'Tomar para revisión',
      onclick: function () { registrarAccion('revision', 'Equipo TICS empezó la revisión.', 'Reporte en revisión'); } }));
  }
  if (r.estado !== 'descartado') {
    acciones.push(el('button', { class: 'boton', type: 'button', texto: 'Es un falso positivo',
      onclick: function () { registrarAccion('descartado', 'Marcado como falso positivo: el correo es legítimo.', 'Marcado como falso positivo'); } }));
  }
  // Una vez bloqueado no se vuelve a bloquear
  acciones.forEach(function (b) {
    if (cerrado && b.classList.contains('primario')) b.disabled = true;
  });
  const pie = document.getElementById('detalle-acciones');
  pie.replaceChildren.apply(pie, acciones);
}

// ===== Inicio ===============================================================

function pintarTodo() {
  AHORA = new Date();
  pintarGrafico();
  pintarKpis();
  pintarTipos();
  pintarDominios();
  pintarTabla();
  pintarDetalle();
}

['buscar', 'filtro-estado', 'filtro-riesgo', 'orden'].forEach(function (id) {
  document.getElementById(id).addEventListener('input', pintarTabla);
});
document.getElementById('cerrar').addEventListener('click', cerrarDetalle);
document.getElementById('velo').addEventListener('click', cerrarDetalle);
document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape' && seleccionado) cerrarDetalle();
});

// ===== Reportes en vivo desde SpyFox =======================================

const hayExtension = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;

/** Convierte lo guardado por content.js al formato del panel */
function cargarEnVivo(lista, avisarNuevos) {
  const anteriores = new Set(EN_VIVO.map(function (r) { return r.claveVivo; }));
  const total = lista.length;
  EN_VIVO = lista.map(function (x, i) {
    return Object.assign({}, x, {
      claveVivo: x.id,
      id: 'R-' + (1049 + (total - 1 - i)), // numeración a continuación de la demo
      vivo: true,
      historial: (x.historial || []).slice()
    });
  });
  // Si el panel de detalle muestra un reporte en vivo, lo apuntamos a su versión nueva
  if (seleccionado && seleccionado.vivo) {
    seleccionado = EN_VIVO.find(function (r) { return r.claveVivo === seleccionado.claveVivo; }) || null;
    if (!seleccionado) cerrarDetalle();
  }
  if (avisarNuevos) {
    const nuevos = EN_VIVO.filter(function (r) { return !anteriores.has(r.claveVivo); });
    nuevos.forEach(function (r) { recienLlegados.add(r.claveVivo); });
    if (nuevos.length) {
      avisar('Nuevo reporte recibido: ' + nuevos[0].asunto);
      setTimeout(function () { nuevos.forEach(function (r) { recienLlegados.delete(r.claveVivo); }); }, 2600);
    }
  }
  document.getElementById('btn-reiniciar').hidden = !EN_VIVO.length;
}

if (hayExtension) {
  chrome.storage.local.get(CLAVE_PANEL, function (datos) {
    cargarEnVivo(datos[CLAVE_PANEL] || [], false);
    pintarTodo();
  });
  chrome.storage.onChanged.addListener(function (cambios, area) {
    if (area !== 'local' || !cambios[CLAVE_PANEL]) return;
    cargarEnVivo(cambios[CLAVE_PANEL].newValue || [], true);
    pintarTodo();
  });
  document.getElementById('btn-reiniciar').addEventListener('click', function () {
    chrome.storage.local.remove(CLAVE_PANEL);
    avisar('Se borraron los reportes en vivo. Quedan solo los de demostración.');
  });
} else {
  document.getElementById('estado-conexion').textContent = 'Solo datos de demostración';
}

// Las horas relativas ("hace 3 min") se refrescan cada minuto
setInterval(function () { AHORA = new Date(); pintarTabla(); }, 60000);

pintarCampanas();
pintarTodo();
