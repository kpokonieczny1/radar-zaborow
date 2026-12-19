// Radar Zaborów 22.6: adsb.fi jest regularnie ponawiane, ADSB.lol chronione cache 180 s.
const DEFAULT = {lat:52.2629444444,lon:20.6860833333};
const HDR = {'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'};
const AIRLINES = {LOT:['LOT Polish Airlines','LO'],RYR:['Ryanair','FR'],WZZ:['Wizz Air','W6'],DLH:['Lufthansa','LH'],BAW:['British Airways','BA'],KLM:['KLM','KL'],AFR:['Air France','AF'],SAS:['Scandinavian Airlines','SK'],ENT:['Enter Air','E4'],EZY:['easyJet','U2'],UAE:['Emirates','EK'],THY:['Turkish Airlines','TK']};
const json=(v,s=200)=>new Response(JSON.stringify(v),{status:s,headers:HDR});
const clean=x=>typeof x==='string'?x.trim():'';
const upper=x=>clean(x).toUpperCase();
const num=x=>x!==null&&x!==undefined&&x!==''&&Number.isFinite(Number(x))?Number(x):null;
const now=()=>new Date().toISOString();
const localHour=()=>Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Warsaw',hour:'2-digit',hourCycle:'h23'}).format(new Date()));
const night=()=>localHour()<6;
function distance(lat1,lon1,lat2,lon2){const r=Math.PI/180,d1=(lat2-lat1)*r,d2=(lon2-lon1)*r,a=Math.sin(d1/2)**2+Math.cos(lat1*r)*Math.cos(lat2*r)*Math.sin(d2/2)**2;return 12742*Math.asin(Math.min(1,Math.sqrt(a)));}
function params(req){const q=new URL(req.url).searchParams;const lat=Number(q.get('lat')??DEFAULT.lat),lon=Number(q.get('lon')??DEFAULT.lon),radius=Number(q.get('radius')??10);if(!Number.isFinite(lat)||Math.abs(lat)>90||!Number.isFinite(lon)||Math.abs(lon)>180||!Number.isFinite(radius)||radius<1||radius>200)throw Error('Nieprawidłowy środek lub promień (1–200 km).');return {lat,lon,radius};}
function airline(f){return AIRLINES[(f||'').slice(0,3)];}
function classify(t,category){const ty=upper(t),c=upper(category);if(typeof category==='number')return ({2:'small',3:'small',8:'helicopter',9:'glider',10:'balloon',12:'glider',14:'uav'})[category]||'airliner';if(c==='B2'||/^(R22|R44|R66|EC[123]|AS35|H12[56]|H14[56]|S76|UH|MI8|HELI|B06)/.test(ty))return 'helicopter';if(c==='B1'||/^(GLID|SZD|ASK|ASW|DG[0-9])/.test(ty))return 'glider';if(c==='A1'||/^(C1[5-9]|C2[012]|C3[0-9]|PA[1-4]|DA[24]|P28|SR2|PC12|DR40|BE[0-9])/.test(ty))return 'small';if(c==='B4')return 'uav';if(c==='B3')return 'balloon';return 'airliner';}
function inside(f,a){return f&&Number.isFinite(f.lat)&&Number.isFinite(f.lon)&&(f.km=+distance(a.lat,a.lon,f.lat,f.lon).toFixed(1))<=a.radius;}
function flightBase(row){const f=upper(row.flight||row.callsign||'');const a=airline(f);return {hex:upper(row.hex||row.icao24||'').replace(/^~/,''),flight:f||null,registration:upper(row.registration||row.reg||row.r)||null,model:upper(row.model||row.t||(upper(row.type).startsWith('ADSB_')?'':row.type))||null,operator:a?.[0]||null,airline_iata:a?.[1]||null,flight_number:null,from:null,to:null,route_source:null,year_built:null};}
function normalizeAdsb(row){
  if(num(row.lat)===null||num(row.lon)===null||row.alt_baro==='ground'||row.alt_geom==='ground'||['C1','C2'].includes(upper(row.category)))return null;
  if((num(row.seen_pos)??999)>75)return null;
  const a=num(row.alt_baro),alt=a===null?num(row.alt_geom):a,speed=num(row.gs),heading=num(row.track);
  return {...flightBase(row),lat:num(row.lat),lon:num(row.lon),altitude_m:alt===null?null:Math.round(alt*.3048),speed_kmh:speed===null?null:Math.round(speed*1.852),track:heading,kind:classify(row.t,row.category),km:0};
}
// Ograniczenia i przerwy dostawców są zachowywane w pamięci izolatu.
let adsbBlockedUntil=0,adsbfiBlockedUntil=0,adsbLastError='',adsbfiLastError='';
// adsb.fi v3 jest zgodne z readsb/ADSB.lol: pole ac, pozycje lat/lon,
// prędkość gs (węzły), wysokość alt_baro (stopy).
// Warunki źródła: wyłącznie osobisty, niekomercyjny użytek, atrybucja adsb.fi.
function adsbfiFailure(message,retrySeconds,status=null){
  const seconds=Math.min(86400,Math.max(60,Math.ceil(Number(retrySeconds)||180)));
  adsbfiBlockedUntil=Date.now()+seconds*1000;
  adsbfiLastError=message;
  const error=new Error(message);error.retrySeconds=seconds;error.providerStatus=status;
  return error;
}
async function getAdsbFi(env,a){
  if(Date.now()<adsbfiBlockedUntil){
    const error=new Error(adsbfiLastError||'adsb.fi: przerwa w dostępie');
    error.retrySeconds=Math.max(1,Math.ceil((adsbfiBlockedUntil-Date.now())/1000));
    throw error;
  }
  const radiusNm=Math.max(1,Math.min(250,Math.ceil(a.radius/1.852)+1));
  const url='https://opendata.adsb.fi/api/v3/lat/'+a.lat.toFixed(5)+'/lon/'+a.lon.toFixed(5)+'/dist/'+radiusNm;
  let r;
  try{
    r=await fetch(url,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(9000)});
  }catch(e){
    const timeout=e?.name==='TimeoutError'||/timeout|timed out/i.test(String(e?.message||''));
    throw adsbfiFailure(timeout?'adsb.fi: przekroczono czas odpowiedzi (9 s)':
      'adsb.fi: błąd połączenia',timeout?120:180);
  }
  if(!r.ok){
    if(r.status===429)throw adsbfiFailure('adsb.fi: limit zapytań HTTP 429',
      retryAfterSeconds(r.headers,600),429);
    if(r.status===403)throw adsbfiFailure('adsb.fi: odmowa dostępu HTTP 403 (możliwa blokada IP Cloudflare)',
      retryAfterSeconds(r.headers,1800),403);
    throw adsbfiFailure('adsb.fi: błąd HTTP '+r.status,r.status>=500?180:300,r.status);
  }
  let data;
  try{data=await r.json();}catch{throw adsbfiFailure('adsb.fi: niepoprawny JSON',180);}
  if(!Array.isArray(data?.ac))throw adsbfiFailure('adsb.fi: błędny format odpowiedzi',180);
  const rows=data.ac.map(normalizeAdsb).filter(f=>inside(f,a)).sort((x,y)=>x.km-y.km);
  adsbfiLastError='';
  // 30 sekund podczas ruchu, 60 sekund bez lotów; pojedynczy izolat Cloudflare
  // współdzieli równoległe odczyty jednego obszaru.
  return {source:'adsb.fi',flights:rows,ttl:28,next_poll_seconds:30,source_credits_remaining:null};
}

// Header Retry-After bywa liczbą sekund albo datą HTTP.
function retryAfterSeconds(h, fallback){
  const value=h?.get?.('retry-after');
  const seconds=Number(value);
  if(value!=null && value!=='' && Number.isFinite(seconds))return Math.max(0,Math.ceil(seconds));
  const until=Date.parse(value||'');
  return Number.isFinite(until)?Math.max(0,Math.ceil((until-Date.now())/1000)):fallback;
}
function adsbFailure(message,retrySeconds,httpStatus=null){
  const seconds=Math.min(86400,Math.max(60,Math.ceil(Number(retrySeconds)||180)));
  adsbBlockedUntil=Date.now()+seconds*1000;
  adsbLastError=message;
  const error=new Error(message);
  error.retrySeconds=seconds;
  error.providerStatus=httpStatus;
  return error;
}
async function getAdsb(env,a){
  if(Date.now()<adsbBlockedUntil){
    const seconds=Math.max(1,Math.ceil((adsbBlockedUntil-Date.now())/1000));
    const error=new Error(adsbLastError||'ADSB.lol: chwilowa przerwa w dostępie');
    error.retrySeconds=seconds;
    throw error;
  }
  const radiusNm=Math.max(1,Math.min(250,Math.ceil(a.radius/1.852)+1));
  const url='https://api.adsb.lol/v2/lat/'+a.lat.toFixed(5)+'/lon/'+a.lon.toFixed(5)+'/dist/'+radiusNm;
  const headers={Accept:'application/json'};
  if(env.ADSBLOL_API_KEY)headers['x-api-key']=env.ADSBLOL_API_KEY;
  let r;
  try{
    r=await fetch(url,{headers,signal:AbortSignal.timeout(9000)});
  }catch(e){
    const timeout=e?.name==='TimeoutError'||/timeout|timed out/i.test(String(e?.message||''));
    throw adsbFailure(timeout?'ADSB.lol: przekroczono czas odpowiedzi (9 s)':
      'ADSB.lol: błąd połączenia z API',timeout?120:180);
  }
  if(!r.ok){
    if(r.status===429)throw adsbFailure('ADSB.lol: limit zapytań HTTP 429',
      retryAfterSeconds(r.headers,3600),429);
    if(r.status===403)throw adsbFailure('ADSB.lol: odmowa dostępu HTTP 403 (możliwa blokada IP Cloudflare lub brak klucza)',
      retryAfterSeconds(r.headers,1800),403);
    throw adsbFailure('ADSB.lol: błąd HTTP '+r.status,r.status>=500?180:300,r.status);
  }
  let data;
  try{data=await r.json();}catch{throw adsbFailure('ADSB.lol: niepoprawna odpowiedź JSON',180);}
  if(!Array.isArray(data?.ac))throw adsbFailure('ADSB.lol: błędny format odpowiedzi',180);
  const rows=data.ac.map(normalizeAdsb).filter(f=>inside(f,a)).sort((x,y)=>x.km-y.km);
  adsbLastError='';
  // Limit darmowego źródła: bez nowych pozycyjnych zapytań przez ~180 s.
  return {source:'ADSB.lol',flights:rows,ttl:175,next_poll_seconds:180,source_credits_remaining:null};
}
function cacheRequest(ctx,source,a){return new Request(new URL(`/__radar_v226/${source}/${a.lat.toFixed(4)}_${a.lon.toFixed(4)}_${a.radius.toFixed(1)}`,ctx.request.url));}
async function getCache(ctx,source,a){try{const hit=await caches.default.match(cacheRequest(ctx,source,a));return hit?await hit.json():null;}catch{return null;}}
async function putCache(ctx,source,a,snapshot,seconds){try{ctx.waitUntil(caches.default.put(cacheRequest(ctx,source,a),new Response(JSON.stringify(snapshot),{headers:{'content-type':'application/json','cache-control':`public, max-age=${seconds}`}})).catch(()=>{}));}catch{}}
function snapshotOf(result,a,warning=null){
  return {
    source:result.source,source_mode:'free',center:{lat:a.lat,lon:a.lon},radius_km:a.radius,
    flights:result.flights,count:result.flights.length,
    inside_10km:result.flights.filter(x=>x.km<=10).length,updated:now(),
    // Klient może co 30–60 s sprawdzić, czy główne adsb.fi znów odpowiada.
    // Nie oznacza to nowych danych ADSB.lol; te są chronione osobnym cache.
    next_poll_seconds:30,
    source_refresh_seconds:result.source==='ADSB.lol'?180:30,
    source_credits_remaining:result.source_credits_remaining,
    warning,credits_estimate:0,cache_hit:false,stale:false
  };
}
async function loadFreePositions(ctx,a){
  // Nie utrzymuj zapasowego ADSB.lol w tym samym cache co główne adsb.fi:
  // inaczej fallback o TTL 175 s blokował powrót do szybszego źródła.
  const primaryCache=await getCache(ctx,'primary',a);
  if(primaryCache)return {...primaryCache,cache_hit:true};
  let primaryError=null;
  try{
    const primary=await getAdsbFi(ctx.env||{},a);
    const snapshot=snapshotOf(primary,a);
    await putCache(ctx,'primary',a,snapshot,primary.ttl);
    await putCache(ctx,'last_good',a,snapshot,600);
    return snapshot;
  }catch(e){primaryError=e;}
  const warning=String(primaryError?.message||primaryError||'adsb.fi: niedostępne');
  // Przy zapasowym źródle zachowaj pierwotny timestamp. Kliknięcie
  // „Odśwież” ani sprawdzanie co 30 s nie mogą wymuszać ponownych 500/dzień.
  const backupCache=await getCache(ctx,'backup',a);
  if(backupCache)return {...backupCache,cache_hit:true,warning,
    next_poll_seconds:30,source_refresh_seconds:180};
  try{
    const backup=await getAdsb(ctx.env||{},a);
    const snapshot=snapshotOf(backup,a,warning);
    await putCache(ctx,'backup',a,snapshot,Math.max(175,backup.ttl));
    await putCache(ctx,'last_good',a,snapshot,600);
    return snapshot;
  }catch(backupError){
    const error=new Error(warning+'; '+String(backupError?.message||backupError));
    error.retrySeconds=Math.max(60,Math.min(
      Number(primaryError?.retrySeconds)||180,Number(backupError?.retrySeconds)||180));
    const last=await getCache(ctx,'last_good',a);
    const age=Date.now()-Date.parse(last?.updated||'');
    if(last && Number.isFinite(age) && age>=0 && age<=10*60_000){
      return {...last,cache_hit:true,stale:true,warning:error.message,
        retry_seconds:error.retrySeconds,next_poll_seconds:Math.max(180,error.retrySeconds),
        source_refresh_seconds:180};
    }
    throw error;
  }
}
// Scalaj jednoczesne zapytania o ten sam obszar w obrębie izolatu Worker.
// Nawet kilka otwartych kart nie powinno mnożyć kosztów darmowego API.
const positionRequests=new Map();
async function freePositions(ctx,a){
  const key=cacheRequest(ctx,'free',a).url;
  const running=positionRequests.get(key);
  if(running)return await running;
  const task=loadFreePositions(ctx,a);
  positionRequests.set(key,task);
  try{return await task;}
  finally{if(positionRequests.get(key)===task)positionRequests.delete(key);}
}

export async function onRequestGet(ctx){
  if(night())return json({paused:true,reason:'Przerwa nocna 00:00–06:00, Europe/Warsaw',flights:[],count:0,updated:now()});
  let area;try{area=params(ctx.request);}catch(e){return json({error:e.message},400);}
  const source=new URL(ctx.request.url).searchParams.get('source')||'free';
  if(source!=='free')return json({error:'Pozycje FR24 są wyłączone; FR24 służy wyłącznie do tras za osobną zgodą.'},403);
  try{
    const result=await freePositions(ctx,area);
    if(result.denied)return json({error:result.denied},result.status);
    return json(result);
  }catch(e){return json({error:`Nie udało się pobrać pozycji (${source})`,detail:String(e.message||e),retry_seconds:Math.max(60,Number(e.retrySeconds)||180),provider_status:e.providerStatus||null},503);}
}
