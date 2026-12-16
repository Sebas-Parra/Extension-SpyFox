// SpyFox · configuración de la red comunitaria (ver supabase/schema.sql).
// Si supabaseUrl o supabaseAnonKey están vacíos, la extensión funciona solo en local.
const SPYFOX_CONFIG = { supabaseUrl: 'https://pfzlktozuvcoqgjkxnib.supabase.co', supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBmemxrdG96dXZjb3Fnamt4bmliIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTczODkwMzEsImV4cCI6MjExMjk2NTAzMX0.dK28SQJZUQhRSycVU3reFuJ-I7hVJbSf_IIY4uEKg3c', umbral: 2, minMiembrosKpis: 2 };
if (typeof self !== 'undefined') self.SPYFOX_CONFIG = SPYFOX_CONFIG;
