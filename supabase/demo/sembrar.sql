-- SpyFox · datos de demostración para la pestaña "Comunidad" del popup
-- ---------------------------------------------------------------------
-- Inventa una comunidad creíble en la organización espe.edu.ec:
--   ~1.284 miembros, 46 cuentas confirmadas como Engaño, 20 pendientes,
--   ~3.900 ataques frenados, y los KPIs personales de la cuenta que presenta.
--
-- Todas las huellas inventadas empiezan con "de30de30" para poder borrarlas
-- con borrar.sql sin tocar datos reales (una huella real que empiece así
-- tiene una probabilidad de 1 en 4.000 millones).
--
-- Uso (desde la raíz del repo):
--   sed "s/__PRESENTADOR__/tu.correo@espe.edu.ec/" supabase/demo/sembrar.sql > /tmp/s.sql
--   supabase db query --remote -f /tmp/s.sql
--
-- Es idempotente: ejecutarlo dos veces no duplica filas.

begin;

-- Huella inventada: prefijo de demo + 56 caracteres derivados de una etiqueta
create or replace function pg_temp.huella_demo(etiqueta text) returns text
language sql immutable as
$$ select 'de30de30' || substr(encode(sha256(convert_to(etiqueta, 'UTF8')), 'hex'), 9) $$;

-- Huella real de la cuenta que presenta (igual que comunidad.js: SHA-256 de "org|email")
create or replace function pg_temp.presentador() returns text
language sql immutable as
$$ select encode(sha256(convert_to('espe.edu.ec|' || lower(trim('__PRESENTADOR__')), 'UTF8')), 'hex') $$;

-- 1) Miembros con SpyFox (última conexión repartida en los últimos 30 días)
insert into public.miembros (org, usuario, last_seen)
select 'espe.edu.ec', pg_temp.huella_demo('miembro-' || n),
       now() - ((n % 30) || ' days')::interval - ((n % 24) || ' hours')::interval
from generate_series(1, 1284) as n
on conflict (org, usuario) do nothing;

insert into public.miembros (org, usuario, last_seen)
values ('espe.edu.ec', pg_temp.presentador(), now())
on conflict (org, usuario) do update set last_seen = now();

-- 2) Reportes: 46 remitentes confirmados (de 2 a 61 reportes cada uno)
insert into public.reportes (org, remitente, usuario, created_at)
select 'espe.edu.ec', pg_temp.huella_demo('remitente-' || i),
       pg_temp.huella_demo('miembro-' || (((i * 101 + j * 17) % 1284) + 1)),
       now() - (((i + j) % 28) || ' days')::interval
from generate_series(1, 46) as i,
     lateral generate_series(1, 2 + (i * 37 % 60)) as j
on conflict do nothing;

--    20 remitentes con un solo reporte (pendientes de confirmación)
insert into public.reportes (org, remitente, usuario, created_at)
select 'espe.edu.ec', pg_temp.huella_demo('remitente-' || i),
       pg_temp.huella_demo('miembro-' || (((i * 61) % 1284) + 1)),
       now() - ((i % 6) || ' days')::interval
from generate_series(47, 66) as i
on conflict do nothing;

--    La cuenta que presenta reportó 12 de las confirmadas y 2 pendientes
insert into public.reportes (org, remitente, usuario, created_at)
select 'espe.edu.ec', pg_temp.huella_demo('remitente-' || i), pg_temp.presentador(),
       now() - ((i * 2) || ' days')::interval
from (select generate_series(1, 12) as i union all select 67 union all select 68) as s
on conflict do nothing;

-- 3) Ataques frenados: miembros que abrieron correos de cuentas ya confirmadas
--    (sin contar a quienes las reportaron). Las 12 que reportó quien presenta
--    llegan a un grupo de ~320 compañeros, el resto a toda la comunidad.
insert into public.impactos (org, remitente, usuario, created_at)
select 'espe.edu.ec', r, u, now() - (((i + j) % 21) || ' days')::interval
from (
  select i, j,
         pg_temp.huella_demo('remitente-' || i) as r,
         pg_temp.huella_demo('miembro-' || (case
           when i <= 12 then ((j * 7 + i * 3) % 320) + 1
           else ((i * 53 + j * 29) % 1284) + 1 end)) as u
  from generate_series(1, 46) as i, generate_series(1, 85) as j
) as x
where not exists (
  select 1 from public.reportes p
  where p.org = 'espe.edu.ec' and p.remitente = x.r and p.usuario = x.u
)
on conflict do nothing;

commit;

-- Resultado: lo mismo que verá el popup de quien presenta
select public.kpis('espe.edu.ec', pg_temp.presentador(), 2) as kpis;
