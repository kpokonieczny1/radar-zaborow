// Radar Zaborów 21.9: pozycje adsb.fi v3 / rezerwowo ADSB.lol; FR24 tylko do tras.
const OPENSKY_AUTH = 'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token';
const OPENSKY_STATES = 'https://opensky-network.org/api/states/all';
const DEFAULT = {lat:52.2629444444,lon:20.6860833333};
const HDR = {'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'};
const AIRLINES = {LOT:['LOT Polish Airlines','LO'],RYR:['Ryanair','FR'],WZZ:['Wizz Air','W6'],DLH:['Lufthansa','LH'],BAW:['British Airways','BA'],KLM:['KLM','KL'],AFR:['Air France','AF'],SAS:['Scandinavian Airlines','SK'],ENT:['Enter Air','E4'],EZY:['easyJet','U2'],UAE:['Emirates','EK'],THY:['Turkish Airlines','TK']};
const AIRPORTS={EPBC:['Warszawa-Babice','POL'],QPB:['Warszawa-Babice','POL'],EPWA:['Warszawa-Chopin','POL'],WAW:['Warszawa-Chopin','POL']};
const json=(v,s=200)=>new Response(JSON.stringify(v),{status:s,headers:HDR});
const clean=x=>typeof x==='string'?x.trim():'';
const upper=x=>clean(x).toUpperCase();
const num=x=>x!==null&&x!==undefined&&x!==''&&Number.isFinite(Number(x))?Number(x):null;
const now=()=>new Date().toISOString();
const localHour=()=>Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Warsaw',hour:'2-digit',hourCycle:'h23'}).format(new Date()));
const night=()=>localHour()<6;
function distance(lat1,lon1,lat2,lon2){const r=Math.PI/180,d1=(lat2-lat1)*r,d2=(lon2-lon1)*r,a=Math.sin(d1/2)**2+Math.cos(lat1*r)*Math.cos(lat2*r)*Math.sin(d2/2)**2;return 12742*Math.asin(Math.min(1,Math.sqrt(a)));}
function params(req){const q=new URL(req.url).searchParams;const lat=Number(q.get('lat')??DEFAULT.lat),lon=Number(q.get('lon')??DEFAULT.lon),radius=Number(q.get('radius')??10);if(!Number.isFinite(lat)||Math.abs(lat)>90||!Number.isFinite(lon)||Math.abs(lon)>180||!Number.isFinite(radius)||radius<1||radius>200)throw Error('Nieprawidłowy środek lub promień (1–200 km).');return {lat,lon,radius};}
function bbox(a){const deltaLat=(a.radius+0.6)/111.195,deltaLon=(a.radius+0.6)/(111.195*Math.max(.05,Math.cos(a.lat*Math.PI/180)));return {lamin:Math.max(-90,a.lat-deltaLat),lamax:Math.min(90,a.lat+deltaLat),lomin:Math.max(-180,a.lon-deltaLon),lomax:Math.min(180,a.lon+deltaLon)};}
function airport(i,o){const code=upper(i),icao=upper(o),key=/^[A-Z]{3}$/.test(code)?code:/^[A-Z]{4}$/.test(icao)?icao:'';if(!key)return null;return {code:key,name:AIRPORTS[key]?.[0]||null,country_iso3:AIRPORTS[key]?.[1]||null};}
function airline(f){return AIRLINES[(f||'').slice(0,3)];}
function classify(t,category){const ty=upper(t),c=upper(category);if(typeof category==='number')return ({2:'small',3:'small',8:'helicopter',9:'glider',10:'balloon',12:'glider',14:'uav'})[category]||'airliner';if(c==='B2'||/^(R22|R44|R66|EC[123]|AS35|H12[56]|H14[56]|S76|UH|MI8|HELI|B06)/.test(ty))return 'helicopter';if(c==='B1'||/^(GLID|SZD|ASK|ASW|DG[0-9])/.test(ty))return 'glider';if(c==='A1'||/^(C1[5-9]|C2[012]|C3[0-9]|PA[1-4]|DA[24]|P28|SR2|PC12|DR40|BE[0-9])/.test(ty))return 'small';if(c==='B4')return 'uav';if(c==='B3')return 'balloon';return 'airliner';}
function inside(f,a){return f&&Number.isFinite(f.lat)&&Number.isFinite(f.lon)&&(f.km=+distance(a.lat,a.lon,f.lat,f.lon).toFixed(1))<=a.radius;}
function flightBase(row){const f=upper(row.flight||row.callsign||'');const a=airline(f);return {hex:upper(row.hex||row.icao24||'').replace(/^~/,''),flight:f||null,registration:upper(row.registration||row.reg||row.r)||null,model:upper(row.model||row.t||(upper(row.type).startsWith('ADSB_')?'':row.type))||null,operator:a?.[0]||null,airline_iata:a?.[1]||null,flight_number:null,from:null,to:null,route_source:null,year_built:null};}
function normalizeOpenSky(row,a,stamp){
  if(!Array.isArray(row)||row[8]===true||[16,17,18,19,20].includes(row[17]))return null;
  const lat=num(row[6]),lon=num(row[5]),last=num(row[3]);if(lat===null||lon===null||last===null||stamp-last>65)return null;
  const alt=num(row[7]??row[13]),vel=num(row[9]),head=num(row[10]);
  const f=flightBase({icao24:row[0],callsign:row[1]});
  return {...f,lat,lon,altitude_m:alt===null?null:Math.round(alt),speed_kmh:vel===null?null:Math.round(vel*3.6),track:head,kind:({2:'small',3:'small',8:'helicopter',9:'glider',10:'balloon',12:'glider',14:'uav'})[row[17]]||'airliner',km:0};
}
function normalizeAdsb(row){
  if(num(row.lat)===null||num(row.lon)===null||row.alt_baro==='ground'||row.alt_geom==='ground'||['C1','C2'].includes(upper(row.category)))return null;
  if((num(row.seen_pos)??999)>75)return null;
  const a=num(row.alt_baro),alt=a===null?num(row.alt_geom):a,speed=num(row.gs),heading=num(row.track);
  return {...flightBase(row),lat:num(row.lat),lon:num(row.lon),altitude_m:alt===null?null:Math.round(alt*.3048),speed_kmh:speed===null?null:Math.round(speed*1.852),track:heading,kind:classify(row.t,row.category),km:0};
}
// Token OAuth przechowywany wyłącznie w pamięci izolatu, bez wycieku do frontendu/cache.
let tokenValue='',tokenExpires=0,openSkyBlockedUntil=0,adsbBlockedUntil=0,adsbfiBlockedUntil=0,openSkyLastError='',adsbLastError='',adsbfiLastError='';
function openSkyNetworkError(error,stage,timeoutMs){
  const message=String(error?.message||error||'nieznany błąd');
  const timedOut=error?.name==='TimeoutError'||/timeout|timed out/i.test(message);
  return Error(timedOut?`OpenSky ${stage}: przekroczono czas ${timeoutMs/1000} s`:`OpenSky ${stage}: ${message}`);
}
async function openSkyStatesRequest(url,token){
  try{return await fetch(url,{headers:{Authorization:'Bearer '+token,Accept:'application/json'},signal:AbortSignal.timeout(10000)});}
  catch(error){throw openSkyNetworkError(error,'states/all',10000);}
}
async function openSkyToken(env,force=false){
  if(!force&&tokenValue&&Date.now()<tokenExpires)return tokenValue;
  const body=new URLSearchParams({grant_type:'client_credentials',client_id:env.OPENSKY_CLIENT_ID,client_secret:env.OPENSKY_CLIENT_SECRET});
  let resp;
  try{resp=await fetch(OPENSKY_AUTH,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body,signal:AbortSignal.timeout(15000)});}
  catch(error){throw openSkyNetworkError(error,'OAuth token',15000);}
  if(!resp.ok)throw Error('OpenSky OAuth HTTP '+resp.status);
  const data=await resp.json();if(!data.access_token)throw Error('OpenSky nie zwrócił tokenu');
  tokenValue=data.access_token;tokenExpires=Date.now()+Math.max(30,(Number(data.expires_in)||1800)-60)*1000;
  return tokenValue;
}
async function getOpenSky(env,a){
  if(!env.OPENSKY_CLIENT_ID||!env.OPENSKY_CLIENT_SECRET)throw Error('OpenSky: nie skonfigurowano OAuth2');
  if(Date.now()<openSkyBlockedUntil)throw Error('OpenSky: przerwa po błędzie API'+(openSkyLastError?' ('+openSkyLastError+')':''));
  const url=new URL(OPENSKY_STATES);for(const [k,v] of Object.entries(bbox(a)))url.searchParams.set(k,v.toFixed(5));url.searchParams.set('extended','1');
  try{
    let token=await openSkyToken(env);
    let r=await openSkyStatesRequest(url,token);
    if(r.status===401){token=await openSkyToken(env,true);r=await openSkyStatesRequest(url,token);}
    if(!r.ok){const wait=num(r.headers.get('x-rate-limit-retry-after-seconds'))||180;openSkyBlockedUntil=Date.now()+Math.min(86400,Math.max(180,wait))*1000;throw Error('OpenSky HTTP '+r.status);}
    const data=await r.json();if(!data || (data.states!==null && !Array.isArray(data.states)))throw Error('OpenSky: błędna odpowiedź');
    const stamp=num(data.time)||Math.floor(Date.now()/1000),rows=(data.states||[]).map(x=>normalizeOpenSky(x,a,stamp)).filter(f=>inside(f,a)).sort((x,y)=>x.km-y.km);
    openSkyLastError='';
    return {source:'OpenSky',flights:rows,ttl:25,next_poll_seconds:30,source_credits_remaining:num(r.headers.get('x-rate-limit-remaining'))};
  }catch(e){openSkyLastError=String(e?.message||e);if(!openSkyBlockedUntil||Date.now()>openSkyBlockedUntil)openSkyBlockedUntil=Date.now()+180000;throw e;}
}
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
function cacheRequest(ctx,source,a){return new Request(new URL(`/__radar_v21/${source}/${a.lat.toFixed(4)}_${a.lon.toFixed(4)}_${a.radius.toFixed(1)}`,ctx.request.url));}
async function getCache(ctx,source,a){try{const hit=await caches.default.match(cacheRequest(ctx,source,a));return hit?await hit.json():null;}catch{return null;}}
async function putCache(ctx,source,a,snapshot,seconds){try{ctx.waitUntil(caches.default.put(cacheRequest(ctx,source,a),new Response(JSON.stringify(snapshot),{headers:{'content-type':'application/json','cache-control':`public, max-age=${seconds}`}})).catch(()=>{}));}catch{}}
async function loadFreePositions(ctx,a){
  const cached=await getCache(ctx,'free',a);
  if(cached)return {...cached,cache_hit:true};
  try{
    // adsb.fi jest źródłem domyślnym, ADSB.lol wyłącznie rezerwowym.
    // Nie traktujemy poprawnej pustej listy jako awarii ani nie wywołujemy
    // równocześnie dwóch dostawców.
    let result=null,primaryError=null;
    try{result=await getAdsbFi(ctx.env||{},a);}
    catch(e){primaryError=e;}
    if(!result){
      try{result=await getAdsb(ctx.env||{},a);}
      catch(backupError){
        const error=new Error((primaryError?.message||'adsb.fi: brak odpowiedzi')+
          '; '+String(backupError?.message||'ADSB.lol: brak odpowiedzi'));
        // Spróbuj ponownie wtedy, gdy chociaż jeden dostawca może już
        // odpowiedzieć; bez wcześniejszych zapytań w trakcie cooldownów.
        error.retrySeconds=Math.max(60,Math.min(Number(primaryError?.retrySeconds)||180,
          Number(backupError?.retrySeconds)||180));
        throw error;
      }
    }
    const snapshot={source:result.source,source_mode:'free',center:{lat:a.lat,lon:a.lon},radius_km:a.radius,
      flights:result.flights,count:result.flights.length,inside_10km:result.flights.filter(x=>x.km<=10).length,updated:now(),
      next_poll_seconds:result.next_poll_seconds,source_credits_remaining:result.source_credits_remaining,
      warning:primaryError?String(primaryError.message||primaryError):null,credits_estimate:0,cache_hit:false,stale:false};
    await putCache(ctx,'free',a,snapshot,result.ttl);
    // Oddzielny, maks. 10-minutowy zapis ostatniego poprawnego odczytu.
    // Nie udajemy, że stare dane są bieżące: frontend je oznacza i nie animuje.
    await putCache(ctx,'last_good',a,snapshot,600);
    return snapshot;
  }catch(error){
    const last=await getCache(ctx,'last_good',a);
    const age=Date.now()-Date.parse(last?.updated||'');
    if(last && Number.isFinite(age) && age>=0 && age<=10*60_000){
      return {...last,cache_hit:true,stale:true,warning:String(error?.message||error),
        retry_seconds:Math.max(60,Number(error?.retrySeconds)||180),
        next_poll_seconds:Math.max(180,Number(error?.retrySeconds)||180)};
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
