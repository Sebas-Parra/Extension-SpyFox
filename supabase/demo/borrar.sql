-- SpyFox · borra los datos de demostración creados por sembrar.sql
-- Solo elimina filas cuyas huellas empiezan con "de30de30" (miembros,
-- remitentes y usuarios inventados). Los reportes reales no se tocan.
--
-- Uso: supabase db query --remote -f supabase/demo/borrar.sql

begin;
delete from public.impactos where remitente like 'de30de30%' or usuario like 'de30de30%';
delete from public.reportes where remitente like 'de30de30%' or usuario like 'de30de30%';
delete from public.miembros where usuario like 'de30de30%';
commit;

select
  (select count(*) from public.miembros where usuario like 'de30de30%') as miembros_demo,
  (select count(*) from public.reportes where remitente like 'de30de30%' or usuario like 'de30de30%') as reportes_demo,
  (select count(*) from public.impactos where remitente like 'de30de30%' or usuario like 'de30de30%') as impactos_demo;
