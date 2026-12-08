import { contentFor, sendMail, definition, renderTemplate } from '../_shared/email.ts';
import {EXAMPLE,paymentClosureUrl,validateTemplate} from '../../../mei-audit-web/email-core.mjs';
import { createClient } from 'npm:@supabase/supabase-js@2.57.4';

const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type'};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,'Content-Type':'application/json'}});
function formatDate(value:string){return new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo'}).format(new Date(`${value}T12:00:00Z`));}

Deno.serve(async request=>{
  try{
  if(request.method==='OPTIONS') return new Response('ok',{headers:cors});
  if(request.method!=='POST') return json({error:'Método não permitido'},405);
  const auth=request.headers.get('Authorization');
  if(!auth) return json({error:'Sessão obrigatória'},401);
  const url=Deno.env.get('SUPABASE_URL')!;
  const anon=Deno.env.get('SUPABASE_ANON_KEY')!;
  const service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const userClient=createClient(url,anon,{global:{headers:{Authorization:auth}}});
  const admin=createClient(url,service);
  const {data:{user},error:userError}=await userClient.auth.getUser();
  if(userError||!user) return json({error:'Sessão inválida'},401);
  const body=await request.json().catch(()=>({}));
  const {data:profile}=await admin.from('mei_profiles').select('id,role,name,email').eq('id',user.id).single();
  if(!profile) return json({error:'Perfil não encontrado'},403);


  if(body.action==='test_template'){
    const model=definition(body.event,body.recipient_role);
    if(!model) return json({error:'Modelo inválido'},400);
    try{
      validateTemplate(body.subject,body.body);
      const {data:testId,error:reserveError}=await userClient.rpc('mei_reserve_email_test',{p_company:body.company_id,p_event:body.event,p_role:body.recipient_role});
      if(reserveError)return json({error:reserveError.message},reserveError.code==='42501'?403:429);
      if(!user.email) return json({error:'Seu acesso não possui e-mail confirmado'},400);
      try{
        const rendered=renderTemplate({subject:body.subject,body:body.body},EXAMPLE,{paymentLink:body.event==='sent_to_payment'});
        const payload=await sendMail(user.email,{...rendered,subject:'[TESTE] '+rendered.subject});
        const {error:logError}=await admin.from('mei_email_tests').update({status:'sent',provider_message_id:payload.id||null}).eq('id',testId);
        if(logError)throw logError;
        return json({ok:true,email:user.email});
      }catch(error){
        await admin.from('mei_email_tests').update({status:'failed',error:String(error?.message||error).slice(0,1000)}).eq('id',testId);
        return json({error:'Falha ao enviar o teste. Consulte o histórico de testes ou tente novamente.'},502);
      }
    }catch(error){return json({error:String(error?.message||error)},400);}
  }

  if(body.action==='list'){
    const [{data:meiClosures},{data:companyUsers},{data:audits}]=await Promise.all([
      admin.from('mei_closures').select('id').eq('mei_id',user.id),
      admin.from('mei_company_users').select('company_id').eq('user_id',user.id),
      admin.from('mei_company_auditors').select('company_id').eq('user_id',user.id)
    ]);
    const companyIds=[...(companyUsers||[]),...(audits||[])].map(x=>x.company_id);
    const allowed=new Set((meiClosures||[]).map(c=>c.id));
    if(companyIds.length){const {data:closures}=await admin.from('mei_closures').select('id').in('company_id',companyIds);(closures||[]).forEach(c=>allowed.add(c.id));}
    const {data:notifications}=allowed.size?await admin.from('mei_notifications').select('*').in('closure_id',[...allowed]).order('created_at',{ascending:false}).limit(100):{data:[]};
    return json({notifications:notifications||[]});
  }

  const manual=body.action==='manual_payment_notice';
  const manualRequestId=manual?body.request_id:null;
  if(manual&&profile.role!=='company') return json({error:'Somente a Empresa pode enviar este aviso.'},403);
  if(manual&&(typeof manualRequestId!=='string'||!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(manualRequestId))) return json({error:'Identificador do envio inválido.'},400);
  let event=manual?'sent_to_payment':body.event as string|undefined, closureId=body.closure_id as string|undefined;
  let retryNotification:{email:string,recipient_role:string,manual_request_id?:string|null}|null=null;
  if(body.action==='retry'){
    const {data:previous}=await admin.from('mei_notifications').select('*').eq('id',body.notification_id).single();
    if(!previous) return json({error:'Notificação não localizada'},404);
    event=previous.event; closureId=previous.closure_id; retryNotification=previous;
  }
  if(!['closure_created','invoice_sent','sent_to_payment','erp_posted','invoice_received','invoice_sequence_alert'].includes(event||'')||!closureId) return json({error:'Evento ou fechamento inválido'},400);
  const {data:closure}=await admin.from('mei_closures').select('id,company_id,mei_id,period_start,period_end,total_value,status,mei_contracts(code,service)').eq('id',closureId).single();
  if(!closure) return json({error:'Fechamento não encontrado'},404);
  const {data:isCompany}=await admin.from('mei_company_users').select('user_id').eq('company_id',closure.company_id).eq('user_id',user.id).maybeSingle();
  const {data:isAuditor}=await admin.from('mei_company_auditors').select('user_id').eq('company_id',closure.company_id).eq('user_id',user.id).maybeSingle();
  const authorized=(event==='closure_created'||event==='sent_to_payment'||event==='invoice_received'||event==='invoice_sequence_alert')
    ? Boolean(isCompany)
    : event==='erp_posted'
      ? Boolean(isAuditor)
      : event==='invoice_sent'&&closure.mei_id===user.id;
  if(!authorized) return json({error:'Evento não autorizado'},403);
  if(retryNotification?.manual_request_id) return json({error:'Use Enviar aviso à Auditoria no card do fechamento para repetir o teste.'},409);
  const paymentLink=event==='sent_to_payment';
  if(paymentLink&&!['sent_to_payment','paid'].includes(closure.status)) return json({error:'Fechamento ainda não encaminhado para pagamento'},409);

  const {data:invoice,error:invoiceError}=await admin.from('mei_invoices').select('invoice_number,issue_date,storage_path').eq('closure_id',closure.id).maybeSingle();
  if(manual&&invoiceError) throw invoiceError;
  if(manual&&!invoice?.storage_path) return json({error:'O fechamento precisa ter um arquivo de NFSe.'},409);
  const {data:companyMembers}=await admin.from('mei_company_users').select('user_id').eq('company_id',closure.company_id);
  const {data:auditors}=await admin.from('mei_company_auditors').select('user_id').eq('company_id',closure.company_id);
  const ids=[closure.mei_id,...(companyMembers||[]).map(x=>x.user_id),...(auditors||[]).map(x=>x.user_id)];
  const {data:people}=await admin.from('mei_profiles').select('id,name,email,role').in('id',ids);
  const byId=new Map((people||[]).map(x=>[x.id,x]));
  const eligiblePeople=(userIds:string[])=>userIds.map(id=>byId.get(id)).filter((person):person is {id:string,name:string|null,email:string,role:string}=>Boolean(person?.email)).sort((a,b)=>String(a.name||a.email).localeCompare(String(b.name||b.email),'pt-BR'));
  const recipient=retryNotification
    ? [...byId.values()].find(person=>person.email===retryNotification!.email)||{name:retryNotification.email,email:retryNotification.email,role:retryNotification.recipient_role}
    : event==='closure_created'
      ? eligiblePeople([closure.mei_id])[0]||null
      : event==='invoice_sent'
        ? eligiblePeople((companyMembers||[]).map(x=>x.user_id))[0]||null
        : event==='erp_posted'||event==='invoice_sequence_alert'
          ? eligiblePeople((companyMembers||[]).map(x=>x.user_id))[0]||null
          : null;
  const recipients=retryNotification
    ? [recipient].filter(Boolean)
    : event==='sent_to_payment'
      ? eligiblePeople((auditors||[]).map(x=>x.user_id)).filter(person=>person.role==='auditor')
      : [recipient].filter(Boolean);
  if(manual&&!recipients.length) return json({error:'Nenhum destinatário de Auditoria com e-mail cadastrado para esta empresa.'},409);
  const resendKey=Deno.env.get('RESEND_API_KEY');
  if(!resendKey) return json({error:'Serviço de e-mail não configurado'},503);
  const results=[];
  for(const person of recipients){
    const recipientRole=retryNotification?.recipient_role||person.role;
    const recipientName=person.name||person.email;
    const template=await contentFor(admin,closure.company_id,event!,recipientRole);
    const {data:company}=await admin.from('mei_companies').select('name').eq('id',closure.company_id).single();
    const attempts=admin.from('mei_notifications').select('attempt').eq('closure_id',closure.id).eq('event',event!).eq('email',person.email);
    const attemptResult=await (manual?attempts.not('manual_request_id','is',null):attempts.is('manual_request_id',null)).order('attempt',{ascending:false}).limit(1).maybeSingle();
    if(attemptResult.error) throw attemptResult.error;
    const attempt=(attemptResult.data?.attempt||0)+1;
    const {data:notification,error:notificationError}=await admin.from('mei_notifications').insert({closure_id:closure.id,event,recipient_role:recipientRole,email:person.email,attempt,status:'pending',...(manual?{manual_request_id:manualRequestId,manual_requested_by:user.id}:{})}).select('id').single();
    if(notificationError){
      // Uma solicitação concorrente já registrou/envia este mesmo aviso. Reenvios
      // continuam permitidos porque usam uma linha anterior com status failed.
      if(notificationError.code==='23505'){results.push({email:person.email,status:'skipped'});continue;}
      throw notificationError;
    }
    const contract=(closure.mei_contracts as {code?:string,service?:string}|null)||{};
    const {data:sequenceAlert}=event==='invoice_sequence_alert'?await admin.from('mei_invoice_sequence_alerts').select('previous_number,current_number,expected_numeric,created_at').eq('closure_id',closure.id).maybeSingle():{data:null};
    const rendered=renderTemplate(template,{...(paymentLink?{link_fechamento_nfse:paymentClosureUrl(closure.id)}:{}),nome_destino:recipientName,nome_origem:profile.name||profile.email,periodo_inicio:formatDate(closure.period_start),periodo_fim:formatDate(closure.period_end),contrato_codigo:contract.code||'—',contrato_servico:contract.service||'—',valor_total:new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(closure.total_value||0)),numero_nfse:invoice?.invoice_number||'—',data_emissao:invoice?.issue_date?formatDate(invoice.issue_date):'—',status:definition(event!,recipientRole)?.label||closure.status,nome_empresa:company?.name||'—',nfse_anterior:sequenceAlert?.previous_number||'—',nfse_atual:sequenceAlert?.current_number||invoice?.invoice_number||'—',nfse_esperada:sequenceAlert?.expected_numeric==null?'não identificável':String(sequenceAlert.expected_numeric),data_envio:sequenceAlert?.created_at?new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(new Date(sequenceAlert.created_at)):new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(new Date())},{paymentLink});
    try{
      const payload=manual
        ? await sendMail(person.email,{...rendered,subject:'[TESTE] '+rendered.subject},`mei-manual-notice/${notification!.id}`)
        : await sendMail(person.email,rendered);
      await admin.from('mei_notifications').update({status:'sent',sent_at:new Date().toISOString(),updated_at:new Date().toISOString(),provider_message_id:payload.id||null}).eq('id',notification!.id);
      results.push({email:person.email,status:'sent'});
    }catch(error){
      await admin.from('mei_notifications').update({status:'failed',error:String(error?.message||error).slice(0,1000),updated_at:new Date().toISOString()}).eq('id',notification!.id);
      results.push({email:person.email,status:'failed'});
    }
  }
  if(event==='invoice_sent'&&!retryNotification){
    const {data:sequenceAlert}=await admin.from('mei_invoice_sequence_alerts').select('previous_number,current_number,expected_numeric,created_at,status').eq('closure_id',closure.id).maybeSingle();
    if(sequenceAlert?.status==='pending'){
      const {data:owner}=await admin.from('mei_email_owners').select('user_id').eq('company_id',closure.company_id).maybeSingle();
      const companyRecipient=eligiblePeople(owner?.user_id?[owner.user_id]:(companyMembers||[]).map(x=>x.user_id))[0]||null;
      if(companyRecipient){
        const specialEvent='invoice_sequence_alert';
        const specialTemplate=await contentFor(admin,closure.company_id,specialEvent,'company');
        const contract=(closure.mei_contracts as {code?:string,service?:string}|null)||{};
        const {data:company}=await admin.from('mei_companies').select('name').eq('id',closure.company_id).single();
        const {data:previousAttempt}=await admin.from('mei_notifications').select('attempt').eq('closure_id',closure.id).eq('event',specialEvent).eq('email',companyRecipient.email).order('attempt',{ascending:false}).limit(1).maybeSingle();
        const attempt=(previousAttempt?.attempt||0)+1;
        const {data:specialNotification,error:specialError}=await admin.from('mei_notifications').insert({closure_id:closure.id,event:specialEvent,recipient_role:'company',email:companyRecipient.email,attempt,status:'pending'}).select('id').single();
        if(!specialError){
          const rendered=renderTemplate(specialTemplate,{nome_destino:companyRecipient.name||companyRecipient.email,nome_origem:profile.name||profile.email,periodo_inicio:formatDate(closure.period_start),periodo_fim:formatDate(closure.period_end),contrato_codigo:contract.code||'—',contrato_servico:contract.service||'—',valor_total:new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(closure.total_value||0)),numero_nfse:invoice?.invoice_number||'—',data_emissao:invoice?.issue_date?formatDate(invoice.issue_date):'—',status:'Alerta de sequência da NFSe',nome_empresa:company?.name||'—',nfse_anterior:sequenceAlert.previous_number||'—',nfse_atual:sequenceAlert.current_number||invoice?.invoice_number||'—',nfse_esperada:sequenceAlert.expected_numeric==null?'não identificável':String(sequenceAlert.expected_numeric),data_envio:new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(new Date(sequenceAlert.created_at))});
          try{
            const payload=await sendMail(companyRecipient.email,rendered);
            await admin.from('mei_notifications').update({status:'sent',sent_at:new Date().toISOString(),updated_at:new Date().toISOString(),provider_message_id:payload.id||null}).eq('id',specialNotification!.id);
            results.push({email:companyRecipient.email,status:'sent',event:specialEvent});
          }catch(error){
            await admin.from('mei_notifications').update({status:'failed',error:String(error?.message||error).slice(0,1000),updated_at:new Date().toISOString()}).eq('id',specialNotification!.id);
            results.push({email:companyRecipient.email,status:'failed',event:specialEvent});
          }
        }else if(specialError.code!=='23505') throw specialError;
      }
    }
  }
  return json({ok:true,results});
  }catch(error){console.error('Falha de notificação',error);return json({error:'Não foi possível processar a notificação.'},500);}
});
