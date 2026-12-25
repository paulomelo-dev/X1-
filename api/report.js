// Resultado automático de campeonato — Caverna League.
//
// COMO FUNCIONA:
// - O jogador informa o placar + print da tela final (action=report).
// - O adversário confirma (confirm) ou contesta (contest) em até 10 min.
// - Se o prazo passar sem contestação, qualquer visitante logado dispara
//   action=tick e o resultado vale sozinho (silêncio = confirmação).
// - Contestou? Só o admin resolve (admin_apply / admin_reject), olhando o print.
// - Check-in: o organizador libera um confronto por vez (release, p/ live) e
//   aí começa o prazo de 15 min. Se só um confirmar presença, o outro perde
//   por W.O. (tick).
//
// SEGURANÇA:
// - Toda ação exige o token de login do Supabase; o servidor descobre quem é
//   o jogador pelo token, nunca pelo que o navegador afirma.
// - Só os dois jogadores do confronto podem informar/confirmar/contestar
//   (no 5v5, só o capitão de cada time; pontos vão pro time).
// - Pontos, chaveamento e campeão são calculados AQUI, no servidor.
// - A chave secreta (SUPABASE_SERVICE_KEY) fica só nas variáveis de ambiente
//   da Vercel. NUNCA coloque ela no site nem no GitHub.
//
// ATIVAÇÃO (uma vez): Vercel → projeto → Settings → Environment Variables →
// SUPABASE_URL = https://ltgixskxfaubynguomkh.supabase.co
// SUPABASE_SERVICE_KEY = chave service_role (Supabase → Settings → API)
// Depois: Redeploy. O bucket de prints é criado sozinho no primeiro envio.
const SU = process.env.SUPABASE_URL, SK = process.env.SUPABASE_SERVICE_KEY;
const CONFIRM_MS = 10 * 60 * 1000; // prazo p/ confirmar/contestar
const WO_MS = 15 * 60 * 1000;      // prazo p/ check-in antes do W.O.
const E = ['Ferro','Bronze','Prata','Ouro','Platina','Esmeralda','Diamante','Mestre+'];
const DV = [4,4,3,3,2,2,1,1];
const dOf = p => (p && p.dv) || DV[E.indexOf(p && p.elo)] || 4;
const pt = (p, d) => (p && p.pts && p.pts[d]) || 1000;
const ST = require('./_strikes');
const H = { apikey: SK, Authorization: 'Bearer ' + SK, 'Content-Type': 'application/json' };

const getT = async id => {
  const r = await fetch(`${SU}/rest/v1/tournaments?id=eq.${encodeURIComponent(id)}&select=data`, { headers: H });
  const j = await r.json();
  return j && j[0] ? j[0].data : null;
};
const getP = async id => {
  const r = await fetch(`${SU}/rest/v1/profiles?id=eq.${encodeURIComponent(id)}&select=*`, { headers: H });
  const j = await r.json();
  return j && j[0] ? j[0] : null;
};
const saveT = (id, t) => fetch(`${SU}/rest/v1/tournaments?id=eq.${encodeURIComponent(id)}`, {
  method: 'PATCH', headers: H, body: JSON.stringify({ data: t })
});
const patchP = (id, o) => fetch(`${SU}/rest/v1/profiles?id=eq.${encodeURIComponent(id)}`, {
  method: 'PATCH', headers: H, body: JSON.stringify(o)
});
const getTeam = async id => {
  const r = await fetch(`${SU}/rest/v1/teams?id=eq.${encodeURIComponent(id)}&select=data`, { headers: H });
  const j = await r.json().catch(() => null);
  return j && j[0] ? j[0].data : null;
};
const saveTeam = (id, data) => fetch(`${SU}/rest/v1/teams?id=eq.${encodeURIComponent(id)}`, {
  method: 'PATCH', headers: H, body: JSON.stringify({ data })
});

const getSetting = async key => { const r = await fetch(`${SU}/rest/v1/settings?key=eq.${encodeURIComponent(key)}&select=value`, { headers: H }); const j = await r.json().catch(() => null); return j && j[0] ? j[0].value : null; };
const setSetting = (key, value) => fetch(`${SU}/rest/v1/settings`, { method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ key, value }) });
const strikeDb = { getSetting, setSetting, getP, patchP };
// strike no faltoso (5v5: capitão do time); nunca trava o W.O.
async function strikeWo(tid, t, sideId, reason) {
  try {
    let uid = sideId;
    if (t.mode === '5v5') { const tm = await getTeam(sideId); uid = tm && tm.cap; }
    if (uid) await ST.addStrike(strikeDb, uid, { tid, reason, confirmou: !!((t.confirm || {})[sideId]) });
  } catch (e) { /* strike é punição, não pode travar o campeonato */ }
}

// Propaga vagas vazias (W.O. duplo / remoção sem adversário): quem está
// sozinho na fase seguinte avança por W.O. (sem pontos/vitória, igual bye);
// se os dois lados da fase seguinte estão vazios, ela também vira W.O. duplo
// e propaga. Final com W.O. duplo: campeonato encerra SEM campeão.
function settle(t){
  let mudou=true;
  while(mudou){mudou=false;
    const R=Math.max(...t.m.map(x=>x.r));
    for(const m of t.m){
      if(m.w||m.doneWo||m.bye)continue;
      const eA=!!m.emptyA,eB=!!m.emptyB;
      if(eA&&eB){m.doneWo=1;m.sa=0;m.sb=0;mudou=true;propagaVazio(t,m,R)}
      else if(eA&&m.b){m.w=m.b;m.woAdvance=1;m.sa=0;m.sb=0;mudou=true;avanca(t,m,R)}
      else if(eB&&m.a){m.w=m.a;m.woAdvance=1;m.sa=0;m.sb=0;mudou=true;avanca(t,m,R)}
    }
  }
}
function avanca(t,m,R){
  if(m.r==R){t.status='done';t.champ=m.w;t.end=Date.now();return}
  const nx=t.m.find(y=>y.r==m.r+1&&y.i==(m.i>>1));
  if(nx){nx[m.i%2?'b':'a']=m.w;if(!t.seq&&nx.a&&nx.b&&!nx.w&&!nx.doneWo)nx.readyAt=Date.now()}
}
function propagaVazio(t,m,R){
  if(m.r==R){t.status='done';t.champ=null;t.end=Date.now();return}
  const nx=t.m.find(y=>y.r==m.r+1&&y.i==(m.i>>1));
  if(nx)nx[m.i%2?'emptyB':'emptyA']=1;
}

// Aplica o resultado igual ao botão manual do Admin: pontos Elo (K=32),
// avança o vencedor na chave, coroa o campeão na final.
async function applyResult(tid, t, k, sa, sb) {
  const m = t.m[k];
  // bye (avanço direto, b null) nunca passa por aqui: não credita pontos
  // nem vitória — só confronto jogado, com os dois lados, credita.
  if (!m || m.w || !m.a || !m.b || m.bye) return null;
  const R = Math.max(...t.m.map(x => x.r));
  m.sa = sa; m.sb = sb; m.w = sa > sb ? m.a : m.b;
  const lo = sa > sb ? m.b : m.a;
  if (t.mode === '5v5') {
    // 5v5: pontos Elo são DO TIME (começa com 1000), título pro time campeão
    const ta = await getTeam(m.w), tb = await getTeam(lo);
    if (ta && tb) {
      const ra = ta.pts || 1000, rb = tb.pts || 1000;
      const ea = 1 / (1 + 10 ** ((rb - ra) / 400));
      const nA = Math.round(ra + 32 * (1 - ea));
      const nB = Math.max(0, Math.round(rb - 32 * (1 - ea)));
      m.dW = nA - ra; m.dL = nB - rb;
      ta.pts = nA; ta.w = (ta.w || 0) + 1;
      if (m.r == R) ta.titles = (ta.titles || 0) + 1;
      tb.pts = nB; tb.l = (tb.l || 0) + 1;
      await saveTeam(m.w, ta);
      await saveTeam(lo, tb);
    }
  } else {
    const pa = await getP(m.w), pb = await getP(lo);
    if (pa && pb) {
      const da = t.div || dOf(pa), db = t.div || dOf(pb);
      const ra = pt(pa, da), rb = pt(pb, db);
      const ea = 1 / (1 + 10 ** ((rb - ra) / 400));
      const nA = Math.round(ra + 32 * (1 - ea));
      const nB = Math.max(0, Math.round(rb - 32 * (1 - ea)));
      m.dW = nA - ra; m.dL = nB - rb;
      const upW = { w: (pa.w || 0) + 1, pts: { ...(pa.pts || {}), [da]: nA } };
      if (m.r == R) upW.titles = (pa.titles || 0) + 1;
      await patchP(m.w, upW);
      await patchP(lo, { l: (pb.l || 0) + 1, pts: { ...(pb.pts || {}), [db]: nB } });
    }
  }
  if (t.reports) delete t.reports[k];
  if (m.r == R) { t.status = 'done'; t.champ = m.w; t.end = Date.now(); }
  else {
    const nx = t.m.find(y => y.r == m.r + 1 && y.i == (m.i >> 1));
    if (nx) {
      nx[m.i % 2 ? 'b' : 'a'] = m.w;
      // modo automático (sem organizador): check-in do próximo confronto já começa
      if (!t.seq && nx.a && nx.b && !nx.w) nx.readyAt = Date.now();
    }
  }
  settle(t);
  await saveT(tid, t);
  return { tid, k, champ: m.r == R };
}

async function uploadPrint(tid, k, b64) {
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < 1000 || buf.length > 3 * 1024 * 1024) throw new Error('Print inválido ou muito grande.');
  // cria o bucket na primeira vez (ignora erro se já existir)
  await fetch(`${SU}/storage/v1/bucket`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ id: 'prints', name: 'prints', public: true })
  }).catch(() => {});
  const path = `${tid}-${k}-${Date.now()}.jpg`;
  const r = await fetch(`${SU}/storage/v1/object/prints/${path}`, {
    method: 'POST',
    headers: { apikey: SK, Authorization: 'Bearer ' + SK, 'Content-Type': 'image/jpeg', 'x-upsert': 'true' },
    body: buf
  });
  if (!r.ok) throw new Error('Falha ao guardar o print (' + r.status + ').');
  return `${SU}/storage/v1/object/public/prints/${path}`;
}

module.exports = async (req, res) => {
  try {
    if (!SU || !SK) return res.status(501).json({ error: 'Resultado automático ainda não configurado na Vercel (SUPABASE_URL / SUPABASE_SERVICE_KEY).' });
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método inválido' });
    const tk = (req.headers.authorization || '').replace('Bearer ', '');
    const ur = await fetch(SU + '/auth/v1/user', { headers: { apikey: SK, Authorization: 'Bearer ' + tk } });
    if (!ur.ok) return res.status(401).json({ error: 'Faça login novamente.' });
    const uid = (await ur.json()).id;
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const act = b.action;

    // tick: aplica prazos vencidos (confirmação e W.O.) nos campeonatos em andamento
    // e apaga prints com mais de 30 dias (o print é prova de contestação;
    // depois disso não precisa guardar e o armazenamento free agradece).
    if (act === 'tick') {
      try {
        const lr = await fetch(SU + '/storage/v1/object/list/prints', {
          method: 'POST', headers: H, body: JSON.stringify({ prefix: '', limit: 1000 })
        });
        if (lr.ok) {
          const files = await lr.json();
          const velhos = (files || []).map(f => f.name).filter(n => {
            const m = /-(\d{13})\.jpg$/.exec(n || '');
            return m && Date.now() - (+m[1]) > 30 * 24 * 60 * 60 * 1000;
          }).slice(0, 100);
          if (velhos.length) await fetch(SU + '/storage/v1/object/prints', {
            method: 'DELETE', headers: H, body: JSON.stringify({ prefixes: velhos })
          });
        }
      } catch (e) { /* limpeza é bônus: nunca trava o tick */ }
      const r = await fetch(`${SU}/rest/v1/tournaments?select=id,data`, { headers: H });
      const rows = await r.json();
      const applied = [];
      for (const row of rows || []) {
        const t = row.data;
        if (!t || t.status !== 'run' || !t.m) continue;
        for (let k = 0; k < t.m.length; k++) {
          const m = t.m[k];
          if (!m.a || !m.b || m.w) continue;
          const rep = t.reports && t.reports[k];
          const R = Math.max(...t.m.map(x => x.r));
          const need = (((m.r == R ? t.fmd : t.md) >> 1) + 1);
          if (rep && rep.st === 'pend' && Date.now() - rep.at > CONFIRM_MS) {
            const a = await applyResult(row.id, t, k, rep.sa, rep.sb);
            if (a) applied.push(a);
          } else if (!rep && m.readyAt && Date.now() - m.readyAt > WO_MS) {
            const ck = (t.checkins && t.checkins[k]) || {};
            const aIn = !!ck[m.a], bIn = !!ck[m.b];
            if (aIn !== bIn) { // só um apareceu: W.O. pro outro
              const a = await applyResult(row.id, t, k, aIn ? need : 0, aIn ? 0 : need);
              if (a) await strikeWo(row.id, t, aIn ? m.b : m.a, 'wo-checkin');
              if (a) applied.push({ ...a, wo: true });
            }
          }
        }
      }
      return res.json({ ok: true, applied });
    }

    const tid = String(b.tid || ''), k = +b.k;
    const t = await getT(tid);
    if (!t || !t.m || !t.m[k]) return res.status(404).json({ error: 'Campeonato ou confronto não encontrado.' });
    const m = t.m[k];
    const R = Math.max(...t.m.map(x => x.r));
    const need = (((m.r == R ? t.fmd : t.md) >> 1) + 1);
    // X1: jogador do confronto. 5v5: só o capitão de cada time (side = id do time)
    let side = null;
    if (t.mode === '5v5') {
      const [ta, tb] = await Promise.all([m.a ? getTeam(m.a) : null, m.b ? getTeam(m.b) : null]);
      if (ta && ta.cap === uid) side = m.a;
      else if (tb && tb.cap === uid) side = m.b;
    } else if (uid === m.a || uid === m.b) side = uid;
    const isPlayer = !!side;
    const who = t.mode === '5v5' ? 'Só o capitão de cada time' : 'Só os jogadores do confronto';
    t.reports = t.reports || {};
    const rep = t.reports[k];

    if (act === 'release') {
      const me = await getP(uid);
      if (!me || !me.is_admin) return res.status(403).json({ error: 'Só o organizador libera o confronto.' });
      if (!m.a || !m.b || m.w) return res.status(400).json({ error: 'Confronto ainda não está pronto.' });
      m.readyAt = Date.now(); // o prazo de check-in (15 min) começa agora
      await saveT(tid, t);
      return res.json({ ok: true });
    }

    if (act === 'checkin') {
      if (!isPlayer) return res.status(403).json({ error: who + ' faz check-in.' });
      if (m.w) return res.status(400).json({ error: 'Confronto já encerrado.' });
      if (!m.readyAt) return res.status(400).json({ error: 'Aguardando o organizador liberar o confronto.' });
      t.checkins = t.checkins || {};
      t.checkins[k] = t.checkins[k] || {};
      t.checkins[k][side] = Date.now();
      await saveT(tid, t);
      return res.json({ ok: true });
    }

    if (act === 'report') {
      const meR = await getP(uid);
      const isAdm = !!(meR && meR.is_admin);
      if (!isPlayer && !isAdm) return res.status(403).json({ error: who + ' informa o resultado.' });
      if (m.w) return res.status(400).json({ error: 'Confronto já encerrado.' });
      if (!m.a || !m.b) return res.status(400).json({ error: 'Confronto ainda não está pronto.' });
      if (rep) return res.status(400).json({ error: rep.by === side ? 'Você já informou este resultado — aguardando o adversário.' : 'O adversário já informou o resultado — confirme ou conteste.' });
      const sa = +b.sa, sb = +b.sb;
      if (Math.max(sa, sb) !== need || Math.min(sa, sb) >= need || sa < 0 || sb < 0)
        return res.status(400).json({ error: 'Placar inválido: o vencedor precisa de ' + need + ' vitória(s).' });
      if (isAdm) { // organizador lança direto, sem print e sem espera de confirmação
        const a = await applyResult(tid, t, k, sa, sb);
        return res.json({ ok: true, applied: a ? [a] : [], admin: true });
      }
      if (!b.print) return res.status(400).json({ error: 'Anexe o print da tela final da partida.' });
      const url = await uploadPrint(tid, k, String(b.print));
      t.reports[k] = { by: side, sa, sb, print: url, at: Date.now(), st: 'pend' };
      await saveT(tid, t);
      return res.json({ ok: true });
    }

    if (act === 'confirm' || act === 'contest') {
      if (!rep || rep.st !== 'pend') return res.status(400).json({ error: 'Não há resultado aguardando confirmação.' });
      if (!isPlayer || rep.by === side) return res.status(403).json({ error: 'Só o adversário confirma ou contesta.' });
      if (act === 'contest') {
        rep.st = 'contest';
        await saveT(tid, t);
        return res.json({ ok: true, contested: true });
      }
      const a = await applyResult(tid, t, k, rep.sa, rep.sb);
      return res.json({ ok: true, applied: a ? [a] : [] });
    }

    if (act === 'admin_apply' || act === 'admin_reject') {
      const me = await getP(uid);
      if (!me || !me.is_admin) return res.status(403).json({ error: 'Só o organizador resolve contestação.' });
      if (act === 'admin_reject') {
        delete t.reports[k];
        await saveT(tid, t);
        return res.json({ ok: true });
      }
      const sa = +b.sa, sb = +b.sb;
      if (Math.max(sa, sb) !== need || Math.min(sa, sb) >= need)
        return res.status(400).json({ error: 'Placar inválido: o vencedor precisa de ' + need + ' vitória(s).' });
      const a = await applyResult(tid, t, k, sa, sb);
      return res.json({ ok: true, applied: a ? [a] : [] });
    }

    if (act === 'woDouble' || act === 'removePlayer' || act === 'substitute') {
      const me = await getP(uid);
      if (!me || !me.is_admin) return res.status(403).json({ error: 'Só o organizador faz isso.' });
      if (t.status !== 'run') return res.status(400).json({ error: 'Campeonato não está em andamento.' });
      if (m.w || m.doneWo || m.bye) return res.status(400).json({ error: 'Confronto já encerrado.' });
      if (rep) return res.status(400).json({ error: 'Há resultado informado neste confronto — resolva/recuse ele antes.' });
      if (act === 'woDouble') {
        if (!m.a || !m.b) return res.status(400).json({ error: 'W.O. duplo é pra confronto com os dois lados definidos.' });
        m.doneWo = 1; m.sa = 0; m.sb = 0; // os dois fora, sem pontos de vitória
        await strikeWo(tid, t, m.a, 'wo-duplo'); await strikeWo(tid, t, m.b, 'wo-duplo');
        propagaVazio(t, m, R); settle(t);
        await saveT(tid, t);
        return res.json({ ok: true, woDouble: true, champ: t.status === 'done' ? t.champ : undefined });
      }
      const sideKey = b.side === 'b' ? 'b' : 'a';
      if (!m[sideKey]) return res.status(400).json({ error: 'Esse lado do confronto está vazio.' });
      if (act === 'removePlayer') {
        await strikeWo(tid, t, m[sideKey], 'removido-falta');
        const outro = sideKey === 'a' ? m.b : m.a;
        if (outro) { // adversário avança por W.O. (pontos normais de W.O.)
          const a = await applyResult(tid, t, k, sideKey === 'b' ? need : 0, sideKey === 'a' ? need : 0);
          return res.json({ ok: true, applied: a ? [a] : [], wo: true });
        }
        m[sideKey] = null; m[sideKey === 'a' ? 'emptyA' : 'emptyB'] = 1;
        settle(t); await saveT(tid, t);
        return res.json({ ok: true, wo: true });
      }
      // substitute: troca jogador/time de confronto ainda não jogado
      const novo = String(b.novo || '');
      if (!novo || novo === m.a || novo === m.b) return res.status(400).json({ error: 'Escolha outro jogador pra substituir.' });
      if (t.m.some(x => x.a === novo || x.b === novo))
        return res.status(400).json({ error: 'Esse jogador já está na chave deste campeonato.' });
      if (t.mode === '5v5') {
        const tm = await getTeam(novo);
        if (!tm) return res.status(400).json({ error: 'Time não encontrado.' });
      } else {
        const np = await getP(novo);
        if (!np || !np.riot) return res.status(400).json({ error: 'Jogador não encontrado (precisa ter perfil com Riot ID).' });
        if (!(np.joined || []).includes(tid))
          await patchP(novo, { joined: [...(np.joined || []), tid] });
      }
      const velho = m[sideKey];
      m[sideKey] = novo;
      if (t.checkins && t.checkins[k]) { delete t.checkins[k][velho]; }
      if (t.seq) delete m.readyAt; else if (m.a && m.b) m.readyAt = Date.now();
      await saveT(tid, t);
      return res.json({ ok: true, substituted: true });
    }

    res.status(400).json({ error: 'Ação inválida' });
  } catch (e) {
    res.status(502).json({ error: 'Erro no resultado automático: ' + e.message });
  }
};
