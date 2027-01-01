import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js?v=50';

const sb = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
const app = document.querySelector('#app');
const SITE_URL = 'https://eversonbnu19.github.io/MEI/';
const brl = n => new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(n||0));
const fmt = x => x ? new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short'}).format(new Date(x)) : '—';
const esc = s => String(s ?? '').replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
const today = () => new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(new Date());
let profile = null, sessionId = null, tab = 'inicio', companyLink = null;
// Dados que a tela acabou de buscar. Os módulos patch-* reaproveitam em vez de consultar de novo.
function shareScreen(values){ window.__GESTAO_SCREEN__={profile,statusLabel,modelLabel,...values}; }
const statusLabel = s => ({awaiting_invoice:'Aguardando NF',invoice_sent:'NF enviada',invoice_received:'NF confirmada',sent_to_payment:'Enviado ao pagamento',paid:'Pago',erp_posted:'Lançada no ERP'}[s]||s||'—');
const modelLabel = m => ({hour:'Por hora',piece:'Por peça'}[m]||m||'—');
const spDay = x => new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(new Date(x));

function requiredGps(){
  if(!navigator.geolocation) return Promise.reject(new Error('Este dispositivo não disponibiliza localização. O registro por hora exige GPS.'));
  return new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(
    p=>{
      const accuracy=Number(p.coords.accuracy||0);
      if(!Number.isFinite(p.coords.latitude)||!Number.isFinite(p.coords.longitude)||accuracy<=0) return reject(new Error('Não foi possível confirmar uma localização válida.'));
      if(accuracy>100) return reject(new Error('A precisão do GPS está baixa demais (acima de 100 m). Aguarde um sinal melhor para registrar.'));
      resolve({latitude:p.coords.latitude,longitude:p.coords.longitude,accuracy});
    },
    e=>reject(new Error(e.code===1?'A localização foi negada. Autorize o GPS para registrar horas.':e.code===3?'A localização demorou demais. Tente novamente em local aberto.':'Não foi possível obter o GPS. Ative a localização e tente novamente.')),
    {enableHighAccuracy:true,timeout:15000,maximumAge:0}
  ));
}

function toast(t){
  const d=document.createElement('div');
  d.className='toast'; d.textContent=t; document.body.append(d);
  setTimeout(()=>d.remove(),3200);
}
// O entry-guard.js trava o botão no clique; aqui ele é liberado quando a operação termina.
function onAction(selector,run){
  document.querySelectorAll(selector).forEach(b=>b.onclick=async()=>{
    try{await run(b);}catch(e){toast(e.message);}finally{window.__GESTAO_RELEASE_ACTION__(b);}
  });
}
async function q(table,opts={}){
  let x=sb.from(table).select(opts.select||'*');
  if(opts.eq) for(const[k,v] of Object.entries(opts.eq)) x=x.eq(k,v);
  if(opts.order) x=x.order(opts.order,{ascending:false});
  const {data,error}=await x; if(error) throw error; return data;
}
async function audit(type,entity,id,details={}){ await sb.rpc('mei_audit',{event_type:type,entity_type:entity,entity_id:String(id||''),details}); }
async function loadProfile(){
  const {data:{user}}=await sb.auth.getUser(); if(!user) return null;
  const {data,error}=await sb.from('mei_profiles').select('*').eq('id',user.id).single();
  if(error) throw error; profile=data; return data;
}
function shell(content,tabs=[]){
  const roleLabel=profile.role==='mei'?'Execução mobile':profile.role==='company'?'Gestão da empresa':'Auditoria da empresa';
  app.innerHTML=`<header class="top"><div><b>MEI Contratos Auditáveis</b><small>${roleLabel}</small></div><div><small>${esc(profile.name||profile.email)}</small><button id="logout" class="sec">Sair</button></div></header><main class="wrap ${profile.role==='mei'?'mei-mobile':''}">${tabs.length?`<nav class="tabs">${tabs.map(x=>`<button data-tab="${x[0]}" class="${tab===x[0]?'active':''}">${x[1]}</button>`).join('')}</nav>`:''}${content}</main>`;
  document.querySelector('#logout').onclick=logout;
  document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{if(document.querySelector('.email-model[data-dirty="true"],.reminder-model[data-dirty="true"]')&&!confirm('Há mensagens não salvas. Sair sem salvar?'))return;tab=b.dataset.tab;render();});
}

async function loginView(){
  app.innerHTML=`<div class="login"><div class="card"><h1>MEI Contratos Auditáveis</h1><p class="meta">Primeiro acesso: cadastre a empresa. Depois, dentro do painel da empresa, convide os MEIs e a Auditoria.</p><div class="field"><label>E-mail</label><input id="email" type="email" autocomplete="email"></div><div class="field"><label>Senha</label><input id="pass" type="password" autocomplete="current-password"></div><button class="pri full" id="login">Entrar</button><hr style="border:0;border-top:1px solid #e4e7ec;margin:20px 0"><h3>Cadastrar empresa</h3><div class="field"><label>Nome do responsável</label><input id="name"></div><div class="field"><label>Razão social / Nome da empresa</label><input id="companyName"></div><div class="field"><label>CNPJ da empresa</label><input id="cnpj"></div><button class="sec full" id="signup">Criar empresa com e-mail e senha acima</button><p class="meta">O primeiro cadastro cria o perfil <b>Empresa</b>. MEIs e Auditoria não se cadastram livremente: recebem convite por e-mail da empresa.</p></div></div>`;

  const emailEl=document.querySelector('#email');
  const passEl=document.querySelector('#pass');
  const nameEl=document.querySelector('#name');
  const companyNameEl=document.querySelector('#companyName');
  const cnpjEl=document.querySelector('#cnpj');
  const loginBtn=document.querySelector('#login');
  const signupBtn=document.querySelector('#signup');

  loginBtn.onclick=async()=>{
    try{
      const email=(emailEl?.value||'').trim();
      const password=passEl?.value||'';
      if(!email||!password) throw new Error('Informe e-mail e senha.');
      const {error}=await sb.auth.signInWithPassword({email,password});
      if(error) throw error;
      await afterLogin();
    }catch(e){toast(e.message)}
  };

  signupBtn.onclick=async()=>{
    try{
      const email=(emailEl?.value||'').trim();
      const password=passEl?.value||'';
      const name=(nameEl?.value||'').trim();
      const companyName=(companyNameEl?.value||'').trim();
      const cnpj=(cnpjEl?.value||'').trim();
      if(!email||!password||!companyName) throw new Error('Preencha e-mail, senha e nome da empresa.');
      const {error}=await sb.auth.signUp({
        email,
        password,
        options:{emailRedirectTo:SITE_URL,data:{name,company_name:companyName,cnpj}}
      });
      if(error) throw error;
      toast('Empresa cadastrada. Verifique o e-mail para confirmar o acesso.');
    }catch(e){toast(e.message)}
  };
}

// Um acesso por login real: recarregar a página ou reabrir o app reaproveita o registro.
const ACCESS_KEY='gestao-acesso';
async function registerAccess(){
  const {data:{session}}=await sb.auth.getSession();
  const claims=session.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
  const login=JSON.parse(atob(claims)).session_id;
  try{
    const saved=JSON.parse(localStorage.getItem(ACCESS_KEY));
    if(login&&saved?.login===login){sessionId=saved.id;return;}
  }catch(e){console.warn('Registro de acesso anterior indisponível:',e);}
  const d={user_agent:navigator.userAgent,platform:navigator.platform||'',timezone:Intl.DateTimeFormat().resolvedOptions().timeZone};
  const {data,error}=await sb.from('mei_access_sessions').insert({user_id:profile.id,...d}).select().single();
  if(error) throw error;
  sessionId=data.id;
  try{localStorage.setItem(ACCESS_KEY,JSON.stringify({login,id:sessionId}));}
  catch(e){console.warn('Registro de acesso não pôde ser guardado:',e);}
  await audit('login','access_session',sessionId,d);
}
async function afterLogin(){
  await loadProfile(); await registerAccess(); tab='inicio'; render();
}
async function logout(){
  try{ if(sessionId){await sb.from('mei_access_sessions').update({logged_out_at:new Date().toISOString()}).eq('id',sessionId); await audit('logout','access_session',sessionId);} }
  finally{try{localStorage.removeItem(ACCESS_KEY);}catch(e){console.warn(e);} await sb.auth.signOut(); profile=null; sessionId=null; companyLink=null; window.__GESTAO_SCREEN__=null; loginView();}
}
async function render(){
  try{
    if(profile.role==='mei') await renderMei();
    else if(profile.role==='company') await renderCompany();
    else if(profile.role==='auditor') await renderAudit();
    else throw new Error('Perfil sem permissão válida.');
  }catch(e){console.error(e);toast(e.message)}
}

async function renderMei(){
  const tabs=[['inicio','Registrar'],['historico','Mês atual'],['fechamentos','Notas fiscais']];
  if(tab==='historico') return meiHistory(tabs);
  if(tab==='fechamentos') return meiClosures(tabs);
  const [contracts,hrs,pcs]=await Promise.all(['mei_contracts','mei_hour_entries','mei_piece_entries'].map(table=>q(table,{eq:{mei_id:profile.id}})));
  const pieceContracts=contracts.filter(c=>c.status==='active'&&c.model!=='hour');
  const ratesByContract=new Map(await Promise.all(pieceContracts.map(async c=>[c.id,await q('mei_piece_rates',{eq:{contract_id:c.id}})])));
  const dayH=hrs.filter(x=>!x.is_voided&&x.ended_at&&spDay(x.ended_at)===today()).reduce((s,x)=>s+Number(x.total_value||0),0);
  const dayP=pcs.filter(x=>!x.is_voided&&spDay(x.produced_at)===today()).reduce((s,x)=>s+Number(x.total_value||0),0);
  let cards=`<div class="grid"><div class="card kpi"><small>Valor hoje</small><strong>${brl(dayH+dayP)}</strong></div><div class="card kpi"><small>Contratos ativos</small><strong>${contracts.filter(c=>c.status==='active').length}</strong></div></div>`;
  const openEntry=c=>hrs.find(x=>x.contract_id===c.id&&!x.ended_at);
  for(const c of contracts.filter(c=>c.status==='active'||openEntry(c))){
    if(c.model==='hour'){
      const running=openEntry(c);
      // O banco só aceita a saída pelo MEI no mesmo mês da entrada.
      const expired=running&&spDay(running.started_at).slice(0,7)!==today().slice(0,7);
      cards+=`<section class="hero-action"><span class="badge b-blue">Por hora</span><h2>${esc(c.code)}</h2><p class="meta">${esc(c.service)} • ${brl(c.hour_rate)}/h</p>${running?`<div class="clock">Em andamento</div><p>Entrada oficial: <b>${fmt(running.started_at)}</b></p>${expired?'<p class="notice">A saída não foi registrada no mês da entrada. Peça à Empresa para informar a saída; depois disso você poderá registrar uma nova entrada.</p>':`<button class="danger bigbtn" data-end="${running.id}">Registrar saída</button>`}`:`<button class="pri bigbtn" data-start="${c.id}">Registrar entrada</button>`}</section>`;
    }else{
      const rates=ratesByContract.get(c.id);
      cards+=`<section class="hero-action"><span class="badge b-blue">Por peça</span><h2>${esc(c.code)}</h2><p class="meta">${esc(c.service)}</p><div class="field"><label>Tipo de peça</label><select id="piece_${c.id}">${rates.filter(r=>r.active).map(r=>`<option value="${r.id}">${esc(r.piece_name)} — ${brl(r.unit_rate)}</option>`).join('')}</select></div><div class="two"><div class="field"><label>Número do lote</label><input id="lot_${c.id}" placeholder="Obrigatório"></div><div class="field"><label>Quantidade</label><input id="qty_${c.id}" type="number" step="0.001" min="0"></div></div><button class="pri bigbtn" data-piece="${c.id}">Registrar produção</button></section>`;
    }
  }
  shell(cards,tabs);
  onAction('[data-start]',async b=>{
    const gps=await requiredGps();
    const {error}=await sb.rpc('mei_start_hour',{p_contract:b.dataset.start,p_session:sessionId,p_latitude:gps.latitude,p_longitude:gps.longitude,p_accuracy:gps.accuracy});
    if(error) throw error;
    toast('Entrada registrada com GPS confirmado');await render();
  });
  onAction('[data-end]',async b=>{
    const gps=await requiredGps();
    const {error}=await sb.rpc('mei_end_hour',{p_entry:b.dataset.end,p_session:sessionId,p_latitude:gps.latitude,p_longitude:gps.longitude,p_accuracy:gps.accuracy});
    if(error) throw error;
    toast('Saída registrada com GPS confirmado');await render();
  });
  onAction('[data-piece]',async b=>{
    const id=b.dataset.piece;
    const {error}=await sb.rpc('mei_add_piece',{p_contract:id,p_piece_rate:document.querySelector(`#piece_${id}`).value,p_lot:document.querySelector(`#lot_${id}`).value,p_quantity:Number(document.querySelector(`#qty_${id}`).value),p_session:sessionId});
    if(error) throw error;
    toast('Produção registrada');await render();
  });
  try{const {mountTimeCard}=await import(new URL('./time-tracking.js?v=50',window.location.href).href);await mountTimeCard({sb});}catch(e){console.warn('Controle de tempo indisponível',e);}
}
// Lançamento cancelado continua visível, mas vale zero, como no fechamento.
const entryValue=x=>x.is_voided?0:x.total_value;
const entryAdjustment=x=>x.is_voided||x.adjusted_at?`<span class="badge b-warn">${x.is_voided?'Cancelado':'Ajustado'}</span>${x.adjustment_reason?`<br><small>Motivo: ${esc(x.adjustment_reason)}</small>`:''}`:'—';
async function meiHistory(tabs){
  const month=today().slice(0,7);
  const [allHours,p]=await Promise.all([q('mei_hour_entries',{eq:{mei_id:profile.id},order:'started_at'}),q('mei_piece_entries',{eq:{mei_id:profile.id},order:'produced_at'})]);
  const h=allHours.filter(x=>!x.closure_id&&spDay(x.started_at).startsWith(month));
  const rows=[
    ...h.map(x=>({d:x.started_at,t:'Hora',r:`${fmt(x.started_at)} → ${fmt(x.ended_at)}`,q:x.minutes_worked?`${(x.minutes_worked/60).toFixed(2)} h`:'Em andamento',v:entryValue(x),a:entryAdjustment(x)})),
    ...p.filter(x=>spDay(x.produced_at).startsWith(month))
      .map(x=>({d:x.produced_at,t:'Peça',r:`${x.piece_name} • lote ${x.lot_number}`,q:x.quantity,v:entryValue(x),a:entryAdjustment(x)}))
  ].sort((a,b)=>new Date(b.d)-new Date(a.d));
  shell(`<div class="card"><h2>Lançamentos do mês atual</h2><p class="meta">Períodos já fechados pela Empresa não ficam disponíveis ao contratado.</p><div class="table"><table><tr><th>Data</th><th>Modelo</th><th>Registro</th><th>Qtd/Horas</th><th>Valor</th><th>Ajuste da Empresa</th></tr>${rows.map(x=>`<tr><td>${fmt(x.d)}</td><td>${x.t}</td><td>${esc(x.r)}</td><td>${x.q}</td><td>${brl(x.v)}</td><td>${x.a}</td></tr>`).join('')||'<tr><td colspan="6">Nenhum lançamento disponível no mês atual.</td></tr>'}</table></div></div>`,tabs);
}
async function meiClosures(tabs){
  const [cls,invs]=await Promise.all([q('mei_closures',{eq:{mei_id:profile.id},order:'closed_at'}),q('mei_invoices')]);
  const cards=cls.map(c=>{
    const i=invs.find(x=>x.closure_id===c.id);
    if(i)return `<section class="card"><b>NFSe ${esc(i.invoice_number)}</b><p class="meta">Período de referência: ${c.period_start} a ${c.period_end}</p><p>Emissão: ${esc(i.issue_date||'—')} • enviada ${fmt(i.uploaded_at)}</p></section>`;
    if(c.status!=='awaiting_invoice')return '';
    return `<section class="card"><b>NFSe pendente</b><p class="meta">Período de referência: ${c.period_start} a ${c.period_end}</p><div class="two"><div class="field"><label>Número NF</label><input id="n_${c.id}"></div><div class="field"><label>Data emissão</label><input id="d_${c.id}" type="date" value="${today()}"></div></div><div class="field"><label>Arquivo PDF/JPG/PNG</label><input id="f_${c.id}" type="file" accept="application/pdf,image/jpeg,image/png"></div><button class="pri" data-invoice="${c.id}">Enviar nota fiscal</button></section>`;
  }).join('');
  shell(`<div class="card"><h2>Notas fiscais</h2><p class="meta">O histórico mantém somente as NFSe e os períodos que aguardam envio de nota. Os horários de períodos fechados não são exibidos.</p>${cards||'<p class="meta">Nenhuma nota fiscal disponível.</p>'}</div>`,tabs);
  onAction('[data-invoice]',async b=>{
    const id=b.dataset.invoice,f=document.querySelector(`#f_${id}`).files[0];
    if(!f) throw new Error('Selecione o arquivo');
    const number=(document.querySelector(`#n_${id}`).value||'').trim();
    if(!number) throw new Error('Informe o número da NFSe.');
    const path=`${profile.id}/${id}/${Date.now()}_${f.name.replace(/[^a-zA-Z0-9._-]/g,'_')}`;
    const {error}=await sb.storage.from('mei-invoices').upload(path,f);if(error) throw error;
    const result=await sb.rpc('mei_register_invoice',{p_closure:id,p_number:number,p_issue_date:document.querySelector(`#d_${id}`).value,p_path:path,p_file_name:f.name,p_mime:f.type,p_size:f.size});
    if(result.error) throw result.error;
    toast('NF enviada para a empresa');await render();
  });
}

// O vínculo não muda durante a sessão: consulta uma vez e repete somente se falhar.
async function companyBase(){
  if(companyLink) return companyLink;
  const [cu,owners]=await Promise.all([
    q('mei_company_users',{eq:{user_id:profile.id}}),
    sb.from('mei_email_owners').select('company_id,user_id').eq('user_id',profile.id)
  ]);
  if(!cu.length) throw new Error('Usuário empresa ainda não está vinculado a uma empresa.');
  const cid=cu[0].company_id,isOwner=Boolean(owners.data?.some(o=>o.company_id===cid));
  if(owners.error) console.warn('Configurações indisponíveis',owners.error);
  else companyLink={cid,isOwner};
  return {cid,isOwner};
}
async function renderCompany(){
  const tabs=[['inicio','Painel'],['usuarios','Usuários'],['contratos','Contratos'],['fechamentos','Fechamentos / NFs'],['tempo','Tempo']];
  const {cid,isOwner}=await companyBase();
  if(isOwner) tabs.push(['configuracoes','Configurações']);
  if(tab==='configuracoes'){
    if(!isOwner) throw new Error('Somente a Empresa principal pode acessar Configurações.');
    const {mountSettings}=await import(new URL('./settings-home.js?v=50',window.location.href).href);
    return mountSettings({sb,cid,shell,tabs});
  }
  if(tab==='usuarios') return companyUsers(tabs,cid);
  if(tab==='contratos') return companyContracts(tabs,cid);
  if(tab==='fechamentos') return companyClosures(tabs,cid);
  if(tab==='tempo'){
    const {mountTimeReport}=await import(new URL('./time-tracking.js?v=50',window.location.href).href);
    return mountTimeReport({sb,cid,shell,tabs});
  }
  const [cs,cl,people]=await Promise.all([q('mei_contracts',{eq:{company_id:cid}}),q('mei_closures',{eq:{company_id:cid}}),sb.rpc('mei_company_people',{p_company:cid})]);
  shareScreen({cid,contracts:cs});
  shell(`<div class="grid"><div class="card kpi"><small>Usuários vinculados</small><strong>${people.data?.length||0}</strong></div><div class="card kpi"><small>Contratos</small><strong>${cs.length}</strong></div><div class="card kpi"><small>Aguardando NF</small><strong>${cl.filter(x=>x.status==='awaiting_invoice').length}</strong></div><div class="card kpi"><small>Total fechado</small><strong>${brl(cl.reduce((s,x)=>s+Number(x.total_value),0))}</strong></div></div><div class="card"><h2>Fluxo seguro de cadastro</h2><p>1. A empresa é o cadastro principal.</p><p>2. A empresa envia convites por e-mail para MEIs e Auditoria.</p><p>3. Cada convidado aceita o convite e passa a enxergar somente os dados desta empresa.</p></div>`,tabs);
  if(isOwner){
    try{const {mountPendingReminder}=await import(new URL('./closure-reminders.js?v=50',window.location.href).href);await mountPendingReminder({sb,cid});}catch(e){console.warn('Aviso de fechamento indisponível',e);}
  }
}
async function companyUsers(tabs,cid){
  const r=await sb.rpc('mei_company_people',{p_company:cid}); if(r.error) throw r.error;
  const people=r.data||[];
  shareScreen({cid,people});
  const rows=people.map(p=>`<tr><td>${esc(p.name||'—')}</td><td>${esc(p.email)}</td><td>${p.role==='mei'?'MEI':'Auditoria'}</td><td>${p.status==='active'?'<span class="badge b-ok">Ativo</span>':'<span class="badge b-warn">Convite enviado</span>'}</td></tr>`).join('');
  shell(`<div class="card"><h2>Convidar usuário</h2><p class="meta">O usuário receberá um e-mail do sistema com um link seguro para criar/ativar o acesso.</p><div class="two"><div class="field"><label>Tipo</label><select id="inviteRole"><option value="mei">MEI</option><option value="auditor">Auditoria</option></select></div><div class="field"><label>Nome</label><input id="inviteName"></div></div><div class="field"><label>E-mail</label><input id="inviteEmail" type="email"></div><div class="field"><label>CNPJ do MEI (quando aplicável)</label><input id="inviteCnpj"></div><button class="pri" id="sendInvite">Enviar convite por e-mail</button></div><div class="card"><h2>Usuários e convites</h2><div class="table"><table><tr><th>Nome</th><th>E-mail</th><th>Perfil</th><th>Status</th></tr>${rows||'<tr><td colspan="4">Nenhum usuário convidado.</td></tr>'}</table></div></div>`,tabs);
  document.querySelector('#sendInvite').onclick=async()=>{
    try{
      const email=(document.querySelector('#inviteEmail')?.value||'').trim();
      const role=document.querySelector('#inviteRole')?.value||'';
      const name=(document.querySelector('#inviteName')?.value||'').trim();
      const cnpj=(document.querySelector('#inviteCnpj')?.value||'').trim();
      if(!email||!name) throw new Error('Informe nome e e-mail.');
      const {data,error}=await sb.functions.invoke('mei-invite-user',{body:{company_id:cid,email,role,name,cnpj,redirect_to:SITE_URL}});
      if(error) throw error; if(!data?.ok) throw new Error(data?.error||'Falha ao enviar convite');
      await audit('user_invited','company',cid,{email,role});
      toast('Convite enviado por e-mail.'); render();
    }catch(e){toast(e.message)}
  };
}
async function companyContracts(tabs,cid){
  const [cs,ppl]=await Promise.all([q('mei_contracts',{eq:{company_id:cid}}),sb.rpc('mei_company_people',{p_company:cid})]);
  shareScreen({cid,contracts:cs});
  const meis=(ppl.data||[]).filter(p=>p.role==='mei'&&p.status==='active');
  const html=`<div class="card"><h2>Novo contrato</h2>${meis.length?`<div class="field"><label>MEI</label><select id="meiId">${meis.map(m=>`<option value="${m.user_id}">${esc(m.name)} — ${esc(m.email)}</option>`).join('')}</select></div>`:'<p class="meta">Convide e ative pelo menos um MEI na aba Usuários antes de criar contratos.</p>'}<div class="two"><div class="field"><label>Código</label><input id="code"></div><div class="field"><label>Modelo</label><select id="model"><option value="hour">Por hora</option><option value="piece">Por peça</option></select></div></div><div class="field"><label>Serviço</label><input id="service"></div><div class="two"><div class="field"><label>Início</label><input id="start" type="date" value="${today()}"></div><div class="field"><label>Fim</label><input id="end" type="date"></div></div><div class="field"><label>Valor/hora (se por hora)</label><input id="rate" type="number" step="0.01"></div><button class="pri" id="createContract" ${meis.length?'':'disabled'}>Criar contrato</button></div><div class="card"><h2>Contratos</h2><div class="table"><table><tr><th>Código</th><th>Modelo</th><th>Serviço</th><th>Valor/h</th><th>Ação</th></tr>${cs.map(c=>`<tr><td>${esc(c.code)}</td><td>${esc(modelLabel(c.model))}</td><td>${esc(c.service)}</td><td>${brl(c.hour_rate)}</td><td>${c.model==='piece'?`<button class="sec" data-rate="${c.id}">Adicionar peça</button>`:''}</td></tr>`).join('')}</table></div></div>`;
  shell(html,tabs);
  const create=document.querySelector('#createContract');
  if(create) create.onclick=async()=>{try{const meiId=document.querySelector('#meiId')?.value;if(!meiId)throw new Error('Selecione um MEI ativo.');const code=(document.querySelector('#code')?.value||'').trim();const model=document.querySelector('#model')?.value||'hour';const service=(document.querySelector('#service')?.value||'').trim();const start=document.querySelector('#start')?.value||'';const end=document.querySelector('#end')?.value||'';const rate=Number(document.querySelector('#rate')?.value||0);const{error}=await sb.rpc('mei_create_contract',{p_company:cid,p_mei:meiId,p_code:code,p_model:model,p_service:service,p_start:start||null,p_end:end||null,p_hour_rate:rate});if(error)throw error;toast('Contrato criado');render()}catch(e){toast(e.message)}};
  document.querySelectorAll('[data-rate]').forEach(b=>b.onclick=async()=>{const name=prompt('Nome da peça');if(!name)return;const rate=Number((prompt('Valor unitário')||'0').replace(',','.'));const{error}=await sb.rpc('mei_add_piece_rate',{p_contract:b.dataset.rate,p_piece_name:name,p_unit_rate:rate});if(error)toast(error.message);else{toast('Peça adicionada');render();}});
}
async function companyClosures(tabs,cid){
  const [cs,cls,invs,{data:sequenceAlerts,error:sequenceError}]=await Promise.all([
    q('mei_contracts',{eq:{company_id:cid}}),q('mei_closures',{eq:{company_id:cid},order:'closed_at'}),q('mei_invoices'),
    sb.from('mei_invoice_sequence_alerts').select('*').eq('company_id',cid).order('created_at',{ascending:false})
  ]);
  if(sequenceError)throw sequenceError;
  shareScreen({cid,contracts:cs});
  const pendingSequence=(sequenceAlerts||[]).filter(a=>a.status==='pending');
  const alertHtml=pendingSequence.length?`<div class="card"><h2>Alertas de NFSe sequencial</h2><p class="meta">A NFSe foi recebida normalmente, mas a numeração ficou em sequência direta à última nota do mesmo prestador.</p>${pendingSequence.map(a=>`<section class="notice"><b>Atenção: NFSe sequencial à anterior</b><p>Anterior: <b>${esc(a.previous_number||'não identificada')}</b> • Atual: <b>${esc(a.current_number)}</b> • Sequência identificada: <b>${a.expected_numeric??'não identificável'}</b></p><div class="actions"><button class="sec" data-seq-validate="${a.id}">Validar</button><button class="sec" data-seq-justify="${a.id}">Justificar</button></div></section>`).join('')}</div>`:'';
  let html=alertHtml+`<div class="card"><h2>Fechar período</h2><div class="field"><label>Contrato</label><select id="closeContract">${cs.map(c=>`<option value="${c.id}">${esc(c.code)} — ${esc(c.service)}</option>`).join('')}</select></div><div class="two"><div class="field"><label>Início</label><input id="closeStart" type="date"></div><div class="field"><label>Fim</label><input id="closeEnd" type="date"></div></div><button class="pri" id="closeBtn">Fechar período</button></div><div class="card"><h2>Fechamentos</h2>${cls.map(c=>{
    const i=invs.find(x=>x.closure_id===c.id);
    const canPay=['invoice_sent','invoice_received'].includes(c.status);
    const hasNumber=Boolean(i?.invoice_number?.trim());
    const canNotify=Boolean(i?.storage_path)&&['sent_to_payment','paid'].includes(c.status);
    const invoiceActions=i?`<p>NF ${esc(i.invoice_number||'—')}</p><div class="actions">
      <button class="sec" data-download="${i.id}" data-path="${esc(i.storage_path)}" data-closure="${c.id}">Baixar NF</button>
      <button class="sec" data-manual-notice="${c.id}" ${canNotify?'':'disabled'}>Enviar aviso à Auditoria</button>
      </div><p class="meta" data-manual-notice-status role="status">${canNotify?'':i.storage_path?'Disponível após o encaminhamento para pagamento.':'Arquivo da NFSe indisponível.'}</p>`:'<p class="meta">Aguardando NF do MEI.</p>';
    return `<section class="card"><b>${c.period_start} a ${c.period_end}</b><p>${brl(c.total_value)} • ${esc(statusLabel(c.status))}</p>${invoiceActions}${canPay?`<button class="pri" data-pay="${c.id}" ${hasNumber?'':'disabled'}>Encaminhar p/ pagamento</button>${hasNumber?'':'<p class="meta">A NFSe precisa ter um número registrado para encaminhar o pagamento.</p>'}`:''}</section>`;
  }).join('')||'<p class="meta">Nenhum fechamento.</p>'}</div>`;
  shell(html,tabs);
  document.querySelector('#closeBtn').onclick=async()=>{try{const contract=document.querySelector('#closeContract')?.value;const start=document.querySelector('#closeStart')?.value;const end=document.querySelector('#closeEnd')?.value;if(!contract||!start||!end)throw new Error('Informe contrato e período.');const{error}=await sb.rpc('mei_close_period',{p_contract:contract,p_start:start,p_end:end});if(error)throw error;toast('Período fechado');render()}catch(e){toast(e.message)}};
  onAction('[data-download]',async b=>{const{data,error}=await sb.storage.from('mei-invoices').createSignedUrl(b.dataset.path,60);if(error)throw error;window.open(data.signedUrl,'_blank');await sb.rpc('mei_mark_invoice_received',{p_closure:b.dataset.closure});await render();});
  document.querySelectorAll('[data-manual-notice]').forEach(button=>button.onclick=()=>sendManualAuditNotice(button));
  onAction('[data-pay]',async b=>{const{error}=await sb.rpc('mei_send_to_payment',{p_closure:b.dataset.pay});if(error)throw error;toast('Encaminhado para pagamento');await render();});
  document.querySelectorAll('[data-seq-validate]').forEach(b=>b.onclick=async()=>{try{const{error}=await sb.rpc('mei_resolve_invoice_sequence_alert',{p_alert:b.dataset.seqValidate,p_status:'validated',p_reason:null});if(error)throw error;toast('Alerta validado e registrado');render()}catch(e){toast(e.message)}});
  document.querySelectorAll('[data-seq-justify]').forEach(b=>b.onclick=async()=>{const reason=prompt('Informe a justificativa para a divergência da sequência da NFSe:');if(!reason?.trim())return;try{const{error}=await sb.rpc('mei_resolve_invoice_sequence_alert',{p_alert:b.dataset.seqJustify,p_status:'justified',p_reason:reason.trim()});if(error)throw error;toast('Justificativa registrada');render()}catch(e){toast(e.message)}});
}

async function sendManualAuditNotice(button){
  if(button.disabled||!confirm('Enviar um e-mail de teste com o link deste fechamento à Auditoria?')) return;
  const status=button.closest('.card').querySelector('[data-manual-notice-status]');
  button.disabled=true;
  status.textContent='Enviando aviso de teste…';
  try{
    button.dataset.manualRequest ||= crypto.randomUUID();
    const {data,error}=await sb.functions.invoke('mei-send-notification',{
      body:{action:'manual_payment_notice',closure_id:button.dataset.manualNotice,request_id:button.dataset.manualRequest}
    });
    if(error) throw error;
    const sent=data.results.filter(result=>result.status==='sent').length;
    const failed=data.results.filter(result=>result.status==='failed').length;
    delete button.dataset.manualRequest;
    status.textContent=sent||failed
      ? `${sent} de ${sent+failed} avisos aceitos pelo provedor. ${failed?'As falhas foram registradas.':''}`.trim()
      : 'Este envio de teste já foi registrado.';
  }catch(error){status.textContent=error.message||'Não foi possível enviar o aviso.';}
  finally{button.disabled=false;}
}


async function auditorCompany(){
  if(companyLink) return companyLink.cid;
  const a=await q('mei_company_auditors',{eq:{user_id:profile.id}});
  if(!a.length) throw new Error('Auditor ainda não está vinculado a uma empresa.');
  companyLink={cid:a[0].company_id};
  return companyLink.cid;
}
async function renderAudit(){
  const tabs=[['inicio','Visão geral'],['tempo','Controle de tempo'],['execucoes','Execuções'],['acessos','Acessos'],['fechamentos','Fechamentos']];
  const paymentId=new URLSearchParams(location.search).get('fechamento');
  if(tab==='fechamentos'&&paymentId!==null) return auditPaymentClosure(tabs,paymentId);
  const cid=await auditorCompany();
  if(tab==='tempo'){
    const {mountTimeTab}=await import(new URL('./time-tracking.js?v=50',window.location.href).href);
    return mountTimeTab({sb,cid,profile,shell,tabs});
  }
  if(tab==='execucoes') return auditExecutions(tabs,cid);
  if(tab==='acessos') return auditAccess(tabs,cid);
  if(tab==='fechamentos') return auditClosures(tabs,cid);
  const [cs,cl,ppl]=await Promise.all([q('mei_contracts',{eq:{company_id:cid}}),q('mei_closures',{eq:{company_id:cid},order:'closed_at'}),sb.rpc('mei_company_people',{p_company:cid})]);
  shareScreen({cid,closures:cl});
  shell(`<div class="grid"><div class="card kpi"><small>MEIs</small><strong>${(ppl.data||[]).filter(x=>x.role==='mei'&&x.status==='active').length}</strong></div><div class="card kpi"><small>Contratos</small><strong>${cs.length}</strong></div><div class="card kpi"><small>Fechamentos</small><strong>${cl.length}</strong></div></div><div class="card"><h2>Escopo da auditoria</h2><p class="meta">Este perfil enxerga somente registros da empresa que enviou o convite.</p></div>`,tabs);
}
async function auditExecutions(tabs,cid){
  const cs=await q('mei_contracts',{eq:{company_id:cid}}), ids=cs.map(c=>c.id);
  let h=[],p=[];
  if(ids.length){
    const [rh,rp]=await Promise.all([
      sb.from('mei_hour_entries').select('*').in('contract_id',ids).order('started_at',{ascending:false}),
      sb.from('mei_piece_entries').select('*').in('contract_id',ids).order('produced_at',{ascending:false})
    ]);
    if(rh.error)throw rh.error;if(rp.error)throw rp.error;
    h=rh.data||[];p=rp.data||[];
  }
  shell(`<div class="card"><h2>Execuções por hora</h2><div class="table"><table><tr><th>Entrada</th><th>Saída</th><th>Minutos</th><th>Valor</th><th>Ajuste da Empresa</th></tr>${h.map(x=>`<tr><td>${fmt(x.started_at)}</td><td>${fmt(x.ended_at)}</td><td>${x.minutes_worked??'—'}</td><td>${brl(entryValue(x))}</td><td>${entryAdjustment(x)}</td></tr>`).join('')}</table></div></div><div class="card"><h2>Execuções por peça</h2><div class="table"><table><tr><th>Data</th><th>Peça</th><th>Lote</th><th>Qtd</th><th>Valor</th><th>Ajuste da Empresa</th></tr>${p.map(x=>`<tr><td>${fmt(x.produced_at)}</td><td>${esc(x.piece_name)}</td><td>${esc(x.lot_number)}</td><td>${x.quantity}</td><td>${brl(entryValue(x))}</td><td>${entryAdjustment(x)}</td></tr>`).join('')}</table></div></div>`,tabs);
}
async function auditAccess(tabs,cid){
  const ppl=await sb.rpc('mei_company_people',{p_company:cid}), ids=(ppl.data||[]).filter(x=>x.user_id).map(x=>x.user_id);
  const names=new Map((ppl.data||[]).map(x=>[x.user_id,x.name||x.email]));
  let a=[];if(ids.length){const r=await sb.from('mei_access_sessions').select('*').in('user_id',ids).order('logged_in_at',{ascending:false});if(r.error)throw r.error;a=r.data||[];}
  shell(`<div class="card"><h2>Acessos</h2><div class="table"><table><tr><th>Usuário</th><th>Entrada</th><th>Saída</th><th>Fuso</th><th>Navegador</th></tr>${a.map(x=>`<tr><td>${esc(names.get(x.user_id))}</td><td>${fmt(x.logged_in_at)}</td><td>${fmt(x.logged_out_at)}</td><td>${esc(x.timezone)}</td><td>${esc(x.user_agent)}</td></tr>`).join('')}</table></div></div>`,tabs);
}
async function auditClosures(tabs,cid){
  const [cls,invs]=await Promise.all([q('mei_closures',{eq:{company_id:cid},order:'closed_at'}),q('mei_invoices')]);
  shareScreen({cid,closures:cls,invoices:invs});
  shell(`<div class="card"><h2>Fechamentos</h2><div class="table"><table><tr><th>Período</th><th>Modelo</th><th>Valor</th><th>Status</th><th>NF</th></tr>${cls.map(c=>{const i=invs.find(x=>x.closure_id===c.id);return `<tr><td>${c.period_start} a ${c.period_end}</td><td>${esc(modelLabel(c.model))}</td><td>${brl(c.total_value)}</td><td>${esc(statusLabel(c.status))}</td><td>${i?esc(i.invoice_number):'—'}</td></tr>`}).join('')}</table></div></div>`,tabs);
}

async function auditPaymentClosure(tabs,id){
  const back='<p><a href="./?aba=fechamentos">Todos os fechamentos</a></p>';
  const show=content=>shell(`<section class="card"><h2>Fechamento e NFSe</h2>${content}${back}</section>`,tabs);
  const unavailable='<p class="meta">Fechamento indisponível para este acesso.</p>';
  if(!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) return show(unavailable);

  const memberships=await q('mei_company_auditors',{eq:{user_id:profile.id}});
  if(!memberships.length) return show(unavailable);
  const {data:closure,error}=await sb.from('mei_closures')
    .select('period_start,period_end,total_value,status,mei_contracts(code)')
    .eq('id',id).in('company_id',memberships.map(row=>row.company_id))
    .in('status',['sent_to_payment','paid']).maybeSingle();
  if(error) throw error;
  if(!closure) return show(unavailable);

  const {data:invoice,error:invoiceError}=await sb.from('mei_invoices')
    .select('invoice_number,storage_path').eq('closure_id',id).maybeSingle();
  if(invoiceError) throw invoiceError;
  show(`<p>Contrato: <b>${esc(closure.mei_contracts?.code||'—')}</b></p>
    <p>Período: ${esc(closure.period_start)} a ${esc(closure.period_end)}</p>
    <p>Valor: ${brl(closure.total_value)}</p><p>NFSe: ${esc(invoice?.invoice_number||'—')}</p>
    ${invoice?.storage_path?'<button class="sec" id="openPaymentInvoice">Abrir NFSe</button>':'<p class="meta">Arquivo da NFSe indisponível.</p>'}`);
  const button=document.querySelector('#openPaymentInvoice');
  if(button) button.onclick=async()=>{
    button.disabled=true;
    try{
      const {data,error}=await sb.storage.from('mei-invoices').createSignedUrl(invoice.storage_path,120);
      if(error) throw error;
      window.open(data.signedUrl,'_blank','noopener');
    }catch(error){toast(error.message);}
    finally{button.disabled=false;}
  };
}

const {data:{session}}=await sb.auth.getSession();
if(session){try{await afterLogin()}catch(e){console.error(e);await sb.auth.signOut();loginView();toast(e.message)}}else loginView();
