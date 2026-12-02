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

assert.match(index,/Gestão de Contratos v39/,'index deve identificar visualmente a versao v39');
assert.match(index,/boot\\.js\\?v=39/,'index deve carregar boot v39');
assert.match(index,/entry-guard\\.js\\?v=39/,'index deve carregar guarda de entrada v39');
assert.match(boot,/const APP_VERSION='v39'/,'boot deve declarar v39');
assert.match(boot,/mei-company-status/,'entrada deve consultar se a empresa principal ja existe');
assert.match(boot,/const signupBlock=exists\?'':/,'cadastro inicial deve aparecer apenas quando nao existe empresa');
assert.match(boot,/if\(await companyExists\(\)\)/,'rota de cadastro deve bloquear quando empresa ja existe');
assert.match(boot,/return true;/,'falha na verificacao deve ocultar cadastro por seguranca');
assert.match(boot,/app\\.js\\?v=39/,'boot deve carregar app v39');
assert.match(boot,/patch-preclose-review\\.js\\?v=39/,'boot deve carregar pre-conferencia v39');
assert.match(boot,/patch-notifications\\.js\\?v=39/,'boot deve carregar notificações v39');
assert.match(boot,/patch-auditor-erp\\.js\\?v=39/,'boot deve carregar pendências de ERP v39');
assert.match(boot,/patch-logout-return\\.js\\?v=39/,'boot deve carregar hotfix de logout v39');
assert.match(app,/navigator\.geolocation\.getCurrentPosition/,'registro por hora deve solicitar GPS');
assert.match(app,/maximumAge:0/,'registro deve rejeitar localização em cache');
assert.match(app,/p_latitude:gps\.latitude/,'entrada deve enviar coordenada ao servidor');
assert.match(app,/p_accuracy:gps\.accuracy/,'registro deve enviar precisão ao servidor');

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
assert.match(sw,/gestao-contratos-v39/,'service worker deve usar cache v39');
assert.match(sw,/patch-notifications\.js/,'service worker deve incluir notificações');
assert.match(sw,/patch-auditor-erp\.js/,'service worker deve incluir pendências de ERP');
assert.match(sw,/patch-preclose-review\.js/,'service worker deve incluir a pré-conferência');
assert.match(sw,/patch-logout-return\.js/,'service worker deve incluir hotfix de logout');

console.log('OK - v39: verificações estáticas aprovadas.');

const patchFunction=boot.slice(boot.indexOf('function patchPanelSource('),boot.indexOf('function openApp('));
for(const source of [app.replace(/\r\n?/g,'\n'),app.replace(/\r\n?/g,'\n').replace(/\n/g,'\r\n')]){
 const transformed=vm.runInNewContext(patchFunction+';patchPanelSource(source)',{source});
 assert.doesNotMatch(transformed,/^import /m,'painel Blob deve usar cliente já inicializado, sem imports relativos');
 assert.match(transformed,/const sb = window\.__GESTAO_SB__/,'carregador deve compartilhar cliente autenticado');
 assert.match(transformed,/__GESTAO_AFTER_LOGIN_PROMISE__/,'proteção de login deve ser aplicada com LF e CRLF');
}
console.log('OK - carregamento do painel validado com LF e CRLF.');
