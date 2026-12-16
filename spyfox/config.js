// SpyFox · configuración de la red comunitaria (ver supabase/schema.sql).
// Si supabaseUrl o supabaseAnonKey están vacíos, la extensión funciona solo en local.
const SPYFOX_CONFIG = { supabaseUrl: '', supabaseAnonKey: '', umbral: 2, minMiembrosKpis: 2 };
if (typeof self !== 'undefined') self.SPYFOX_CONFIG = SPYFOX_CONFIG;
