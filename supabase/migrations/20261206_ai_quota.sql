-- 1.6.20 (H-4): cupo diario de la IA gratuita compartido entre instancias del servidor.
-- Antes se contaba en la memoria de cada instancia de Vercel; con varias, el cupo real era mayor al anunciado.
-- Se guarda solo un hash corto de la persona y de la IP (nunca en claro), y se borra lo de hace más de 7 días.
-- Solo la API (clave secreta) puede usar estas funciones: la clave pública no puede gastar ni devolver cupo.

create table if not exists public.ai_quota (
  day  date    not null,
  key  text    not null,          -- 'u:<hash>', 'ip:<hash>' o 'total'
  used integer not null default 0 check (used >= 0),
  primary key (day, key)
);

alter table public.ai_quota enable row level security;  -- sin políticas: nadie con clave pública la lee ni escribe
revoke all on table public.ai_quota from anon, authenticated;

-- Descuenta 1 consulta si quedan en los tres cupos. Devuelve lo que queda, o -1 si alguno está agotado.
create or replace function public.oportia_ai_consume(
  p_day date, p_user text, p_ip text, p_user_limit int, p_ip_limit int, p_total_limit int
) returns integer
language plpgsql security definer set search_path = public as $$
declare
  t int; u int; i int;
begin
  insert into ai_quota (day, key) values (p_day, 'total'), (p_day, p_user), (p_day, p_ip)
    on conflict do nothing;
  -- Siempre en el mismo orden (total, persona, IP) para que dos peticiones no se bloqueen entre sí.
  select used into t from ai_quota where day = p_day and key = 'total' for update;
  select used into u from ai_quota where day = p_day and key = p_user for update;
  select used into i from ai_quota where day = p_day and key = p_ip for update;
  if u >= p_user_limit or i >= p_ip_limit or t >= p_total_limit then
    return -1;
  end if;
  update ai_quota set used = used + 1 where day = p_day and key in ('total', p_user, p_ip);
  delete from ai_quota where day < p_day - 7;
  return greatest(0, least(p_user_limit - u - 1, p_ip_limit - i - 1, p_total_limit - t - 1));
end $$;

-- Lo que queda, sin descontar.
create or replace function public.oportia_ai_remaining(
  p_day date, p_user text, p_ip text, p_user_limit int, p_ip_limit int, p_total_limit int
) returns integer
language sql stable security definer set search_path = public as $$
  select greatest(0, least(
    p_user_limit  - coalesce((select used from ai_quota where day = p_day and key = p_user), 0),
    p_ip_limit    - coalesce((select used from ai_quota where day = p_day and key = p_ip), 0),
    p_total_limit - coalesce((select used from ai_quota where day = p_day and key = 'total'), 0)
  ));
$$;

-- Devuelve 1 consulta (cuando la falla fue de Google y no de la persona).
create or replace function public.oportia_ai_refund(
  p_day date, p_user text, p_ip text, p_user_limit int, p_ip_limit int, p_total_limit int
) returns integer
language plpgsql security definer set search_path = public as $$
begin
  update ai_quota set used = used - 1
    where day = p_day and key in ('total', p_user, p_ip) and used > 0;
  return public.oportia_ai_remaining(p_day, p_user, p_ip, p_user_limit, p_ip_limit, p_total_limit);
end $$;

revoke all on function public.oportia_ai_consume(date, text, text, int, int, int) from public, anon, authenticated;
revoke all on function public.oportia_ai_remaining(date, text, text, int, int, int) from public, anon, authenticated;
revoke all on function public.oportia_ai_refund(date, text, text, int, int, int) from public, anon, authenticated;
grant execute on function public.oportia_ai_consume(date, text, text, int, int, int) to service_role;
grant execute on function public.oportia_ai_remaining(date, text, text, int, int, int) to service_role;
grant execute on function public.oportia_ai_refund(date, text, text, int, int, int) to service_role;
