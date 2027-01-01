import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import assert from 'node:assert/strict';

const read=name=>fs.readFileSync(path.resolve('mei-audit-web',name),'utf8').replace(/\r\n/g,'\n');

// Fechamentos: uma única consulta de e-mails com falha por tela, mesmo com várias mudanças na página.
const calls=[];
let observe;
const card={dataset:{},isConnected:true,insertAdjacentHTML(){}};
const heading={textContent:'Fechamentos',closest:()=>card};
let active=true;
const document={documentElement:{},querySelector:()=>active?{}:null,querySelectorAll:selector=>selector==='.card h2'?[heading]:[]};
const sb={rpc:async()=>({}),functions:{invoke:async(name,{body})=>{calls.push(body.action);return {data:{notifications:[]}};}}};
vm.runInNewContext(read('patch-notifications.js'),{window:{__GESTAO_SB__:sb},document,console,
  MutationObserver:class{constructor(callback){observe=callback;}observe(){}}});
for(let i=0;i<5;i++){observe();await new Promise(resolve=>setImmediate(resolve));}
assert.deepEqual(calls,['list'],'Fechamentos deve consultar as falhas uma vez por tela');
card.dataset={};observe();
assert.equal(calls.length,2,'uma nova tela deve consultar de novo');
card.dataset={};active=false;observe();
assert.equal(calls.length,2,'outras abas não devem consultar');
console.log('OK - consulta única de comunicações pendentes.');

// Mês atual do MEI: lançamento cancelado fica visível, identificado e sem valor.
const app=read('app.js');
const history=app.slice(app.indexOf('const entryValue='),app.indexOf('async function meiClosures('));
const spDay=app.match(/^const spDay = .*$/m)[0];
const now=new Date().toISOString();
const row={started_at:now,ended_at:now,minutes_worked:60,total_value:100};
let html='';
await vm.runInNewContext(spDay+history+';meiHistory([])',{
  profile:{id:'m'},today:()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(new Date()),
  q:async table=>table==='mei_hour_entries'
    ?[row,{...row,is_voided:true,adjusted_at:now,adjustment_reason:'duplicado'}]
    :[{produced_at:now,piece_name:'P',lot_number:'1',quantity:2,total_value:30,is_voided:true}],
  fmt:String,esc:String,brl:value=>'R$'+value,shell:content=>{html=content;}
});
assert.equal(html.match(/R\$100/g).length,1,'somente o lançamento válido mantém o valor');
assert.equal(html.match(/R\$0/g).length,2);
assert.equal(html.match(/>Cancelado</g).length,2);
assert.match(html,/Motivo: duplicado/);
console.log('OK - lançamento cancelado exibido sem valor.');

// Falha de e-mail some da lista depois de um reenvio aceito.
const notice={closure_id:'c',event:'closure_created',email:'m@x.com',recipient_role:'mei'};
async function pending(notifications){
  let shown='';
  const host={dataset:{},isConnected:true,insertAdjacentHTML:(_,text)=>{shown=text;}};
  vm.runInNewContext(read('patch-notifications.js')+';addRetryControls()',{console,
    window:{__GESTAO_SB__:{rpc:async()=>({}),functions:{invoke:async()=>({data:{notifications}})}}},
    document:{documentElement:{},querySelector:()=>({}),querySelectorAll:s=>s==='.card h2'?[{textContent:'Fechamentos',closest:()=>host}]:[]},
    MutationObserver:class{observe(){}}});
  await new Promise(resolve=>setImmediate(resolve));
  return [...shown.matchAll(/data-notification-retry="(\w+)"/g)].map(m=>m[1]);
}
const failedFirst={...notice,id:'a',attempt:1,status:'failed'};
assert.deepEqual(await pending([failedFirst]),['a']);
assert.deepEqual(await pending([{...notice,id:'b',attempt:2,status:'sent'},failedFirst]),[]);
assert.deepEqual(await pending([{...notice,id:'b',attempt:2,status:'failed'},failedFirst]),['b']);
console.log('OK - somente avisos ainda pendentes são listados.');
