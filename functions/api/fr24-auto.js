// Radar Zaborów 21.2 — FR24 auto routes, conditional on explicit FR24 written permission.
// This endpoint NEVER retrieves FR24 flight positions to be displayed as positions.
// Fail CLOSED unless BOTH enable flags and Cloudflare D1 binding are set.
const URL_FR24='https://fr24api.flightradar24.com/api/flight-summary/light';
const HEAD={'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'};
const result=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:HEAD});
const norm=v=>typeof v==='string'?v.trim().toUpperCase():'';
const budget=e=>Math.min(2000,Math.max(10,Number(e.FR24_AUTO_DAILY_BUDGET)||250));
const day=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const night=()=>Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Warsaw',hour:'2-digit',hourCycle:'h23'}).format(new Date()))<6;
const now=()=>Math.floor(Date.now()/1000);
const ready=e=>e.FR24_HYBRID_PERMISSION_GRANTED==='yes' && e.FR24_AUTO_ROUTES_ENABLED==='yes' && Boolean(e.FR24_API_TOKEN) && Boolean(e.RADAR_DB);
function reason(e){
  if(e.FR24_HYBRID_PERMISSION_GRANTED!=='yes')return 'Wymagana odrębna zgoda FR24 na łączenie źródeł';
  if(e.FR24_AUTO_ROUTES_ENABLED!=='yes')return 'Automat FR24 wyłączony w Cloudflare';
  if(!e.FR24_API_TOKEN)return 'Brak tokenu FR24';
  if(!e.RADAR_DB)return 'Brak bazy limitów D1 (RADAR_DB)';
  return 'Automatyczne uzupełnianie tras aktywne';
}
function normalize(raw){
  const callsign=norm(raw?.callsign),hex=norm(raw?.hex).replace(/^~/,''),reg=norm(raw?.registration).replace(/\s/g,'');
  if(!/^[A-Z0-9]{3,10}$/.test(callsign))return null;
  return {callsign,hex:/^[A-F0-9]{6}$/.test(hex)?hex:'',registration:/^[A-Z0-9-]{3,15}$/.test(reg)?reg:''};
}
const key=a=>[a.callsign,a.hex,a.registration].join('|');
function airport(icao,iata){const o=norm(icao),i=norm(iata);const code=/^[A-Z]{4}$/.test(o)?o:/^[A-Z]{3}$/.test(i)?i:'';return code?{code,name:null,country_iso3:null}:null;}
function dateTs(x){if(!x)return NaN;let s=String(x).trim().replace(' ','T');if(!/[zZ]$|[+-]\d\d:\d\d$/.test(s))s+='Z';return Date.parse(s);}
function routeFor(a,rows){
  for(const row of rows){
    if(norm(row.callsign)!==a.callsign||row.flight_ended===true)continue;
    const hex=norm(row.hex).replace(/^~/,''),reg=norm(row.reg||row.registration).replace(/\s/g,'');
    if(a.hex&&hex&&a.hex!==hex)continue;
    if(a.registration&&reg&&a.registration!==reg)continue;
    const last=dateTs(row.last_seen);
    if(Number.isFinite(last)&&Math.abs(Date.now()-last)>45*60_000)continue;
    const from=airport(row.origin_icao||row.orig_icao,row.orig_iata);
    const to=airport(row.destination_icao||row.dest_icao,row.dest_iata);
    if(from||to)return {from,to,flight_number:norm(row.flight)||null};
  }
  return null;
}
async function daily(e){
  const r=await e.RADAR_DB.prepare('SELECT spent,next_at FROM radar_fr24_budget WHERE day=?').bind(day()).first();
  return {daily_used:Math.max(0,Number(r?.spent)||0),daily_budget:budget(e)};
}
export async function onRequestGet(ctx){
  const e=ctx.env||{};
  if(!ready(e))return result({enabled:false,reason:reason(e),daily_used:0,daily_budget:budget(e)});
  try{return result({enabled:true,reason:reason(e),...(await daily(e))});}
  catch{return result({enabled:false,reason:'Błąd odczytu bazy D1; brak płatnych zapytań',daily_used:0,daily_budget:budget(e)});}
}
export async function onRequestPost(ctx){
  const e=ctx.env||{};
  if(!ready(e))return result({error:reason(e)},403);
  if(night())return result({paused:true,routes:[],deferred:true,retry_seconds:3600,...await daily(e)});
  let body;try{body=await ctx.request.json();}catch{return result({error:'Nieprawidłowy JSON'},400);}
  if(!Array.isArray(body?.aircraft)||body.aircraft.length>3)return result({error:'Najwyżej 3 samoloty'},400);
  const aircraft=[...new Map(body.aircraft.map(normalize).filter(Boolean).map(a=>[key(a),a])).values()];
  if(!aircraft.length)return result({routes:[],next_request_seconds:45,...await daily(e)});
  try{
    const stamp=now(),out=[],pending=[];
    for(const a of aircraft){
      const hit=await e.RADAR_DB.prepare('SELECT data_json FROM radar_fr24_routes WHERE route_key=? AND expires_at>?')
        .bind(key(a),stamp).first();
      if(hit){let cached=null;try{cached=JSON.parse(hit.data_json)}catch{}out.push({callsign:a.callsign,hex:a.hex,...(cached||{})});}
      else pending.push(a);
    }
    if(!pending.length)return result({routes:out,cache_hit:true,next_request_seconds:45,...await daily(e)});
    // One query max, 3 returned rows max: flight-summary/light <=2 credits/row for this 24-hour window.
    // Reserve conservatively 6 credits BEFORE calling FR24, atomically in D1 across all clients.
    const dayLimit=budget(e),reserve=6,stamp2=now();
    if(dayLimit<reserve)return result({routes:out,deferred:true,retry_seconds:3600,...await daily(e)});
    const reservation=await e.RADAR_DB.prepare(`INSERT INTO radar_fr24_budget(day,spent,next_at) VALUES (?,?,?)
      ON CONFLICT(day) DO UPDATE SET spent=spent+excluded.spent,next_at=excluded.next_at
      WHERE spent+excluded.spent <= ? AND next_at <= ? RETURNING spent,next_at`)
      .bind(day(),reserve,stamp2+45,dayLimit,stamp2).first();
    if(!reservation){
      const state=await e.RADAR_DB.prepare('SELECT spent,next_at FROM radar_fr24_budget WHERE day=?').bind(day()).first();
      return result({routes:out,deferred:true,retry_seconds:Math.max(45,Number(state?.next_at||0)-stamp2),daily_used:Number(state?.spent)||0,daily_budget:dayLimit});
    }
    // Not even a failed FR24 call is retried immediately. If uncertain about billing, keep reservation.
    const from=new Date(Date.now()-24*3600_000).toISOString().slice(0,19),to=new Date().toISOString().slice(0,19);
    const u=new URL(URL_FR24);u.searchParams.set('flight_datetime_from',from);u.searchParams.set('flight_datetime_to',to);
    u.searchParams.set('callsigns',[...new Set(pending.map(a=>a.callsign))].join(','));
    u.searchParams.set('limit','3');u.searchParams.set('sort','desc');
    const res=await fetch(u,{headers:{Authorization:'Bearer '+e.FR24_API_TOKEN,'Accept-Version':'v1',Accept:'application/json'},signal:AbortSignal.timeout(10000)});
    if(!res.ok)return result({error:'FR24 flight-summary/light HTTP '+res.status},502);
    const jsonData=await res.json();
    if(!Array.isArray(jsonData?.data))return result({error:'Nieznany format odpowiedzi FR24'},502);
    const rows=jsonData.data;
    // 1 credit for empty result; each live flight 1, each historical <=30 days 2.
    const actual=Math.min(reserve,Math.max(1,rows.reduce((s,r)=>s+(r.flight_ended?2:1),0)));
    if(actual<reserve){await e.RADAR_DB.prepare('UPDATE radar_fr24_budget SET spent=MAX(0,spent-?) WHERE day=?')
      .bind(reserve-actual,day()).run();}
    for(const a of pending){
      const matched=routeFor(a,rows);
      const ttl=matched?45*60:15*60;
      await e.RADAR_DB.prepare(`INSERT INTO radar_fr24_routes(route_key,data_json,expires_at,created_at)
        VALUES(?,?,?,?) ON CONFLICT(route_key) DO UPDATE SET
        data_json=excluded.data_json,expires_at=excluded.expires_at,created_at=excluded.created_at`)
        .bind(key(a),JSON.stringify(matched),stamp+ttl,stamp).run();
      out.push({callsign:a.callsign,hex:a.hex,...(matched||{})});
    }
    return result({routes:out,cache_hit:false,credits_estimate:actual,next_request_seconds:45,...await daily(e)});
  }catch(error){return result({error:'Błąd modułu FR24 AUTO; '+String(error?.message||error)},502);}
}
