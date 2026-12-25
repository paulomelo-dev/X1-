// Times 5v5 — Caverna League.
//
// COMO FUNCIONA:
// - Capitão cria o time (create), convida por Riot ID (invite), convidado
//   aceita/recusa (accept/decline). Elenco: 5 titulares + até 2 reservas (máx 7).
// - Jogador só pode estar em 1 time. Capitão inscreve o time em campeonato
//   5v5 aberto (joinT, elenco mínimo 5) e pode tirar (leaveT).
// - Ranking é DO TIME: começa com 1000 pts (pontos aplicados em api/report.js).
//
// SEGURANÇA:
// - Toda ação exige o token de login do Supabase; quem é o jogador vem do
//   token, nunca do navegador. A tabela teams tem RLS: leitura pública,
//   escrita só admin — as escritas reais passam por aqui com a service key,
//   que fica só nas variáveis de ambiente da Vercel.
const SU = process.env.SUPABASE_URL, SK = process.env.SUPABASE_SERVICE_KEY;
const MAX_ROSTER = 7, MIN_ROSTER = 5;
const ST = require('./_strikes');
const H = { apikey: SK, Authorization: 'Bearer ' + SK, 'Content-Type': 'application/json' };

const rows = async path => {
  const r = await fetch(SU + '/rest/v1/' + path, { headers: H });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error('Banco indisponível (' + r.status + (j && j.message ? ': ' + j.message : '') + ').');
  return j || [];
};
const allTeams = async () => {
  const j = await rows('teams?select=id,data');
  const o = {};
  for (const r of j) o[r.id] = r.data;
  return o;
};
const saveTeam = (id, data) => fetch(`${SU}/rest/v1/teams?id=eq.${encodeURIComponent(id)}`, {
  method: 'PATCH', headers: H, body: JSON.stringify({ data })
});
const teamOf = (teams, uid) => Object.entries(teams).find(([, t]) => (t.members || []).includes(uid)) || null;


// ---- Desafio entre times (capitão x capitão, MD1 no Nexus) ----
// Guardado na tabela challenges com data.team=1 (from/to = ids dos times).
// Capitão vencedor reporta com print da tela final; o outro confirma ou
// contesta em 10 min (silêncio confirma, via chalTick). Contestação vai
// pro Admin. Pontos Elo K=32 no ranking de times, igual ao 5v5.
const CONFIRM_MS = 10 * 60 * 1000;
const allChals = async () => {
  const j = await rows('challenges?select=id,data');
  return j.map(r => ({ id: r.id, ...r.data })).filter(c => c.team);
};
const saveChal = (id, data) => fetch(`${SU}/rest/v1/challenges?id=eq.${encodeURIComponent(id)}`, {
  method: 'PATCH', headers: H, body: JSON.stringify({ data })
});
async function uploadPrint(chalId, b64) {
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < 1000 || buf.length > 3 * 1024 * 1024) throw new Error('Print inválido ou muito grande.');
  await fetch(`${SU}/storage/v1/bucket`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ id: 'prints', name: 'prints', public: true })
  }).catch(() => {});
  const path = `chal-${chalId}-${Date.now()}.jpg`;
  const r = await fetch(`${SU}/storage/v1/object/prints/${path}`, {
    method: 'POST',
    headers: { apikey: SK, Authorization: 'Bearer ' + SK, 'Content-Type': 'image/jpeg', 'x-upsert': 'true' },
    body: buf
  });
  if (!r.ok) throw new Error('Falha ao guardar o print (' + r.status + ').');
  return `${SU}/storage/v1/object/public/prints/${path}`;
}
async function applyTeamChal(teams, c, sa, sb) {
  const w = sa > sb ? c.from : c.to, lo = sa > sb ? c.to : c.from;
  const tw = teams[w], tl = teams[lo];
  let dW = 0, dL = 0;
  if (tw && tl) {
    const ra = tw.pts || 1000, rb = tl.pts || 1000;
    const ea = 1 / (1 + 10 ** ((rb - ra) / 400));
    const nA = Math.round(ra + 32 * (1 - ea));
    const nB = Math.max(0, Math.round(rb - 32 * (1 - ea)));
    dW = nA - ra; dL = nB - rb;
    tw.pts = nA; tw.w = (tw.w || 0) + 1;
    tl.pts = nB; tl.l = (tl.l || 0) + 1;
    await saveTeam(w, tw);
    await saveTeam(lo, tl);
  }
  const { id, ...data } = c;
  await saveChal(id, { ...data, st: 'done', w, sa, sb, dW, dL, rep: undefined, end: Date.now() });
  return { id, w };
}

module.exports = async (req, res) => {
  try {
    if (!SU || !SK) return res.status(501).json({ error: 'Times ainda não configurados na Vercel (SUPABASE_URL / SUPABASE_SERVICE_KEY).' });
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método inválido' });
    const tk = (req.headers.authorization || '').replace('Bearer ', '');
    const ur = await fetch(SU + '/auth/v1/user', { headers: { apikey: SK, Authorization: 'Bearer ' + tk } });
    if (!ur.ok) return res.status(401).json({ error: 'Faça login novamente.' });
    const uid = (await ur.json()).id;
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const act = b.action;
    const teams = await allTeams();
    const mine = teamOf(teams, uid);

    // time está num campeonato 5v5 em andamento? elenco fica travado
    const locked = async teamId => {
      const j = await rows('tournaments?select=id,data');
      return j.some(r => r.data && r.data.mode === '5v5' && r.data.status === 'run' &&
        ((r.data.teams || []).includes(teamId) || (r.data.m || []).some(m => m.a === teamId || m.b === teamId)));
    };

    if (act === 'create') {
      const name = String(b.name || '').trim(), tag = String(b.tag || '').trim().toUpperCase();
      if (name.length < 3 || name.length > 30) return res.status(400).json({ error: 'Nome do time precisa ter de 3 a 30 caracteres.' });
      if (!/^[A-Z0-9]{2,5}$/.test(tag)) return res.status(400).json({ error: 'Tag precisa ter de 2 a 5 letras/números (ex.: CV5).' });
      if (mine) return res.status(400).json({ error: 'Você já está no time ' + mine[1].name + '. Saia dele antes de criar outro.' });
      const dup = Object.values(teams).some(t => (t.name || '').toLowerCase() === name.toLowerCase() || (t.tag || '').toUpperCase() === tag);
      if (dup) return res.status(400).json({ error: 'Já existe um time com esse nome ou essa tag.' });
      const id = 'tm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
      const data = { name, tag, cap: uid, members: [uid], invites: [], pts: 1000, w: 0, l: 0, titles: 0, at: Date.now() };
      const r = await fetch(SU + '/rest/v1/teams', { method: 'POST', headers: H, body: JSON.stringify({ id, data }) });
      if (!r.ok) throw new Error('Não consegui criar o time (' + r.status + ').');
      return res.json({ ok: true, teamId: id });
    }

    const teamId = String(b.teamId || (mine && mine[0]) || '');
    const team = teams[teamId];

    if (act === 'invite') {
      if (!team) return res.status(404).json({ error: 'Time não encontrado.' });
      if (team.cap !== uid) return res.status(403).json({ error: 'Só o capitão convida jogadores.' });
      if (await locked(teamId)) return res.status(400).json({ error: 'Elenco travado: o time está num campeonato em andamento.' });
      const riot = String(b.riot || '').trim();
      if (!riot) return res.status(400).json({ error: 'Informe o Riot ID do jogador (Nome#TAG).' });
      const profs = await rows('profiles?select=id,riot');
      const p = profs.find(x => (x.riot || '').toLowerCase() === riot.toLowerCase());
      if (!p) return res.status(404).json({ error: 'Nenhum jogador com esse Riot ID no site. Ele precisa criar conta e perfil primeiro.' });
      if ((team.members || []).includes(p.id)) return res.status(400).json({ error: 'Esse jogador já está no seu time.' });
      if ((team.invites || []).includes(p.id)) return res.status(400).json({ error: 'Esse jogador já tem convite pendente pro seu time.' });
      const other = teamOf(teams, p.id);
      if (other) return res.status(400).json({ error: 'Esse jogador já está no time ' + other[1].name + '.' });
      if ((team.members || []).length >= MAX_ROSTER) return res.status(400).json({ error: 'Elenco cheio (máx ' + MAX_ROSTER + ': 5 titulares + 2 reservas).' });
      if ((team.members || []).length + (team.invites || []).length >= MAX_ROSTER + 5)
        return res.status(400).json({ error: 'Muitos convites pendentes. Espere as respostas antes de convidar mais gente.' });
      team.invites = [...(team.invites || []), p.id];
      await saveTeam(teamId, team);
      return res.json({ ok: true });
    }

    if (act === 'accept' || act === 'decline') {
      if (!team) return res.status(404).json({ error: 'Time não encontrado.' });
      if (!(team.invites || []).includes(uid)) return res.status(400).json({ error: 'Você não tem convite pendente pra esse time.' });
      team.invites = team.invites.filter(x => x !== uid);
      if (act === 'accept') {
        if (mine) return res.status(400).json({ error: 'Você já está no time ' + mine[1].name + '. Saia dele antes de entrar em outro.' });
        if ((team.members || []).length >= MAX_ROSTER) return res.status(400).json({ error: 'Elenco cheio (máx ' + MAX_ROSTER + ').' });
        if (await locked(teamId)) return res.status(400).json({ error: 'Elenco travado: o time está num campeonato em andamento.' });
        team.members = [...(team.members || []), uid];
      }
      await saveTeam(teamId, team);
      return res.json({ ok: true });
    }

    if (act === 'leave') {
      if (!team || !(team.members || []).includes(uid)) return res.status(400).json({ error: 'Você não está nesse time.' });
      // último membro saindo: o time se apaga sozinho (não fica time vazio)
      if ((team.members || []).length === 1) {
        const j = await rows('tournaments?select=id,data');
        const busy = j.some(r => r.data && r.data.mode === '5v5' && r.data.status !== 'done' &&
          ((r.data.teams || []).includes(teamId) || (r.data.m || []).some(m => m.a === teamId || m.b === teamId)));
        if (busy) return res.status(400).json({ error: 'O time está inscrito num campeonato aberto ou em andamento. Tire a inscrição (ou espere acabar) antes de sair.' });
        const r = await fetch(`${SU}/rest/v1/teams?id=eq.${encodeURIComponent(teamId)}`, { method: 'DELETE', headers: H });
        if (!r.ok) throw new Error('Não consegui apagar o time (' + r.status + ').');
        return res.json({ ok: true, deleted: true });
      }
      if (team.cap === uid) return res.status(400).json({ error: 'Capitão não sai do time: passe a capitania pra outro jogador antes (ou exclua o time).' });
      if (await locked(teamId)) return res.status(400).json({ error: 'Elenco travado: o time está num campeonato em andamento.' });
      team.members = team.members.filter(x => x !== uid);
      await saveTeam(teamId, team);
      return res.json({ ok: true });
    }

    if (act === 'remove') {
      if (!team) return res.status(404).json({ error: 'Time não encontrado.' });
      if (team.cap !== uid) return res.status(403).json({ error: 'Só o capitão remove jogadores.' });
      const target = String(b.userId || '');
      if (target === uid) return res.status(400).json({ error: 'Você é o capitão: pra acabar com o time, exclua ele.' });
      if (!(team.members || []).includes(target)) return res.status(400).json({ error: 'Esse jogador não está no seu time.' });
      if (await locked(teamId)) return res.status(400).json({ error: 'Elenco travado: o time está num campeonato em andamento.' });
      team.members = team.members.filter(x => x !== target);
      await saveTeam(teamId, team);
      return res.json({ ok: true });
    }

    if (act === 'transfer') {
      if (!team) return res.status(404).json({ error: 'Time não encontrado.' });
      if (team.cap !== uid) return res.status(403).json({ error: 'Só o capitão passa a capitania.' });
      const target = String(b.userId || '');
      if (target === uid) return res.status(400).json({ error: 'Você já é o capitão.' });
      if (!(team.members || []).includes(target)) return res.status(400).json({ error: 'Esse jogador não está no seu time.' });
      team.cap = target;
      await saveTeam(teamId, team);
      return res.json({ ok: true });
    }

    if (act === 'delete') {
      if (!team) return res.status(404).json({ error: 'Time não encontrado.' });
      if (team.cap !== uid) return res.status(403).json({ error: 'Só o capitão exclui o time.' });
      const j = await rows('tournaments?select=id,data');
      const busy = j.some(r => r.data && r.data.mode === '5v5' && r.data.status !== 'done' &&
        ((r.data.teams || []).includes(teamId) || (r.data.m || []).some(m => m.a === teamId || m.b === teamId)));
      if (busy) return res.status(400).json({ error: 'O time está inscrito num campeonato aberto ou em andamento. Tire a inscrição (ou espere acabar) antes de excluir.' });
      const r = await fetch(`${SU}/rest/v1/teams?id=eq.${encodeURIComponent(teamId)}`, { method: 'DELETE', headers: H });
      if (!r.ok) throw new Error('Não consegui excluir o time (' + r.status + ').');
      return res.json({ ok: true });
    }

    if (act === 'joinT' || act === 'leaveT') {
      if (!mine) return res.status(400).json({ error: 'Você ainda não tem time. Crie um em Meu perfil → Meu time.' });
      const [myTeamId, myTeam] = mine;
      if (myTeam.cap !== uid) return res.status(403).json({ error: 'Só o capitão inscreve ou tira o time do campeonato.' });
      const tid = String(b.tid || '');
      const j = await rows(`tournaments?id=eq.${encodeURIComponent(tid)}&select=data`);
      const t = j[0] && j[0].data;
      if (!t) return res.status(404).json({ error: 'Campeonato não encontrado.' });
      if (t.mode !== '5v5') return res.status(400).json({ error: 'Esse campeonato é X1, não 5v5.' });
      if (t.status !== 'open') return res.status(400).json({ error: 'Inscrições fechadas pra esse campeonato.' });
      t.teams = t.teams || [];
      if (act === 'joinT') {
        if (t.teams.includes(myTeamId)) return res.status(400).json({ error: 'Seu time já está inscrito.' });
        const sdb = { getSetting: async k => { const j = await rows(`settings?key=eq.${encodeURIComponent(k)}&select=value`); return j[0] ? j[0].value : null; } };
        const blk = ST.bloqueio(t, await ST.getRec(sdb, uid), Date.now());
        if (blk) return res.status(403).json({ error: blk });
        if ((myTeam.members || []).length < MIN_ROSTER)
          return res.status(400).json({ error: 'Elenco incompleto: precisa de pelo menos ' + MIN_ROSTER + ' jogadores (vocês têm ' + (myTeam.members || []).length + '). Convide mais gente em Meu perfil → Meu time.' });
        if (t.size && t.teams.length >= t.size) return res.status(400).json({ error: 'Vagas esgotadas — ' + t.teams.length + '/' + t.size + ' times inscritos.' });
        t.teams.push(myTeamId);
      } else {
        if (!t.teams.includes(myTeamId)) return res.status(400).json({ error: 'Seu time não está inscrito nesse campeonato.' });
        t.teams = t.teams.filter(x => x !== myTeamId);
        if (t.paid) delete t.paid[myTeamId];
      }
      const r = await fetch(`${SU}/rest/v1/tournaments?id=eq.${encodeURIComponent(tid)}`, {
        method: 'PATCH', headers: H, body: JSON.stringify({ data: t })
      });
      if (!r.ok) throw new Error('Não consegui salvar a inscrição (' + r.status + ').');
      return res.json({ ok: true });
    }


    // ---- desafio entre times ----
    if (act && act.startsWith('chal')) {
      const chals = await allChals();
      const myCapTeam = mine && mine[1].cap === uid ? mine : null;

      if (act === 'chalTick') {
        const applied = [];
        for (const c of chals) {
          if (c.st === 'rep' && c.rep && Date.now() - c.rep.at > CONFIRM_MS)
            applied.push(await applyTeamChal(teams, c, c.rep.sa, c.rep.sb));
        }
        return res.json({ ok: true, applied });
      }

      if (act === 'chalCreate') {
        if (!myCapTeam) return res.status(403).json({ error: 'Só capitão de time desafia outro time.' });
        const toId = String(b.toTeamId || '');
        const to = teams[toId];
        if (!to || toId === myCapTeam[0]) return res.status(400).json({ error: 'Time adversário inválido.' });
        if ((myCapTeam[1].members || []).length < MIN_ROSTER)
          return res.status(400).json({ error: 'Seu elenco precisa de pelo menos ' + MIN_ROSTER + ' jogadores pra desafiar.' });
        if ((to.members || []).length < MIN_ROSTER)
          return res.status(400).json({ error: 'O time adversário ainda não tem elenco mínimo de ' + MIN_ROSTER + '.' });
        const aberto = chals.some(c => ['pend', 'ok', 'rep', 'contest'].includes(c.st) &&
          ((c.from === myCapTeam[0] && c.to === toId) || (c.from === toId && c.to === myCapTeam[0])));
        if (aberto) return res.status(400).json({ error: 'Já existe um desafio aberto entre esses dois times.' });
        const id = 'tc' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const data = { team: 1, from: myCapTeam[0], to: toId, st: 'pend', at: Date.now() };
        const r = await fetch(SU + '/rest/v1/challenges', { method: 'POST', headers: H, body: JSON.stringify({ id, data }) });
        if (!r.ok) throw new Error('Não consegui enviar o desafio (' + r.status + ').');
        return res.json({ ok: true, id });
      }

      const c = chals.find(x => x.id === String(b.id || ''));
      if (!c) return res.status(404).json({ error: 'Desafio não encontrado.' });
      const capFrom = teams[c.from] && teams[c.from].cap === uid;
      const capTo = teams[c.to] && teams[c.to].cap === uid;
      const { id: _cid, ...cdata } = c;

      if (act === 'chalAns') {
        if (!capTo) return res.status(403).json({ error: 'Só o capitão do time desafiado responde.' });
        if (c.st !== 'pend') return res.status(400).json({ error: 'Esse desafio não está aguardando resposta.' });
        if (b.accept && (teams[c.to].members || []).length < MIN_ROSTER)
          return res.status(400).json({ error: 'Seu elenco precisa de pelo menos ' + MIN_ROSTER + ' jogadores pra aceitar.' });
        await saveChal(c.id, { ...cdata, st: b.accept ? 'ok' : 'no' });
        return res.json({ ok: true });
      }

      if (act === 'chalCancel') {
        if (!capFrom && !capTo) return res.status(403).json({ error: 'Só os capitães dos dois times cancelam.' });
        if (!['pend', 'ok'].includes(c.st)) return res.status(400).json({ error: 'Esse desafio não pode mais ser cancelado.' });
        await saveChal(c.id, { ...cdata, st: 'no' });
        return res.json({ ok: true });
      }

      if (act === 'chalReport') {
        if (!capFrom && !capTo) return res.status(403).json({ error: 'Só o capitão de um dos times informa o resultado.' });
        if (c.st !== 'ok') return res.status(400).json({ error: 'O desafio precisa estar aceito pra informar resultado.' });
        const sa = +b.sa, sb = +b.sb;
        if (!((sa === 1 && sb === 0) || (sa === 0 && sb === 1)))
          return res.status(400).json({ error: 'Desafio entre times é MD1: placar 1–0 ou 0–1.' });
        if (!b.print) return res.status(400).json({ error: 'Anexe o print da tela final (saguão pós-jogo).' });
        const url = await uploadPrint(c.id, String(b.print));
        await saveChal(c.id, { ...cdata, st: 'rep', rep: { by: capFrom ? c.from : c.to, sa, sb, print: url, at: Date.now() } });
        return res.json({ ok: true });
      }

      if (act === 'chalConfirm' || act === 'chalContest') {
        if (c.st !== 'rep' || !c.rep) return res.status(400).json({ error: 'Não há resultado aguardando confirmação.' });
        const otherCap = c.rep.by === c.from ? capTo : capFrom;
        if (!otherCap) return res.status(403).json({ error: 'Só o capitão adversário confirma ou contesta.' });
        if (act === 'chalContest') {
          await saveChal(c.id, { ...cdata, st: 'contest' });
          return res.json({ ok: true, contested: true });
        }
        const a = await applyTeamChal(teams, c, c.rep.sa, c.rep.sb);
        return res.json({ ok: true, applied: [a] });
      }

      if (act === 'chalAdmin') {
        const profs = await rows('profiles?select=id,is_admin');
        const meP = profs.find(x => x.id === uid);
        if (!meP || !meP.is_admin) return res.status(403).json({ error: 'Só o organizador resolve contestação.' });
        if (c.st !== 'contest' && c.st !== 'rep') return res.status(400).json({ error: 'Esse desafio não está em contestação.' });
        if (b.reject) {
          await saveChal(c.id, { ...cdata, st: 'ok', rep: undefined });
          return res.json({ ok: true });
        }
        const sa = +b.sa, sb = +b.sb;
        if (!((sa === 1 && sb === 0) || (sa === 0 && sb === 1)))
          return res.status(400).json({ error: 'Placar inválido: MD1 é 1–0 ou 0–1.' });
        const a = await applyTeamChal(teams, c, sa, sb);
        return res.json({ ok: true, applied: [a] });
      }

      return res.status(400).json({ error: 'Ação inválida' });
    }

    res.status(400).json({ error: 'Ação inválida' });
  } catch (e) {
    res.status(502).json({ error: 'Erro nos times: ' + e.message });
  }
};
