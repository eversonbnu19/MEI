const sb=window.__GESTAO_SB__;
const appRoot=document.querySelector('#app');
let running=false;

const esc=s=>String(s??'').replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
const brl=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(n||0));
const fmtDateTime=x=>x?new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(new Date(x)):'—';
const toLocalInput=x=>{
  if(!x) return '';
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(x));
  const p=Object.fromEntries(parts.map(i=>[i.type,i.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};
const toIsoSaoPaulo=value=>new Date(`${value}:00-03:00`).toISOString();

function roleText(){return document.querySelector('.top > div:first-child small')?.textContent||'';}
function activeTab(){return document.querySelector('.tabs .active')?.dataset?.tab||'';}
function isCompanyContracts(){return roleText().includes('Gestão da empresa')&&activeTab()==='contratos';}

function lockReason(entry,closureMap){
  if(entry.is_voided) return 'Lançamento cancelado';
  if(!entry.closure_id) return '';
  const cl=closureMap.get(entry.closure_id);
  if(!cl) return 'Fechamento não localizado';
  if(cl.status!=='awaiting_invoice') return 'Bloqueado após envio da NF';
  return '';
}

function buildEditorCard(){
  let card=document.querySelector('#entryAdjustmentEditor');
  if(card) return card;
  card=document.createElement('div');
  card.className='card';
  card.id='entryAdjustmentEditor';
  card.hidden=true;
  return card;
}

function closeEditor(){
  const card=document.querySelector('#entryAdjustmentEditor');
  if(card){card.hidden=true;card.innerHTML='';}
}

async function openHourEditor(entry,contract){
  const open=!entry.ended_at;
  const card=buildEditorCard();
  const host=document.querySelector('#entryAdjustmentManager');
  if(!card.isConnected) host?.append(card);
  card.hidden=false;
  card.innerHTML=`<h3>${open?'Informar saída esquecida':'Corrigir lançamento por hora'}</h3><p class="meta">Contrato ${esc(contract.code)} • ${esc(contract.service)}</p><div class="two"><div class="field"><label>Entrada</label><input id="adjHourStart" type="datetime-local" value="${toLocalInput(entry.started_at)}" ${open?'disabled':''}></div><div class="field"><label>Saída</label><input id="adjHourEnd" type="datetime-local" value="${toLocalInput(entry.ended_at)}"></div></div><div class="field"><label>Motivo do ajuste</label><textarea id="adjHourReason" rows="3" placeholder="Obrigatório"></textarea></div><button class="pri" id="saveHourAdjustment">${open?'Registrar saída':'Salvar ajuste'}</button> <button class="sec" id="voidHourAdjustment" ${open?'hidden':''}>Cancelar lançamento</button> <button class="sec" id="closeHourAdjustment">Voltar</button>`;
  card.scrollIntoView({behavior:'smooth',block:'center'});
  document.querySelector('#closeHourAdjustment').onclick=closeEditor;
  document.querySelector('#saveHourAdjustment').onclick=async()=>{
    const start=document.querySelector('#adjHourStart').value;
    const end=document.querySelector('#adjHourEnd').value;
    const reason=document.querySelector('#adjHourReason').value.trim();
    if(!start||!end) return alert('Informe entrada e saída.');
    if(!reason) return alert('Informe o motivo do ajuste.');
    try{
      const {error}=open
        ?await sb.rpc('mei_company_end_hour',{p_entry:entry.id,p_ended_at:toIsoSaoPaulo(end),p_reason:reason})
        :await sb.rpc('mei_adjust_hour_entry',{p_entry:entry.id,p_started_at:toIsoSaoPaulo(start),p_ended_at:toIsoSaoPaulo(end),p_reason:reason,p_void:false});
      if(error) throw error;
      alert(open?'Saída registrada. O MEI já pode iniciar uma nova entrada.':'Lançamento ajustado. O MEI visualizará o motivo no histórico.');
      closeEditor();
      await renderSelectedContract(contract.id,true);
    }catch(e){alert(e?.message||String(e));}
  };
  document.querySelector('#voidHourAdjustment').onclick=async()=>{
    const reason=document.querySelector('#adjHourReason').value.trim();
    if(!reason) return alert('Informe o motivo do cancelamento.');
    if(!confirm('Cancelar este lançamento por hora? O registro será preservado para auditoria.')) return;
    try{
      const {error}=await sb.rpc('mei_adjust_hour_entry',{p_entry:entry.id,p_started_at:entry.started_at,p_ended_at:entry.ended_at,p_reason:reason,p_void:true});
      if(error) throw error;
      alert('Lançamento cancelado e preservado no histórico.');
      closeEditor();
      await renderSelectedContract(contract.id,true);
    }catch(e){alert(e?.message||String(e));}
  };
}

async function openPieceEditor(entry,contract){
  const card=buildEditorCard();
  const host=document.querySelector('#entryAdjustmentManager');
  if(!card.isConnected) host?.append(card);
  card.hidden=false;
  card.innerHTML=`<h3>Corrigir lançamento por peça</h3><p class="meta">Contrato ${esc(contract.code)} • ${esc(entry.piece_name)} • lote ${esc(entry.lot_number)}</p><div class="two"><div class="field"><label>Quantidade</label><input id="adjPieceQty" type="number" min="0.001" step="0.001" value="${esc(entry.quantity)}"></div><div class="field"><label>Valor unitário contratado</label><input value="${brl(entry.unit_rate)}" disabled></div></div><div class="field"><label>Motivo do ajuste</label><textarea id="adjPieceReason" rows="3" placeholder="Obrigatório"></textarea></div><button class="pri" id="savePieceAdjustment">Salvar ajuste</button> <button class="sec" id="voidPieceAdjustment">Cancelar lançamento</button> <button class="sec" id="closePieceAdjustment">Voltar</button>`;
  card.scrollIntoView({behavior:'smooth',block:'center'});
  document.querySelector('#closePieceAdjustment').onclick=closeEditor;
  document.querySelector('#savePieceAdjustment').onclick=async()=>{
    const quantity=Number(document.querySelector('#adjPieceQty').value||0);
    const reason=document.querySelector('#adjPieceReason').value.trim();
    if(quantity<=0) return alert('Informe uma quantidade maior que zero.');
    if(!reason) return alert('Informe o motivo do ajuste.');
    try{
      const {error}=await sb.rpc('mei_adjust_piece_entry',{p_entry:entry.id,p_quantity:quantity,p_reason:reason,p_void:false});
      if(error) throw error;
      alert('Quantidade ajustada. O valor foi recalculado com a tabela contratada.');
      closeEditor();
      await renderSelectedContract(contract.id,true);
    }catch(e){alert(e?.message||String(e));}
  };
  document.querySelector('#voidPieceAdjustment').onclick=async()=>{
    const reason=document.querySelector('#adjPieceReason').value.trim();
    if(!reason) return alert('Informe o motivo do cancelamento.');
    if(!confirm('Cancelar este lançamento por peça? O registro será preservado para auditoria.')) return;
    try{
      const {error}=await sb.rpc('mei_adjust_piece_entry',{p_entry:entry.id,p_quantity:entry.quantity,p_reason:reason,p_void:true});
      if(error) throw error;
      alert('Lançamento cancelado e preservado no histórico.');
      closeEditor();
      await renderSelectedContract(contract.id,true);
    }catch(e){alert(e?.message||String(e));}
  };
}

async function renderSelectedContract(contractId,force=false){
  const host=document.querySelector('#entryAdjustmentRows');
  if(!host) return;
  if(!force&&host.dataset.contractId===contractId) return;
  host.dataset.contractId=contractId;
  host.innerHTML='<p class="meta">Carregando lançamentos...</p>';
  try{
    const {cid,contracts,statusLabel}=window.__GESTAO_SCREEN__;
    const contract=contracts?.find(c=>c.id===contractId);
    if(!contract) throw new Error('Contrato não encontrado.');
    const [table,order]=contract.model==='hour'?['mei_hour_entries','started_at']:['mei_piece_entries','produced_at'];
    const [{data:closures,error:clErr},{data,error}]=await Promise.all([
      sb.from('mei_closures').select('id,status,period_start,period_end').eq('company_id',cid).eq('contract_id',contractId),
      sb.from(table).select('*').eq('contract_id',contractId).order(order,{ascending:false})
    ]);
    if(clErr) throw clErr;
    if(error) throw error;
    // Outro contrato pode ter sido escolhido durante a consulta.
    if(host.dataset.contractId!==contractId) return;
    const entries=data||[];
    const closureMap=new Map((closures||[]).map(c=>[c.id,c]));
    if(contract.model==='hour'){
      host.innerHTML=`<div class="table"><table><tr><th>Dia</th><th>Entrada</th><th>Saída</th><th>Minutos</th><th>Valor</th><th>Situação</th><th>Ação</th></tr>${entries.map(e=>{
        const lock=lockReason(e,closureMap);
        const cl=e.closure_id?closureMap.get(e.closure_id):null;
        const state=e.is_voided?'Cancelado':!e.ended_at?'Em andamento':cl?statusLabel(cl.status):'Aberto';
        return `<tr><td>${fmtDateTime(e.started_at).split(' ')[0]}</td><td>${fmtDateTime(e.started_at)}</td><td>${fmtDateTime(e.ended_at)}</td><td>${e.minutes_worked??'—'}</td><td>${e.is_voided?brl(0):brl(e.total_value)}</td><td>${esc(state)}${e.adjustment_reason?`<br><small>Motivo: ${esc(e.adjustment_reason)}</small>`:''}</td><td>${lock?`<span class="meta">${esc(lock)}</span>`:`<button class="sec" data-edit-hour="${e.id}">${e.ended_at?'Editar':'Informar saída'}</button>`}</td></tr>`;
      }).join('')||'<tr><td colspan="7">Nenhum lançamento.</td></tr>'}</table></div>`;
      host.querySelectorAll('[data-edit-hour]').forEach(btn=>{
        const entry=entries.find(e=>e.id===btn.dataset.editHour);
        btn.onclick=()=>openHourEditor(entry,contract);
      });
    }else{
      host.innerHTML=`<div class="table"><table><tr><th>Data</th><th>Peça</th><th>Lote</th><th>Quantidade</th><th>Valor unitário</th><th>Total</th><th>Situação</th><th>Ação</th></tr>${entries.map(e=>{
        const lock=lockReason(e,closureMap);
        const cl=e.closure_id?closureMap.get(e.closure_id):null;
        const state=e.is_voided?'Cancelado':cl?statusLabel(cl.status):'Aberto';
        return `<tr><td>${fmtDateTime(e.produced_at)}</td><td>${esc(e.piece_name)}</td><td>${esc(e.lot_number)}</td><td>${esc(e.quantity)}</td><td>${brl(e.unit_rate)}</td><td>${e.is_voided?brl(0):brl(e.total_value)}</td><td>${esc(state)}${e.adjustment_reason?`<br><small>Motivo: ${esc(e.adjustment_reason)}</small>`:''}</td><td>${lock?`<span class="meta">${esc(lock)}</span>`:`<button class="sec" data-edit-piece="${e.id}">Editar</button>`}</td></tr>`;
      }).join('')||'<tr><td colspan="8">Nenhum lançamento.</td></tr>'}</table></div>`;
      host.querySelectorAll('[data-edit-piece]').forEach(btn=>{
        const entry=entries.find(e=>e.id===btn.dataset.editPiece);
        btn.onclick=()=>openPieceEditor(entry,contract);
      });
    }
  }catch(e){host.innerHTML=`<p class="meta">${esc(e?.message||String(e))}</p>`;}
}

async function patchCompanyContracts(){
  if(!isCompanyContracts()||running) return;
  if(document.querySelector('#entryAdjustmentManager')) return;
  running=true;
  try{
    const contracts=[...(window.__GESTAO_SCREEN__?.contracts||[])].sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
    const card=document.createElement('div');
    card.className='card';
    card.id='entryAdjustmentManager';
    card.innerHTML=`<h2>Correção de lançamentos</h2><p class="meta">Ajustes exigem motivo e ficam registrados na auditoria. Lançamentos após envio da NF ficam bloqueados.</p><div class="field"><label>Contrato</label><select id="entryAdjustmentContract">${contracts.map(c=>`<option value="${c.id}">${esc(c.code)} — ${esc(c.service)} — ${c.model==='hour'?'Hora':'Peça'}</option>`).join('')}</select></div><div id="entryAdjustmentRows"></div>`;
    document.querySelector('main.wrap')?.append(card);
    const select=card.querySelector('#entryAdjustmentContract');
    select.onchange=()=>{closeEditor();renderSelectedContract(select.value,true);};
    if(select.value) await renderSelectedContract(select.value,true);
  }catch(e){console.error('Falha ao preparar correções de lançamentos:',e);}
  finally{running=false;}
}

function apply(){patchCompanyContracts();}
if(appRoot){
  let scheduled=false;
  const observer=new MutationObserver(()=>{
    if(scheduled) return;
    scheduled=true;
    queueMicrotask(()=>{scheduled=false;apply();});
  });
  observer.observe(appRoot,{subtree:true,childList:true});
}
apply();
