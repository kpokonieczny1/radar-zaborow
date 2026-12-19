// Pure helper for FR24 flight-summary/light; never calls any external API.
// Always require current leg and compatible aircraft identity before returning a route.
const upper = v => typeof v==='string' ? v.trim().toUpperCase() : '';
const ended = value => value === true || String(value).trim().toLowerCase() === 'true';
function airport(icao, iata){
  const o=upper(icao),i=upper(iata);
  const code=/^[A-Z]{4}$/.test(o)?o:/^[A-Z]{3}$/.test(i)?i:'';
  return code?{code,name:null,country_iso3:null}:null;
}
function parseTimestamp(value){
  if(!value)return NaN;
  let v=String(value).trim().replace(' ','T');
  if(!/[zZ]$|[+-]\d\d:\d\d$/.test(v))v+='Z';
  return Date.parse(v);
}
export function matchRoute(aircraft, rows, currentTime=Date.now()){
  const candidates=rows.filter(r=>upper(r?.callsign)===aircraft.callsign);
  if(!candidates.length)return {lookup_status:'callsign_missing'};
  let failure='airports_missing';
  for(const row of candidates){
    if(ended(row.flight_ended)){failure='flight_ended';continue;}
    const hex=upper(row.hex).replace(/^~/,''),reg=upper(row.reg||row.registration).replace(/\s/g,'');
    if(aircraft.hex&&hex&&aircraft.hex!==hex){failure='hex_mismatch';continue;}
    if(aircraft.registration&&reg&&aircraft.registration!==reg){failure='registration_mismatch';continue;}
    const last=parseTimestamp(row.last_seen);
    if(Number.isFinite(last)&&Math.abs(currentTime-last)>45*60_000){failure='outdated';continue;}
    const from=airport(row.origin_icao||row.orig_icao,row.orig_iata);
    const to=airport(row.destination_icao||row.dest_icao,row.dest_iata);
    if(from||to)return {from,to,flight_number:upper(row.flight)||null,lookup_status:'matched'};
    failure='airports_missing';
  }
  return {lookup_status:failure};
}
export function estimateCredits(rows,reserve=12){
  const count=rows.reduce((sum,row)=>sum+(ended(row.flight_ended)?2:1),0);
  return Math.min(reserve,Math.max(1,count));
}
