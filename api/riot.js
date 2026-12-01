const R=process.env.RIOT_API_KEY,SU=process.env.SUPABASE_URL,SK=process.env.SUPABASE_SERVICE_KEY,PL=process.env.RIOT_PLATFORM||'br1',RG=process.env.RIOT_REGION||'americas';
const TR={IRON:'Ferro',BRONZE:'Bronze',SILVER:'Prata',GOLD:'Ouro',PLATINUM:'Platina',EMERALD:'Esmeralda',DIAMOND:'Diamante',MASTER:'Mestre+',GRANDMASTER:'Mestre+',CHALLENGER:'Mestre+'};
const rf=async u=>{const r=await fetch(u,{headers:{'X-Riot-Token':R}});if(!r.ok)throw new Error('Riot '+r.status);return r.json()};
const H={apikey:SK,Authorization:'Bearer '+SK,'Content-Type':'application/json'};
module.exports=async(req,res)=>{try{
if(!R||!SU||!SK)return res.status(500).json({error:'A verificação automática ainda não está configurada.'});
if(req.method!=='POST')return res.status(405).json({error:'Método inválido'});
const tk=(req.headers.authorization||'').replace('Bearer ','');
const ur=await fetch(SU+'/auth/v1/user',{headers:{apikey:SK,Authorization:'Bearer '+tk}});if(!ur.ok)return res.status(401).json({error:'Faça login novamente.'});
const uid=(await ur.json()).id;
const p=(await (await fetch(`${SU}/rest/v1/profiles?id=eq.${uid}&select=*`,{headers:H})).json())[0];
if(!p||!p.riot||!p.riot.includes('#'))return res.status(400).json({error:'Salve seu Riot ID (Nome#TAG) no perfil primeiro.'});
const body=typeof req.body==='string'?JSON.parse(req.body):(req.body||{});
const [n,g]=p.riot.split('#');
const ac=await rf(`https://${RG}.api.riotgames.com/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(n.trim())}/${encodeURIComponent(g.trim())}`);
const sm=await rf(`https://${PL}.api.riotgames.com/lol/summoner/v4/summoners/by-puuid/${ac.puuid}`);
const patch=o=>fetch(`${SU}/rest/v1/profiles?id=eq.${uid}`,{method:'PATCH',headers:H,body:JSON.stringify(o)});
if(body.action==='start'){const t=(sm.profileIconId+1)%29;await patch({puuid:ac.puuid,icon_target:t});return res.json({ok:true,target:t})}
if(body.action==='check'){
if(p.icon_target==null||sm.profileIconId!==p.icon_target||p.puuid!==ac.puuid)return res.json({pending:true});
const le=await rf(`https://${PL}.api.riotgames.com/lol/league/v4/entries/by-puuid/${ac.puuid}`);
const q=le.find(x=>x.queueType==='RANKED_SOLO_5x5');
if(!q)return res.json({error:'Conta sem ranqueada solo/duo nesta temporada (unranked).'});
await patch({ver:true,elo:TR[q.tier]||p.elo,icon_target:null});return res.json({ok:true,elo:TR[q.tier]})}
res.status(400).json({error:'Ação inválida'})}catch(e){res.status(502).json({error:'Erro ao falar com a Riot: '+e.message})}};
