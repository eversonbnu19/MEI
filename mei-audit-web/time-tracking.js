import {escapeHtml as esc} from './email-core.mjs?v=44';
import {WARN_SECONDS,localDay,clock,duration,monthRange,toLocalInput,fromLocalInput,summarize} from './time-tracking-core.mjs?v=44';
const when=value=>value?new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}).format(new Date(value)):'—';
const br=day=>day.split('-').reverse().join('/');
const noteList=notes=>notes?.length?notes.map(n=>esc(n.number||'sem número')).join(', '):'—';
const situation=r=>r.is_voided?'<span class="badge">Anulado</span>':r.ended_at?'<span class="badge b-ok">Encerrado</span>':r.paused_at?'<span class="badge b-warn">Pausado</span>':'<span class="badge b-blue">Em andamento</span>';
const adjusted=r=>r.adjusted_at?'<br><small>Corrigido pela Empresa: '+esc(r.adjustment_reason)+'</small>':'';
async function call(sb,name,args){
 const {data,error}=await sb.rpc(name,args);
 if(error)throw error;
 return data;
}

// Cartão do próprio usuário (Auditoria ou MEI). Só aparece para quem foi ligado em Configurações.
export async function mountTimeCard({sb}){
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
 async function history(){
  const {from,to}=monthRange(localDay(new Date()).slice(0,7));
  const rows=await call(sb,'mei_time_list',{p_from:from,p_to:to});
  const {total,days}=summarize(rows),todayTotal=days.find(d=>d.day===localDay(new Date()))?.seconds||0;
  const target=card.querySelector('.time-history');
  if(!target)return;
  target.innerHTML='<p>Hoje: <b>'+duration(todayTotal)+'</b> • No mês: <b>'+duration(total)+'</b></p>'+(rows.length?'<details><summary>Meus períodos do mês</summary><div class="table"><table><thead><tr><th>Início</th><th>Fim</th><th>Tempo</th><th>Notas lançadas</th><th>Situação</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+when(r.started_at)+'</td><td>'+when(r.ended_at)+'</td><td>'+duration(r.worked_seconds)+'</td><td>'+noteList(r.notes)+'</td><td>'+situation(r)+adjusted(r)+'</td></tr>').join('')+'</tbody></table></div></details>':'');
 }
 function draw(message=''){
  clearInterval(timer);loadedAt=performance.now();
  const open=state.open;
  card.innerHTML='<h2>Controle de tempo</h2>'+(open
   ?'<div class="clock">'+clock(worked())+'</div><p>'+(open.paused_at?'<b>Pausado</b> desde '+when(open.paused_at)+' • ':'')+'Início: <b>'+when(open.started_at)+'</b></p><div class="notice time-warning" role="alert" hidden><p><b>A contagem passou de 30 minutos sem pausa. Você ainda está trabalhando?</b></p><button class="sec" data-time-confirm>Sim, continuar contando</button></div><div class="actions">'+(open.paused_at?'<button class="pri" data-time="resume">Retomar</button>':'<button class="sec" data-time="pause">Pausar</button>')+'<button class="danger" data-time="stop">Encerrar</button></div>'
   :'<p class="meta">Inicie ao começar o trabalho e encerre ao terminar. O tempo é usado somente para análise e não altera pagamentos.</p><button class="pri bigbtn" data-time="start">Iniciar</button>')
   +'<p class="time-status" role="status">'+esc(message)+'</p><div class="time-history"></div>';
  card.querySelectorAll('[data-time]').forEach(b=>b.onclick=()=>act(b.dataset.time));
  const confirmButton=card.querySelector('[data-time-confirm]');
  if(confirmButton)confirmButton.onclick=()=>{confirmedAt=worked();tick();};
  if(open){tick();timer=setInterval(tick,1000);}
  history().catch(e=>console.warn('Histórico de tempo indisponível',e));
 }
 async function act(action){
  if(busy)return;
  busy=true;card.querySelectorAll('[data-time]').forEach(b=>b.disabled=true);
  try{
   state=await call(sb,'mei_time_action',{p_action:action});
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

export async function mountTimeSettings({sb,cid,shell,tabs}){
 const people=await call(sb,'mei_time_people',{p_company:cid});
 shell('<section class="card"><h1>Controle de tempo</h1><p>Escolha quem registra início, pausa e fim do trabalho. O tempo é usado somente para análise e não altera pagamentos.</p><p class="meta">MEI com contrato por hora já registra entrada e saída, por isso não precisa deste controle. Avise a pessoa antes de ligar.</p><p id="timeSettingsStatus" role="status"></p>'+(people.length?'<div class="table"><table><thead><tr><th>Usuário</th><th>Perfil</th><th>Situação</th><th>Ação</th></tr></thead><tbody>'+people.map(p=>'<tr><td>'+esc(p.name||'—')+'<br><small>'+esc(p.email)+'</small></td><td>'+(p.role==='auditor'?'Auditoria':'MEI')+'</td><td>'+(!p.eligible?'Sem contrato por peça ativo':p.enabled?'<span class="badge b-ok">Ligado</span>':'<span class="badge">Desligado</span>')+'</td><td>'+(p.eligible||p.enabled?'<button class="'+(p.enabled?'sec':'pri')+'" data-time-user="'+esc(p.user_id)+'" data-enable="'+!p.enabled+'">'+(p.enabled?'Desligar':'Ligar')+'</button>':'')+'</td></tr>').join('')+'</tbody></table></div>':'<p>Nenhum usuário da Auditoria ou MEI cadastrado.</p>')+'</section>',tabs);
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

export async function mountTimeReport({sb,cid,shell,tabs,month=localDay(new Date()).slice(0,7),message=''}){
 const {from,to}=monthRange(month);
 const rows=await call(sb,'mei_time_list',{p_from:from,p_to:to,p_company:cid});
 const s=summarize(rows);
 const kpi=(label,value)=>'<div class="card kpi"><small>'+label+'</small><strong>'+value+'</strong></div>';
 shell('<section class="card"><h1>Controle de tempo</h1><p class="meta">Tempo descontadas as pausas, somente para análise. As notas são as marcadas como lançadas no ERP durante cada período, e o tempo por nota é uma média.</p><div class="field"><label for="timeMonth">Mês</label><input type="month" id="timeMonth" value="'+month+'"></div><p id="timeReportStatus" role="status">'+esc(message)+'</p></section><div class="grid">'+kpi('Total no mês',duration(s.total))+kpi('Notas lançadas nos períodos',s.notes)+kpi('Média por nota',s.average===null?'—':duration(s.average))+'</div><section class="card"><h2>Total por dia</h2>'+(s.days.length?'<div class="table"><table><thead><tr><th>Dia</th><th>Usuário</th><th>Tempo</th><th>Notas</th></tr></thead><tbody>'+s.days.map(d=>'<tr><td>'+br(d.day)+'</td><td>'+esc(d.user_name||'—')+'</td><td>'+duration(d.seconds)+'</td><td>'+d.notes+'</td></tr>').join('')+'</tbody></table></div>':'<p>Nenhum período registrado neste mês.</p>')+'</section><section class="card" id="timeEditor" hidden></section>'+(rows.length?'<section class="card"><h2>Períodos</h2><div class="table"><table><thead><tr><th>Usuário</th><th>Início</th><th>Fim</th><th>Pausas</th><th>Tempo</th><th>Notas lançadas</th><th>Média por nota</th><th>Situação</th><th>Ação</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+esc(r.user_name||'—')+'</td><td>'+when(r.started_at)+'</td><td>'+when(r.ended_at)+'</td><td>'+duration(r.paused_seconds)+'</td><td>'+duration(r.worked_seconds)+'</td><td>'+noteList(r.notes)+'</td><td>'+(r.notes?.length?duration(r.worked_seconds/r.notes.length):'—')+'</td><td>'+situation(r)+adjusted(r)+'</td><td>'+(r.is_voided?'':'<button class="sec" data-time-edit="'+esc(r.id)+'">Corrigir</button>')+'</td></tr>').join('')+'</tbody></table></div></section>':''),tabs);
 const reload=options=>mountTimeReport({sb,cid,shell,tabs,month,...options});
 const status=document.querySelector('#timeReportStatus');
 document.querySelector('#timeMonth').onchange=e=>{if(e.target.value)reload({month:e.target.value}).catch(error=>{status.textContent=error.message||String(error);});};
 document.querySelectorAll('[data-time-edit]').forEach(b=>b.onclick=()=>{
  const r=rows.find(x=>x.id===b.dataset.timeEdit),editor=document.querySelector('#timeEditor');
  editor.hidden=false;
  editor.innerHTML='<h2>Corrigir período</h2><p class="meta">'+esc(r.user_name||'—')+' • horário de Brasília. As pausas já registradas continuam descontadas.</p><div class="two"><div class="field"><label for="timeStart">Início</label><input type="datetime-local" step="1" id="timeStart" value="'+toLocalInput(r.started_at)+'"></div><div class="field"><label for="timeEnd">Fim</label><input type="datetime-local" step="1" id="timeEnd" value="'+toLocalInput(r.ended_at)+'"></div></div><div class="field"><label for="timeReason">Motivo (obrigatório)</label><input id="timeReason"></div><div class="actions"><button class="pri" data-time-save>Salvar correção</button><button class="danger" data-time-void>Anular período</button><button class="sec" data-time-cancel>Cancelar</button></div><p class="time-status" role="status"></p>';
  const save=async(isVoid)=>{
   const buttons=editor.querySelectorAll('button'),output=editor.querySelector('.time-status');
   try{
    const reason=editor.querySelector('#timeReason').value.trim();
    if(!reason)throw new Error('Informe o motivo da correção.');
    if(isVoid&&!confirm('Anular este período? Ele deixará de contar nos totais e o registro será mantido no histórico.'))return;
    const start=fromLocalInput(editor.querySelector('#timeStart').value),end=fromLocalInput(editor.querySelector('#timeEnd').value);
    buttons.forEach(x=>x.disabled=true);
    await call(sb,'mei_time_adjust',{p_session:r.id,p_started_at:start,p_ended_at:end,p_reason:reason,p_void:isVoid});
    await reload({message:isVoid?'Período anulado.':'Período corrigido.'});
   }catch(e){output.textContent=e.message||String(e);buttons.forEach(x=>x.disabled=false);}
  };
  editor.querySelector('[data-time-save]').onclick=()=>save(false);
  editor.querySelector('[data-time-void]').onclick=()=>save(true);
  editor.querySelector('[data-time-cancel]').onclick=()=>{editor.hidden=true;editor.replaceChildren();};
  editor.scrollIntoView({behavior:'smooth',block:'start'});
 });
}
