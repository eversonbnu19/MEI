const actionState=new WeakMap();
const ACTION_SELECTOR='[data-start],[data-end],[data-piece],[data-invoice],[data-pay],[data-download]';

function labelFor(el){
  if(el.dataset.start) return 'Registrando entrada...';
  if(el.dataset.end) return 'Registrando saída...';
  if(el.dataset.piece) return 'Registrando produção...';
  if(el.dataset.invoice) return 'Enviando nota...';
  if(el.dataset.pay) return 'Encaminhando...';
  if(el.dataset.download) return 'Abrindo...';
  return 'Processando...';
}

function lockAction(el){
  if(!el || actionState.has(el)) return false;
  actionState.set(el,{disabled:el.disabled,text:el.textContent});
  el.disabled=true;
  el.setAttribute('aria-busy','true');
  el.textContent=labelFor(el);
  return true;
}

// Chamado por app.js quando a operação termina, com sucesso ou erro.
window.__GESTAO_RELEASE_ACTION__=el=>{
  const state=actionState.get(el);
  if(!state) return;
  el.disabled=state.disabled;
  el.textContent=state.text;
  el.removeAttribute('aria-busy');
  actionState.delete(el);
};

document.addEventListener('click',event=>{
  const el=event.target?.closest?.(ACTION_SELECTOR);
  if(!el) return;
  if(actionState.has(el)){
    event.preventDefault();
    event.stopImmediatePropagation();
    return;
  }
  lockAction(el);
},true);
