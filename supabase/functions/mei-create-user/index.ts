import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type'};
Deno.serve(async(req)=>{
  if(req.method==='OPTIONS') return new Response('ok',{headers:cors});
  const json=(body:any,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,'Content-Type':'application/json'}});
  try{
    const supabaseUrl=Deno.env.get('SUPABASE_URL')!;
    const anonKey=Deno.env.get('SUPABASE_ANON_KEY')!;
    const serviceRole=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const admin=createClient(supabaseUrl,serviceRole);
    const body=await req.json();
    const role=String(body.role||'');
    const email=String(body.email||'').trim().toLowerCase();
    const password=String(body.password||'');
    const name=String(body.name||'').trim();
    const cnpj=String(body.cnpj||'').trim();
    if(!email||password.length<8) throw new Error('Informe e-mail e senha com pelo menos 8 caracteres.');

    if(role==='company'){
      const {count,error:countErr}=await admin.from('mei_companies').select('*',{count:'exact',head:true});
      if(countErr) throw countErr;
      if((count||0)>0) throw new Error('A empresa principal já foi cadastrada.');
      const companyName=String(body.company_name||'').trim();
      if(!companyName) throw new Error('Informe o nome da empresa.');
      const {data,error}=await admin.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{name,company_name:companyName,cnpj}});
      if(error) throw error;
      return json({ok:true,user_id:data.user?.id||null,mode:'created'});
    }

    if(!['mei','auditor'].includes(role)) throw new Error('Perfil inválido.');
    const authHeader=req.headers.get('Authorization');
    if(!authHeader) throw new Error('Sessão da empresa não encontrada.');
    const userClient=createClient(supabaseUrl,anonKey,{global:{headers:{Authorization:authHeader}}});
    const {data:userData,error:userErr}=await userClient.auth.getUser();
    if(userErr||!userData.user) throw new Error('Sessão inválida.');
    const companyId=String(body.company_id||'');
    if(!companyId) throw new Error('Empresa não informada.');
    const {data:membership,error:memErr}=await admin.from('mei_company_users').select('company_id').eq('company_id',companyId).eq('user_id',userData.user.id).maybeSingle();
    if(memErr||!membership) throw new Error('Sem permissão para cadastrar usuários nesta empresa.');

    const {data:list,error:listErr}=await admin.auth.admin.listUsers({page:1,perPage:1000});
    if(listErr) throw listErr;
    const existing=list.users.find(u=>u.email?.toLowerCase()===email);
    if(existing){
      // Sem esta trava, cadastrar um MEI com o e-mail da Empresa trocaria o perfil e a senha dela.
      const {data:companyAccount,error:accountErr}=await admin.from('mei_company_users').select('user_id').eq('user_id',existing.id).limit(1);
      if(accountErr) throw accountErr;
      if(companyAccount.length) throw new Error('Este e-mail já é o acesso da Empresa. Use outro e-mail para o MEI ou a Auditoria.');
      const {error:updErr}=await admin.auth.admin.updateUserById(existing.id,{password,email_confirm:true,user_metadata:{name,cnpj,role,company_id:companyId,direct_registration:true}});
      if(updErr) throw updErr;
      const {error:profErr}=await admin.from('mei_profiles').update({name,email,cnpj:cnpj||null,role}).eq('id',existing.id);
      if(profErr) throw profErr;
      if(role==='mei'){
        await admin.from('mei_company_auditors').delete().eq('user_id',existing.id);
        const {error}=await admin.from('mei_company_meis').upsert({company_id:companyId,user_id:existing.id});
        if(error) throw error;
      }else{
        await admin.from('mei_company_meis').delete().eq('user_id',existing.id);
        const {error}=await admin.from('mei_company_auditors').upsert({company_id:companyId,user_id:existing.id});
        if(error) throw error;
      }
      return json({ok:true,user_id:existing.id,mode:'updated'});
    }

    const {error:inviteErr}=await admin.from('mei_invites').upsert({company_id:companyId,email,role,name,cnpj:cnpj||null,invited_by:userData.user.id,status:'pending'},{onConflict:'company_id,email,role'});
    if(inviteErr) throw inviteErr;
    const {data,error}=await admin.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{name,cnpj,role,company_id:companyId,direct_registration:true}});
    if(error){
      await admin.from('mei_invites').delete().eq('company_id',companyId).eq('email',email).eq('role',role).eq('status','pending');
      throw error;
    }
    return json({ok:true,user_id:data.user?.id||null,mode:'created'});
  }catch(e){
    return json({ok:false,error:e instanceof Error?e.message:String(e)},400);
  }
});
