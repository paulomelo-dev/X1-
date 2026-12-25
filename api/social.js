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
//   também no servidor, não só na tela. Também guarda a ORDEM de inscrição
//   dentro do campeonato (t.joinOrder, no jsonb — sem tabela/coluna nova),
//   que é o desempate do bye.
// - Editar prazo de inscrição (setDeadline, só admin, campeonato aberto):
//   muda o prazo (t.deadline, ms) depois da criação, sem recriar o
//   campeonato nem perder quem já se inscreveu.
// - Editar faixa de elo (setEloRange, só admin, campeonato X1 aberto):
//   muda/troca/tira a trava de elo depois da criação, sem recriar o
//   campeonato nem perder quem já se inscreveu. A inscrição (joinT)
//   continua conferindo a faixa nova no servidor.
// - Iniciar campeonato (startT, só admin): gera o chaveamento AQUI, no
//   servidor. Aceita qualquer número de confirmados >= 2 (mínimo de hoje),
//   inclusive ímpar: a chave sobe pra próxima potência de 2 e a diferença
//   vira BYE (avanço direto, sem confronto). Quem recebe bye: maior
//   pontuação atual (X1: pontos do jogador na liga do campeonato/misto;
//   5v5: pontos do time), desempate por inscrição mais antiga. Bye NÃO é
//   vitória: não credita pontos/vitória (quem credita é applyResult em
//   api/report.js e o botão manual do Admin, e os dois exigem os dois
//   lados do confronto), não tem check-in/W.O. nem palpite. Com número
//   potência de 2 (4, 8, 16...) não há bye e a ordem dos confrontos é a
//   mesma de antes (sem reordenar por seed).
//
// - Campeão main + indique um amigo (itens 9/10): settings (chave 'social':
//   mains/refs/credited/counts). setMain valida o campeão numa lista fixa;
//   setRef só antes do 1º campeonato, uma vez, sem auto-indicação; o crédito
//   pro indicador acontece no startT, quando o indicado entra no 1º
//   campeonato dele (conquista Recrutador, sem pontos de ranking).
//
// SEGURANÇA: toda ação exige token de login; quem é o jogador vem do token.
// Escrita só com a service key (variável de ambiente da Vercel), nunca no
// navegador. Nenhuma tabela nova: usa tournaments/settings/profiles/teams,
// que já têm RLS + grants no setup.sql.
const SU = process.env.SUPABASE_URL, SK = process.env.SUPABASE_SERVICE_KEY;
const E = ['Ferro', 'Bronze', 'Prata', 'Ouro', 'Platina', 'Esmeralda', 'Diamante', 'Mestre+'];
const CHAMPS = ["Aatrox", "Ahri", "Akali", "Akshan", "Alistar", "Ambessa", "Amumu", "Anivia", "Annie", "Aphelios", "Ashe", "Aurelion Sol", "Aurora", "Azir", "Bard", "Bel'Veth", "Blitzcrank", "Brand", "Braum", "Briar", "Caitlyn", "Camille", "Cassiopeia", "Cho'Gath", "Corki", "Darius", "Diana", "Dr. Mundo", "Draven", "Ekko", "Elise", "Evelynn", "Ezreal", "Fiddlesticks", "Fiora", "Fizz", "Galio", "Gangplank", "Garen", "Gnar", "Gragas", "Graves", "Gwen", "Hecarim", "Heimerdinger", "Hwei", "Illaoi", "Irelia", "Ivern", "Janna", "Jarvan IV", "Jax", "Jayce", "Jhin", "Jinx", "K'Sante", "Kai'Sa", "Kalista", "Karma", "Karthus", "Kassadin", "Katarina", "Kayle", "Kayn", "Kennen", "Kha'Zix", "Kindred", "Kled", "Kog'Maw", "LeBlanc", "Lee Sin", "Leona", "Lillia", "Lissandra", "Lucian", "Lulu", "Lux", "Malphite", "Malzahar", "Maokai", "Master Yi", "Mel", "Milio", "Miss Fortune", "Mordekaiser", "Morgana", "Naafiri", "Nami", "Nasus", "Nautilus", "Neeko", "Nidalee", "Nilah", "Nocturne", "Nunu e Willump", "Olaf", "Orianna", "Ornn", "Pantheon", "Poppy", "Pyke", "Qiyana", "Quinn", "Rakan", "Rammus", "Rek'Sai", "Rell", "Renata Glasc", "Renekton", "Rengar", "Riven", "Rumble", "Ryze", "Samira", "Sejuani", "Senna", "Seraphine", "Sett", "Shaco", "Shen", "Shyvana", "Singed", "Sion", "Sivir", "Skarner", "Smolder", "Sona", "Soraka", "Swain", "Sylas", "Syndra", "Tahm Kench", "Taliyah", "Talon", "Taric", "Teemo", "Thresh", "Tristana", "Trundle", "Tryndamere", "Twisted Fate", "Twitch", "Udyr", "Urgot", "Varus", "Vayne", "Veigar", "Vel'Koz", "Vex", "Vi", "Viego", "Viktor", "Vladimir", "Volibear", "Warwick", "Wukong", "Xayah", "Xerath", "Xin Zhao", "Yasuo", "Yone", "Yorick", "Yuumi", "Yunara", "Zac", "Zed", "Zeri", "Ziggs", "Zilean", "Zoe", "Zyra"];
const ST = require('./_strikes');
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
const strikeDb = { getSetting, setSetting, getP, patchP: (id, o) => patch(`profiles?id=eq.${encodeURIComponent(id)}`, o) };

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


const DV = [4, 4, 3, 3, 2, 2, 1, 1];
const dOf = x => (x && x.dv) || DV[E.indexOf(x && x.elo)] || 4;
const ptOf = (x, d) => (x && x.pts && x.pts[d]) || 1000;

// Monta o chaveamento (mesmo formato de sempre: lista t.m de confrontos
// {r, i, a, b}). entrants: [{id, seed, ord}] na ordem "de hoje" (X1: ordem
// dos perfis; 5v5: ordem de inscrição dos times); seed = pontos atuais;
// ord = ordem de inscrição (menor = inscreveu antes).
// - Potência de 2: sem bye, confrontos na ordem recebida (igual a hoje).
// - Senão: ordena por seed (maior primeiro, desempate ord) e os primeiros
//   `byes` avançam direto (bye:1, w já preenchido, b null) pra rodada
//   seguinte, esperando o vencedor do confronto vizinho.
function buildBracket(entrants, seq, now) {
  const n = entrants.length;
  const pw = 2 ** Math.ceil(Math.log2(n));
  const byes = pw - n;
  const list = byes
    ? [...entrants].sort((a, b) => b.seed - a.seed || a.ord - b.ord)
    : entrants;
  const sl = [];
  list.forEach((e, i) => { sl.push(e.id); if (i < byes) sl.push(null); });
  const m = [];
  for (let i = 0; i < pw; i += 2) m.push({ r: 0, i: i / 2, a: sl[i], b: sl[i + 1] });
  for (let r = 1, c = pw / 4; c >= 1; r++, c /= 2)
    for (let i = 0; i < c; i++) m.push({ r, i, a: null, b: null });
  m.filter(x => x.r === 0 && !x.b).forEach(x => {
    x.bye = 1; x.w = x.a; x.sa = 0; x.sb = 0;
    const nx = m.find(y => y.r === 1 && y.i === (x.i >> 1));
    if (nx) nx[x.i % 2 ? 'b' : 'a'] = x.a;
  });
  if (!seq) m.forEach(x => { if (x.a && x.b && !x.w) x.readyAt = now; });
  return { m, byes: list.slice(0, byes).map(e => e.id) };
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
      const blk = ST.bloqueio(t, await ST.getRec(strikeDb, uid), Date.now());
      if (blk) return res.status(403).json({ error: blk });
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
      // ordem de inscrição (desempate do bye): fica no próprio campeonato.
      // Se falhar, a inscrição vale do mesmo jeito — o desempate cai no
      // fallback (conta mais antiga) na hora de iniciar.
      t.joinOrder = t.joinOrder || [];
      if (!t.joinOrder.includes(uid)) {
        t.joinOrder.push(uid);
        await patch(`tournaments?id=eq.${encodeURIComponent(tid)}`, { data: t }).catch(() => {});
      }
      return res.json({ ok: true });
    }

    if (act === 'startT') {
      const p = await getP(uid);
      if (!p || !p.is_admin) return res.status(403).json({ error: 'Só o organizador inicia o campeonato.' });
      const tid = String(b.tid || '');
      const t = await getT(tid);
      if (!t) return res.status(404).json({ error: 'Campeonato não encontrado.' });
      if (t.status !== 'open') return res.status(400).json({ error: 'Esse campeonato já foi iniciado (ou já encerrou).' });
      const pago = u => (t.paid && t.paid[u]) || !t.fee;
      let entrants, profs = null;
      if (t.mode === '5v5') {
        const teams = await rows('teams?select=id,data');
        const byId = {};
        teams.forEach(r => { byId[r.id] = r.data || {}; });
        entrants = (t.teams || []).filter(pago).map((id, i) => ({
          id, seed: (byId[id] || {}).pts || 1000, ord: i // t.teams já é ordem de inscrição
        }));
      } else {
        profs = await rows('profiles?select=*');
        const jo = t.joinOrder || [];
        // quem se inscreveu antes de existir joinOrder não está na lista:
        // entra antes de quem tem registro, ordenado pela conta mais antiga
        // (created_at) — é o melhor dado que existe pra essas inscrições.
        const antigos = profs.filter(x => (x.joined || []).includes(tid) && pago(x.id) && !jo.includes(x.id))
          .sort((a, c) => String(a.created_at || '').localeCompare(String(c.created_at || '')));
        const ordAntigo = {};
        antigos.forEach((x, i) => { ordAntigo[x.id] = i; });
        entrants = profs.filter(x => (x.joined || []).includes(tid) && pago(x.id)).map(x => ({
          id: x.id,
          seed: ptOf(x, t.div || dOf(x)),
          ord: jo.includes(x.id) ? 10000 + jo.indexOf(x.id) : ordAntigo[x.id]
        }));
      }
      if (entrants.length < 2)
        return res.status(400).json({ error: t.mode === '5v5'
          ? 'É preciso no mínimo 2 times inscritos' + (t.fee ? ' com Pix confirmado' : '') + ' pra iniciar.'
          : 'É preciso no mínimo 2 inscritos' + (t.fee ? ' com Pix confirmado' : '') + ' pra iniciar.' });
      const { m, byes } = buildBracket(entrants, t.seq, Date.now());
      t.m = m;
      t.status = 'run';
      const r = await patch(`tournaments?id=eq.${encodeURIComponent(tid)}`, { data: t });
      if (!r.ok) throw new Error('Não consegui iniciar o campeonato (' + r.status + ').');
      if (t.mode !== '5v5') {
        // contador de campeonatos disputados (igual ao botão antigo)
        const byId = {};
        (profs || []).forEach(x => { byId[x.id] = x; });
        const estreantes = new Set(entrants.filter(e => ((byId[e.id] || {}).champs || 0) === 0).map(e => e.id));
        for (const e of entrants)
          await patch(`profiles?id=eq.${encodeURIComponent(e.id)}`, { champs: ((byId[e.id] || {}).champs || 0) + 1 }).catch(() => {});
        // indique um amigo: 1º campeonato do indicado credita o indicador
        try {
          const soc = (await getSetting('social')) || {};
          soc.refs = soc.refs || {}; soc.credited = soc.credited || {}; soc.counts = soc.counts || {};
          let mudou = false;
          for (const e of entrants) {
            const ref = soc.refs[e.id];
            if (ref && ref !== e.id && !soc.credited[e.id] && estreantes.has(e.id)) {
              soc.credited[e.id] = ref;
              soc.counts[ref] = (soc.counts[ref] || 0) + 1;
              mudou = true;
            }
          }
          if (mudou) await setSetting('social', soc);
        } catch (e) { /* crédito é bônus: nunca trava o início */ }
      }
      return res.json({ ok: true, n: entrants.length, byes });
    }


    if (act === 'setMain') {
      const champ = String(b.champ || '').trim();
      if (champ && !CHAMPS.includes(champ)) return res.status(400).json({ error: 'Escolha um campeão da lista.' });
      const soc = (await getSetting('social')) || {};
      soc.mains = soc.mains || {};
      if (champ) soc.mains[uid] = champ; else delete soc.mains[uid];
      const r = await setSetting('social', soc);
      if (!r.ok) throw new Error('Não consegui salvar o campeão main (' + r.status + ').');
      return res.json({ ok: true, champ });
    }

    if (act === 'setRef') {
      const ref = String(b.ref || '');
      if (!ref || ref === uid) return res.status(400).json({ error: 'Você não pode se indicar.' });
      const p = await getP(uid);
      if (!p) return res.status(400).json({ error: 'Crie seu perfil primeiro.' });
      if ((p.champs || 0) > 0) return res.status(400).json({ error: 'Indicação só vale antes do seu primeiro campeonato.' });
      const rp = await getP(ref);
      if (!rp || !rp.riot) return res.status(400).json({ error: 'Quem te indicou não foi encontrado — confira o Riot ID.' });
      const soc = (await getSetting('social')) || {};
      soc.refs = soc.refs || {}; soc.credited = soc.credited || {};
      if (soc.refs[uid] || soc.credited[uid]) return res.status(400).json({ error: 'Você já registrou quem te indicou.' });
      if (soc.refs[ref] === uid) return res.status(400).json({ error: 'Indicação mútua não vale.' });
      soc.refs[uid] = ref;
      const r = await setSetting('social', soc);
      if (!r.ok) throw new Error('Não consegui salvar a indicação (' + r.status + ').');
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

    if (act === 'setDeadline') {
      const p = await getP(uid);
      if (!p || !p.is_admin) return res.status(403).json({ error: 'Só o organizador altera o prazo de inscrição.' });
      const tid = String(b.tid || '');
      const t = await getT(tid);
      if (!t) return res.status(404).json({ error: 'Campeonato não encontrado.' });
      if (t.status !== 'open') return res.status(400).json({ error: 'Só dá pra mudar o prazo com as inscrições abertas (antes de iniciar).' });
      const deadline = Number(b.deadline);
      if (!Number.isFinite(deadline) || deadline <= 0)
        return res.status(400).json({ error: 'Prazo inválido — escolha data e hora.' });
      t.deadline = Math.round(deadline);
      const r = await patch(`tournaments?id=eq.${encodeURIComponent(tid)}`, { data: t });
      if (!r.ok) throw new Error('Não consegui salvar o prazo (' + r.status + ').');
      return res.json({ ok: true, deadline: t.deadline });
    }

    if (act === 'setEloRange') {
      const p = await getP(uid);
      if (!p || !p.is_admin) return res.status(403).json({ error: 'Só o organizador altera a faixa de elo.' });
      const tid = String(b.tid || '');
      const t = await getT(tid);
      if (!t) return res.status(404).json({ error: 'Campeonato não encontrado.' });
      if (t.mode === '5v5') return res.status(400).json({ error: 'Faixa de elo é só pra campeonato X1.' });
      if (t.status !== 'open') return res.status(400).json({ error: 'Só dá pra mudar a faixa de elo com as inscrições abertas (antes de iniciar).' });
      const norm = v => (v == null || v === '' ? null : Number(v));
      const eloMin = norm(b.eloMin), eloMax = norm(b.eloMax);
      const ok = v => v == null || (Number.isInteger(v) && v >= 0 && v < E.length);
      if (!ok(eloMin) || !ok(eloMax))
        return res.status(400).json({ error: 'Faixa de elo inválida.' });
      if (eloMin != null && eloMax != null && eloMin > eloMax)
        return res.status(400).json({ error: 'Elo mínimo maior que o máximo — confere a faixa.' });
      t.eloMin = eloMin;
      t.eloMax = eloMax;
      const r = await patch(`tournaments?id=eq.${encodeURIComponent(tid)}`, { data: t });
      if (!r.ok) throw new Error('Não consegui salvar a faixa de elo (' + r.status + ').');
      return res.json({ ok: true, eloMin, eloMax });
    }

    if (act === 'setPrize') {
      const p = await getP(uid);
      if (!p || !p.is_admin) return res.status(403).json({ error: 'Só o organizador altera o prêmio.' });
      const tid = String(b.tid || '');
      const t = await getT(tid);
      if (!t) return res.status(404).json({ error: 'Campeonato não encontrado.' });
      if (t.status !== 'open') return res.status(400).json({ error: 'Só dá pra mudar o prêmio com as inscrições abertas (antes de iniciar).' });
      const prize = String(b.prize == null ? '' : b.prize).trim().slice(0, 80);
      t.prize = prize;
      const r = await patch(`tournaments?id=eq.${encodeURIComponent(tid)}`, { data: t });
      if (!r.ok) throw new Error('Não consegui salvar o prêmio (' + r.status + ').');
      return res.json({ ok: true, prize });
    }

    if (act === 'confirmPresence') {
      const tid = String(b.tid || '');
      const t = await getT(tid);
      if (!t) return res.status(404).json({ error: 'Campeonato não encontrado.' });
      if (t.status !== 'open') return res.status(400).json({ error: 'Confirmação de presença é antes do campeonato iniciar.' });
      if (!t.start) return res.status(400).json({ error: 'Esse campeonato ainda não tem data/hora de início.' });
      const agora = Date.now();
      if (agora < t.start - 24 * 60 * 60 * 1000)
        return res.status(400).json({ error: 'A confirmação de presença abre 24h antes do início.' });
      let chave = uid; // só o próprio jogador confirma a si mesmo (uid vem do token)
      if (t.mode === '5v5') {
        const teams = await rows('teams?select=id,data');
        const meu = teams.find(r => (t.teams || []).includes(r.id) && r.data && r.data.cap === uid);
        if (!meu) return res.status(403).json({ error: 'Só o capitão de time inscrito confirma presença.' });
        chave = meu.id;
      } else {
        const p = await getP(uid);
        if (!p || !(p.joined || []).includes(tid))
          return res.status(403).json({ error: 'Só quem está inscrito confirma presença.' });
      }
      t.confirm = t.confirm || {};
      t.confirm[chave] = agora;
      const r = await patch(`tournaments?id=eq.${encodeURIComponent(tid)}`, { data: t });
      if (!r.ok) throw new Error('Não consegui salvar a confirmação (' + r.status + ').');
      return res.json({ ok: true, confirm: t.confirm });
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

    if (act === 'strikeAdd' || act === 'strikeRemove' || act === 'strikeClear') {
      const p = await getP(uid);
      if (!p || !p.is_admin) return res.status(403).json({ error: 'Só o organizador mexe em strikes.' });
      const alvo = String(b.uid || '');
      const ap = await getP(alvo);
      if (!ap || !ap.riot) return res.status(400).json({ error: 'Jogador não encontrado.' });
      if (act === 'strikeAdd') {
        const r = await ST.addStrike(strikeDb, alvo, { reason: 'manual' });
        return res.json({ ok: true, total: r.total });
      }
      const all = (await getSetting('strikes')) || {}; all.byUid = all.byUid || {};
      const rec = all.byUid[alvo] || (all.byUid[alvo] = { list: [] });
      if (act === 'strikeClear') { rec.list = []; delete rec.premUntil; delete rec.suspUntil; }
      else { // perdão: tira 1 strike do registro mais recente
        const ult = (rec.list || [])[rec.list.length - 1];
        if (ult) { ult.n = (ult.n || 1) - 1; if (ult.n <= 0) rec.list.pop(); }
        if (ST.ativos(rec, Date.now()) < 3) delete rec.suspUntil;
        if (ST.ativos(rec, Date.now()) < 2) delete rec.premUntil;
      }
      await setSetting('strikes', all);
      return res.json({ ok: true, total: ST.ativos(rec, Date.now()) });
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

// exportado só pros testes locais do motor de chaveamento
module.exports.buildBracket = buildBracket;
