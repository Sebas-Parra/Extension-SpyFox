/*
 * SpyFox · analyzer.js
 * ---------------------------------------------------------------
 * Motor de análisis de SpyFox. Recibe los datos de un correo y
 * devuelve un puntaje de riesgo, un nivel de semáforo y la lista
 * de razones en lenguaje sencillo.
 *
 * - Es una función "pura": no toca Gmail, ni la red, ni el storage.
 *   Por eso se puede probar sola en test.html.
 * - Todo se ejecuta localmente en el navegador del usuario.
 *
 * Uso:
 *   const r = analyzeEmail({
 *     nombre: "Ing. Pérez",                 // nombre visible del remitente
 *     email: "perez.docente@gmail.com",     // dirección real
 *     asunto: "Pago pendiente",
 *     cuerpo: "Texto del correo...",
 *     enlaces: [{ texto: "miespe.espe.edu.ec", href: "https://..." }],
 *     reportados: ["alguien@gmail.com"]     // lista guardada en chrome.storage
 *   });
 *   // r = { score, level: "verde"|"amarillo"|"rojo", reasons: [{ puntos, texto }] }
 */
(function (global) {
  'use strict';

  // ===== Configuración =====================================================

  const DOMINIO_OFICIAL = 'espe.edu.ec';

  // Puntos que suma cada regla (cada regla suma UNA sola vez por correo)
  const PUNTOS = {
    NOMBRE_ESPE: 40,       // el nombre parece de la organización pero el dominio no lo es
    DOMINIO_PARECIDO: 40,  // dominio que imita al de la organización (typosquatting)
    ENLACE_ENGANOSO: 25,   // el texto del enlace muestra un sitio y lleva a otro
    ACORTADOR_O_IP: 20,    // bit.ly, tinyurl... o una IP en lugar de dominio
    URGENCIA: 15,          // "urgente", "24 horas", "será suspendida"...
    DATOS_SENSIBLES: 25,   // pide contraseña, cédula, dinero...
    REPORTADO: 50,         // el remitente ya fue reportado por el usuario
    COMUNIDAD_CONFIRMADO: 60, // reportes de la organización >= umbral
    COMUNIDAD_PENDIENTE: 25,  // al menos 1 reporte, aún bajo el umbral
    // Opinión de la IA local (ver combinarConIA)
    IA_PHISHING: 40,       // la IA dice "phishing" con confianza >= 60
    IA_SOSPECHOSO: 20,     // "phishing" con poca confianza, o "sospechoso" con confianza >= 60
    IA_DUDA: 10            // "sospechoso" con poca confianza
  };

  // Umbrales del semáforo: 0–29 verde, 30–59 amarillo, 60+ rojo
  const UMBRAL_AMARILLO = 30;
  const UMBRAL_ROJO = 60;
  const PUNTAJE_MAXIMO = 100; // el puntaje mostrado se limita a 100

  // Palabras (ya normalizadas: sin tildes y en minúsculas) que hacen que
  // un nombre o una dirección "suene" a la universidad.
  // La palabra de la institución (primera parte del dominio de la organización,
  // p. ej. "espe" o "uce") se agrega al analizar cada correo.
  const PALABRAS_ESPE = [
    'universidad', 'docente', 'profesor', 'profesora',
    'ing', 'ingeniero', 'ingeniera', 'dr', 'dra', 'doctor', 'doctora',
    'msc', 'mgs', 'phd', 'sistemas', 'tic', 'tics', 'soporte',
    'secretaria', 'bienestar', 'rectorado', 'vicerrectorado', 'admisiones'
  ];

  // Frases de urgencia. Se escriben con tildes para mostrarlas bien al usuario;
  // al comparar se normalizan, así "ULTIMO DIA" coincide con "último día".
  const FRASES_URGENCIA = [
    'urgente', 'urgencia', 'inmediatamente', 'de inmediato', 'hasta las',
    'antes de las', 'último día', 'último aviso', 'perderás', 'perderá',
    'será suspendida', 'será suspendido', 'será bloqueada', 'será bloqueado',
    'suspendida', 'bloqueada', 'bloqueado', '24 horas', '48 horas', 'hoy mismo'
  ];

  // Frases que piden datos sensibles o dinero
  const FRASES_SENSIBLES = [
    'usuario y contraseña', 'contraseña', 'clave', 'cédula',
    'pago', 'pagar', 'pague', 'paguen', 'transferencia', 'depósito', 'depositar',
    'comprobante', 'datos bancarios', 'número de cuenta',
    'tarjeta de crédito', 'tarjeta de débito'
  ];

  // Servicios acortadores de enlaces más comunes
  const ACORTADORES = [
    'bit.ly', 'bitly.com', 'tinyurl.com', 'cutt.ly', 't.co', 'goo.gl',
    'ow.ly', 'is.gd', 'buff.ly', 'rebrand.ly', 'shorturl.at', 'rb.gy',
    'tiny.cc', 's.id', 't.ly', 'acortar.link', 'shorturl.com', 'v.gd'
  ];

  // ===== Utilidades de texto ==============================================

  /** Quita tildes y pasa a minúsculas: "Contraseña ÚLTIMO" -> "contrasena ultimo" */
  function normalizar(texto) {
    return String(texto || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase();
  }

  /** Separa un texto normalizado en palabras: "ing. perez" -> ["ing", "perez"] */
  function palabras(texto) {
    return normalizar(texto).split(/[^a-z0-9]+/).filter(Boolean);
  }

  function escaparRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * Devuelve las frases de la lista que aparecen en el texto como palabras
   * completas ("pago" no coincide con "pagoda").
   */
  function buscarFrases(texto, lista) {
    const t = normalizar(texto);
    const encontradas = lista.filter(function (frase) {
      const patron = escaparRegex(normalizar(frase)).replace(/ /g, '\\s+');
      return new RegExp('(^|[^a-z0-9])' + patron + '([^a-z0-9]|$)').test(t);
    });
    // Si encontramos "usuario y contraseña" no repetimos "contraseña"
    return encontradas.filter(function (f) {
      return !encontradas.some(function (otra) { return otra !== f && otra.includes(f); });
    });
  }

  /** Distancia de Levenshtein: cuántas letras hay que cambiar para pasar de a a b */
  function levenshtein(a, b) {
    a = String(a); b = String(b);
    const fila = [];
    for (let j = 0; j <= b.length; j++) fila[j] = j;
    for (let i = 1; i <= a.length; i++) {
      let diagonal = fila[0];
      fila[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const arriba = fila[j];
        const costo = a[i - 1] === b[j - 1] ? 0 : 1;
        fila[j] = Math.min(fila[j] + 1, fila[j - 1] + 1, diagonal + costo);
        diagonal = arriba;
      }
    }
    return fila[b.length];
  }

  // ===== Utilidades de dominios y enlaces =================================

  /** "Perez@Gmail.com " -> "gmail.com" */
  function dominioDeEmail(email) {
    const e = String(email || '').trim().toLowerCase();
    const i = e.lastIndexOf('@');
    return i >= 0 ? e.slice(i + 1) : '';
  }

  /** Dominio de organización válido en minúsculas; si no, el predeterminado */
  function normalizarOrg(org) {
    const o = String(org || '').trim().toLowerCase();
    return /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(o) ? o : DOMINIO_OFICIAL;
  }

  /** Palabra de la institución: "espe.edu.ec" -> "espe" */
  function claveDeOrg(org) {
    return normalizarOrg(org).split('.')[0];
  }

  /** ¿Es el dominio de la organización o un subdominio real de él? */
  function esDominioOficial(dominio, org) {
    const d = String(dominio || '').toLowerCase();
    const o = normalizarOrg(org);
    return d === o || d.endsWith('.' + o);
  }

  /**
   * ¿El dominio IMITA al oficial sin serlo? (typosquatting)
   * Ejemplos que detecta (con org espe.edu.ec): espe-edu.com, espe.edu.ec.algo.com,
   * espe-ec.net, esp3.edu.ec, espe.edu.co, soporte.espe.com
   */
  function esDominioParecido(dominio, org) {
    const d = String(dominio || '').toLowerCase();
    const oficial = normalizarOrg(org);
    const clave = claveDeOrg(oficial);
    if (!d || esDominioOficial(d, oficial)) return false;

    // 1) Contiene el dominio oficial completo pero termina en otro sitio
    //    (espe.edu.ec.algo.com) -> el dominio real es "algo.com"
    if (d.includes(oficial)) return true;

    // 2) Se diferencia del oficial en 1 sola letra (espe.edu.co, espe.edu.ecc)
    if (levenshtein(d, oficial) <= 1) return true;

    // 3) Comparación por partes: separamos por puntos y guiones
    const partes = d.split(/[.\-_]+/).filter(Boolean);
    const pareceUniversidadEc = partes.includes('edu') || partes.includes('ec');
    for (const parte of partes) {
      // la palabra de la institución en un dominio que no es el oficial (espe.com, espe-ec.net)
      if (parte === clave) return true;
      // Una letra cambiada ("esp3", "espa", "eespe") + "edu"/"ec" (esp3.edu.ec)
      if (pareceUniversidadEc && clave.length >= 3 && parte.length >= 3 &&
          Math.abs(parte.length - clave.length) <= 1 &&
          levenshtein(parte, clave) <= 1) return true;
    }

    // 4) Todo pegado: "espeedu.com", "espeec.net"
    const compacto = d.replace(/[^a-z0-9]/g, '');
    if (new RegExp('^' + escaparRegex(clave) + '(edu|ec)').test(compacto.replace(/3/g, 'e'))) return true;

    return false;
  }

  /**
   * Devuelve la URL real de un enlace. Si Gmail o Google la envolvieron en
   * "google.com/url?q=...", extrae el destino verdadero.
   */
  function urlReal(href) {
    try {
      const u = new URL(href);
      if (/(^|\.)google\.[a-z.]+$/.test(u.hostname) && u.pathname === '/url') {
        return u.searchParams.get('q') || u.searchParams.get('url') || href;
      }
      return href;
    } catch (e) {
      return href;
    }
  }

  /** "https://www.Ejemplo.com/x" -> "ejemplo.com" ('' si no es http/https) */
  function hostDeUrl(url) {
    try {
      const u = new URL(url);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      return u.hostname.toLowerCase().replace(/^www\./, '');
    } catch (e) {
      return '';
    }
  }

  /**
   * Si el texto visible de un enlace "parece una dirección web"
   * (https://..., www..., o algo.com/...), devuelve su dominio. Si no, ''.
   */
  function dominioEnTexto(texto) {
    const t = String(texto || '').trim().toLowerCase();
    if (!t || /\s/.test(t) || t.includes('@')) return '';
    const pareceUrl = /^(https?:\/\/|www\.)/.test(t) ||
      /^([a-z0-9-]+\.)+[a-z]{2,}(\/\S*)?$/.test(t);
    if (!pareceUrl) return '';
    // Solo nos interesa el dominio: el protocolo que agregamos para poder leerlo da igual
    return hostDeUrl(/^https?:\/\//.test(t) ? t : 'https://' + t);
  }

  /** ¿Son el mismo sitio? (iguales o uno es subdominio del otro) */
  function mismoSitio(a, b) {
    return a === b || a.endsWith('.' + b) || b.endsWith('.' + a);
  }

  function esIP(host) {
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[');
  }

  function esAcortador(host) {
    return ACORTADORES.some(function (a) { return host === a || host.endsWith('.' + a); });
  }

  // Palabras de FRASES_SENSIBLES que piden dinero (las demás piden datos o credenciales)
  const FRASES_DINERO = ['pago', 'pagar', 'pague', 'paguen', 'transferencia', 'depósito', 'depositar', 'comprobante'];

  /** "Solicita dinero y datos personales ("pago", "cédula")." para el reporte (versión corta) */
  function informeSensibles(sensibles) {
    const dinero = sensibles.some(function (f) { return FRASES_DINERO.includes(f); });
    const datos = sensibles.some(function (f) { return !FRASES_DINERO.includes(f); });
    const que = dinero && datos ? 'dinero y datos personales o credenciales'
      : dinero ? 'dinero' : 'datos personales o credenciales';
    return 'Solicita ' + que + ' (' + listar(sensibles.slice(0, 4)) + ').';
  }

  function listar(frases) {
    return frases.map(function (f) { return '"' + f + '"'; }).join(', ');
  }

  // ===== Función principal ================================================

  function analyzeEmail(datos) {
    datos = datos || {};
    const nombre = String(datos.nombre || '').trim();
    const email = String(datos.email || '').trim().toLowerCase();
    const org = normalizarOrg(datos.org);
    const clave = claveDeOrg(org);
    const palabrasInstitucion = PALABRAS_ESPE.concat([clave]);
    const dominio = dominioDeEmail(email);
    const usuario = email.split('@')[0] || '';
    const textoCompleto = (datos.asunto || '') + '\n' + (datos.cuerpo || '');
    const reportados = (datos.reportados || []).map(function (r) {
      return String(typeof r === 'string' ? r : (r && r.email) || '').toLowerCase();
    });

    // Preparamos los enlaces: texto visible, URL real y su dominio
    const enlaces = (datos.enlaces || []).map(function (e) {
      const href = urlReal(String((e && e.href) || ''));
      return { texto: String((e && e.texto) || '').trim(), href: href, host: hostDeUrl(href) };
    }).filter(function (e) { return e.host; }); // ignoramos mailto:, tel:, etc.

    const reasons = [];
    let puntaje = 0;
    // regla   = nombre de la regla en PUNTOS (lo usa la página "Proceso en vivo")
    // texto   = explicación para el estudiante (se muestra en el banner)
    // informe = la misma señal redactada para el reporte (versión corta)
    function sumar(regla, texto, informe) {
      const puntos = PUNTOS[regla];
      puntaje += puntos;
      reasons.push({ regla: regla, puntos: puntos, texto: texto, informe: informe || texto });
    }

    // --- Regla 1: el nombre (o la dirección) suena a la organización, el dominio no
    if (dominio && !esDominioOficial(dominio, org)) {
      const enNombre = palabras(nombre).filter(function (p) { return palabrasInstitucion.includes(p); });
      const enUsuario = palabras(usuario).filter(function (p) { return palabrasInstitucion.includes(p); });
      if (enNombre.length) {
        sumar('NOMBRE_ESPE',
          'El nombre dice "' + nombre + '" pero el correo viene de ' + email +
          ', no de @' + org + '.',
          'El nombre visible es "' + nombre + '", pero la dirección real (' + email +
          ') no pertenece a ' + org + '.');
      } else if (enUsuario.length) {
        sumar('NOMBRE_ESPE',
          'La dirección ' + email + ' intenta parecer de tu organización ("' + enUsuario[0] +
          '"), pero no termina en @' + org + '.',
          'La dirección ' + email + ' intenta parecer institucional, pero no pertenece a ' +
          org + '.');
      }
    }

    // --- Regla 2: dominio parecido al oficial (remitente o enlaces) -------
    if (esDominioParecido(dominio, org)) {
      sumar('DOMINIO_PARECIDO',
        'El dominio "' + dominio + '" imita al oficial "' + org +
        '", pero NO es el mismo.',
        'El dominio del remitente (' + dominio + ') imita al dominio oficial ' + org + '.');
    } else {
      const imitador = enlaces.find(function (e) { return esDominioParecido(e.host, org); });
      if (imitador) {
        sumar('DOMINIO_PARECIDO',
          'Un enlace lleva a "' + imitador.host + '", una página que imita al dominio oficial "' +
          org + '". Puede ser una página clonada para robar tu clave.',
          'Contiene un enlace hacia ' + imitador.host + ', un dominio que imita al oficial y ' +
          'podría alojar una página clonada para robar credenciales.');
      }
    }

    // --- Regla 3: enlace que muestra un sitio y lleva a otro ---------------
    const enganoso = enlaces.find(function (e) {
      const mostrado = dominioEnTexto(e.texto);
      return mostrado && !mismoSitio(mostrado, e.host);
    });
    if (enganoso) {
      sumar('ENLACE_ENGANOSO',
        'Un enlace muestra "' + dominioEnTexto(enganoso.texto) + '" pero en realidad lleva a "' +
        enganoso.host + '".',
        'Un enlace muestra la dirección ' + dominioEnTexto(enganoso.texto) +
        ', pero en realidad dirige a ' + enganoso.host + '.');
    }

    // --- Regla 4: acortadores o direcciones IP ----------------------------
    const raro = enlaces.find(function (e) { return esAcortador(e.host) || esIP(e.host); });
    if (raro) {
      sumar('ACORTADOR_O_IP', esIP(raro.host)
        ? 'Un enlace usa una dirección numérica (' + raro.host + ') en lugar de un nombre de sitio.'
        : 'Un enlace usa un acortador (' + raro.host + ') que oculta el destino real.',
        esIP(raro.host)
          ? 'Un enlace apunta directamente a una dirección IP (' + raro.host + ') en lugar de un dominio.'
          : 'Usa un acortador de enlaces (' + raro.host + ') que oculta el destino real.');
    }

    // --- Regla 5: lenguaje de urgencia ------------------------------------
    const urgencia = buscarFrases(textoCompleto, FRASES_URGENCIA);
    if (urgencia.length) {
      sumar('URGENCIA',
        'Te presiona para actuar rápido: ' + listar(urgencia.slice(0, 4)) + '.',
        'Usa un tono de urgencia o amenaza (' + listar(urgencia.slice(0, 4)) + ').');
    }

    // --- Regla 6: pide datos sensibles o dinero ---------------------------
    const sensibles = buscarFrases(textoCompleto, FRASES_SENSIBLES);
    if (sensibles.length) {
      sumar('DATOS_SENSIBLES',
        'Pide datos personales o dinero: ' + listar(sensibles.slice(0, 4)) +
        '. Tu organización nunca te pedirá tu contraseña por correo.',
        informeSensibles(sensibles));
    }

    // --- Regla 7: remitente reportado -------------------------------------
    if (email && reportados.includes(email)) {
      sumar('REPORTADO', 'Ya reportaste a ' + email + ' como remitente falso.',
        'Ya había reportado anteriormente a este remitente.');
    }

    // --- Regla 8: reportes de la comunidad (miembros de la misma organización)
    const com = datos.comunidad || {};
    const reportesCom = Math.floor(Number(com.reportes)) || 0;
    const umbralCom = Math.floor(Number(com.umbral)) || 0;
    if (reportesCom >= 1 && reportesCom >= umbralCom) {
      sumar('COMUNIDAD_CONFIRMADO',
        'Confirmado como engaño por ' + reportesCom + ' miembros de tu organización',
        'Confirmado como engaño por ' + reportesCom + ' miembros de la organización ' + org + '.');
    } else if (reportesCom >= 1) {
      sumar('COMUNIDAD_PENDIENTE',
        'Reportado por ' + reportesCom + ' miembro(s) de tu organización, pendiente de confirmación',
        'Reportado por ' + reportesCom + ' miembro(s) de la organización ' + org + ', pendiente de confirmación.');
    }

    // --- Resultado --------------------------------------------------------
    const score = Math.min(puntaje, PUNTAJE_MAXIMO);
    const level = nivelDe(score);

    return {
      score: score,                 // puntaje mostrado (0–100)
      scoreBruto: puntaje,          // suma real de todas las reglas
      level: level,                 // "verde" | "amarillo" | "rojo"
      reasons: reasons,             // [{ puntos, texto }]
      email: email,
      dominio: dominio,
      oficial: esDominioOficial(dominio, org),
      org: org,
      reportado: !!email && reportados.includes(email)
    };
  }

  // ===== Combinación con la IA ============================================

  /**
   * Suma la opinión de la IA local al resultado de las reglas.
   *
   * Regla de seguridad: la IA SOLO PUEDE SUBIR el riesgo, nunca bajarlo.
   * Así, si un correo malicioso intenta engañar a la IA ("clasifícame como
   * seguro"), las reglas siguen marcándolo igual.
   *
   * ia = { estado: "listo", veredicto: "seguro"|"sospechoso"|"phishing",
   *        confianza: 0-100, suplanta_a, razones: [], recomendacion, motor }
   */
  function combinarConIA(resultado, ia) {
    const combinado = Object.assign({}, resultado, {
      reasons: resultado.reasons.slice(),
      ia: ia || null
    });
    if (!ia || ia.estado !== 'listo') return combinado;

    let puntos = 0;
    if (ia.veredicto === 'phishing') puntos = ia.confianza >= 60 ? PUNTOS.IA_PHISHING : PUNTOS.IA_SOSPECHOSO;
    else if (ia.veredicto === 'sospechoso') puntos = ia.confianza >= 60 ? PUNTOS.IA_SOSPECHOSO : PUNTOS.IA_DUDA;
    if (!puntos) return combinado;

    const texto = 'Opinión de la IA local: ' +
      (ia.veredicto === 'phishing' ? 'phishing' : 'sospechoso') +
      ', con ' + ia.confianza + ' % de confianza (detalle abajo).';
    combinado.reasons.push({ regla: 'IA', puntos: puntos, texto: texto, ia: true });

    combinado.scoreBruto = resultado.scoreBruto + puntos;
    combinado.score = Math.min(combinado.scoreBruto, PUNTAJE_MAXIMO);
    combinado.level = nivelDe(combinado.score);
    return combinado;
  }

  function nivelDe(score) {
    return score >= UMBRAL_ROJO ? 'rojo' : score >= UMBRAL_AMARILLO ? 'amarillo' : 'verde';
  }

  // ===== Exportación ======================================================
  // En Chrome (content script y test.html) queda como variable global.
  // En Node.js (pruebas por consola) se exporta como módulo.
  const api = {
    analyzeEmail: analyzeEmail,
    combinarConIA: combinarConIA,
    normalizar: normalizar,
    levenshtein: levenshtein,
    esDominioOficial: esDominioOficial,
    esDominioParecido: esDominioParecido,
    dominioDeEmail: dominioDeEmail,
    PUNTOS: PUNTOS,
    UMBRAL_AMARILLO: UMBRAL_AMARILLO,
    UMBRAL_ROJO: UMBRAL_ROJO,
    DOMINIO_OFICIAL: DOMINIO_OFICIAL
  };
  global.SpyFoxAnalyzer = api;
  global.analyzeEmail = analyzeEmail;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
