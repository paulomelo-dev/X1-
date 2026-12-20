create table profiles(id uuid primary key,riot text,elo text,ver boolean default false,pts jsonb default '{}',w int default 0,l int default 0,titles int default 0,champs int default 0,joined jsonb default '[]',dv int default 0,is_admin boolean default false,puuid text,icon_target int,created_at timestamptz default now());
create table tournaments(id text primary key,data jsonb not null,created_at timestamptz default now());
create table settings(key text primary key,value jsonb);
alter table profiles enable row level security;alter table tournaments enable row level security;alter table settings enable row level security;
create function is_admin() returns boolean language sql security definer set search_path=public as $$select coalesce((select is_admin from profiles where id=auth.uid()),false)$$;
create function guard() returns trigger language plpgsql security definer set search_path=public as $$
begin
if auth.uid() is null or is_admin() then return new; end if;
if tg_op='INSERT' then new.is_admin=false;new.ver=false;new.pts='{}';new.w=0;new.l=0;new.titles=0;new.champs=0;new.dv=0;new.puuid=null;new.icon_target=null;
else new.is_admin=old.is_admin;new.pts=old.pts;new.w=old.w;new.l=old.l;new.titles=old.titles;new.champs=old.champs;new.dv=old.dv;new.puuid=old.puuid;new.icon_target=old.icon_target;
new.ver=case when new.riot is distinct from old.riot or new.elo is distinct from old.elo then false else old.ver end;
end if;return new;end $$;
create trigger guard_profiles before insert or update on profiles for each row execute function guard();
create policy p_sel on profiles for select to anon,authenticated using(true);
create policy p_ins on profiles for insert to authenticated with check(id=auth.uid() or is_admin());
create policy p_upd on profiles for update to authenticated using(id=auth.uid() or is_admin());
create policy p_del on profiles for delete to authenticated using(is_admin());
create policy t_sel on tournaments for select to anon,authenticated using(true);
create policy t_all on tournaments for all to authenticated using(is_admin()) with check(is_admin());
create policy s_sel on settings for select to anon,authenticated using(true);
create policy s_all on settings for all to authenticated using(is_admin()) with check(is_admin());
-- DEPOIS de criar sua conta no app, rode esta linha trocando o e-mail:
-- insert into profiles(id,riot,elo,is_admin) select id,'Admin#BR1','Ouro',true from auth.users where email='SEU@EMAIL.COM' on conflict(id) do update set is_admin=true;

-- DESAFIOS ENTRE JOGADORES (se você já rodou o setup antes, rode só este bloco):
create table if not exists challenges(id text primary key,data jsonb not null,created_at timestamptz default now());
alter table challenges enable row level security;
create policy c_sel on challenges for select to anon,authenticated using(true);
create policy c_ins on challenges for insert to authenticated with check((data->>'from')=auth.uid()::text);
create policy c_upd on challenges for update to authenticated using((data->>'to')=auth.uid()::text or is_admin());
create policy c_del on challenges for delete to authenticated using(is_admin());

-- SÓ E-MAILS REAIS DE PROVEDORES CONHECIDOS (rode este bloco também):
create or replace function check_email() returns trigger language plpgsql as $$
begin if new.email !~* '@(gmail\.com|hotmail\.com(\.br)?|outlook\.com(\.br)?|live\.com|yahoo\.com(\.br)?|icloud\.com|uol\.com\.br|bol\.com\.br|terra\.com\.br|msn\.com)$' then raise exception 'Use um e-mail Gmail, Hotmail, Outlook ou Yahoo.'; end if; return new; end $$;
create trigger check_email before insert on auth.users for each row execute function check_email();

-- TIMES 5v5 (rode só este bloco no SQL Editor do Supabase):
create table if not exists teams(id text primary key,data jsonb not null,created_at timestamptz default now());
alter table teams enable row level security;
drop policy if exists tm_sel on teams;
drop policy if exists tm_ins on teams;
drop policy if exists tm_upd on teams;
drop policy if exists tm_del on teams;
create policy tm_sel on teams for select to anon,authenticated using(true);
create policy tm_ins on teams for insert to authenticated with check(is_admin());
create policy tm_upd on teams for update to authenticated using(is_admin()) with check(is_admin());
create policy tm_del on teams for delete to authenticated using(is_admin());
-- Leitura pública; escrita direta só admin. Criar/convidar/inscrever passa
-- pela API (api/team.js) com a service key, que valida capitão e elenco.
grant select on teams to anon, authenticated;
grant select, insert, update, delete on teams to service_role;

-- ACESSOS DAS TABELAS (rode este bloco também; sem ele a API recebe 403):
grant select on profiles, tournaments, settings, challenges, teams to anon, authenticated;
grant select, insert, update, delete on profiles, tournaments, settings, challenges, teams to service_role;

-- ITENS 1-7 (2026-12-15): desafio entre times, trava de elo, palpites,
-- conquistas, clip da semana, forma/rivalidade e temporadas de 6 meses.
-- NENHUMA tabela nova: desafio de time mora em challenges (data.team=1),
-- palpites dentro do campeonato (data.palpites), clips/temporada em
-- settings ('clips'/'season'). Escrita só pelas APIs (api/team.js e
-- api/social.js) com service key validando o login — por isso os grants
-- acima precisam estar rodados (sem eles a API recebe 403).

-- BYE AUTOMATICO + EDITAR FAIXA DE ELO + ITENS 8-10 (2026-12-19):
-- sorteio ao vivo (so animacao da chave real), indique um amigo e
-- campeao main. NENHUMA tabela/coluna nova e NENHUM SQL pra rodar:
-- mains/refs/credited/counts moram em settings (chave 'social'),
-- escrita so por api/social.js com service key validando o login.
