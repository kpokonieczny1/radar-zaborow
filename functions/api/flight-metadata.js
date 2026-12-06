// Radar Zaborów 21.6 — zdjęcia konkretnego samolotu, bez zapytań FR24.
// Pobieramy wyłącznie odnośniki do miniatur i zachowujemy podpis autora.
// Ograniczamy równoległość do 3, aby nie przeciążać darmowego Planespotters.net.
const response=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const upper=x=>typeof x==='string'?x.trim().toUpperCase():'';
const allowed=s=>{try{const u=new URL(s);return u.protocol==='https:'&&['planespotters.net','plnspttrs.net'].some(d=>u.hostname===d||u.hostname.endsWith('.'+d))?u.href:null;}catch{return null;}};
const empty=()=>({photo:null,photo_fallback:null,photo_status:'not_found'});
let photoBlockedUntil=0; // 429/403: ogranicz kolejne próby w tym samym izolacie Cloudflare
function parsePhoto(row){
  const thumbnail=allowed(row?.thumbnail_large?.src||row?.thumbnail?.src);
  const link=allowed(row?.link);
  if(!thumbnail||!link)return null;
  const photographer=typeof row.photographer==='object'?row.photographer?.name||'Autor':row.photographer||'Autor';
  const photo={thumbnail,link,source:'Planespotters.net',photographer};
  const small=allowed(row?.thumbnail?.src);
  const fallback=small&&small!==thumbnail?{...photo,thumbnail:small}:null;
  return {photo,photo_fallback:fallback,photo_status:'found'};
}
async function photo(p,ctx){
  const hex=upper(p.hex).replace(/^~/,''),reg=upper(p.registration);
  const hasHex=/^[A-F0-9]{6}$/.test(hex),hasReg=/^[A-Z0-9-]{3,15}$/.test(reg);
  if(!hasHex&&!hasReg)return empty();
  if(Date.now()<photoBlockedUntil)return {...empty(),photo_status:'temporary_error'};
  // Zmiana klucza unieważnia stary cache, który nie rozróżniał awarii od braku fotografii.
  const key=encodeURIComponent(hasHex?hex:reg);
  const req=new Request(new URL('/__photo_meta_v216/'+key,ctx.request.url));
  let cache=null;
  try{cache=caches.default;const hit=await cache.match(req);if(hit)return await hit.json();}catch{cache=null;}
  let item=null,temporaryError=false;
  const urls=[
    hasHex?'https://api.planespotters.net/pub/photos/hex/'+encodeURIComponent(hex):null,
    hasReg?'https://api.planespotters.net/pub/photos/reg/'+encodeURIComponent(reg):null
  ].filter(Boolean);
  for(const url of urls){
    try{
      const r=await fetch(url,{headers:{accept:'application/json'},signal:AbortSignal.timeout(5000)});
      if(r.status===429||r.status===403){photoBlockedUntil=Date.now()+5*60_000;temporaryError=true;break;}
      if(!r.ok){if(r.status!==404)temporaryError=true;continue;}
      const data=await r.json();
      const found=parsePhoto(data?.photos?.[0]);
      if(found){item=found;break;}
      if(data?.error)temporaryError=true;
    }catch{temporaryError=true;}
  }
  const result=item||{...empty(),photo_status:temporaryError?'temporary_error':'not_found'};
  const ttl=item?21600:temporaryError?90:900;
  if(cache&&ctx.waitUntil)try{
    ctx.waitUntil(cache.put(req,new Response(JSON.stringify(result),{headers:{'content-type':'application/json','cache-control':'public, max-age='+ttl}})).catch(()=>{}));
  }catch{}
  return result;
}
export async function onRequestPost(ctx){
  let data;try{data=await ctx.request.json();}catch{return response({error:'Niepoprawny JSON'},400);}
  if(!Array.isArray(data?.aircraft)||data.aircraft.length>12)return response({error:'Do 12 statków powietrznych'},400);
  const items=data.aircraft;
  const flights=new Array(items.length);
  let cursor=0;
  // Wielu klientów/tabletów nie powinno uruchamiać naraz 12–24 żądań na jedną stronę.
  await Promise.all(Array.from({length:Math.min(3,items.length)},async()=>{
    while(cursor<items.length){
      const i=cursor++,p=items[i]||{};
      const meta={hex:upper(p.hex),flight:upper(p.flight),registration:upper(p.registration),model:upper(p.model)};
      flights[i]={...meta,...(await photo(p,ctx))};
    }
  }));
  return response({flights});
}
