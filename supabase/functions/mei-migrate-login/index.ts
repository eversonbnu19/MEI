// Desativada na v50: aceitava a senha do sistema anterior e a gravava como senha atual.
Deno.serve(()=>new Response(JSON.stringify({ok:false,error:'disabled'}),{status:410,headers:{'content-type':'application/json'}}));
