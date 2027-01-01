import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import assert from 'node:assert/strict';
import {stripTypeScriptTypes} from 'node:module';

const read=name=>fs.readFileSync(path.resolve(name),'utf8').replace(/\r\n/g,'\n');
const app=read('mei-audit-web/app.js'),boot=read('mei-audit-web/boot.js');
const between=(text,a,b)=>text.slice(text.indexOf(a),text.indexOf(b,text.indexOf(a)));

// Cadastro: o e-mail da Empresa é recusado antes de qualquer alteração.
const createUser=stripTypeScriptTypes(read('supabase/functions/mei-create-user/index.ts').replace(/^import .*$/gm,''));
async function register(email){
  const changes=[];
  const table=name=>{
    const filters={};
    const query={select:()=>query,eq(k,v){filters[k]=v;return query;},limit:()=>query,
      update(){changes.push(name);return query;},upsert(){changes.push(name);return query;},delete(){changes.push(name);return query;},
      maybeSingle:async()=>({data:{company_id:'c'}}),
      then(resolve){resolve({data:name==='mei_company_users'&&filters.user_id==='dono'?[{user_id:'dono'}]:[],error:null});}};
    return query;
  };
  const client={from:table,auth:{getUser:async()=>({data:{user:{id:'dono'}}}),admin:{
    listUsers:async()=>({data:{users:[{id:'dono',email:'Empresa@x.com'},{id:'mei',email:'mei@x.com'}]}}),
    updateUserById:async id=>{changes.push('auth:'+id);return {};}}}};
  let handler;
  vm.runInNewContext(createUser,{createClient:()=>client,Response,Deno:{env:{get:()=>'x'},serve:fn=>{handler=fn;}}});
  const response=await handler(new Request('https://x.test',{method:'POST',headers:{Authorization:'x'},
    body:JSON.stringify({role:'mei',email,password:'12345678',name:'N',company_id:'c'})}));
  return {status:response.status,body:await response.json(),changes};
}
const refused=await register('empresa@x.com');
assert.equal(refused.status,400);
assert.match(refused.body.error,/já é o acesso da Empresa/);
assert.deepEqual(refused.changes,[]);
const updated=await register('mei@x.com');
assert.equal(updated.body.mode,'updated');
assert.ok(updated.changes.includes('auth:mei'));
console.log('OK - conta da Empresa protegida no cadastro.');

// Mensagem real da Edge Function, também em leituras seguintes de client.functions.
const client={get functions(){return {invoke:async()=>({data:null,error:Object.assign(new Error('non-2xx'),{context:new Response('{"error":"Motivo real"}')})})};}};
vm.runInNewContext(between(boot,'function showFunctionErrors(','async function ensureSb(')+';showFunctionErrors(client)',{client});
assert.equal((await client.functions.invoke('x')).error.message,'Motivo real');
console.log('OK - motivo real da falha exibido.');

// Acesso: um registro por login, mesmo com a página recarregada.
const storage=new Map(),inserted=[],audited=[];
async function open(login){
  const token='x.'+Buffer.from(JSON.stringify({session_id:login})).toString('base64url')+'.x';
  const context=vm.createContext({profile:{id:'u'},navigator:{userAgent:'n'},Intl,JSON,atob,console,
    localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},
    audit:async type=>audited.push(type),
    sb:{auth:{getSession:async()=>({data:{session:{access_token:token}}})},from:()=>({insert:row=>({select:()=>({single:async()=>{inserted.push(row);return {data:{id:'s'+inserted.length}};}})})})}});
  vm.runInContext('let sessionId=null;'+between(app,'const ACCESS_KEY','async function afterLogin('),context);
  await vm.runInContext('registerAccess()',context);
  return vm.runInContext('sessionId',context);
}
assert.equal(await open('a'),'s1');
assert.equal(await open('a'),'s1');
assert.equal(await open('b'),'s2');
assert.deepEqual(audited,['login','login']);
console.log('OK - recarregar a página não cria novo acesso.');

// Botão: travado até a operação terminar, liberado também em caso de erro.
const events={},window={};
class Button{constructor(){this.dataset={start:'1'};this.disabled=false;this.textContent='Registrar entrada';}
  closest(){return this;}setAttribute(){}removeAttribute(){}}
const button=new Button();
vm.runInNewContext(read('mei-audit-web/entry-guard.js'),{window,document:{addEventListener:(name,fn)=>{events[name]=fn;}}});
const toasts=[];
let fail;
vm.runInNewContext(between(app,'function onAction(','async function q(')+";onAction('x',()=>new Promise((_,reject)=>start(reject)))",
  {window,document:{querySelectorAll:()=>[button]},toast:text=>toasts.push(text),start:reject=>{fail=reject;}});
events.click({target:button});
const running=button.onclick();
assert.equal(button.disabled,true);
let blocked=false;
events.click({target:button,preventDefault(){},stopImmediatePropagation(){blocked=true;}});
assert.ok(blocked,'segundo clique durante a operação deve ser ignorado');
fail(new Error('Sem GPS'));
await running;
assert.equal(button.disabled,false);
assert.equal(button.textContent,'Registrar entrada');
assert.deepEqual(toasts,['Sem GPS']);
console.log('OK - botão travado somente durante a operação.');

// Nenhuma tela grava direto nas tabelas protegidas, e o login antigo não é mais chamado.
for(const file of fs.readdirSync('mei-audit-web').filter(name=>name.endsWith('.js'))){
  const source=read('mei-audit-web/'+file);
  assert.doesNotMatch(source,/from\('mei_(profiles|contracts|piece_rates|hour_entries|piece_entries|closures|invoices|invoice_sequence_alerts)'\)\s*\.(insert|update|upsert|delete)\(/,file);
  assert.doesNotMatch(source,/mei-migrate-login/,file);
}
console.log('OK - gravação somente pelas funções auditadas.');

// O e-mail do aviso vem do perfil da pessoa: precisa aparecer como texto na tela da Empresa.
const notices=read('mei-audit-web/patch-notifications.js');
const item=vm.runInNewContext(between(notices,'const esc=','const EVENTS')+';failed=>'+between(notices,'failed.map(',".join('')"));
const [html]=item([{id:'1',recipient_role:'mei',event:'closure_created',email:'<img src=x onerror=alert(1)>'}]);
assert.doesNotMatch(html,/<img/);
assert.match(html,/&lt;img src=x/);
console.log('OK - e-mail do aviso mostrado como texto.');
