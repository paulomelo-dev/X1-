// Palpites, clip da semana, temporadas e inscrição X1 — Caverna League.
//
// COMO FUNCIONA:
// - Palpite de campeão: enquanto as inscrições estão abertas. Palpite de
//   confronto: até o confronto ser liberado (readyAt) / ter resultado.
//   Acertos viram pontos num ranking de palpiteiros (sem valor em dinheiro),
//   calculados na tela a partir dos resultados — aqui só guardamos o palpite
//   dentro do próprio campeonato (t.palpites), validando o prazo no servidor.
// - Clip da semana: jogador cola o LINK do clip (sem upload). 1 clip por
//   jogador por semana, 1 voto por conta (dá pra trocar o voto). A semana
//   vai de segunda a domingo; quando alguém usa o site na semana seguinte,
//   o fechamento acontece sozinho (tick): o mais votado vira Clip da Semana
//   e entra no Hall da Fama. Guardado em settings (chave 'clips').
// - Temporadas de 6 meses: settings (chave 'season'). Encerrar é ação
//   explícita do Admin (seasonClose): arquiva os líderes da temporada e
//   zera os PONTOS de jogadores e times (vitórias/títulos ficam).
// - Inscrição X1 (joinT): passa por aqui pra trava de faixa de elo valer
//   também no servidor, não só na tela.
//
// SEGURANÇA: toda ação exige token de login; quem é o jogador vem do token.
// Escrita só com a service key (variável de ambiente da Vercel), nunca no
// navegador. Nenhuma tabela nova: usa tournaments/settings/profiles/teams,
// que já têm RLS + grants no setup.sql.
const SU = process.env.SUPABASE_URL, SK = process.env.SUPABASE_SERVICE_KEY;
const E = ['Ferro', 'Bronze', 'Prata', 'Ouro', 'Platina', 'Esmeralda', 'Diamante', 'Mestre+'];
const H = { apikey: SK, Authorization: 'Bearer ' + SK, 'Content-Type': 'application/json' };

const rows = async path => {
  const r = await fetch(SU + '/rest/v1/' + path, { headers: H });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error('Banco indisponível (' + r.status + (j && j.message ? ': ' + j.message : '') + ').');
  return j || [];
};
const patch = (path, body) => fetch(SU + '/rest/v1/' + path, { method: 'PATCH', headers: H, body: JSON.stringify(body) });
const getT = async id => { const j = await rows(`tournaments?id=eq.${encodeURIComponent(id)}&select=data`); return j[0] ? j[0].data : null; };
const getP = async id => { const j = await rows(`profiles?id=eq.${encodeURIComponent(id)}&select=*`); return j[0] || null; };
const getSetting = async key => { const j = await rows(`settings?key=eq.${encodeURIComponent(key)}&select=value`); return j[0] ? j[0].value : null; };
const setSetting = (key, value) => fetch(SU + '/rest/v1/settings', {
  method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates' },
  body: JSON.stringify({ key, value })
});

// segunda-feira (00:00 local do servidor, UTC) da semana de um timestamp
const weekKey = ts => {
  const d = new Date(ts); d.setUTCHours(0, 0, 0, 0);
  const dow = (d.getUTCDay() + 6) % 7; // 0 = segunda
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
};

// Fecha a semana de clips se os clips guardados são de semana passada.
// Retorna o vencedor arquivado (pra tela poder anunciar no Discord) ou null.
async function clipRollover() {
  const cur = (await getSetting('clips')) || { items: [], winners: [] };
  cur.items = cur.items || []; cur.winners = cur.winners || [];
  const wk = weekKey(Date.now());
  const old = cur.items.filter(c => c.week && c.week < wk);
  if (!old.length) return { cur, winner: null };
  const byWeek = {};
  for (const c of old) (byWeek[c.week] = byWeek[c.week] || []).push(c);
  let winner = null;
  for (const [week, items] of Object.entries(byWeek)) {
    if (cur.winners.some(w => w.week === week)) continue;
    const best = [...items].sort((a, b) => (b.votes || []).length - (a.votes || []).length || a.at - b.at)[0];
    winner = { week, uid: best.uid, url: best.url, title: best.title, votes: (best.votes || []).length, at: Date.now() };
    cur.winners.unshift(winner);
  }
  cur.items = cur.items.filter(c => c.week >= wk);
  cur.winners = cur.winners.slice(0, 30);
  await setSetting('clips', cur);
  return { cur, winner };
}

module.exports = async (req, res) => {
  try {
    if (!SU || !SK) return res.status(501).json({ error: 'Serviço ainda não configurado na Vercel (SUPABASE_URL / SUPABASE_SERVICE_KEY).' });
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método inválido' });
    const tk = (req.headers.authorization || '').replace('Bearer ', '');
    const ur = await fetch(SU + '/auth/v1/user', { headers: { apikey: SK, Authorization: 'Bearer ' + tk } });
    if (!ur.ok) return res.status(401).json({ error: 'Faça login novamente.' });
    const uid = (await ur.json()).id;
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const act = b.action;

    // tick: fecha a semana de clips vencida (disparado ao abrir o site)
    if (act === 'tick') {
      const { winner } = await clipRollover();
      return res.json({ ok: true, clipWinner: winner });
    }

    if (act === 'joinT') {
      const tid = String(b.tid || '');
      const t = await getT(tid);
      if (!t) return res.status(404).json({ error: 'Campeonato não encontrado.' });
      if (t.mode === '5v5') return res.status(400).json({ error: 'Esse campeonato é 5v5: quem inscreve é o capitão do time.' });
      if (t.status !== 'open') return res.status(400).json({ error: 'Inscrições fechadas pra esse campeonato.' });
      const p = await getP(uid);
      if (!p || !p.riot) return res.status(400).json({ error: 'Crie seu perfil com Riot ID primeiro.' });
      if ((p.joined || []).includes(tid)) return res.status(400).json({ error: 'Você já está inscrito.' });
      if (t.size) {
        const profs = await rows('profiles?select=joined');
        const inscritos = profs.filter(x => (x.joined || []).includes(tid)).length;
        if (inscritos >= t.size) return res.status(400).json({ error: 'Vagas esgotadas — ' + inscritos + '/' + t.size + ' inscritos.' });
      }
      // trava de faixa de elo (vale no servidor, não só na tela)
      const ei = E.indexOf(p.elo);
      if (t.eloMin != null && ei < t.eloMin)
        return res.status(400).json({ error: 'Esse campeonato é de ' + E[t.eloMin] + ' pra cima — seu elo (' + p.elo + ') está abaixo da faixa.' });
      if (t.eloMax != null && ei > t.eloMax)
        return res.status(400).json({ error: 'Esse campeonato vai só até ' + E[t.eloMax] + ' — seu elo (' + p.elo + ') está acima da faixa.' });
      const r = await patch(`profiles?id=eq.${encodeURIComponent(uid)}`, { joined: [...(p.joined || []), tid] });
      if (!r.ok) throw new Error('Não consegui salvar a inscrição (' + r.status + ').');
      return res.json({ ok: true });
    }

    if (act === 'setSize') {
      const p = await getP(uid);
      if (!p || !p.is_admin) return res.status(403).json({ error: 'Só o organizador altera as vagas.' });
      const tid = String(b.tid || '');
      const t = await getT(tid);
      if (!t) return res.status(404).json({ error: 'Campeonato não encontrado.' });
      if (t.status !== 'open') return res.status(400).json({ error: 'Só dá pra mudar as vagas com as inscrições abertas (antes de iniciar).' });
      const size = parseInt(b.size, 10);
      if (!size || size % 2 || size < 4 || size > 64)
        return res.status(400).json({ error: 'Vagas precisa ser número par entre 4 e 64.' });
      let inscritos;
      if (t.mode === '5v5') inscritos = (t.teams || []).length;
      else {
        const profs = await rows('profiles?select=joined');
        inscritos = profs.filter(x => (x.joined || []).includes(tid)).length;
      }
      if (size < inscritos)
        return res.status(400).json({ error: 'Não dá pra diminuir pra ' + size + ': já tem ' + inscritos + ' inscritos. Remova alguém antes ou escolha um número maior.' });
      t.size = size;
      const r = await patch(`tournaments?id=eq.${encodeURIComponent(tid)}`, { data: t });
      if (!r.ok) throw new Error('Não consegui salvar as vagas (' + r.status + ').');
      return res.json({ ok: true, size, inscritos });
    }

    if (act === 'palpite') {
      const tid = String(b.tid || '');
      const t = await getT(tid);
      if (!t) return res.status(404).json({ error: 'Campeonato não encontrado.' });
      const p = await getP(uid);
      if (!p || !p.riot) return res.status(400).json({ error: 'Crie seu perfil com Riot ID primeiro.' });
      t.palpites = t.palpites || {};
      const mine = t.palpites[uid] || (t.palpites[uid] = { m: {} });
      mine.m = mine.m || {};
      if (b.champ != null) {
        if (t.status !== 'open') return res.status(400).json({ error: 'Palpite de campeão travou: o campeonato já começou.' });
        const inscritos = t.mode === '5v5' ? (t.teams || []) : null;
        if (inscritos && !inscritos.includes(String(b.champ)))
          return res.status(400).json({ error: 'Esse time não está inscrito no campeonato.' });
        if (!inscritos) {
          const alvo = await getP(String(b.champ));
          if (!alvo || !(alvo.joined || []).includes(tid))
            return res.status(400).json({ error: 'Esse jogador não está inscrito no campeonato.' });
        }
        mine.champ = String(b.champ);
      } else if (b.k != null) {
        const k = +b.k, m = (t.m || [])[k];
        if (t.status !== 'run' || !m || !m.a || !m.b) return res.status(400).json({ error: 'Esse confronto ainda não está definido.' });
        if (m.w || m.readyAt || (t.reports || {})[k])
          return res.status(400).json({ error: 'Palpite travou: esse confronto já começou.' });
        if (String(b.pick) !== m.a && String(b.pick) !== m.b)
          return res.status(400).json({ error: 'Palpite inválido pra esse confronto.' });
        mine.m[k] = String(b.pick);
      } else return res.status(400).json({ error: 'Palpite vazio.' });
      const r = await patch(`tournaments?id=eq.${encodeURIComponent(tid)}`, { data: t });
      if (!r.ok) throw new Error('Não consegui salvar o palpite (' + r.status + ').');
      return res.json({ ok: true });
    }

    if (act === 'clipAdd' || act === 'clipVote' || act === 'clipRemove') {
      const { cur } = await clipRollover();
      const wk = weekKey(Date.now());
      if (act === 'clipAdd') {
        const p = await getP(uid);
        if (!p || !p.riot) return res.status(400).json({ error: 'Crie seu perfil com Riot ID primeiro.' });
        const url = String(b.url || '').trim(), title = String(b.title || '').trim().slice(0, 80);
        if (!/^https?:\/\/[^\s]{4,300}$/i.test(url))
          return res.status(400).json({ error: 'Cole o link do clip (TikTok, YouTube etc.), começando com https://' });
        if (title.length < 3) return res.status(400).json({ error: 'Dê um título pro clip (mín. 3 caracteres).' });
        if (cur.items.some(c => c.uid === uid && c.week === wk))
          return res.status(400).json({ error: 'Você já tem um clip na votação desta semana. Remova ele antes de mandar outro.' });
        cur.items.push({ id: 'cl' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), uid, url, title, week: wk, votes: [], at: Date.now() });
      } else if (act === 'clipVote') {
        const c = cur.items.find(x => x.id === String(b.clipId || '') && x.week === wk);
        if (!c) return res.status(404).json({ error: 'Clip não encontrado (a votação pode ter virado a semana).' });
        const jaVotou = (c.votes || []).includes(uid);
        for (const x of cur.items) x.votes = (x.votes || []).filter(v => v !== uid); // 1 voto por conta
        if (!jaVotou) c.votes.push(uid); // clicar de novo no mesmo = tirar o voto
      } else { // clipRemove: dono do clip ou admin
        const c = cur.items.find(x => x.id === String(b.clipId || ''));
        if (!c) return res.status(404).json({ error: 'Clip não encontrado.' });
        if (c.uid !== uid) {
          const p = await getP(uid);
          if (!p || !p.is_admin) return res.status(403).json({ error: 'Só o dono do clip ou o organizador remove.' });
        }
        cur.items = cur.items.filter(x => x.id !== c.id);
      }
      const r = await setSetting('clips', cur);
      if (!r.ok) throw new Error('Não consegui salvar (' + r.status + ').');
      return res.json({ ok: true });
    }

    if (act === 'seasonClose') {
      const p = await getP(uid);
      if (!p || !p.is_admin) return res.status(403).json({ error: 'Só o organizador encerra a temporada.' });
      const season = (await getSetting('season')) || { n: 1, start: Date.UTC(2026, 11, 15), history: [] };
      const profs = await rows('profiles?select=*');
      const DV = [4, 4, 3, 3, 2, 2, 1, 1];
      const dOf = x => x.dv || DV[E.indexOf(x.elo)] || 4;
      const pt = (x, d) => (x.pts && x.pts[d]) || 1000;
      const lideres = {};
      for (const d of [4, 3, 2, 1]) {
        const top = profs.filter(x => dOf(x) === d || (x.pts && x.pts[d]))
          .sort((a, c) => pt(c, d) - pt(a, d))[0];
        if (top) lideres[d] = { uid: top.id, riot: top.riot, pts: pt(top, d) };
      }
      const teams = await rows('teams?select=id,data');
      const topTeam = [...teams].sort((a, c) => ((c.data || {}).pts || 1000) - ((a.data || {}).pts || 1000))[0];
      season.history = season.history || [];
      season.history.unshift({
        n: season.n || 1, start: season.start, end: Date.now(), lideres,
        time: topTeam ? { id: topTeam.id, name: topTeam.data.name, tag: topTeam.data.tag, pts: topTeam.data.pts || 1000 } : null
      });
      season.n = (season.n || 1) + 1;
      season.start = Date.now();
      // zera só os pontos; vitórias, títulos e conquistas são da carreira
      for (const x of profs) await patch(`profiles?id=eq.${encodeURIComponent(x.id)}`, { pts: {} });
      for (const t of teams) {
        const d = { ...t.data, pts: 1000 };
        await patch(`teams?id=eq.${encodeURIComponent(t.id)}`, { data: d });
      }
      const r = await setSetting('season', season);
      if (!r.ok) throw new Error('Não consegui salvar a temporada (' + r.status + ').');
      return res.json({ ok: true, season: season.n });
    }

    res.status(400).json({ error: 'Ação inválida' });
  } catch (e) {
    res.status(502).json({ error: 'Erro: ' + e.message });
  }
};
