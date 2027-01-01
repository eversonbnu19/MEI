const CACHE='gestao-contratos-v49';
const RELEASE_QUERY='?v=49';
const SCOPE=new URL(self.registration.scope);
const INDEX=new URL('./index.html',SCOPE).href;
const ASSETS=new Set([
  'styles.css','entry-guard.js','boot.js','app.js','email-core.mjs',
  'email-settings.js','settings-home.js','closure-reminders.js','closure-reminders-core.mjs',
  'time-tracking.js','time-tracking-core.mjs','time-report.js',
  'patch-direct-users.js','patch-company-dashboard.js','patch-contract-cancel.js',
  'patch-audit-payment.js','patch-entry-adjustments.js','patch-preclose-review.js',
  'patch-notifications.js','patch-auditor-erp.js','patch-logout-return.js',
  'direct-registration.js','config.js','manifest.webmanifest'
].map(path=>new URL(path+RELEASE_QUERY,SCOPE).href));

self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(CACHE);
    await cache.addAll([INDEX,...ASSETS].map(url=>new Request(url,{cache:'reload'})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const keys=await caches.keys();
    await Promise.all(keys.filter(key=>key.startsWith('gestao-contratos-v')&&key!==CACHE)
      .map(key=>caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET') return;
  const url=new URL(request.url);
  if(url.origin!==SCOPE.origin) return;
  if(request.mode==='navigate'&&(url.pathname===SCOPE.pathname||url.pathname===new URL(INDEX).pathname)){
    event.respondWith(fetch(request,{cache:'no-store'}).catch(async()=>{
      return (await caches.match(INDEX,{cacheName:CACHE}))||Response.error();
    }));
  }else if(ASSETS.has(url.href)){
    event.respondWith((async()=>{
      return (await caches.match(request,{cacheName:CACHE}))||fetch(request);
    })());
  }
});
