-- SpyFox · red comunitaria · esquema de Supabase
-- ---------------------------------------------------------------
-- Pasos:
--   1. Crea un proyecto gratuito en https://supabase.com.
--   2. Abre "SQL Editor", pega este archivo completo y ejecútalo.
--   3. En Project Settings > API copia la "Project URL" y la clave "anon public"
--      en spyfox/config.js (supabaseUrl y supabaseAnonKey).
--
-- Privacidad: solo se guardan huellas SHA-256 (hex de 64 caracteres) de correos,
-- nunca correos, asuntos, cuerpos ni nombres. Las tablas tienen RLS activado y
-- SIN políticas: la clave anon no puede leer ni escribir tablas directamente,
-- solo ejecutar las funciones RPC de abajo (SECURITY DEFINER).

create table if not exists public.miembros (
  org text not null,
  usuario text not null,
  last_seen timestamptz not null default now(),
  primary key (org, usuario)
);

create table if not exists public.reportes (
  org text not null,
  remitente text not null,
  usuario text not null,
  created_at timestamptz not null default now(),
  primary key (org, remitente, usuario)
);

create table if not exists public.impactos (
  org text not null,
  remitente text not null,
  usuario text not null,
  created_at timestamptz not null default now(),
  primary key (org, remitente, usuario)
);

alter table public.miembros enable row level security;
alter table public.reportes enable row level security;
alter table public.impactos enable row level security;
-- Sin políticas a propósito: anon y authenticated no tienen acceso directo.
revoke all on public.miembros, public.reportes, public.impactos from anon, authenticated, public;

-- Validaciones compartidas
create or replace function public._sf_huella_ok(p text) returns boolean
language sql immutable set search_path = public as
$$ select p is not null and p ~ '^[0-9a-f]{64}$' $$;

create or replace function public._sf_org_ok(p text) returns boolean
language sql immutable set search_path = public as
$$ select p is not null and length(p) between 1 and 253 $$;

create or replace function public._sf_validar(p_org text, p_a text, p_b text, p_umbral int)
returns void language plpgsql immutable set search_path = public as $$
begin
  if not public._sf_org_ok(p_org) then raise exception 'org invalida'; end if;
  if p_a is not null and not public._sf_huella_ok(p_a) then raise exception 'huella invalida'; end if;
  if p_b is not null and not public._sf_huella_ok(p_b) then raise exception 'huella invalida'; end if;
  if p_umbral is not null and (p_umbral < 1 or p_umbral > 50) then raise exception 'umbral invalido'; end if;
end $$;

create or replace function public.registrar_miembro(p_org text, p_usuario text)
returns integer language plpgsql security definer set search_path = public as $$
begin
  perform public._sf_validar(p_org, p_usuario, null, null);
  if p_usuario is null then raise exception 'huella invalida'; end if;
  insert into public.miembros (org, usuario, last_seen) values (p_org, p_usuario, now())
    on conflict (org, usuario) do update set last_seen = now();
  return (select count(*)::int from public.miembros where org = p_org);
end $$;

create or replace function public.reportar(p_org text, p_remitente text, p_usuario text)
returns integer language plpgsql security definer set search_path = public as $$
begin
  perform public._sf_validar(p_org, p_remitente, p_usuario, null);
  if p_remitente is null or p_usuario is null then raise exception 'huella invalida'; end if;
  insert into public.reportes (org, remitente, usuario) values (p_org, p_remitente, p_usuario)
    on conflict do nothing;
  return (select count(distinct usuario)::int from public.reportes
          where org = p_org and remitente = p_remitente);
end $$;

create or replace function public.contar_reportes(p_org text, p_remitente text)
returns integer language plpgsql security definer set search_path = public as $$
begin
  perform public._sf_validar(p_org, p_remitente, null, null);
  if p_remitente is null then raise exception 'huella invalida'; end if;
  return (select count(distinct usuario)::int from public.reportes
          where org = p_org and remitente = p_remitente);
end $$;

-- Solo cuenta si el remitente está confirmado (>= umbral reportes) y el usuario
-- no es uno de quienes lo reportaron. Devuelve true si el impacto quedó registrado.
create or replace function public.registrar_impacto(p_org text, p_remitente text, p_usuario text, p_umbral int)
returns boolean language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  perform public._sf_validar(p_org, p_remitente, p_usuario, p_umbral);
  if p_remitente is null or p_usuario is null or p_umbral is null then raise exception 'parametros invalidos'; end if;
  select count(distinct usuario) into n from public.reportes where org = p_org and remitente = p_remitente;
  if n < p_umbral then return false; end if;
  if exists (select 1 from public.reportes where org = p_org and remitente = p_remitente and usuario = p_usuario) then
    return false;
  end if;
  insert into public.impactos (org, remitente, usuario) values (p_org, p_remitente, p_usuario)
    on conflict do nothing;
  return true;
end $$;

create or replace function public.confirmados(p_org text, p_umbral int)
returns setof text language plpgsql security definer set search_path = public as $$
begin
  perform public._sf_validar(p_org, null, null, p_umbral);
  if p_umbral is null then raise exception 'umbral invalido'; end if;
  return query
    select r.remitente from public.reportes r where r.org = p_org
    group by r.remitente having count(distinct r.usuario) >= p_umbral;
end $$;

create or replace function public.kpis(p_org text, p_usuario text, p_umbral int)
returns json language plpgsql security definer set search_path = public as $$
declare res json;
begin
  perform public._sf_validar(p_org, p_usuario, null, p_umbral);
  if p_usuario is null or p_umbral is null then raise exception 'parametros invalidos'; end if;
  with conf as (
    select remitente from public.reportes where org = p_org
    group by remitente having count(distinct usuario) >= p_umbral
  ), mios as (
    select remitente from public.reportes where org = p_org and usuario = p_usuario
  )
  select json_build_object(
    'misReportes', (select count(*) from mios),
    'misConfirmados', (select count(*) from mios where remitente in (select remitente from conf)),
    'protegidos', (select count(distinct i.usuario) from public.impactos i
                   where i.org = p_org and i.remitente in (select remitente from mios)
                     and i.remitente in (select remitente from conf)),
    'ataquesFrenados', (select count(*) from public.impactos where org = p_org),
    'cuentasEtiquetadas', (select count(*) from conf),
    'miembros', (select count(*) from public.miembros where org = p_org)
  ) into res;
  return res;
end $$;

-- Permisos: solo las funciones públicas de la API, nunca los helpers.
revoke execute on function public._sf_huella_ok(text), public._sf_org_ok(text),
  public._sf_validar(text, text, text, int) from public, anon, authenticated;
revoke execute on function public.registrar_miembro(text, text),
  public.reportar(text, text, text), public.contar_reportes(text, text),
  public.registrar_impacto(text, text, text, int), public.confirmados(text, int),
  public.kpis(text, text, int) from public;
grant execute on function public.registrar_miembro(text, text),
  public.reportar(text, text, text), public.contar_reportes(text, text),
  public.registrar_impacto(text, text, text, int), public.confirmados(text, int),
  public.kpis(text, text, int) to anon;
