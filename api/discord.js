// Proxy do webhook do Discord (#hall-da-fama) — Caverna League.
//
// POR QUE UM PROXY (e não o webhook direto no site):
// 1. O navegador NÃO pode chamar o webhook do Discord direto: o Discord não
//    libera CORS (não devolve Access-Control-Allow-Origin), então o fetch do
//    site seria bloqueado. O site chama esta função (mesma origem, sem CORS)
//    e ela repassa a mensagem para o Discord.
// 2. A URL do webhook é como uma senha: quem tem ela pode postar no
//    #hall-da-fama. Ela NÃO pode ir para o site nem para a tabela `settings`
//    do Supabase (a policy s_sel deixa a tabela legível por qualquer visitante
//    anônimo). Ela fica SÓ na variável de ambiente DISCORD_WEBHOOK_URL na Vercel.
//
// COMO ATIVAR: no Discord, crie o canal #hall-da-fama e, nele, Editar canal →
// Integrações → Webhooks → Novo webhook → Copiar URL. Na Vercel, projeto X1-
// → Settings → Environment Variables → DISCORD_WEBHOOK_URL = <URL copiada> →
// Redeploy. Depois, no Admin do site, cole o ID do canal #hall-da-fama no
// campo "Canal Hall da Fama", ligue "Envio automático" e use "Testar envio".
//
// POST {content} -> repassa para o webhook (com @everyone liberado).
// GET ?status=1 -> {configured: true/false} (nunca devolve a URL).
const WH=process.env.DISCORD_WEBHOOK_URL;
const WHA=process.env.DISCORD_WEBHOOK_ANUNCIO_URL;
module.exports=async(req,res)=>{
  if(req.method==='GET'&&req.query&&req.query.status==='1')return res.json({configured:!!WH});
  if(req.method!=='POST')return res.status(405).json({error:'Método inválido'});
  if(!WH)return res.status(501).json({error:'Webhook do Discord ainda não configurado na Vercel (DISCORD_WEBHOOK_URL).',code:'not_configured'});
  try{
    const body=typeof req.body==='string'?JSON.parse(req.body||'{}'):(req.body||{});
    const content=String(body.content||'').slice(0,1800);
    const url=(body.canal==='anuncio'&&WHA)?WHA:WH;
    if(!content)return res.status(400).json({error:'Mensagem vazia.'});
    const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({content,allowed_mentions:{parse:['everyone']}}),signal:AbortSignal.timeout(8000)});
    if(!r.ok)return res.status(502).json({error:'O Discord recusou o envio (HTTP '+r.status+').'});
    return res.json({ok:true});
  }catch(e){return res.status(502).json({error:'Erro ao falar com o Discord: '+e.message})}
};
