import {escapeHtml as esc} from './email-core.mjs?v=49';
import {WARN_SECONDS,localDay,clock,duration,monthRange,toLocalInput,fromLocalInput,summarize,formatCnpj} from './time-tracking-core.mjs?v=49';
import {readLogo,reportRows,printReport} from './time-report.js?v=49';
const when=value=>value?new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}).format(new Date(value)):'—';
const br=day=>day.split('-').reverse().join('/');
const noteList=notes=>notes?.length?notes.map(n=>esc(n.number||'sem número')).join(', '):'—';
const situation=r=>r.is_voided?'<span class="badge">Anulado</span>':r.ended_at?'<span class="badge b-ok">Encerrado</span>':r.paused_at?'<span class="badge b-warn">Pausado</span>':'<span class="badge b-blue">Em andamento</span>';
const original=r=>r.original_started_at?' Original: '+when(r.original_started_at)+' a '+(r.original_ended_at?when(r.original_ended_at):'sem fim')+'.':'';
const adjusted=r=>!r.adjusted_at?'':'<br><small>'+(r.edited_by_user?'Horário editado pela própria pessoa.':'Corrigido pela Empresa: '+esc(r.adjustment_reason)+'.')+original(r)+'</small>';
// Rascunho da observação: sobrevive à troca de aba do app enquanto a contagem está aberta.
const draftKey=id=>'gestao-tempo-obs-'+id;
const readDraft=id=>{try{return sessionStorage.getItem(draftKey(id));}catch{return null;}};
const writeDraft=(id,value)=>{try{if(value===null)sessionStorage.removeItem(draftKey(id));else sessionStorage.setItem(draftKey(id),value);}catch{/* armazenamento bloqueado */}};
async function call(sb,name,args){
 const {data,error}=await sb.rpc(name,args);
 if(error)throw error;
 return data;
}

// Períodos da própria pessoa, com edição. Usado no cartão do MEI e na aba da Auditoria.
function drawOwnPeriods(sb,target,rows,onSaved,message=''){
 target.innerHTML='<div class="table"><table><thead><tr><th>Empresa</th><th>Início</th><th>Fim</th><th>Tempo</th><th>Notas lançadas</th><th>Observação</th><th>Situação</th><th>Ação</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+esc(r.company_name||'—')+'</td><td>'+when(r.started_at)+'</td><td>'+when(r.ended_at)+'</td><td>'+duration(r.worked_seconds)+'</td><td>'+noteList(r.notes)+'</td><td class="time-observation">'+esc(r.observation||'—')+'</td><td>'+situation(r)+adjusted(r)+'</td><td>'+(r.ended_at&&!r.is_voided?'<button class="sec" data-time-own="'+esc(r.id)+'">Editar</button>':'')+'</td></tr>').join('')+'</tbody></table></div><p role="status">'+esc(message)+'</p><div class="time-own-editor"></div>';
 target.querySelectorAll('[data-time-own]').forEach(b=>b.onclick=()=>edit(rows.find(r=>r.id===b.dataset.timeOwn),target.querySelector('.time-own-editor')));
 function edit(r,editor){
  const start=toLocalInput(r.started_at),end=toLocalInput(r.ended_at),locked=r.adjusted_at&&!r.edited_by_user;
  editor.innerHTML='<h3>Editar período</h3><p class="meta">'+(locked?'A Empresa já corrigiu este horário. Você pode alterar somente a observação.':'Horário de Brasília. As pausas já registradas continuam descontadas. A Empresa vê o horário original.')+'</p><div class="two"><div class="field"><label for="ownStart">Início</label><input type="datetime-local" step="1" id="ownStart" value="'+start+'" '+(locked?'disabled':'')+'></div><div class="field"><label for="ownEnd">Fim</label><input type="datetime-local" step="1" id="ownEnd" value="'+end+'" '+(locked?'disabled':'')+'></div></div><div class="field"><label for="ownObservation">Observação</label><textarea id="ownObservation" rows="3" maxlength="1000">'+esc(r.observation||'')+'</textarea></div><div class="actions"><button class="pri" data-own-save>Salvar</button><button class="sec" data-own-cancel>Cancelar</button></div><p class="own-status" role="status"></p>';
  editor.querySelector('[data-own-cancel]').onclick=()=>editor.replaceChildren();
  editor.querySelector('[data-own-save]').onclick=async event=>{
   const button=event.target,newStart=editor.querySelector('#ownStart').value,newEnd=editor.querySelector('#ownEnd').value;
   button.disabled=true;
   try{
    if(!newStart||!newEnd)throw new Error('Informe o início e o fim.');
    await call(sb,'mei_time_edit',{p_session:r.id,p_started_at:newStart===start?null:fromLocalInput(newStart),p_ended_at:newEnd===end?null:fromLocalInput(newEnd),p_observation:editor.querySelector('#ownObservation').value});
    await onSaved('Período salvo.');
   }catch(e){button.disabled=false;editor.querySelector('.own-status').textContent=e.message||String(e);}
  };
  editor.scrollIntoView({behavior:'smooth',block:'nearest'});
 }
}

// Cartão do próprio usuário (Auditoria ou MEI). Só aparece para quem foi ligado em Configurações.
// Com onChange, os períodos ficam por conta de quem chamou (aba da Auditoria).
export async function mountTimeCard({sb,onChange}){
 // Guarda a tela de origem: se a pessoa trocar de aba durante a consulta, o cartão não vai para a aba errada.
 const main=document.querySelector('main.wrap');
 let state=await call(sb,'mei_time_status');
 if(!state.enabled&&!state.open)return;
 if(!main?.isConnected||main.querySelector('#timeCard'))return;
 const card=document.createElement('section');card.className='hero-action';card.id='timeCard';
 const nav=main.querySelector('.tabs');
 if(nav)nav.after(card);else main.prepend(card);
 let loadedAt=0,confirmedAt=0,timer=null,busy=false;
 const worked=()=>state.open?state.open.worked_seconds+(state.open.paused_at?0:Math.floor((performance.now()-loadedAt)/1000)):0;
 function tick(){
  if(!card.isConnected){clearInterval(timer);return;}
  // nodeValue evita acionar, a cada segundo, os observadores de tela dos outros módulos.
  card.querySelector('.clock').firstChild.nodeValue=clock(worked());
  const warning=card.querySelector('.time-warning');
  const due=!state.open.paused_at&&worked()-confirmedAt>=WARN_SECONDS;
  if(warning.hidden===due)warning.hidden=!due;
 }
 async function history(opened=false,message=''){
  const {from,to}=monthRange(localDay(new Date()).slice(0,7));
  const rows=await call(sb,'mei_time_list',{p_from:from,p_to:to});
  const {total,days}=summarize(rows),todayTotal=days.filter(d=>d.day===localDay(new Date())).reduce((sum,d)=>sum+d.seconds,0);
  const target=card.querySelector('.time-history');
  if(!target)return;
  target.innerHTML='<p>Hoje: <b>'+duration(todayTotal)+'</b> • No mês: <b>'+duration(total)+'</b></p>'+(rows.length?'<details'+(opened?' open':'')+'><summary>Meus períodos do mês</summary><div class="time-own-periods"></div></details>':'');
  if(rows.length)drawOwnPeriods(sb,target.querySelector('.time-own-periods'),rows,text=>history(true,text),message);
 }
 function draw(message=''){
  clearInterval(timer);loadedAt=performance.now();
  const open=state.open,companies=state.companies||[];
  card.innerHTML='<h2>Controle de tempo</h2>'+(open
   ?'<div class="clock">'+clock(worked())+'</div><p>Empresa: <b>'+esc(open.company_name||'—')+'</b></p><p>'+(open.paused_at?'<b>Pausado</b> desde '+when(open.paused_at)+' • ':'')+'Início: <b>'+when(open.started_at)+'</b></p><div class="notice time-warning" role="alert" hidden><p><b>A contagem passou de 30 minutos sem pausa. Você ainda está trabalhando?</b></p><button class="sec" data-time-confirm>Sim, continuar contando</button></div><div class="actions">'+(open.paused_at?'<button class="pri" data-time="resume">Retomar</button>':'<button class="sec" data-time="pause">Pausar</button>')+'<button class="danger" data-time="stop">Encerrar</button></div><div class="field"><label for="timeObservation">Observação (opcional)</label><textarea id="timeObservation" rows="3" maxlength="1000">'+esc(readDraft(open.id)??open.observation??'')+'</textarea><p class="meta">É salva ao pausar, retomar ou encerrar.</p></div>'
   :'<p class="meta">Inicie ao começar o trabalho e encerre ao terminar. O tempo é usado somente para análise e não altera pagamentos.</p>'+(companies.length>1?'<div class="field"><label for="timeCompany">Empresa</label><select id="timeCompany"><option value="">Selecione a empresa</option>'+companies.map(c=>'<option value="'+esc(c.id||'main')+'">'+esc(c.name)+'</option>').join('')+'</select></div>':'')+'<button class="pri bigbtn" data-time="start">Iniciar</button>')
   +'<p class="time-status" role="status">'+esc(message)+'</p><div class="time-history"></div>';
  card.querySelectorAll('[data-time]').forEach(b=>b.onclick=()=>act(b.dataset.time));
  const confirmButton=card.querySelector('[data-time-confirm]');
  if(confirmButton)confirmButton.onclick=()=>{confirmedAt=worked();tick();};
  const observation=card.querySelector('#timeObservation');
  if(observation)observation.oninput=()=>writeDraft(open.id,observation.value);
  if(open){tick();timer=setInterval(tick,1000);}
  if(onChange)onChange();
  else history().catch(e=>console.warn('Histórico de tempo indisponível',e));
 }
 async function act(action){
  if(busy)return;
  const args={p_action:action},select=card.querySelector('#timeCompany');
  if(action==='start'&&select){
   if(!select.value){card.querySelector('.time-status').textContent='Selecione a empresa antes de iniciar.';select.focus();return;}
   if(select.value!=='main')args.p_client=select.value;
  }
  const openId=state.open?.id,observation=card.querySelector('#timeObservation');
  if(observation)args.p_observation=observation.value;
  busy=true;card.querySelectorAll('[data-time]').forEach(b=>b.disabled=true);
  try{
   state=await call(sb,'mei_time_action',args);
   if(openId)writeDraft(openId,null);
   confirmedAt=state.open?.worked_seconds||0;
   draw({start:'Contagem iniciada.',pause:'Contagem pausada.',resume:'Contagem retomada.',stop:'Período encerrado.'}[action]);
  }catch(e){
   // Outra aba pode ter mudado a contagem: mostra a situação real junto com o erro.
   try{state=await call(sb,'mei_time_status');draw(e.message||String(e));}
   catch{card.querySelector('.time-status').textContent=e.message||String(e);card.querySelectorAll('[data-time]').forEach(b=>b.disabled=false);}
  }finally{busy=false;}
 }
 draw();
}

export async function mountTimeTab({sb,cid,profile,shell,tabs}){
 let month=localDay(new Date()).slice(0,7),company='',rows=[],request=0,loadedMonth='';
 shell('<div id="timeTabNotice"></div><section class="card" id="timePeriods"><h2>Períodos executados</h2><div class="two"><div class="field"><label for="ownMonth">Mês</label><input type="month" id="ownMonth" value="'+month+'"></div><div class="field"><label for="ownCompany">Empresa</label><select id="ownCompany"></select></div></div><p id="ownTotals"></p><div id="ownPeriodList"></div><div class="actions"><button class="pri" id="printTime" disabled>Imprimir relatório</button></div><p class="time-status" id="printStatus" role="status"></p></section>',tabs);
 const section=document.querySelector('#timePeriods'),$=selector=>section.querySelector(selector);
 const [{data:main,error},state]=await Promise.all([sb.from('mei_companies').select('name').eq('id',cid).maybeSingle(),call(sb,'mei_time_status')]);
 if(error)throw error;
 if(!section.isConnected)return;
 const mainName=main?.name||'Empresa principal';
 const visible=()=>rows.filter(r=>!company||(r.client_id||'main')===company);
 function draw(message=''){
  // O filtro junta as empresas que a pessoa atende hoje e as que têm período no mês.
  const names=new Map([['main',mainName]]);
  for(const c of state.companies||[])if(c.id)names.set(c.id,c.name);
  for(const r of rows)if(r.client_id)names.set(r.client_id,r.company_name);
  if(company&&!names.has(company))company='';
  $('#ownCompany').innerHTML='<option value="">Todas</option>'+[...names].map(([id,name])=>'<option value="'+esc(id)+'" '+(id===company?'selected':'')+'>'+esc(name)+'</option>').join('');
  const shown=visible(),s=summarize(shown);
  $('#ownTotals').innerHTML='Total do mês: <b>'+duration(s.total)+'</b>'+(s.companies.length>1?s.companies.map(c=>' • '+esc(c.name)+': <b>'+duration(c.seconds)+'</b>').join(''):'');
  if(shown.length)drawOwnPeriods(sb,$('#ownPeriodList'),shown,load,message);
  else $('#ownPeriodList').innerHTML='<p>Nenhum período neste filtro.</p>';
  // Mês sem horas também pode ser impresso, mas só depois que os períodos dele foram carregados.
  $('#printTime').disabled=loadedMonth!==month;
 }
 async function load(message=''){
  const current=++request,{from,to}=monthRange(month);
  const data=await call(sb,'mei_time_list',{p_from:from,p_to:to});
  if(current!==request||!section.isConnected)return;
  rows=data;loadedMonth=month;draw(message);
 }
 const refresh=()=>load().catch(e=>{if(section.isConnected)$('#printStatus').textContent=e.message||String(e);});
 $('#ownMonth').onchange=e=>{if(e.target.value){month=e.target.value;$('#printTime').disabled=true;refresh();}};
 $('#ownCompany').onchange=e=>{company=e.target.value;draw();};
 $('#printTime').onclick=async()=>{
  const button=$('#printTime'),status=$('#printStatus');
  button.disabled=true;status.textContent='';
  try{
   const logos=await call(sb,'mei_time_logo_list',{p_company:cid}),client=company&&company!=='main'?company:null;
   await printReport({rows:reportRows(visible()),month,person:profile.name||profile.email,all:!company,
    company:client?$('#ownCompany').selectedOptions[0].textContent:mainName,logo:logos.find(l=>l.client_id===client)?.logo});
  }catch(e){status.textContent=e.message||String(e);}
  finally{button.disabled=loadedMonth!==month;}
 };
 if(state.enabled||state.open)await mountTimeCard({sb,onChange:refresh});
 else{
  document.querySelector('#timeTabNotice').innerHTML='<section class="card"><h2>Controle de tempo</h2><p>O controle de tempo não está ligado para você. Peça à Empresa para ligar em Configurações.</p></section>';
  await refresh();
 }
}

export async function mountTimeSettings({sb,cid,shell,tabs}){
 const [people,clients,logos,{data:main,error}]=await Promise.all([call(sb,'mei_time_people',{p_company:cid}),call(sb,'mei_time_client_list',{p_company:cid}),call(sb,'mei_time_logo_list',{p_company:cid}),sb.from('mei_companies').select('name').eq('id',cid).maybeSingle()]);
 if(error)throw error;
 const logoOf=id=>logos.find(l=>l.client_id===id)?.logo;
 const personName=id=>people.find(p=>p.user_id===id)?.name||'Usuário removido';
 shell('<section class="card"><h1>Controle de tempo</h1><p>Escolha quem registra início, pausa e fim do trabalho. O tempo é usado somente para análise e não altera pagamentos.</p><p class="meta">MEI com contrato por hora já registra entrada e saída, por isso não precisa deste controle. Avise a pessoa antes de ligar.</p><p id="timeSettingsStatus" role="status"></p>'+(people.length?'<div class="table"><table><thead><tr><th>Usuário</th><th>Perfil</th><th>Situação</th><th>Ação</th></tr></thead><tbody>'+people.map(p=>'<tr><td>'+esc(p.name||'—')+'<br><small>'+esc(p.email)+'</small></td><td>'+(p.role==='auditor'?'Auditoria':'MEI')+'</td><td>'+(!p.eligible?'Sem contrato por peça ativo':p.enabled?'<span class="badge b-ok">Ligado</span>':'<span class="badge">Desligado</span>')+'</td><td>'+(p.eligible||p.enabled?'<button class="'+(p.enabled?'sec':'pri')+'" data-time-user="'+esc(p.user_id)+'" data-enable="'+!p.enabled+'">'+(p.enabled?'Desligar':'Ligar')+'</button>':'')+'</td></tr>').join('')+'</tbody></table></div>':'<p>Nenhum usuário da Auditoria ou MEI cadastrado.</p>')+'</section><section class="card"><h2>Outras empresas atendidas</h2><p>Cadastre outra empresa que você gerencia para separar o tempo dela. Serve somente para análise de tempo: não cria acesso, contratos nem notas.</p><button class="pri" id="newTimeClient">Nova empresa</button><p id="timeClientStatus" role="status"></p>'+(clients.length?'<div class="table"><table><thead><tr><th>Empresa</th><th>Quem registra tempo</th><th>Situação</th><th>Ação</th></tr></thead><tbody>'+clients.map(c=>'<tr><td>'+esc(c.name)+(c.cnpj?'<br><small>'+esc(formatCnpj(c.cnpj))+'</small>':'')+'</td><td>'+(c.user_ids.map(id=>esc(personName(id))).join(', ')||'Ninguém')+'</td><td>'+(c.active?'<span class="badge b-ok">Ativa</span>':'<span class="badge">Inativa</span>')+'</td><td><button class="sec" data-time-client="'+esc(c.id)+'">Editar</button></td></tr>').join('')+'</tbody></table></div>':'<p>Nenhuma outra empresa cadastrada.</p>')+'</section><section class="card" id="timeClientEditor" hidden></section><section class="card"><h2>Logo do relatório</h2><p>A logo sai no relatório de tempo da empresa escolhida no filtro. Com todas as empresas, sai a da Empresa principal.</p><p id="timeLogoStatus" role="status"></p><div class="table"><table><thead><tr><th>Empresa</th><th>Logo</th><th>Ação</th></tr></thead><tbody>'+[{id:null,name:main?.name||'Empresa principal'},...clients].map(c=>'<tr><td>'+esc(c.name)+'</td><td>'+(logoOf(c.id)?'<img class="time-logo" alt="Logo de '+esc(c.name)+'" src="'+esc(logoOf(c.id))+'">':'Sem logo')+'</td><td><div class="actions"><label class="time-file">'+(logoOf(c.id)?'Trocar logo':'Incluir logo')+'<input type="file" accept="image/png,image/jpeg,image/webp" data-logo="'+esc(c.id||'main')+'"></label>'+(logoOf(c.id)?'<button class="sec" data-logo-remove="'+esc(c.id||'main')+'">Remover</button>':'')+'</div></td></tr>').join('')+'</tbody></table></div></section>',tabs);
 const saveLogo=async(id,getLogo,message)=>{
  try{
   document.querySelector('#timeLogoStatus').textContent='Salvando...';
   await call(sb,'mei_time_set_logo',{p_company:cid,p_client:id==='main'?null:id,p_logo:await getLogo()});
   await mountTimeSettings({sb,cid,shell,tabs});
   document.querySelector('#timeLogoStatus').textContent=message;
  }catch(e){document.querySelector('#timeLogoStatus').textContent=e.message||String(e);}
 };
 document.querySelectorAll('[data-logo]').forEach(input=>input.onchange=()=>{const file=input.files[0];if(file)saveLogo(input.dataset.logo,()=>readLogo(file),'Logo salva.');});
 document.querySelectorAll('[data-logo-remove]').forEach(b=>b.onclick=()=>saveLogo(b.dataset.logoRemove,async()=>null,'Logo removida.'));
 const openClient=client=>{
  const editor=document.querySelector('#timeClientEditor'),linked=client?.user_ids||[];
  const options=people.filter(p=>p.eligible||linked.includes(p.user_id));
  editor.hidden=false;
  editor.innerHTML='<h2>'+(client?'Editar empresa':'Nova empresa')+'</h2><div class="two"><div class="field"><label for="timeClientName">Nome</label><input id="timeClientName" maxlength="120" value="'+esc(client?.name||'')+'"></div><div class="field"><label for="timeClientCnpj">CNPJ (opcional)</label><input id="timeClientCnpj" maxlength="18" value="'+esc(formatCnpj(client?.cnpj))+'"></div></div><h3>Quem registra tempo para esta empresa</h3>'+(options.map(p=>'<label class="reminder-enable"><input type="checkbox" data-client-user="'+esc(p.user_id)+'" '+(linked.includes(p.user_id)?'checked':'')+'> '+esc(p.name||p.email)+(p.enabled?'':' (controle de tempo desligado)')+'</label>').join('')||'<p>Nenhum usuário disponível.</p>')+(client?'<label class="reminder-enable"><input type="checkbox" id="timeClientActive" '+(client.active?'checked':'')+'> Empresa ativa</label>':'')+'<div class="actions"><button class="pri" data-client-save>Salvar</button><button class="sec" data-client-cancel>Cancelar</button></div><p class="time-status" role="status"></p>';
  editor.querySelector('[data-client-cancel]').onclick=()=>{editor.hidden=true;editor.replaceChildren();};
  editor.querySelector('[data-client-save]').onclick=async event=>{
   const button=event.target;button.disabled=true;
   try{
    await call(sb,'mei_time_save_client',{p_company:cid,p_client:client?.id||null,p_name:editor.querySelector('#timeClientName').value,p_cnpj:editor.querySelector('#timeClientCnpj').value,p_active:editor.querySelector('#timeClientActive')?.checked??true,p_users:[...editor.querySelectorAll('[data-client-user]:checked')].map(x=>x.dataset.clientUser)});
    await mountTimeSettings({sb,cid,shell,tabs});
    document.querySelector('#timeClientStatus').textContent='Empresa salva.';
   }catch(e){button.disabled=false;editor.querySelector('.time-status').textContent=e.message||String(e);}
  };
  editor.scrollIntoView({behavior:'smooth',block:'start'});
 };
 document.querySelector('#newTimeClient').onclick=()=>openClient(null);
 document.querySelectorAll('[data-time-client]').forEach(b=>b.onclick=()=>openClient(clients.find(c=>c.id===b.dataset.timeClient)));
 document.querySelectorAll('[data-time-user]').forEach(b=>b.onclick=async()=>{
  b.disabled=true;
  const enabled=b.dataset.enable==='true';
  try{
   await call(sb,'mei_time_set_enabled',{p_company:cid,p_user:b.dataset.timeUser,p_enabled:enabled});
   await mountTimeSettings({sb,cid,shell,tabs});
   document.querySelector('#timeSettingsStatus').textContent=enabled?'Controle de tempo ligado.':'Controle de tempo desligado.';
  }catch(e){b.disabled=false;document.querySelector('#timeSettingsStatus').textContent=e.message||String(e);}
 });
}

export async function mountTimeReport({sb,cid,shell,tabs,month=localDay(new Date()).slice(0,7),company='',message=''}){
 const {from,to}=monthRange(month);
 const [allRows,clients,{data:main,error}]=await Promise.all([call(sb,'mei_time_list',{p_from:from,p_to:to,p_company:cid}),call(sb,'mei_time_client_list',{p_company:cid}),sb.from('mei_companies').select('name').eq('id',cid).maybeSingle()]);
 if(error)throw error;
 const companies=[{id:'main',name:main?.name||'Empresa principal'},...clients];
 const rows=allRows.filter(r=>!company||(r.client_id||'main')===company);
 const s=summarize(rows),other=company&&company!=='main';
 const companyOptions=selected=>companies.map(c=>'<option value="'+esc(c.id)+'" '+(c.id===selected?'selected':'')+'>'+esc(c.name)+'</option>').join('');
 const kpi=(label,value)=>'<div class="card kpi"><small>'+label+'</small><strong>'+value+'</strong></div>';
 shell('<section class="card"><h1>Controle de tempo</h1><p class="meta">Tempo descontadas as pausas, somente para análise. As notas são as marcadas como lançadas no ERP durante cada período, e o tempo por nota é uma média.</p><div class="two"><div class="field"><label for="timeMonth">Mês</label><input type="month" id="timeMonth" value="'+month+'"></div>'+(clients.length?'<div class="field"><label for="timeFilter">Empresa</label><select id="timeFilter"><option value="">Todas</option>'+companyOptions(company)+'</select></div>':'')+'</div><p id="timeReportStatus" role="status">'+esc(message)+'</p></section><div class="grid">'+kpi('Total no mês',duration(s.total))+(other?'':kpi('Notas lançadas nos períodos',s.notes)+kpi('Média por nota',s.average===null?'—':duration(s.average)))+'</div>'+(clients.length&&s.companies.length?'<section class="card"><h2>Total por empresa</h2><div class="table"><table><thead><tr><th>Empresa</th><th>Tempo no mês</th></tr></thead><tbody>'+s.companies.map(c=>'<tr><td>'+esc(c.name||'—')+'</td><td>'+duration(c.seconds)+'</td></tr>').join('')+'</tbody></table></div></section>':'')+'<section class="card"><h2>Total por dia</h2>'+(s.days.length?'<div class="table"><table><thead><tr><th>Dia</th><th>Empresa</th><th>Usuário</th><th>Tempo</th><th>Notas</th></tr></thead><tbody>'+s.days.map(d=>'<tr><td>'+br(d.day)+'</td><td>'+esc(d.company_name||'—')+'</td><td>'+esc(d.user_name||'—')+'</td><td>'+duration(d.seconds)+'</td><td>'+d.notes+'</td></tr>').join('')+'</tbody></table></div>':'<p>Nenhum período registrado neste mês.</p>')+'</section><section class="card" id="timeEditor" hidden></section>'+(rows.length?'<section class="card"><h2>Períodos</h2><div class="table"><table><thead><tr><th>Empresa</th><th>Usuário</th><th>Início</th><th>Fim</th><th>Pausas</th><th>Tempo</th><th>Notas lançadas</th><th>Média por nota</th><th>Observação</th><th>Situação</th><th>Ação</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+esc(r.company_name||'—')+'</td><td>'+esc(r.user_name||'—')+'</td><td>'+when(r.started_at)+'</td><td>'+when(r.ended_at)+'</td><td>'+duration(r.paused_seconds)+'</td><td>'+duration(r.worked_seconds)+'</td><td>'+noteList(r.notes)+'</td><td>'+(r.notes?.length?duration(r.worked_seconds/r.notes.length):'—')+'</td><td class="time-observation">'+esc(r.observation||'—')+'</td><td>'+situation(r)+adjusted(r)+'</td><td>'+(r.is_voided?'':'<button class="sec" data-time-edit="'+esc(r.id)+'">Corrigir</button>')+'</td></tr>').join('')+'</tbody></table></div></section>':''),tabs);
 const reload=options=>mountTimeReport({sb,cid,shell,tabs,month,company,...options});
 const status=document.querySelector('#timeReportStatus');
 document.querySelector('#timeMonth').onchange=e=>{if(e.target.value)reload({month:e.target.value}).catch(error=>{status.textContent=error.message||String(error);});};
 const filter=document.querySelector('#timeFilter');
 if(filter)filter.onchange=()=>reload({company:filter.value}).catch(error=>{status.textContent=error.message||String(error);});
 document.querySelectorAll('[data-time-edit]').forEach(b=>b.onclick=()=>{
  const r=rows.find(x=>x.id===b.dataset.timeEdit),editor=document.querySelector('#timeEditor');
  editor.hidden=false;
  editor.innerHTML='<h2>Corrigir período</h2><p class="meta">'+esc(r.user_name||'—')+' • horário de Brasília. As pausas já registradas continuam descontadas.</p><div class="two"><div class="field"><label for="timeStart">Início</label><input type="datetime-local" step="1" id="timeStart" value="'+toLocalInput(r.started_at)+'"></div><div class="field"><label for="timeEnd">Fim</label><input type="datetime-local" step="1" id="timeEnd" value="'+toLocalInput(r.ended_at)+'"></div></div>'+(clients.length?'<div class="field"><label for="timeEditCompany">Empresa</label><select id="timeEditCompany">'+companyOptions(r.client_id||'main')+'</select></div>':'')+'<div class="field"><label for="timeReason">Motivo (obrigatório)</label><input id="timeReason"></div><div class="actions"><button class="pri" data-time-save>Salvar correção</button><button class="danger" data-time-void>Anular período</button><button class="sec" data-time-cancel>Cancelar</button></div><p class="time-status" role="status"></p>';
  const save=async(isVoid)=>{
   const buttons=editor.querySelectorAll('button'),output=editor.querySelector('.time-status');
   try{
    const reason=editor.querySelector('#timeReason').value.trim();
    if(!reason)throw new Error('Informe o motivo da correção.');
    if(isVoid&&!confirm('Anular este período? Ele deixará de contar nos totais e o registro será mantido no histórico.'))return;
    const start=fromLocalInput(editor.querySelector('#timeStart').value),end=fromLocalInput(editor.querySelector('#timeEnd').value);
    const target=editor.querySelector('#timeEditCompany')?.value;
    buttons.forEach(x=>x.disabled=true);
    await call(sb,'mei_time_adjust',{p_session:r.id,p_started_at:start,p_ended_at:end,p_reason:reason,p_void:isVoid,...(target?{p_change_client:true,p_client:target==='main'?null:target}:{})});
    await reload({message:isVoid?'Período anulado.':'Período corrigido.'});
   }catch(e){output.textContent=e.message||String(e);buttons.forEach(x=>x.disabled=false);}
  };
  editor.querySelector('[data-time-save]').onclick=()=>save(false);
  editor.querySelector('[data-time-void]').onclick=()=>save(true);
  editor.querySelector('[data-time-cancel]').onclick=()=>{editor.hidden=true;editor.replaceChildren();};
  editor.scrollIntoView({behavior:'smooth',block:'start'});
 });
}
