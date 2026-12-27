import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const root=path.resolve(process.cwd(),'mei-audit-web');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');

const index=read('index.html');
const boot=read('boot.js');
const app=read('app.js');
const adjustments=read('patch-entry-adjustments.js');
const preclose=read('patch-preclose-review.js');
const logoutPatch=read('patch-logout-return.js');
const notifications=read('patch-notifications.js');
const auditorErp=read('patch-auditor-erp.js');
const guard=read('entry-guard.js');
const sw=read('sw.js');
const {version}=JSON.parse(read('version.json'));
assert.match(version,/^v[1-9]\d*$/,'version.json deve indicar a versão publicada');
const query='?v='+version.slice(1);
for(const [file,paths] of [
  ['index.html',['manifest.webmanifest','styles.css','entry-guard.js','boot.js']],
  ['boot.js',['config.js','app.js','patch-direct-users.js','patch-company-dashboard.js',
    'patch-contract-cancel.js','patch-audit-payment.js','patch-entry-adjustments.js',
    'patch-preclose-review.js','patch-notifications.js','patch-auditor-erp.js','patch-logout-return.js']],
  ['app.js',['config.js','settings-home.js','closure-reminders.js','time-tracking.js']],
  ['settings-home.js',['email-settings.js','closure-reminders.js','time-tracking.js']],
  ['time-tracking.js',['email-core.mjs','time-tracking-core.mjs','time-report.js']],
  ['time-report.js',['email-core.mjs','time-tracking-core.mjs']],
  ['closure-reminders.js',['email-core.mjs','closure-reminders-core.mjs']],
  ['email-settings.js',['email-core.mjs']],
  ['patch-direct-users.js',['config.js']],
  ['direct-registration.js',['config.js']]
]){
  const source=read(file);
  for(const asset of paths) assert.ok(source.includes('./'+asset+query),file+' deve carregar '+asset+query);
}
assert.ok(index.includes('name="gestao-version" content="'+version+'"'));
assert.ok(index.includes('Gestão de Contratos '+version));
assert.ok(boot.includes("const APP_VERSION='"+version+"'"));
assert.ok(sw.includes("const CACHE='gestao-contratos-"+version+"'"));
assert.ok(sw.includes("const RELEASE_QUERY='"+query+"'"));

assert.match(boot,/mei-company-status/,'entrada deve consultar se a empresa principal ja existe');
assert.match(boot,/const signupBlock=exists\?'':/,'cadastro inicial deve aparecer apenas quando nao existe empresa');
assert.match(boot,/if\(await companyExists\(\)\)/,'rota de cadastro deve bloquear quando empresa ja existe');
assert.match(boot,/return true;/,'falha na verificacao deve ocultar cadastro por seguranca');
assert.match(app,/navigator\.geolocation\.getCurrentPosition/,'registro por hora deve solicitar GPS');
assert.match(app,/maximumAge:0/,'registro deve rejeitar localização em cache');
assert.match(app,/p_latitude:gps\.latitude/,'entrada deve enviar coordenada ao servidor');
assert.match(app,/p_accuracy:gps\.accuracy/,'registro deve enviar precisão ao servidor');
assert.match(app,/Mês atual/,'MEI deve ter visão operacional restrita ao mês atual');
assert.match(app,/Períodos já fechados pela Empresa não ficam disponíveis ao contratado/,'MEI não deve visualizar horas de períodos fechados');
assert.match(app,/Notas fiscais/,'MEI deve manter histórico documental de NFSe');
assert.match(app,/mei_invoice_sequence_alerts/,'Empresa deve visualizar alertas de sequência da NFSe');
assert.match(app,/mei_resolve_invoice_sequence_alert/,'Empresa deve validar ou justificar divergência de NFSe com auditoria');

assert.match(logoutPatch,/#logout/,'hotfix deve detectar clique em sair');
assert.match(logoutPatch,/#app \.login #signup/,'hotfix deve detectar a tela antiga de login');
assert.match(logoutPatch,/location\.replace\('\.\/'\)/,'logout deve retornar para entrada oficial');
assert.match(logoutPatch,/MutationObserver/,'hotfix deve observar apenas a transicao de tela');

assert.match(adjustments,/Correção de lançamentos/,'correcao de lancamentos deve permanecer');
assert.match(adjustments,/Bloqueado após envio da NF/,'bloqueio apos NF deve permanecer');
assert.match(preclose,/Pré-conferência do período/,'pre-conferencia deve estar disponível em Fechamentos');
assert.match(preclose,/Conferir período/,'fluxo deve exigir conferência antes do fechamento');
assert.match(preclose,/Confirmar fechamento/,'fechamento deve exigir confirmação posterior');
assert.match(preclose,/mei_company_add_hour_entry/,'inclusão por hora deve usar função auditável');
assert.match(preclose,/mei_company_add_piece_entry/,'inclusão por peça deve usar função auditável');
assert.match(preclose,/Lançamento por hora em andamento\/sem saída/,'hora sem saída deve bloquear o fechamento');
assert.match(preclose,/Dia útil sem lançamento/,'dia útil sem lançamento deve ser alertado');
assert.match(preclose,/notifyClosureCreated/,'fechamento deve disparar notificação explícita ao MEI');
assert.match(preclose,/event:'closure_created'/,'fechamento deve usar evento closure_created');
assert.match(preclose,/await notifyClosureCreated\(\)/,'fechamento deve aguardar a tentativa de notificação antes de recarregar');
assert.match(guard,/ACTION_SELECTOR='\[data-start\],\[data-end\],\[data-piece\],\[data-invoice\],\[data-pay\],\[data-download\]'/,'guard deve manter escopo operacional');
assert.match(notifications,/mei-send-notification/,'notificações devem ser chamadas pela Edge Function');
assert.match(notifications,/closure_created/,'fechamento deve gerar notificação');
assert.match(notifications,/invoice_sent/,'envio de NF deve gerar notificação');
assert.match(notifications,/sent_to_payment/,'envio ao pagamento deve gerar notificação para auditoria');
assert.match(notifications,/erp_posted/,'lançamento no ERP deve notificar a Empresa');
assert.doesNotMatch(notifications,/mei_mark_invoice_received/,'download da NF não deve disparar notificação para auditoria');
assert.match(notifications,/data-notification-retry/,'falhas devem permitir reenvio');
assert.match(auditorErp,/NFSe aguardando conferência final e lançamento no ERP/,'Auditoria deve receber aviso na tela inicial');
assert.match(auditorErp,/mei_mark_erp_posted/,'Auditoria deve confirmar lançamento no ERP por RPC auditável');
assert.match(auditorErp,/NFSe lançada no ERP/,'Auditoria deve ter ação explícita de conclusão');
assert.doesNotMatch(auditorErp,/location\.reload/,'confirmação no ERP não deve recarregar a tela');
assert.doesNotMatch(auditorErp,/__GESTAO_NOTIFY__/,'confirmação no ERP deve usar apenas o disparo global');
assert.match(auditorErp,/refreshPendingPanel/,'confirmação no ERP deve atualizar a pendência em tela');
assert.match(boot,/window\.__GESTAO_APP_OPENING__/,'inicialização deve impedir que login sobrescreva sessão restaurada');
assert.match(sw,/patch-notifications\.js/,'service worker deve incluir notificações');
assert.match(sw,/patch-auditor-erp\.js/,'service worker deve incluir pendências de ERP');
assert.match(sw,/patch-preclose-review\.js/,'service worker deve incluir a pré-conferência');
assert.match(sw,/patch-logout-return\.js/,'service worker deve incluir hotfix de logout');


const patchFunction=boot.slice(boot.indexOf('function patchPanelSource('),boot.indexOf('function openApp('));
for(const source of [app.replace(/\r\n?/g,'\n'),app.replace(/\r\n?/g,'\n').replace(/\n/g,'\r\n')]){
 const transformed=vm.runInNewContext(patchFunction+';patchPanelSource(source)',{source});
 assert.doesNotMatch(transformed,/^import /m,'painel Blob deve usar cliente já inicializado, sem imports relativos');
 assert.match(transformed,/const sb = window\.__GESTAO_SB__/,'carregador deve compartilhar cliente autenticado');
 assert.match(transformed,/__GESTAO_AFTER_LOGIN_PROMISE__/,'proteção de login deve ser aplicada com LF e CRLF');
}
console.log('OK - '+version+': verificações estáticas aprovadas.');
console.log('OK - carregamento do painel validado com LF e CRLF.');

const scope='https://example.test/MEI/';
const legacyWorker={scriptURL:scope+'sw.js'};
const currentWorker={scriptURL:scope+'sw.js'+query};
const legacyCache='gestao-contratos-v38';
const currentCache='gestao-contratos-'+version;
const otherCache='cache-de-outro-app';
const releaseCheck=boot.slice(boot.indexOf('async function checkRelease('),boot.indexOf('function timeout('))
  .replace('import.meta.url','moduleUrl');

async function runReleaseCheck({published=version,embedded=version,legacy=false,storage=new Map(),
  href=scope+'?aba=fechamentos#painel',offline=false,blockedStorage=false}={}){
  const result={unregistered:[],deleted:[],navigations:[],registered:[]};
  const registration=(id,scope,active,waiting)=>({scope,active,waiting,async unregister(){result.unregistered.push(id);}});
  const serviceWorker={
    controller:legacy?legacyWorker:currentWorker,
    async getRegistrations(){
      return [registration('app',scope,this.controller),
        registration('outro','https://example.test/',legacyWorker),
        registration('atualizando',scope,legacyWorker,currentWorker)];
    },
    async register(url,options){result.registered.push([url.href,options.scope,options.updateViaCache]);}
  };
  result.reloading=await vm.runInNewContext(releaseCheck+';checkRelease()',{
    APP_VERSION:version,moduleUrl:scope+'boot.js'+query,URL,AbortController,setTimeout,clearTimeout,console,
    navigator:{serviceWorker},document:{querySelector:()=>({content:embedded})},
    location:{href,replace:url=>result.navigations.push(url)},history:{replaceState(){}},
    sessionStorage:{getItem:key=>{
      if(blockedStorage) throw new Error('Armazenamento bloqueado');
      return storage.get(key);
    },setItem:(key,value)=>storage.set(key,value)},
    window:{caches:true},caches:{keys:async()=>[legacyCache,currentCache,otherCache],
      delete:async key=>result.deleted.push(key)},
    fetch:async (url,options)=>{
      assert.equal(url.pathname,'/MEI/version.json');
      assert.equal(options.cache,'no-store');
      if(offline) throw new Error('Offline');
      return {ok:true,json:async()=>({version:published})};
    }
  });
  return result;
}

const session=new Map();
const migration=await runReleaseCheck({legacy:true,storage:session});
assert.equal(migration.reloading,true);
assert.deepEqual(migration.unregistered,['app']);
assert.deepEqual(migration.deleted,[legacyCache]);
assert.deepEqual(migration.navigations,[scope+'?aba=fechamentos&__gestao_v='+version+'#painel']);
assert.equal((await runReleaseCheck({legacy:true,storage:session})).reloading,false);
const afterReload=await runReleaseCheck({href:migration.navigations[0],storage:session});
assert.equal(afterReload.reloading,false);
assert.deepEqual(afterReload.registered,[[currentWorker.scriptURL,scope,'none']]);
const future='v'+(Number(version.slice(1))+1);
const upgrade=await runReleaseCheck({published:future,blockedStorage:true});
assert.equal(upgrade.reloading,true);
assert.equal((await runReleaseCheck({published:future,blockedStorage:true,href:upgrade.navigations[0]})).reloading,false);
assert.equal((await runReleaseCheck({embedded:'v38'})).reloading,true);
assert.deepEqual((await runReleaseCheck({legacy:true,offline:true})).deleted,[]);
assert.equal((await runReleaseCheck({published:'v38'})).reloading,false);

const events={};
const workerActions=[];
vm.runInNewContext(sw,{
  URL,Request,Response,
  fetch:async (request,options)=>{
    assert.equal(options.cache,'no-store');
    throw new Error('Offline');
  },
  self:{registration:{scope},addEventListener:(name,handler)=>{events[name]=handler;},
    skipWaiting:async()=>workerActions.push('skipWaiting'),clients:{claim:async()=>workerActions.push('claim')}},
  caches:{open:async()=>({addAll:async requests=>{
    for(const request of requests){
      assert.ok(fs.existsSync(path.join(root,new URL(request.url).pathname.slice('/MEI/'.length))));
      assert.equal(request.cache,'reload');
    }
    workerActions.push('precache');
  }}),keys:async()=>[legacyCache,currentCache,otherCache],delete:async key=>workerActions.push(key),
  match:async (request,options)=>{
    assert.equal(options.cacheName,currentCache);
    return new Response(request.url||request);
  }}
});
for(const event of ['install','activate']) await new Promise(resolve=>events[event]({waitUntil:resolve}));
assert.deepEqual(workerActions,['precache','skipWaiting',legacyCache,'claim']);
const navigate=await new Promise(resolve=>events.fetch({request:{url:migration.navigations[0],method:'GET',mode:'navigate'},respondWith:resolve}));
assert.equal(await navigate.text(),scope+'index.html');
const cachedBoot=await new Promise(resolve=>events.fetch({request:new Request(scope+'boot.js'+query),respondWith:resolve}));
assert.equal(await cachedBoot.text(),scope+'boot.js'+query);
for(const url of ['version.json?ts=123','boot.js?v=38','../other/index.html']){
  events.fetch({request:new Request(new URL(url,scope)),respondWith:()=>assert.fail('Cache fora da versão ou escopo')});
}
console.log('OK - migração de cache, recarga única e ativação do service worker.');

const closureId='c46e562e-125c-4d27-b052-b7b77bc89783';
const paymentUrl=scope+'?aba=fechamentos&fechamento='+closureId;
const paymentUpgrade=await runReleaseCheck({legacy:true,href:paymentUrl});
assert.equal(new URL(paymentUpgrade.navigations[0]).searchParams.get('fechamento'),closureId);

const paymentDetail=app.slice(app.indexOf('async function auditPaymentClosure('),app.indexOf('const {data:{session}}=await sb.auth.getSession();',app.indexOf('async function auditPaymentClosure(')));
async function runPaymentDetail({id=closureId,company='empresa-a',status='sent_to_payment'}={}){
  const result={html:'',reads:[],opened:[]};
  const button={};
  const sb={from(table){
    result.reads.push(table);
    const filters={};
    return {
      select(){return this;},eq(key,value){filters[key]=[value];return this;},in(key,values){filters[key]=values;return this;},
      async maybeSingle(){
        const closure={period_start:'2026-10-01',period_end:'2026-10-31',total_value:2500};
        if(table==='mei_closures'){
          return {data:filters.id.includes(closureId)&&filters.company_id.includes(company)&&filters.status.includes(status)?closure:null};
        }
        assert.ok(filters.closure_id.includes(closureId));
        return {data:{invoice_number:'123',storage_path:'private/nfse.pdf'}};
      }
    };
  },storage:{from(bucket){
    assert.equal(bucket,'mei-invoices');
    return {async createSignedUrl(path,expires){
      assert.equal(path,'private/nfse.pdf');
      assert.equal(expires,120);
      return {data:{signedUrl:'https://example.test/assinada'}};
    }};
  }}};
  await vm.runInNewContext(paymentDetail+';auditPaymentClosure([],id)',{
    id,sb,profile:{id:'auditor'},q:async()=>[{company_id:'empresa-a'}],esc:String,brl:String,
    shell:html=>{result.html=html;},document:{querySelector:()=>button},window:{open:url=>result.opened.push(url)}
  });
  if(button.onclick) await button.onclick();
  return result;
}
const ownPayment=await runPaymentDetail();
assert.match(ownPayment.html,/NFSe: 123/);
assert.deepEqual(ownPayment.opened,['https://example.test/assinada']);
for(const input of [{company:'empresa-b'},{status:'invoice_received'},{id:'inválido'}]){
  const denied=await runPaymentDetail(input);
  assert.match(denied.html,/Fechamento indisponível/);
  assert.ok(!denied.reads.includes('mei_invoices'));
  assert.equal(denied.opened.length,0);
}
console.log('OK - link preservado na atualização e acesso ao fechamento validado.');

assert.match(app,/Baixar NF<\/button>\s*<button[^>]+data-manual-notice=/,'Aviso manual deve aparecer ao lado do download');
const manualHandler=app.slice(app.indexOf('async function sendManualAuditNotice('),app.indexOf('async function auditorCompany('));
const manualStatus={};
const manualButton={disabled:false,dataset:{manualNotice:closureId},closest:()=>({querySelector:()=>manualStatus})};
const requests=[];
const runManualNotice=confirmed=>vm.runInNewContext(manualHandler+';sendManualAuditNotice(button)',{
  button:manualButton,confirm:()=>confirmed,crypto:{randomUUID:()=>closureId},
  sb:{functions:{async invoke(name,{body}){
    assert.equal(name,'mei-send-notification');
    assert.equal(manualButton.disabled,true);
    requests.push(body);
    return {data:{results:[{status:'sent'},{status:'failed'}]}};
  }}}
});
await runManualNotice(false);
assert.equal(requests.length,0);
await runManualNotice(true);
assert.equal(requests[0].action,'manual_payment_notice');
assert.equal(requests[0].closure_id,closureId);
assert.equal(requests[0].request_id,closureId);
assert.match(manualStatus.textContent,/1 de 2 avisos aceitos.*falhas foram registradas/);
assert.equal(manualButton.disabled,false);
console.log('OK - acionamento do envio manual e resumo do provedor validados.');
