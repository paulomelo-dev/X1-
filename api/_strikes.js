// Strikes por falta/W.O. — Caverna League.
// Regras: falta sem avisar = 1 strike; confirmou presença e faltou = 2.
// 1 strike: alerta no perfil/ranking. 2 strikes: -30 pts (liga do jogador)
// + fora de campeonato premiado por 30 dias. 3+: suspensão 30 dias de todos.
// Cada strike expira 90 dias depois. Um strike por jogador por campeonato
// (idempotente pelo tid). Guardado em settings (chave 'strikes'), sem tabela nova.
const DIA = 24 * 60 * 60 * 1000;
const EXPIRA_MS = 90 * DIA, BLOQUEIO_MS = 30 * DIA, PENALIDADE_PTS = 30;
const E = ['Ferro','Bronze','Prata','Ouro','Platina','Esmeralda','Diamante','Mestre+'];
const DV = [4,4,3,3,2,2,1,1];

const ativos = (rec, now) => ((rec && rec.list) || [])
  .filter(s => now - s.at < EXPIRA_MS).reduce((a, s) => a + (s.n || 1), 0);
const premiado = t => (parseFloat(String((t && t.fee) || 0).replace(',', '.')) || 0) > 0
  || /[1-9]/.test(String((t && t.prize) || ''));
const fmt = ts => new Date(ts).toLocaleDateString('pt-BR');

// mensagem de bloqueio de inscrição, ou null se pode entrar
function bloqueio(t, rec, now) {
  if (!rec) return null;
  if (rec.suspUntil && rec.suspUntil > now)
    return 'Você está suspenso por faltas (strikes) até ' + fmt(rec.suspUntil) + ' — volta a jogar campeonatos depois dessa data. Fale com o organizador se foi engano.';
  if (premiado(t) && rec.premUntil && rec.premUntil > now)
    return 'Você está fora de campeonato premiado por faltas (2 strikes) até ' + fmt(rec.premUntil) + '. Campeonato grátis sem prêmio você pode jogar.';
  return null;
}

// db: {getSetting,setSetting,getP,patchP}
async function addStrike(db, uid, opts) {
  const { tid, reason, confirmou, now = Date.now() } = opts || {};
  if (!uid) return null;
  const all = (await db.getSetting('strikes')) || {};
  all.byUid = all.byUid || {};
  const rec = all.byUid[uid] || (all.byUid[uid] = { list: [] });
  rec.list = rec.list || [];
  if (tid && rec.list.some(s => s.tid === tid)) return { rec, dup: true, total: ativos(rec, now) };
  const antes = ativos(rec, now);
  rec.list.push({ at: now, tid: tid || null, n: confirmou ? 2 : 1, reason: reason || 'wo' });
  rec.list = rec.list.filter(s => now - s.at < EXPIRA_MS);
  const total = ativos(rec, now);
  let penalidade = 0;
  if (antes < 2 && total >= 2) {
    rec.premUntil = now + BLOQUEIO_MS;
    const p = await db.getP(uid);
    if (p) {
      const d = p.dv || DV[E.indexOf(p.elo)] || 4;
      const atual = (p.pts && p.pts[d]) || 1000;
      penalidade = PENALIDADE_PTS;
      await db.patchP(uid, { pts: { ...(p.pts || {}), [d]: Math.max(0, atual - PENALIDADE_PTS) } });
    }
  }
  if (total >= 3) rec.suspUntil = now + BLOQUEIO_MS;
  await db.setSetting('strikes', all);
  return { rec, total, penalidade };
}

async function getRec(db, uid) {
  const all = (await db.getSetting('strikes')) || {};
  return (all.byUid || {})[uid] || null;
}

module.exports = { ativos, premiado, bloqueio, addStrike, getRec, EXPIRA_MS, BLOQUEIO_MS, PENALIDADE_PTS };
