/*
 * SpyFox · comunidad.js
 * Cliente de la red comunitaria (Supabase RPC). Solo envía huellas SHA-256;
 * nunca asunto, cuerpo, enlaces ni nombres. Se carga con importScripts.
 */
'use strict';

const COMUNIDAD_TIMEOUT_MS = 8000;
const COMUNIDAD_CACHE_MS = 60000;
const _cacheConfirmados = new Map(); // org -> { hasta, huellas }

async function huellaSHA256(org, email, subtle) {
  const s = (subtle || globalThis.crypto.subtle);
  const texto = String(org) + '|' + String(email).trim().toLowerCase();
  const buf = await s.digest('SHA-256', new TextEncoder().encode(texto));
  return Array.from(new Uint8Array(buf), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}

function configValida(cfg) {
  return !!(cfg && typeof cfg.supabaseUrl === 'string' && cfg.supabaseUrl.trim() &&
    typeof cfg.supabaseAnonKey === 'string' && cfg.supabaseAnonKey.trim());
}

async function rpc(cfg, fn, args, fetchFn) {
  const ctl = new AbortController();
  const t = setTimeout(function () { ctl.abort(); }, COMUNIDAD_TIMEOUT_MS);
  try {
    const r = await (fetchFn || fetch)(cfg.supabaseUrl.replace(/\/+$/, '') + '/rest/v1/rpc/' + fn, {
      method: 'POST',
      headers: {
        apikey: cfg.supabaseAnonKey,
        Authorization: 'Bearer ' + cfg.supabaseAnonKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(args),
      signal: ctl.signal
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

// Resuelve un mensaje 'comunidad-*'. Devuelve siempre { ok, ... }.
async function manejarComunidad(m, cfg, fetchFn) {
  if (!configValida(cfg)) return { ok: false, error: 'sin-config' };
  try {
    const umbral = cfg.umbral || 2;
    const org = String(m.org || '').toLowerCase();
    const llamar = function (fn, args) { return rpc(cfg, fn, args, fetchFn); };
    const usuario = m.usuario ? await huellaSHA256(org, m.usuario) : null;
    const remitente = m.remitente ? await huellaSHA256(org, m.remitente) : null;
    switch (m.tipo) {
      case 'comunidad-registrar':
        return { ok: true, miembros: await llamar('registrar_miembro', { p_org: org, p_usuario: usuario }) };
      case 'comunidad-consultar': {
        const reportes = await llamar('contar_reportes', { p_org: org, p_remitente: remitente });
        return { ok: true, reportes, umbral, confirmado: reportes >= umbral };
      }
      case 'comunidad-reportar': {
        const reportes = await llamar('reportar', { p_org: org, p_remitente: remitente, p_usuario: usuario });
        _cacheConfirmados.delete(org);
        return { ok: true, reportes, umbral, confirmado: reportes >= umbral };
      }
      case 'comunidad-impacto':
        await llamar('registrar_impacto', { p_org: org, p_remitente: remitente, p_usuario: usuario, p_umbral: umbral });
        return { ok: true };
      case 'comunidad-confirmados': {
        const c = _cacheConfirmados.get(org);
        if (c && c.hasta > Date.now()) return { ok: true, huellas: c.huellas };
        const crudo = await llamar('confirmados', { p_org: org, p_umbral: umbral });
        // PostgREST puede devolver ["hex"] o [{ confirmados: "hex" }] según la versión.
        const huellas = (Array.isArray(crudo) ? crudo : []).map(function (x) {
          return typeof x === 'string' ? x : Object.values(x || {})[0];
        }).filter(function (h) { return typeof h === 'string'; });
        _cacheConfirmados.set(org, { hasta: Date.now() + COMUNIDAD_CACHE_MS, huellas });
        return { ok: true, huellas };
      }
      case 'comunidad-huella':
        return { ok: true, huella: await huellaSHA256(org, m.email) };
      case 'comunidad-kpis': {
        const k = await llamar('kpis', { p_org: org, p_usuario: usuario, p_umbral: umbral });
        return { ok: true, ...k };
      }
      default:
        return { ok: false, error: 'tipo-desconocido' };
    }
  } catch (e) {
    return { ok: false, error: 'red', detalle: (e && e.message) || String(e) };
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { huellaSHA256, configValida, rpc, manejarComunidad };
}
