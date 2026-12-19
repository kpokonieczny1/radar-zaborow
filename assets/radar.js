// Radar Zaborów 22.1 — interfejs. ADS-B: pozycje; FR24: opcjonalne trasy za zgodą dostawcy.
'use strict';
const CENTERS = Object.freeze({
  Zaborów: Object.freeze({lat:52.2629444444, lon:20.6860833333}),
  Mieszkanie: Object.freeze({lat:52.2803, lon:20.9214805556}),
  Praca: Object.freeze({lat:52.2534111111, lon:20.90465}),
});
const DEFAULT_CENTER = CENTERS.Zaborów;
function centerLabel(c) {
  return Object.keys(CENTERS).find(name =>
    Math.abs(c.lat - CENTERS[name].lat) < 0.0000001 &&
    Math.abs(c.lon - CENTERS[name].lon) < 0.0000001) || 'Własny środek';
}
const DEG = Math.PI / 180;
const ANIMATION_MS = 1000;
const MAX_PREDICTION_MS = 175000; // ADSB.lol odświeża co ~180 s; przez 175 s pokazujemy szacowany ruch, nie pomiar
const METADATA_MS = 90000;      // metadane/zdjęcia najwyżej raz na 90 s (trasy FR24 mają oddzielny timer)
const NEW_PLANE_METADATA_MS = 15000;
const el = id => document.getElementById(id);
const clockTimeFormat = new Intl.DateTimeFormat('pl-PL', {timeZone:'Europe/Warsaw',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
const clockDateFormat = new Intl.DateTimeFormat('pl-PL', {timeZone:'Europe/Warsaw',weekday:'long',day:'numeric',month:'long',year:'numeric'});
function updateClock() {
  const now = new Date();
  el('clockTime').textContent = clockTimeFormat.format(now);
  el('clockDate').textContent = clockDateFormat.format(now);
}

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g,
  c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const textOrDash = value => value == null || value === '' ? 'Brak danych' : String(value);
const goodRadius = n => Number.isFinite(n) && n >= 1 && n <= 200;
const goodInterval = n => Number.isInteger(n) && n >= 30 && n <= 900;
const formatCoord = n => n.toFixed(8).replace(/0+$/, '').replace(/\.$/, '');
// Współrzędne: 52.26294444 lub 52 15 46,6; opcjonalnie N/S/E/W.
function parseCoord(value, limit) {
  let input = String(value).trim().toUpperCase();
  const hemisphere = (input.match(/[NSEW]$/) || [])[0];
  if (hemisphere) input = input.slice(0, -1).trim();
  const parts = input.replace(/[°º′'″"\s]+/g, ' ').trim().split(' ');
  if (parts.length < 1 || parts.length > 3 || !parts.every(p => /^[+-]?\d+(?:[.,]\d+)?$/.test(p))) return null;
  const numbers = parts.map(p => Number(p.replace(',', '.')));
  if (parts.length > 1 && (!Number.isInteger(numbers[0]) || !Number.isInteger(numbers[1])
      || numbers[1] >= 60 || numbers[1] < 0 || (parts.length === 3 && (numbers[2] >= 60 || numbers[2] < 0)))) return null;
  const sign = numbers[0] < 0 || hemisphere === 'S' || hemisphere === 'W' ? -1 : 1;
  const valueDeg = sign * (Math.abs(numbers[0]) + (numbers[1] || 0)/60 + (numbers[2] || 0)/3600);
  if (!Number.isFinite(valueDeg) || Math.abs(valueDeg) > limit) return null;
  if ((limit === 90 && (hemisphere === 'E' || hemisphere === 'W'))
      || (limit === 180 && (hemisphere === 'N' || hemisphere === 'S'))) return null;
  return valueDeg;
}
const AIRLINES = Object.freeze({
  LOT: ['LOT Polish Airlines','LO'], RYR: ['Ryanair','FR'], WZZ: ['Wizz Air','W6'],
  DLH: ['Lufthansa','LH'], BAW: ['British Airways','BA'], KLM: ['KLM','KL'],
  AFR: ['Air France','AF'], UAE: ['Emirates','EK'], THY: ['Turkish Airlines','TK'],
  SAS: ['Scandinavian Airlines','SK'], EZY: ['easyJet','U2'], ENT: ['Enter Air','E4']
});
// Fotografia podana przez użytkownika. Nie kopiujemy pliku zdjęcia na hosting;
// wymagane jest upewnienie się, że publiczne osadzanie jest dozwolone.
const USER_PHOTOS = Object.freeze({
  'SP-LYI': {
    thumbnail:'https://cdn.jetphotos.com/full/6/403071_1788942970.jpg',
    link:'https://www.jetphotos.com/photo/12226928',
    photographer:'Paweł Cieplak', source:'JetPhotos'
  }
});
function k(plane) { return String(plane.hex || plane.flight || plane.registration || '').toUpperCase(); }
function field(label, value, role = '') {
  return `<div><span class="label">${escapeHtml(label)}</span><div class="value"${role ? ` data-role="${role}"` : ''}>${escapeHtml(textOrDash(value))}</div></div>`;
}
function routeAirportHTML(airport, direction) {
  const departure = direction === 'origin';
  const label = departure ? 'Wylot' : 'Przylot';
  const side = departure ? 'origin' : 'destination';
  // FR24 może znać tylko port startowy (np. EPBC, Warszawa-Babice).
  // Wtedy zachowujemy ten port, a brakującej połowy trasy NIE zgadujemy.
  if (!airport?.code) {
    const message = departure ? 'Lotnisko wylotu nieznane' : 'Lotnisko docelowe nieznane';
    return `<div class="routeAirport ${side} unknown">
      <span class="routeCaption">${label}</span>
      <div class="routeUnknown">${message}</div></div>`;
  }
  const details = airportLookup(airport);
  const country = /^[A-Z]{3}$/.test(details.country_iso3 || '') ? details.country_iso3 : '';
  return `<div class="routeAirport ${side}">
    <span class="routeCaption">${label}</span>
    <div class="routePrimary"><strong class="routeCode">${escapeHtml(details.code)}</strong>
      ${country ? `<span class="routeCountry" title="Kod kraju ISO 3166-1 alpha-3">${escapeHtml(country)}</span>` : ''}
    </div>
    <div class="routeAirportName">${escapeHtml(details.name || 'Nazwa lotniska nieznana')}</div></div>`;
}
const ROUTE_LOOKUP_MESSAGES = Object.freeze({
  callsign_missing:'FR24: nie znaleziono aktualnego lotu po callsignie',
  flight_ended:'FR24: znaleziono tylko zakończony lot',
  hex_mismatch:'FR24: identyfikator ICAO24 nie pasuje',
  registration_mismatch:'FR24: numer rejestracyjny nie pasuje',
  outdated:'FR24: dane lotu są zbyt stare',
  airports_missing:'FR24: lot znaleziony, ale brak kodów lotnisk',
});
function routeHTML(f) {
  if (!f.from?.code && !f.to?.code) {
    // Nie przedstawiaj wyłączonego FR24 ani błędu API jako nieznanej trasy.
    const msg = !autoPreferred ? 'FR24: automatyczne trasy wstrzymane na terminalu'
      : !autoReady ? 'FR24: ' + autoReason
      : autoFetchError ? 'FR24: ' + autoFetchError
      : f.route_status === 'fr24_unavailable' ? (ROUTE_LOOKUP_MESSAGES[f.route_lookup_status] || 'FR24: brak potwierdzonej trasy')
      : 'Trasa nieznana / oczekuje na dane';
    return `<div class="routeUnavailable">${escapeHtml(msg)}</div>`;
  }
  return `<div class="routeStrip" aria-label="Trasa lotu${!f.to?.code ? ' – cel nieznany' : ''}">
    ${routeAirportHTML(f.from, 'origin')}
    <span class="routeArrow" aria-hidden="true">➜</span>
    ${routeAirportHTML(f.to, 'destination')}
  </div>`;
}
function flightDetails(f) {
  const ident = String(f.flight || '').slice(0, 3).toUpperCase();
  const airline = AIRLINES[ident];
  return {
    name: airline?.[0] || f.operator || 'Nieznany przewoźnik',
    iata: /^[A-Z0-9]{2}$/.test(f.airline_iata || '') ? f.airline_iata : airline?.[1] || '',
  };
}
function logoHTML(f) {
  const airline = flightDetails(f);
  if (!airline.iata) return '<div class="logoPlaceholder" aria-hidden="true">✈</div>';
  const code = encodeURIComponent(airline.iata);
  return `<div class="logoWrap"><img src="https://pics.avs.io/100/45/${code}.png" alt="Logo ${escapeHtml(airline.name)}" loading="lazy"><span class="logoPlaceholder" hidden>✈</span></div>`;
}
function photoHTML(f) {
  const manual = USER_PHOTOS[String(f.registration || '').toUpperCase()];
  const photo = manual || f.photo;
  if (!photo?.thumbnail) {
    const message=f.photo_status==='not_found'?'Nie znaleziono zdjęcia tego samolotu':f.photo_status==='temporary_error'?'Źródło zdjęć chwilowo niedostępne':'Sprawdzam zdjęcie…';
    return `<div class="photoPlaceholder" aria-label="${escapeHtml(message)}"><span>✈</span>${escapeHtml(message)}</div>`;
  }
  const fallback = manual ? f.photo : f.photo_fallback;
  // Link jest wyłącznie na miniaturze (atrybucja licencyjna), bez przycisków w karcie.
  const href = photo.link && /^https:\/\//.test(photo.link) ? photo.link : '';
  return `<figure class="aircraftPhoto">
    <a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" tabindex="-1">
      <img src="${escapeHtml(photo.thumbnail)}" alt="${escapeHtml(f.registration || f.model || 'Samolot')}"
        loading="lazy" referrerpolicy="no-referrer"
        data-alt-src="${escapeHtml(fallback?.thumbnail || '')}"
        data-alt-link="${escapeHtml(fallback?.link || '')}"
        data-alt-source="${escapeHtml(fallback?.source || '')}"
        data-alt-author="${escapeHtml(fallback?.photographer || '')}"></a>
    <figcaption>${escapeHtml(photo.photographer ? '© ' + photo.photographer : 'Fotografia')}
      · ${escapeHtml(photo.source || 'Źródło zdjęcia')}</figcaption></figure>`;
}
function compactMetric(label, value, role = '') {
  return `<span class="microStat"><span class="microLabel">${escapeHtml(label)}:</span>`
    + `<strong class="microValue"${role ? ` data-role="${role}"` : ''}>${escapeHtml(textOrDash(value))}</strong></span>`;
}
function ageLabel(plane) {
  // Nie pokazujemy pola, jeśli nie mamy wiarygodnego roku konkretnej maszyny.
  const hex = String(plane.hex || '').replace(/^~/, '').toUpperCase();
  const info = ageRecords.get(hex);
  const year = Number(info?.year_built ?? plane.year_built);
  const thisYear = new Date().getFullYear();
  if (Number.isInteger(year) && year >= 1940 && year <= thisYear)
    return `ok. ${thisYear - year} lat (${year})`;
  const age = Number(info?.age_years);
  if (info?.age_years != null && Number.isFinite(age) && age >= 0 && age <= 110)
    return `ok. ${Math.floor(age)} lat`;
  return null;
}
function flightCard(f) {
  const near = f.km <= 10;
  const company = flightDetails(f);
  const knownAge = ageLabel(f);
  const distance = `${escapeHtml(f.km)} km${near ? ' · strefa 10 km' : ''}`;
  return `<article class="flight" data-flight-key="${escapeHtml(k(f))}">
    <div class="flightPhoto">${photoHTML(f)}</div>
    <div class="flightData">
      <div class="flightTop">
        <div class="flightIdentity">${logoHTML(f)}<div>
          <strong>${escapeHtml(f.flight || f.registration || f.hex || 'Samolot')}</strong>
          <div class="company">${escapeHtml(company.name)}</div>
        </div></div>
        <span class="dist ${near ? 'near' : ''}" data-role="dist">${distance}</span>
      </div>
      ${routeHTML(f)}
      <div class="flightBottom">
        ${compactMetric('Typ', f.model)}
        ${compactMetric('Rej.', f.registration)}
        ${knownAge ? `<span class="ageMetric">${compactMetric('Wiek', knownAge)}</span>` : ''}
        ${f.flight_number ? compactMetric('Rejs', f.flight_number) : ''}
        ${compactMetric('Wys.', f.altitude_m == null ? null : f.altitude_m.toLocaleString('pl-PL') + ' m', 'alt')}
        ${compactMetric('Pręd.', f.speed_kmh == null ? null : f.speed_kmh + ' km/h', 'speed')}
      </div>
    </div>
  </article>`;
}

let radius = 10;
let center = { ...DEFAULT_CENTER };
let activeMs = 30000;
let idleMs = 60000;
let providerMinimumMs = 30000; // najkrótszy dopuszczalny odstęp sprawdzania
let sourceRefreshMs = 30000; // rzeczywisty minimalny odstęp nowych danych dostawcy
let positionSource = 'adsb.fi';
let sourceWarning = '';

try {
  const savedRadius = Number(localStorage.getItem('radar-zaborow-radius'));
  const savedLat = Number(localStorage.getItem('radar-zaborow-lat'));
  const savedLon = Number(localStorage.getItem('radar-zaborow-lon'));
  const savedInterval = Number(localStorage.getItem('radar-zaborow-active-seconds-v22') ?? localStorage.getItem('radar-zaborow-fr24-active-seconds-v20_2'));
  const savedIdle = Number(localStorage.getItem('radar-zaborow-idle-seconds-v22') ?? localStorage.getItem('radar-zaborow-fr24-idle-seconds-v20_2'));
  if (goodRadius(savedRadius)) radius = savedRadius;
  if (localStorage.getItem('radar-zaborow-lat') !== null && localStorage.getItem('radar-zaborow-lon') !== null
    && Number.isFinite(savedLat) && Number.isFinite(savedLon)
    && Math.abs(savedLat) <= 90 && Math.abs(savedLon) <= 180) center = {lat:savedLat, lon:savedLon};
  if (goodInterval(savedInterval)) activeMs = savedInterval * 1000;
  if (goodInterval(savedIdle)) idleMs = savedIdle * 1000;
} catch { /* pamięć opcjonalna */ }
el('radiusInput').value = String(radius);
el('latitudeInput').value = formatCoord(center.lat);
el('longitudeInput').value = formatCoord(center.lon);
el('activeIntervalInput').value = String(activeMs / 1000);
el('idleIntervalInput').value = String(idleMs / 1000);

function renderCenter() {
  const label = centerLabel(center);
  for (const [name, id] of [['Zaborów','restoreCenter'], ['Mieszkanie','centerApartment'], ['Praca','centerWork']]) {
    const selected = name === label;
    el(id).classList.toggle('isCurrent', selected);
    el(id).setAttribute('aria-pressed', String(selected));
  }
  const checking = pollingInterval();
  const actual = sourceRefreshMs>checking
    ? ` · ${positionSource}: nowe dane ≥${sourceRefreshMs/1000} s` : '';
  el('quickSummary').textContent =
    `Promień ${radius.toLocaleString('pl-PL')} km · sprawdzanie co ${checking/1000} s${actual} · ruch 1 s`;
  el('quickSummary').title = sourceWarning || 'Czas kolejnego sprawdzania źródła nie zawsze oznacza nowy pomiar';
  const display = `${formatCoord(center.lat)}°, ${formatCoord(center.lon)}°`;
  el('centerSubtitle').textContent = `Samoloty · ${label} · ${display}`;
  el('radarCenterName').textContent = label === 'Własny środek' ? 'Środek' : label;
  el('radar').setAttribute('aria-label', `Pozycje samolotów względem punktu ${display}`);
}

// Bezpłatny wiek (jeśli jest dostępny) nie korzysta z płatnych API.
// Pozytywne dane pamiętamy 30 dni, brak rekordu 6 godzin.
const ageRecords = new Map();
try {
  const saved = JSON.parse(localStorage.getItem('radar-aircraft-age-v3') || '{}');
  for (const [hex, entry] of Object.entries(saved)) {
    const ttl = (entry?.year_built || entry?.age_years != null) ? 30*86400000 : 6*3600000;
    if (/^[A-F0-9]{6}$/.test(hex) && entry && Date.now() - entry.checked_at < ttl)
      ageRecords.set(hex, entry);
  }
} catch { /* brak pamięci przeglądarki */ }
let ageBusy = false;
let current = [];
let positionsReceivedMs = 0;
let lastDataStale = false;
let meta = new Map();
let timer = null;
let positionAbort = null;
let positionInFlight = false;
let restartAfterFlight = false;
let detailAbort = null;
let detailInFlight = false;
let lastDetailAttempt = 0;
let requestEpoch = 0;
let pollSerial = 0;
let cardKeys = '';
// Inicjuj widok dopiero po utworzeniu stanu używanego przez pollingInterval().
renderCenter();
const airportDirectory = new Map([
  ['QPB', {name:'Warszawa-Babice', country_iso3:'POL'}],
  ['EPBC', {name:'Warszawa-Babice', country_iso3:'POL'}],
]);
const airportLookupAt = new Map();
let airportLookupBusy = false;
try {
  const saved = JSON.parse(localStorage.getItem('radar-airport-directory-v1') || '{}');
  for (const [code, entry] of Object.entries(saved)) {
    if (/^[A-Z]{3,4}$/.test(code) && entry && typeof entry.name === 'string')
      airportDirectory.set(code, entry);
  }
} catch {}
// Nie pozwalaj, aby stare dane z pamięci przeglądarki przesłoniły Babice.
for (const code of ['QPB', 'EPBC']) airportDirectory.set(code, {name:'Warszawa-Babice', country_iso3:'POL'});
function airportLookup(airport) {
  const code = String(airport?.code || '').trim().toUpperCase();
  const found = airportDirectory.get(code);
  return {
    code:code || '—',
    name: airport?.name || found?.name || null,
    country_iso3:airport?.country_iso3 || found?.country_iso3 || null,
  };
}
function merged(plane) {
  const other = meta.get(k(plane)) || {};
  return {...plane,...other,
    lat:plane.lat,lon:plane.lon,km:plane.km,
    track:plane.track,speed_kmh:plane.speed_kmh,altitude_m:plane.altitude_m,
    from:plane.from||other.from||null,to:plane.to||other.to||null,
    flight_number:plane.flight_number||other.flight_number||null,
    route_source:plane.route_source||other.route_source||null};
}
// Przełącznik podkładu zachowuje ustawienia 18.1.
const MAP_VISIBLE_KEY = 'radar-zaborow-map-enabled';
const MAP_DIM_KEY = 'radar-zaborow-map-dimming';
let mapEnabled = true;
let mapDimming = 25;
try {
  mapEnabled = localStorage.getItem(MAP_VISIBLE_KEY) !== 'false';
  const parsed = Number(localStorage.getItem(MAP_DIM_KEY));
  if (localStorage.getItem(MAP_DIM_KEY) !== null && Number.isFinite(parsed))
    mapDimming = Math.max(0, Math.min(85, Math.round(parsed / 5) * 5));
} catch {}
function renderMapSettings() {
  el('mapEnabledInput').checked = mapEnabled;
  el('mapDimInput').value = String(mapDimming);
  el('mapDimInput').disabled = !mapEnabled;
  el('mapDimValue').textContent = `${mapDimming}%`;
  el('mapTiles').style.display = mapEnabled ? '' : 'none';
  el('mapShade').style.display = mapEnabled ? '' : 'none';
  el('mapShade').style.fillOpacity = String(mapDimming / 100);
  el('mapAttribution').hidden = !mapEnabled;
}
function persistMapSettings() {
  try {
    localStorage.setItem(MAP_VISIBLE_KEY,String(mapEnabled));
    localStorage.setItem(MAP_DIM_KEY,String(mapDimming));
  } catch {}
}
renderMapSettings();
el('mapEnabledInput').addEventListener('change', event => {
  mapEnabled = event.target.checked;
  renderMapSettings(); persistMapSettings();
  if (mapEnabled) drawMapTiles();
});
el('mapDimInput').addEventListener('input', event => {
  mapDimming = Number(event.target.value);
  renderMapSettings(); persistMapSettings();
});

const LOCAL_AIRPORTS = Object.freeze([
  {name:'Okęcie', iata:'WAW', icao:'EPWA', lat:52.1658333333, lon:20.9672222222},
  {name:'Babice', iata:'QPB', icao:'EPBC', lat:52.2691666667, lon:20.9072222222},
]);

// Kafelki OSM i znaczniki korzystają z tej samej projekcji EPSG:3857.
// Dzięki temu zmiana środka i promienia nie rozjeżdża ikon z drogami.
const TILE_URL = 'https://tile.openstreetmap.org';
const MERCATOR_LAT_MAX = 85.05112878;
let cachedMap = null;
function mercatorPixels(lat, lon, zoom) {
  const safeLat = Math.max(-MERCATOR_LAT_MAX, Math.min(MERCATOR_LAT_MAX, lat));
  const world = 256 * 2 ** zoom;
  const φ = safeLat * DEG;
  return {
    x: (lon + 180) / 360 * world,
    y: (1 - Math.asinh(Math.tan(φ)) / Math.PI) / 2 * world,
  };
}
function radarMapGeometry() {
  const key = [center.lat, center.lon, radius].join('|');
  if (cachedMap?.key === key) return cachedMap;
  const centerLat = Math.max(-MERCATOR_LAT_MAX, Math.min(MERCATOR_LAT_MAX, center.lat));
  const metersPerSvgUnit = radius * 1000 / 178;
  const metersPerPxAtZoom0 = 156543.033928 * Math.cos(centerLat * DEG);
  const zoom = Math.max(2, Math.min(17, Math.round(Math.log2(metersPerPxAtZoom0 / metersPerSvgUnit))));
  const metersPerTilePx = metersPerPxAtZoom0 / (2 ** zoom);
  cachedMap = {
    key, zoom, world:256 * 2 ** zoom,
    scale:metersPerTilePx / metersPerSvgUnit,
    cp:mercatorPixels(centerLat, center.lon, zoom),
  };
  return cachedMap;
}
function projectOnRadar(lat, lon) {
  const g = radarMapGeometry();
  const p = mercatorPixels(lat, lon, g.zoom);
  let dx = p.x - g.cp.x;
  // Gdy środek jest przy południku 180°, przechodzimy krótszą drogą.
  if (dx > g.world / 2) dx -= g.world;
  if (dx < -g.world / 2) dx += g.world;
  return {x:200 + dx * g.scale, y:200 + (p.y - g.cp.y) * g.scale};
}
function drawMapTiles() {
  if (!mapEnabled) return;
  const g = radarMapGeometry();
  const layer = el('mapTiles');
  if (layer.dataset.key === g.key) return; // brak przeładowania kafelków co 3 s
  const left = Math.floor((g.cp.x - 178 / g.scale) / 256);
  const right = Math.floor((g.cp.x + 178 / g.scale) / 256);
  const top = Math.floor((g.cp.y - 178 / g.scale) / 256);
  const bottom = Math.floor((g.cp.y + 178 / g.scale) / 256);
  const maxTile = 2 ** g.zoom;
  const tileSize = 256 * g.scale;
  let tiles = '';
  for (let ty = top; ty <= bottom; ty++) {
    if (ty < 0 || ty >= maxTile) continue;
    for (let tx = left; tx <= right; tx++) {
      const x = 200 + (tx * 256 - g.cp.x) * g.scale;
      const y = 200 + (ty * 256 - g.cp.y) * g.scale;
      // Nie pobieraj kafelków, które nawet nie stykają się z kołem radaru.
      const nearX = Math.max(x, Math.min(200, x + tileSize));
      const nearY = Math.max(y, Math.min(200, y + tileSize));
      if (Math.hypot(nearX - 200, nearY - 200) >= 178) continue;
      const wrappedX = ((tx % maxTile) + maxTile) % maxTile;
      const src = `${TILE_URL}/${g.zoom}/${wrappedX}/${ty}.png`;
      tiles += `<image href="${src}" x="${x.toFixed(3)}" y="${y.toFixed(3)}" `
        + `width="${tileSize.toFixed(3)}" height="${tileSize.toFixed(3)}" preserveAspectRatio="none"/>`;
    }
  }
  layer.innerHTML = tiles;
  layer.dataset.key = g.key;
}
function radarAirports() {
  const layer=el('airports');
  const geometryKey=radarMapGeometry().key;
  if(layer.dataset.key===geometryKey)return; // lotniska są nieruchome, nie odtwarzaj ich SVG co sekundę
  const airportSvg = LOCAL_AIRPORTS.map(a => {
    const {x, y} = projectOnRadar(a.lat, a.lon);
    if (Math.hypot(x - 200, y - 200) > 178) return '';
    const isRight = x > 295 || (a.icao === 'EPBC' && x > 125);
    const labelX = (x + (isRight ? -12 : 12)).toFixed(1);
    const anchor = isRight ? 'end' : 'start';
    const below = y < 43;
    const titleY = (y + (below ? 17 : -8)).toFixed(1);
    const codeY = (y + (below ? 29 : 4)).toFixed(1);
    return `<g><title>Lotnisko ${a.name} · ${a.iata}/${a.icao}</title>
      <g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})">
        <circle class="airportPoint" r="6"/>
        <path class="airportRunway" d="M-3 -3 L3 3 M-3 3 L3 -3"/>
      </g>
      <text class="airportLabel" text-anchor="${anchor}" x="${labelX}" y="${titleY}">${a.name}</text>
      <text class="airportCode" text-anchor="${anchor}" x="${labelX}" y="${codeY}">${a.iata} / ${a.icao}</text>
    </g>`;
  }).join('');
  layer.innerHTML = airportSvg;
  layer.dataset.key=geometryKey;
}
// Wizualizacja nie tworzy nowych pomiarów. Przesuwamy wyłącznie znane
// samoloty z ostatniej odpowiedzi i zatrzymujemy przewidywanie po 40 s.
function predictPosition(f, now = Date.now()) {
  if (!positionsReceivedMs || !Number.isFinite(f.lat) || !Number.isFinite(f.lon)) return f;
  const secs = Math.max(0, Math.min(MAX_PREDICTION_MS/1000, (now-positionsReceivedMs)/1000));
  if (!Number.isFinite(f.track) || !Number.isFinite(f.speed_kmh) || f.speed_kmh <= 0 || secs <= 0) return f;
  const km = f.speed_kmh * secs / 3600;
  const rad = f.track * DEG;
  const lat = Math.max(-89.99, Math.min(89.99, f.lat + km * Math.cos(rad) / 111.32));
  const cosLat = Math.max(0.03, Math.cos(f.lat*DEG));
  let lon = f.lon + km * Math.sin(rad) / (111.32*cosLat);
  if (lon > 180) lon -= 360;
  if (lon < -180) lon += 360;
  return {...f,lat,lon,km:Math.round(distanceKm(center.lat,center.lon,lat,lon)*10)/10};
}
function distanceKm(lat1,lon1,lat2,lon2) {
  const p1=lat1*DEG,p2=lat2*DEG,dlat=(lat2-lat1)*DEG,dlon=(lon2-lon1)*DEG;
  const a=Math.sin(dlat/2)**2+Math.cos(p1)*Math.cos(p2)*Math.sin(dlon/2)**2;
  return 12742*Math.asin(Math.min(1,Math.sqrt(a)));
}
// Kategorie emiterów FR24: 2 mały, 8 wiropłat, 9 szybowiec, 12 ultralekki, 14 UAV.
function aircraftKind(f) {
  if (typeof f.kind === 'string' && f.kind) return f.kind;
  const type = String(meta.get(k(f))?.model || f.model || '').toUpperCase();
  if (/^(R44|R66|H125|H145|EC[123]|AS3|B06|HELI|MI8|UH60|S76)/.test(type)) return 'helicopter';
  if (/^(C1[567]|C2[01]|C3[0-9]|PA[1-4]|DA[24]|P28|SR2|P68)/.test(type)) return 'small';
  if (/^(SZD|DG[0-9]|ASW|ASK|JS[123]|GLID)/.test(type)) return 'glider';
  return 'airliner';
}
const SHAPES = Object.freeze({
  airliner:'M0 -15 C2 -15 3 -12 3 -8 L3 -5 L12 0 L12 3 L3 1.5 L3 9 L7 12 L7 14 L0 12 L-7 14 L-7 12 L-3 9 L-3 1.5 L-12 3 L-12 0 L-3 -5 L-3 -8 C-3 -12 -2 -15 0 -15 Z',
  small:'M0 -12 Q2 -11 2 -7 L2 -2 L11 1 L11 3 L2 3 L2 9 L5 11 L5 13 L0 11 L-5 13 L-5 11 L-2 9 L-2 3 L-11 3 L-11 1 L-2 -2 L-2 -7 Q-2 -11 0 -12 Z',
  glider:'M0 -13 L1.3 -7 L1.3 -2 L15 -1 L15 1 L1.3 2 L1.3 10 L4 11 L4 12 L0 11 L-4 12 L-4 11 L-1.3 10 L-1.3 2 L-15 1 L-15 -1 L-1.3 -2 L-1.3 -7 Z',
  helicopter:'M0 -10 C5 -10 6 -5 6 0 C6 5 3 6 2 7 L2 13 L-2 13 L-2 7 C-3 6 -6 5 -6 0 C-6 -5 -5 -10 0 -10 Z',
  uav:'M-3 -3 L3 3 M3 -3 L-3 3 M-9 -9 A3 3 0 1 0 -8.9 -9 M9 -9 A3 3 0 1 0 9.1 -9 M-9 9 A3 3 0 1 0 -8.9 9 M9 9 A3 3 0 1 0 9.1 9',
  balloon:'M0 -12 C-13 -12 -11 5 0 9 C11 5 13 -12 0 -12 Z M-3 11 L3 11 L2 14 L-2 14 Z',
});
function aircraftMarker(x,y,heading,near,kind) {
  const cls = `aircraftSymbol ${kind} ${near?'near':''}`;
  const shape = SHAPES[kind] || SHAPES.airliner;
  const details = kind === 'helicopter'
    ? '<path d="M-15 -3 L15 -3 M-8 10 L-8 13 L8 13 L8 10" fill="none" stroke="#e7f6ff" stroke-width="2" stroke-linecap="round"/>'
    : '';
  const mark = kind === 'uav' ? `fill="none" stroke="#a6edfa" stroke-width="2"` : '';
  return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${heading.toFixed(1)})">
    <path class="${cls}" d="${shape}" ${mark}/>${details}</g>`;
}
// Ten sam zestaw widocznych samolotów zasila radar ORAZ listę.
// Samolot, który wyleciał poza promień (także według płynnej predykcji),
// znika z obu miejsc przy najbliższej klatce animacji (1 s).
function visiblePredictions(now = Date.now()) {
  const age=positionsReceivedMs?now-positionsReceivedMs:0;
  // Podczas problemów API zachowujemy ostatni pomiar przez 10 min.
  // NIE animujemy starych danych: radar nie udaje aktualnego ruchu.
  if(positionsReceivedMs && age>(lastDataStale?600000:210000)) return [];
  return current.map(f => lastDataStale?f:predictPosition(f, now)).filter(f => {
    if (!Number.isFinite(f.lat) || !Number.isFinite(f.lon) || !Number.isFinite(f.km) || f.km > radius) return false;
    const {x,y} = projectOnRadar(f.lat,f.lon);
    return Math.hypot(x - 200,y - 200) <= 178;
  });
}
function updateVisibleCounts(visible) {
  el('count').textContent = visible.length + (lastDataStale?' · dane archiwalne':' samolotów');
  el('nearCount').textContent = String(visible.filter(f => f.km <= 10).length);
  el('allCount').textContent = String(visible.length);
}
function radarPoints(visible = visiblePredictions()) {
  drawMapTiles();
  el('zone10').setAttribute('r', String(178 * Math.min(1, 10 / radius)));
  el('rangeLabel').textContent = radius.toLocaleString('pl-PL') + ' km';
  radarAirports();
  let svg = '';
  const estimateAge=positionsReceivedMs?Math.max(0,(Date.now()-positionsReceivedMs)/1000):0;
  const opacity=lastDataStale?'0.38':estimateAge>90?'0.64':estimateAge>45?'0.85':'1';
  for (const f of visible) {
    if (!Number.isFinite(f.lat) || !Number.isFinite(f.lon)) continue;
    const {x, y} = projectOnRadar(f.lat, f.lon);
    if (Math.hypot(x - 200, y - 200) > 178) continue;
    const near = f.km <= 10;
    const heading = typeof f.track === 'number' && Number.isFinite(f.track)
      ? ((f.track % 360) + 360) % 360 : null;
    const kind = aircraftKind(f);
    const marker = heading === null ? `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})">
       <circle class="headingUnknown ${near?'near':''}" r="9"/><text class="unknownMark" y="3.5">?</text></g>`
      : aircraftMarker(x,y,heading,near,kind);
    const identity = f.flight || f.registration || f.hex || 'Statek powietrzny';
    svg += `<g opacity="${opacity}"><title>${escapeHtml(identity)} · ${f.km} km · ${heading === null ? 'kurs nieznany' : `kurs ${Math.round(heading)}°`} · ${lastDataStale?'ostatni odczyt, NIEAKTUALNY':'prognoza pozycji'} (dane sprzed ${Math.floor(estimateAge)} s)</title>
      ${marker}<text class="planeLabel" x="${(x+14).toFixed(1)}" y="${(y-10).toFixed(1)}">${escapeHtml(f.flight || f.registration || '')}</text></g>`;
  }
  el('dots').innerHTML = svg;
}
function attachMediaErrors() {
  for (const logo of el('flights').querySelectorAll('.logoWrap img')) {
    logo.addEventListener('error', () => {
      logo.hidden = true;
      const next = logo.nextElementSibling;
      if (next) next.hidden = false;
    }, { once:true });
  }
  for (const img of el('flights').querySelectorAll('.aircraftPhoto img')) {
    img.addEventListener('error', () => {
      if (img.dataset.altSrc) {
        const { altSrc, altLink, altSource, altAuthor } = img.dataset;
        img.dataset.altSrc = '';
        img.src = altSrc;
        const a = img.closest('a');
        if (a && altLink) a.href = altLink;
        const caption = img.closest('figure')?.querySelector('figcaption');
        if (caption) caption.textContent = `${altAuthor ? '© ' + altAuthor : 'Fotografia'} · ${altSource || 'Źródło zdjęcia'}`;
      } else {
        const figure = img.closest('figure');
        if (figure) figure.outerHTML = '<div class="photoPlaceholder"><span>✈</span>Brak zdjęcia</div>';
      }
    });
  }
}
function paintCards(force = false, visible = visiblePredictions()) {
  const keys = visible.map(k).join('|');
  const list = el('flights');
  // Sama zgodność kluczy nie wystarcza: początkowa pusta lista ma klucz '',
  // podobnie jak odpowiedź API zawierająca 0 samolotów. Sprawdź stan DOM.
  const rendered = visible.length
    ? list.querySelectorAll('[data-flight-key]').length === visible.length
    : Boolean(list.querySelector('[data-empty-state="no-flights"]'));
  if (!force && keys === cardKeys && rendered) {
    for (const article of el('flights').querySelectorAll('[data-flight-key]')) {
      const f = visible.find(p => k(p) === article.dataset.flightKey);
      if (!f) continue;
      const dist = article.querySelector('[data-role="dist"]');
      const alt = article.querySelector('[data-role="alt"]');
      const speed = article.querySelector('[data-role="speed"]');
      if (dist) {
        dist.textContent = f.km + ' km' + (f.km <= 10 ? ' · strefa 10 km' : '');
        dist.classList.toggle('near', f.km <= 10);
      }
      if (alt) alt.textContent = f.altitude_m == null ? 'Brak danych' : f.altitude_m.toLocaleString('pl-PL') + ' m';
      if (speed) speed.textContent = f.speed_kmh == null ? 'Brak danych' : f.speed_kmh + ' km/h';
    }
    return;
  }
  cardKeys = keys;
  list.innerHTML = visible.length
    ? visible.map(p => flightCard(merged(p))).join('')
    : `<div class="empty" data-empty-state="no-flights">Brak samolotów w promieniu ${radius.toLocaleString('pl-PL')} km.</div>`;
  attachMediaErrors();
}
function updateVisuals(data) {
  // Każda odpowiedź wybranego źródła zastępuje poprzednią listę.
  current = Array.isArray(data.flights) ? data.flights : [];
  lastDataStale=Boolean(data.stale);
  el('radiusInfo').textContent = `Promień: ${radius.toLocaleString('pl-PL')} km (poziomo)`;
  const checkedAt=Date.now();
  const updatedAt=Date.parse(data.updated||'');
  const snapshotAt=Number.isFinite(updatedAt)?updatedAt:checkedAt;
  // Czas widoczny zawsze w Polsce, niezależnie od ustawień tabletu.
  // Czas danych (Cloudflare / ADSB.lol) i ostatnie sprawdzenie to dwie różne rzeczy.
  const snapshotTime=clockTimeFormat.format(new Date(snapshotAt));
  const checkedTime=clockTimeFormat.format(new Date(checkedAt));
  const ageSeconds=Math.max(0,Math.round((checkedAt-snapshotAt)/1000));
  el('time').textContent='Dane: '+snapshotTime+' · sprawdzono: '+checkedTime+' (PL)'
    +(data.cache_hit?' · pamięć':'')+(lastDataStale?' · NIEAKTUALNE':'');
  el('time').title='Dane ADS-B z '+snapshotTime+' (czas polski, '+ageSeconds
    +' s temu). Sprawdzono o '+checkedTime+'. '+(data.cache_hit?'Wynik z pamięci podręcznej.':'Nowa odpowiedź API.');
  positionsReceivedMs=snapshotAt;
  providerMinimumMs = Math.max(30000,Math.min(900000,(Number(data.next_poll_seconds)||30)*1000));
  sourceRefreshMs = Math.max(30000,Math.min(900000,(Number(data.source_refresh_seconds)||30)*1000));
  positionSource = String(data.source||'ADS-B');
  sourceWarning = String(data.warning||'');
  const visible = visiblePredictions();
  renderCenter();
  el('refreshInfo').textContent = lastDataStale
    ? '⚠ Źródła ADS-B: '+String(data.warning||'brak nowych danych')+' · kolejna próba za '
      +Math.ceil(Math.max(pollingInterval()/1000,Number(data.retry_seconds)||0)/60)+' min · pozycje zamrożone'
    : `${positionSource} · sprawdzanie co ${pollingInterval()/1000} s`
      +(sourceRefreshMs>pollingInterval()?` · nowe dane tego źródła nie częściej niż co ${sourceRefreshMs/1000} s`:'')
      +(sourceWarning?` · główne źródło: ${sourceWarning}`:'')
      +' · ruch ikon co 1 s to prognoza';
  el('refreshInfo').className = lastDataStale?'speed':(visible.length?'speed fast':'speed');
  updateVisibleCounts(visible);
  radarPoints(visible);
  paintCards(false, visible);
}
function pollingInterval() {
  return Math.max(visiblePredictions().length ? activeMs : idleMs, providerMinimumMs);
}
function schedule(ms) {
  clearTimeout(timer);
  timer = null;
  if (canPoll()) timer = setTimeout(pollPositions, Math.max(0,ms));
}
function apiUrl() {
  const params = new URLSearchParams({radius: String(radius), lat: String(center.lat), lon: String(center.lon)});
  return `/api/flights?${params}`;
}
async function enrichIfNeeded(epoch) {
  if (!canPoll() || !current.length || detailInFlight) return;
  const now = Date.now();
  const newPlane = current.some(f => !meta.has(k(f)));
  if (now - lastDetailAttempt < (newPlane ? NEW_PLANE_METADATA_MS : METADATA_MS)) return;
  lastDetailAttempt = now;
  detailInFlight = true;
  detailAbort = new AbortController();
  try {
    const response = await fetch('/api/flight-metadata', {
      method:'POST',cache:'no-store',signal:detailAbort.signal,
      headers:{'content-type':'application/json'},
      body:JSON.stringify({aircraft:current.slice(0,12).map(f=>({hex:f.hex,registration:f.registration,flight:f.flight,model:f.model}))})
    });
    if (!response.ok) return;
    const data = await response.json();
    if (epoch !== requestEpoch || !canPoll()) return;
    for (const f of data.flights || []) {
      const previous=meta.get(k(f))||{};
      meta.set(k(f), { ...previous,
        registration:f.registration||previous.registration, model:f.model||previous.model,
        year_built:f.year_built??previous.year_built, operator:f.operator||previous.operator,
        airline_iata:f.airline_iata||previous.airline_iata,
        from:f.from||previous.from||null, to:f.to||previous.to||null,
        route_status:f.route_status||previous.route_status,
        route_source:f.route_source||previous.route_source,
        route_plausible:f.route_plausible??previous.route_plausible,
        photo:f.photo||previous.photo, photo_fallback:f.photo_fallback||previous.photo_fallback,
        photo_status:(f.photo||previous.photo)?'found':(f.photo_status||previous.photo_status),
      });
    }
    // Ograniczamy pamięć tabletu po wielu godzinach pracy.
    if (meta.size > 250) meta = new Map([...meta].slice(-150));
    paintCards(true);
    void enrichAirports();
  } catch { /* dane pozycyjne będą działać niezależnie od metadanych */ }
  finally {
    detailInFlight = false;
    // Jeśli połączenia Cloudflare → Planespotters są blokowane, sprawdź
    // bezpośrednio w przeglądarce tabletu. Nie dotyka to płatnego FR24.
    void browserPhotoFallback(epoch);
  }
}
// Awaryjny odczyt zdjęć w przeglądarce (CORS Planespotters.net).
// Zdjęcia tylko po konkretnym hex/rejestracji, z zachowaniem atrybucji.
const photoDirectAttempts = new Map();
let photoDirectBusy = false;
let photoDirectBlockedUntil = 0;
function planespotterLink(value){
  try{
    const u=new URL(String(value||''));
    return u.protocol==='https:'&&['planespotters.net','plnspttrs.net']
      .some(d=>u.hostname===d||u.hostname.endsWith('.'+d))?u.href:null;
  }catch{return null;}
}
async function directPhoto(plane){
  const hex=String(plane.hex||'').trim().toUpperCase().replace(/^~/,'');
  const reg=String(plane.registration||'').trim().toUpperCase();
  const urls=[
    /^[A-F0-9]{6}$/.test(hex)?'https://api.planespotters.net/pub/photos/hex/'+encodeURIComponent(hex):null,
    /^[A-Z0-9-]{3,15}$/.test(reg)?'https://api.planespotters.net/pub/photos/reg/'+encodeURIComponent(reg):null
  ].filter(Boolean);
  for(const url of urls){
    try{
      const response=await fetch(url,{mode:'cors',signal:AbortSignal.timeout(7000)});
      if(response.status===403||response.status===429)return {blocked:true};
      if(!response.ok)continue;
      const data=await response.json();
      const p=data?.photos?.[0];
      const thumbnail=planespotterLink(p?.thumbnail_large?.src||p?.thumbnail?.src);
      const link=planespotterLink(p?.link);
      if(thumbnail&&link){
        const photographer=typeof p.photographer==='object'?p.photographer?.name:p.photographer;
        const photo={thumbnail,link,source:'Planespotters.net',photographer:photographer||'Autor'};
        const small=planespotterLink(p?.thumbnail?.src);
        return {photo,photo_fallback:small&&small!==thumbnail?{...photo,thumbnail:small}:null};
      }
    }catch{ /* brak CORS lub chwilowy błąd; nie blokuj radaru */ }
  }
  return null;
}
async function browserPhotoFallback(epoch){
  if(photoDirectBusy||!canPoll()||epoch!==requestEpoch||Date.now()<photoDirectBlockedUntil)return;
  const now=Date.now();
  const photoKey=f=>{
    const hex=String(f.hex||'').replace(/^~/,'').toUpperCase();
    const reg=String(f.registration||'').trim().toUpperCase();
    return /^[A-F0-9]{6}$/.test(hex)?hex:/^[A-Z0-9-]{3,15}$/.test(reg)?'reg:'+reg:'';
  };
  const candidates=current.filter(f=>{
    const key=photoKey(f),m=meta.get(k(f))||{};
    // Jedna zapasowa próba również przy „brak zdjęcia”: pozwala wychwycić
    // błędny pusty wynik cache z Cloudflare, bez nieustannego odpytywania.
    return Boolean(key)&&!m.photo&&now>(photoDirectAttempts.get(key)||0);
  }).slice(0,4); // maksymalnie 4 maszyny, 2 równoległe próby
  if(!candidates.length)return;
  photoDirectBusy=true;
  let index=0,changed=false;
  await Promise.all(Array.from({length:Math.min(2,candidates.length)},async()=>{
    while(index<candidates.length){
      const plane=candidates[index++];
      const key=photoKey(plane);
      const noPhoto=meta.get(k(plane))?.photo_status==='not_found';
      photoDirectAttempts.set(key,Date.now()+(noPhoto?60:10)*60_000);
      const result=await directPhoto(plane);
      if(result?.blocked){
        photoDirectBlockedUntil=Date.now()+10*60_000;
        break;
      }
      if(result?.photo && epoch===requestEpoch && current.some(f=>k(f)===k(plane))){
        const previous=meta.get(k(plane))||{};
        meta.set(k(plane),{...previous,...result,photo_status:'found'});
        changed=true;
      }
    }
  }));
  photoDirectBusy=false;
  if(changed&&epoch===requestEpoch&&canPoll())paintCards(true);
}
async function enrichAgeIfNeeded(epoch) {
  if (!canPoll() || ageBusy) return;
  // Szybkie wyszukanie ICAO24; osobne API nie korzysta z płatnych źródeł.
  const candidates = current.filter(f => !f.year_built)
    .map(f => ({hex:String(f.hex || '').replace(/^~/,'').toUpperCase(),
      registration:String(f.registration || '').trim().toUpperCase()}))
    .filter(f => /^[A-F0-9]{6}$/.test(f.hex) && !ageRecords.has(f.hex));
  const unique = [...new Map(candidates.map(f => [f.hex, f])).values()].slice(0, 8);
  if (!unique.length) return;
  ageBusy = true;
  try {
    for (const candidate of unique) {
      const {hex,registration}=candidate;
      if (epoch !== requestEpoch || document.hidden) break;
      // Nie wykonujemy równoległych serii zapytań o wiek.
      let entry = {year_built:null, age_years:null,source:null,status:'not_found',checked_at:Date.now()};
      try {
        const params = new URLSearchParams({hex});
        if (registration) params.set('registration',registration);
        const response = await fetch(`/api/aircraft-age?${params}`, {cache:'no-store'});
        if (response.ok) {
          const data = await response.json();
          entry = {year_built:data.year_built ?? null,age_years:data.age_years ?? null,
            status:data.status || 'not_found',source:data.source ?? null,checked_at:Date.now()};
        } else entry.status='lookup_error';
      } catch { /* brak danych - ponowna próba innego dnia */ }
      if (epoch !== requestEpoch) break;
      ageRecords.set(hex, entry);
      if (ageRecords.size > 300) {
        const oldest = ageRecords.keys().next().value;
        ageRecords.delete(oldest);
      }
      try {localStorage.setItem('radar-aircraft-age-v3', JSON.stringify(Object.fromEntries(ageRecords)));} catch {}
      // Dotykamy tylko kart, nie pobieramy ponownie zdjęć ani tras.
      if (current.some(f => String(f.hex || '').toUpperCase() === hex)) paintCards(true);
    }
  } finally { ageBusy = false; }
}
async function enrichAirports() {
  if (!canPoll() || airportLookupBusy) return;
  const codes = new Set();
  for (const plane of current) {
    const f = merged(plane);
    for (const a of [f.from, f.to]) {
      const code = String(a?.code || '').trim().toUpperCase();
      if (!/^[A-Z]{3,4}$/.test(code)) continue;
      const existing = airportDirectory.get(code);
      // Pobierz nazwę i kod kraju, gdy nie są znane w żadnej bazie.
      if ((!a.name || !a.country_iso3) && (!existing?.name || !existing?.country_iso3) &&
          (!airportLookupAt.has(code) || Date.now() - airportLookupAt.get(code) > 3600000)) codes.add(code);
    }
  }
  const batch = [...codes].slice(0, 12);
  if (!batch.length) return;
  airportLookupBusy = true;
  for (const code of batch) airportLookupAt.set(code, Date.now());
  try {
    const r = await fetch('/api/airports?codes='+encodeURIComponent(batch.join(',')), {cache:'no-store'});
    if (!r.ok) return;
    const json = await r.json();
    let updated = false;
    for (const [code, entry] of Object.entries(json.airports || {})) {
      if (entry?.name && /^[A-Z]{3,4}$/.test(code)) {
        airportDirectory.set(code, {name:entry.name, country_iso3:entry.country_iso3 || null});
        updated = true;
      }
    }
    if (updated) {
      try {localStorage.setItem('radar-airport-directory-v1',JSON.stringify(Object.fromEntries(airportDirectory)));} catch {}
      paintCards(true);
    }
  } catch { /* Niewykryte lotnisko pozostaje z kodem, bez zgadywania nazwy. */ }
  finally { airportLookupBusy = false; }
}


// Włącznik działa per przeglądarka i jest zsynchronizowany z innymi kartami
// otwartymi na tym samym tablecie. Serwer niezależnie blokuje godziny 00–06.
const POWER_KEY='radar-zaborow-power-v20';
let powerOn=true;
try {powerOn=localStorage.getItem(POWER_KEY)!=='off';} catch{}
const polishHour = new Intl.DateTimeFormat('en-GB', {timeZone:'Europe/Warsaw', hour:'2-digit',hourCycle:'h23'});
const nightNow = () => Number(polishHour.format(new Date())) < 6;
const canPoll = () => powerOn && !nightNow() && !document.hidden;
function showPowerState() {
  const offNight=nightNow(), stopped=!powerOn || offNight;
  const btn=el('radarPower');
  btn.textContent=powerOn?'⏸ Wyłącz radar':'▶ Włącz radar';
  btn.classList.toggle('off',!powerOn);
  btn.setAttribute('aria-pressed',String(powerOn));
  if(stopped) {
    el('status').textContent=offNight?'🌙 Przerwa 00:00–06:00':'⏸ Radar wyłączony';
    el('status').className='pill';
    el('refreshInfo').textContent=offNight?'Noc: 0 zapytań API':'Stop: 0 zapytań API';
    el('flights').innerHTML=`<div class="pauseNotice">${offNight?'Przerwa nocna: 00:00–06:00 (czas Polski)':'Radar zatrzymany ręcznie'}<br>Nie pobieramy danych lotów.</div>`;
  }
}
function stopFetching() {
  clearAutoRouteTimer();
  requestEpoch++;
  clearTimeout(timer);timer=null;
  restartAfterFlight = false;
  if(positionAbort) positionAbort.abort();
  if(detailAbort) detailAbort.abort();
  current=[];meta.clear();cardKeys='';positionsReceivedMs=0;lastDataStale=false;
  el('count').textContent='0';el('nearCount').textContent='0';el('allCount').textContent='0';
  radarPoints();showPowerState();
}
let lastNight=nightNow();
function updatePower() {
  const isNight=nightNow();
  if(isNight!==lastNight){lastNight=isNight;if(isNight)stopFetching();else if(powerOn)void pollPositions();}
  if(!powerOn || isNight)showPowerState();
}
el('radarPower').addEventListener('click',()=>{
  powerOn=!powerOn;
  try{localStorage.setItem(POWER_KEY,powerOn?'on':'off')}catch{}
  if(!powerOn || nightNow()) stopFetching();
  else {showPowerState();if(positionInFlight)restartAfterFlight=true;void pollPositions();}
});
window.addEventListener('storage',(e)=>{
  if(e.key!==POWER_KEY)return;
  const next=e.newValue!=='off';if(next===powerOn)return;
  powerOn=next;if(!powerOn || nightNow())stopFetching();else {showPowerState();if(positionInFlight)restartAfterFlight=true;void pollPositions();}
});
// Automat FR24 uzupełnia TYLKO trasy, nigdy pozycje. Wymaga odrębnej zgody
// dostawcy + centralnego, dziennego limitu w D1. Bez nich ZERO żądań FR24.
const AUTO_KEY = 'radar-fr24-auto-optout-v21_1';
let autoPreferred = true; // domyślnie automat, bez ręcznego włączania przy każdej wizycie
try { autoPreferred = localStorage.getItem(AUTO_KEY) !== 'off'; } catch {}
let autoReady = false;
let autoReason = 'Sprawdzam konfigurację FR24…';
let autoFetchError = ''; // Błąd ostatniego zapytania o trasę; nigdy nie ukrywaj go w UI.
let autoDailySpent = 0;
let autoDailyLimit = 0;
let autoLastStatus = 0;
let autoPending = false;
let autoNextAttempt = 0;
let autoRouteTimer = null;
const AUTO_ROUTE_MIN_INTERVAL_MS = 180000; // nie częściej niż dotychczasowe odczyty ADS-B (~180 s)
let routeState = new Map();
function clearAutoRouteTimer(){
  clearTimeout(autoRouteTimer);
  autoRouteTimer=null;
}
function scheduleAutoRoutes(epoch, extraDelay=0){
  clearAutoRouteTimer();
  if(lastDataStale||!autoPreferred||!autoReady||!canPoll()||!current.length)return;
  const delay=Math.max(0,extraDelay,autoNextAttempt-Date.now());
  autoRouteTimer=setTimeout(()=>{
    autoRouteTimer=null;
    if(epoch===requestEpoch)void autoRoutesIfNeeded(epoch);
  },delay);
}
function renderSourceMode(){
  const active = autoPreferred && autoReady;
  el('fr24Source').classList.toggle('selected', active);
  el('fr24Source').setAttribute('aria-pressed',String(autoPreferred));
  el('fr24Source').textContent = !autoPreferred ? 'FR24: PAUZA'
     : active ? 'FR24: AUTO ✓' : 'FR24: NIEDOSTĘPNE';
  el('fr24Source').title = !autoPreferred ? 'Automatyczne pobieranie tras wyłączone na tym tablecie'
     : active ? 'Automatyczne sprawdzanie nowych tras FR24. Kliknij, aby zatrzymać.'
     : autoReason;
  el('creditsCheck').disabled = false;
  el('creditsUsed').textContent = `FR24 auto: ${autoDailySpent}/${autoDailyLimit||'—'} kr.`;
  el('creditsUsed').title = 'Szacunkowe dzienne zużycie automatycznego sprawdzania tras FR24; nie jest to saldo konta';
  el('creditsLeft').textContent = !autoPreferred ? 'Pauza lokalna'
    : !autoReady ? autoReason
    : autoFetchError ? autoFetchError : 'Tryb automatyczny';
  el('creditsLeft').title = 'Stan automatu FR24, nie raport całego konta';
  renderCenter();
}
function autoRouteIdentity(f){
  const hex=String(f.hex||'').trim().toUpperCase().replace(/^~/,'');
  return [String(f.flight||'').trim().toUpperCase(),/^[A-F0-9]{6}$/.test(hex)?hex:''].join('|');
}
async function refreshAutoStatus(force=false){
  if(!force && Date.now()-autoLastStatus<10*60_000)return;
  autoLastStatus=Date.now();
  try{
    const response=await fetch('/api/fr24-auto', {cache:'no-store'});
    if(!response.ok)throw Error('HTTP '+response.status);
    const data=await response.json();
    autoReady=Boolean(data.enabled);
    autoReason=String(data.reason||'Brak uprawnienia lub zabezpieczenia');
    if (!autoReady) autoFetchError = '';
    autoDailySpent=Number(data.daily_used)||0;
    autoDailyLimit=Number(data.daily_budget)||0;
  }catch{autoReady=false;autoReason='Nie udało się sprawdzić FR24 auto';}
  renderSourceMode();
  if (current.length) paintCards(true);
  // Konfiguracja FR24 często dociera PO pierwszym zestawie pozycji.
  // Wtedy uruchom automatyczne trasy bez ręcznego „Odśwież”.
  scheduleAutoRoutes(requestEpoch);
}
el('fr24Source').addEventListener('click',()=>{
  autoPreferred=!autoPreferred;
  try{localStorage.setItem(AUTO_KEY,autoPreferred?'on':'off')}catch{}
  renderSourceMode();
  if (current.length) paintCards(true);
  if(!autoPreferred)clearAutoRouteTimer();
  else void refreshAutoStatus(true);
});
el('creditsCheck').addEventListener('click',()=>{void refreshAutoStatus(true);});
async function autoRoutesIfNeeded(epoch){
  if(lastDataStale||epoch!==requestEpoch||!autoPreferred||!autoReady||!canPoll()||autoPending)return;
  // Gdy sprawdzamy strefę co sekundę, nie resetuj już ustawionego timera.
  if(Date.now()<autoNextAttempt){if(!autoRouteTimer)scheduleAutoRoutes(epoch);return;}
  const now=Date.now();
  // Korzystaj z pozycji widocznych na radarze, nie z przestarzałej odległości
  // ze zrzutu ADS-B. Pozycje pomiędzy odczytami są oznaczoną prognozą.
  const needs=visiblePredictions(now).filter(f=>{
    const id=autoRouteIdentity(f),prev=routeState.get(id)||0;
    // Trasy dla wszystkich widocznych samolotów w ustawionym zasięgu radaru.
    return /^[A-Z0-9]{3,10}$/.test(String(f.flight||''))
      && !f.from && !f.to && !meta.get(k(f))?.from && !meta.get(k(f))?.to
      && now>prev;
  }).slice(0,3); // Trzy callsigny w jednym zapytaniu: limit=6 chroni przed wypieraniem wyników.
  if(!needs.length)return;
  clearAutoRouteTimer();
  autoPending=true;
  const selectedIds=needs.map(autoRouteIdentity);
  try{
    const response=await fetch('/api/fr24-auto',{
      method:'POST',cache:'no-store',headers:{'content-type':'application/json'},
      body:JSON.stringify({aircraft:needs.map(f=>({callsign:f.flight,hex:f.hex,registration:f.registration}))})
    });
    const data=await response.json();
    if(!response.ok){
      autoFetchError = String(data?.error || data?.detail || 'HTTP ' + response.status);
      autoNextAttempt = Date.now()+10*60_000;
      return;
    }
    autoFetchError = '';
    autoDailySpent=Number(data.daily_used)||0;
    autoDailyLimit=Number(data.daily_budget)||autoDailyLimit;
    const deferred=Boolean(data.deferred);
    if(deferred){
      autoNextAttempt=Date.now()+Math.max(30,Number(data.retry_seconds)||60)*1000;
    }else{
      // Ogranicz częstość zapytań płatnych do rytmu dotychczasowego ADS-B.
      autoNextAttempt=Date.now()+Math.max(AUTO_ROUTE_MIN_INTERVAL_MS,
        Math.max(30,Number(data.next_request_seconds)||45)*1000);
    }
    const byId=new Map((data.routes||[]).map(r=>[String(r.callsign||'').toUpperCase()+'|'+String(r.hex||'').toUpperCase(),r]));
    for(let i=0;i<needs.length;i++){
      const f=needs[i], id=selectedIds[i], found=byId.get(id);
      // Przy odroczeniu część tras może pochodzić z bezpłatnego cache D1.
      // Nie zapisuj negatywnego wyniku dla lotów, które jeszcze czekają na FR24.
      if(deferred && !(found?.from||found?.to))continue;
      routeState.set(id,Date.now()+(found?.from||found?.to?45:15)*60_000);
      if(epoch!==requestEpoch||!canPoll())continue;
      if(!found || !(found.from||found.to)){
        const prev=meta.get(k(f))||{};
        meta.set(k(f),{...prev,route_status:'fr24_unavailable',route_lookup_status:found?.lookup_status||'unknown'});
        continue;
      }
      const prev=meta.get(k(f))||{};
      meta.set(k(f),{...prev,
        from:found.from||prev.from||null,to:found.to||prev.to||null,
        flight_number:found.flight_number||prev.flight_number||null,
        route_source:'Flightradar24 API',route_status:'bieżący rejs (FR24)'});
    }
    if(epoch===requestEpoch && canPoll()){
      cardKeys='';paintCards(true);void enrichAirports();
    }
  }catch{
    autoFetchError = 'Błąd połączenia z modułem tras';
    autoNextAttempt = Date.now()+5*60_000;
  }
  finally{
    autoPending=false;
    renderSourceMode();
    if (epoch===requestEpoch && canPoll()) paintCards(true);
    // Po deferred lub po pierwszej partii 3 lotów ponów automatycznie.
    // Nie wymuszamy ponownego pobrania pozycji ADS-B.
    if(epoch===requestEpoch)scheduleAutoRoutes(epoch);
  }
}
async function pollPositions() {
  clearTimeout(timer);
  if (!canPoll()) {showPowerState();return;}
  // Przy już trwającym zapytaniu nie wykonuj drugiego płatnego odczytu.
  // Zmiana środka lub ponowne włączenie ustawi restartAfterFlight.
  if (positionInFlight) return;
  const epoch = requestEpoch;
  const serial = ++pollSerial;
  const controller = new AbortController();
  positionAbort = controller;
  positionInFlight = true;
  let next = idleMs;
  el('status').textContent = 'Aktualizacja…';
  try {
    const res = await fetch(apiUrl(), { cache:'no-store', signal:controller.signal });
    const data = await res.json();
    if (!res.ok) {
      const failure=new Error(data.detail || data.error || `HTTP ${res.status}`);
      failure.retrySeconds=Math.min(86400,Math.max(0,Number(data.retry_seconds)||0));
      throw failure;
    }
    if (epoch !== requestEpoch || serial !== pollSerial || !canPoll()) return;
    if(data.paused){stopFetching();return;}
    updateVisuals(data);
    next=Math.max(pollingInterval(),lastDataStale?Math.min(86400,Number(data.retry_seconds)||180)*1000:0);
    if(lastDataStale){
      el('status').textContent='⚠ Źródła ADS-B chwilowo niedostępne · ostatnie dane';
      el('status').className='pill bad';
      clearAutoRouteTimer(); // brak płatnego FR24 dla nieaktualnych pozycji
    }else{
      el('status').textContent='● Radar działa · '+(data.source||'ADS-B');
      el('status').className='pill';
      void enrichIfNeeded(epoch);
      void enrichAgeIfNeeded(epoch);
      void autoRoutesIfNeeded(epoch);
      void enrichAirports();
    }
  } catch (error) {
    if (epoch !== requestEpoch || serial !== pollSerial || error.name === 'AbortError') return;
    // Nie usuwaj działającej listy po jednorazowym błędzie ADSB.lol.
    // Wszystkie zachowane pozycje są wyraźnie oznaczone jako archiwalne.
    lastDataStale=true;
    clearAutoRouteTimer();
    next=Math.max(idleMs,providerMinimumMs,60000,Math.min(86400,Number(error.retrySeconds)||0)*1000);
    el('status').textContent='⚠ ADS-B: '+String(error.message||'brak połączenia');
    el('status').className='pill bad';
    el('refreshInfo').textContent='Ponowna próba za '+Math.ceil(next/60000)+' min · pozycje nieaktualne';
    el('refreshInfo').className='speed';
    if(current.length){
      const visible=visiblePredictions();
      updateVisibleCounts(visible);
      radarPoints(visible);
      paintCards(true,visible);
      if(!el('time').textContent.includes('NIEAKTUALNE'))el('time').textContent+=' · NIEAKTUALNE';
    }else{
      el('flights').innerHTML='<div class="empty">Błąd pobierania danych: '+escapeHtml(error.message)
        +'. Ponowna próba za '+Math.ceil(next/60000)+' min.</div>';
    }
  } finally {
    positionInFlight = false;
    if(positionAbort === controller) positionAbort = null;
    if(!canPoll()){restartAfterFlight=false;return;}
    if(restartAfterFlight){
      restartAfterFlight=false;
      schedule(0); // wymuszony nowy środek / powrót po przerwaniu
    } else if(epoch === requestEpoch && serial === pollSerial) schedule(next);
  }
}
function applySettings(newRadius, newCenter, newActiveMs, newIdleMs) {
  const changedArea = radius !== newRadius || Math.abs(center.lat-newCenter.lat)>1e-7 || Math.abs(center.lon-newCenter.lon)>1e-7;
  radius = newRadius;
  center = newCenter;
  activeMs = newActiveMs;
  idleMs = newIdleMs;

  el('settingsError').textContent = '';
  el('radiusInput').value = String(radius);
  el('latitudeInput').value = formatCoord(center.lat);
  el('longitudeInput').value = formatCoord(center.lon);
  el('activeIntervalInput').value = String(activeMs / 1000);
  el('idleIntervalInput').value = String(idleMs / 1000);
  
  renderCenter();
  try {
    localStorage.setItem('radar-zaborow-radius', String(radius));
    localStorage.setItem('radar-zaborow-lat', String(center.lat));
    localStorage.setItem('radar-zaborow-lon', String(center.lon));
    localStorage.setItem('radar-zaborow-active-seconds-v22', String(activeMs / 1000));
    localStorage.setItem('radar-zaborow-idle-seconds-v22', String(idleMs / 1000));

  } catch {}
  if (!changedArea) {
    const currentInterval = pollingInterval();
    el('refreshInfo').textContent = `Sprawdzanie ADS-B co ${currentInterval/1000} s`
      +(sourceRefreshMs>currentInterval?` · ${positionSource}: dane ≥${sourceRefreshMs/1000} s`:'');
    renderCenter();
    // Zmiana interwału nie rozpoczyna nowego płatnego zapytania, a jedynie
    // planuje następne. Żadne dodatkowe timery nie zostają w tle.
    if(!positionInFlight) schedule(currentInterval);
    return;
  }
  clearAutoRouteTimer();
  requestEpoch++;
  cardKeys = '';
  current = [];
  positionsReceivedMs = 0;
  lastDataStale=false;
  meta.clear();
  routeState.clear();
  photoDirectAttempts.clear();
  lastDetailAttempt = 0;
  if (positionInFlight) restartAfterFlight=true;
  if (positionAbort) positionAbort.abort();
  if (detailAbort) detailAbort.abort();
  el('flights').innerHTML = '<div class="empty">Pobieranie danych dla nowego środka radaru…</div>';
  el('count').textContent = '—';
  el('nearCount').textContent = '—';
  el('allCount').textContent = '—';
  el('radiusInfo').textContent = `Promień: ${radius.toLocaleString('pl-PL')} km (poziomo)`;
  radarPoints();
  if(canPoll())void pollPositions();else showPowerState();
}
el('settingsToggle').addEventListener('click', () => {
  const form = el('settingsForm');
  const expanded = form.hidden;
  form.hidden = !expanded;
  el('settingsToggle').setAttribute('aria-expanded', String(expanded));
  el('settingsToggle').textContent = expanded ? '⚙ Ukryj ustawienia' : '⚙ Ustawienia';
});
el('settingsForm').addEventListener('submit', event => {
  event.preventDefault();
  const rawRadius = el('radiusInput').value.trim().replace(',', '.');
  const newRadius = Number(rawRadius);
  const lat = parseCoord(el('latitudeInput').value, 90);
  const lon = parseCoord(el('longitudeInput').value, 180);
  const rawInterval = el('activeIntervalInput').value.trim();
  const rawIdle = el('idleIntervalInput').value.trim();
  const interval = Number(rawInterval);
  const idle = Number(rawIdle);

  if (!/^\d+(?:\.\d{1,2})?$/.test(rawRadius) || !goodRadius(newRadius)) {
    el('settingsError').textContent = 'Podaj promień 1–200 km (np. 12,5).';
  } else if (lat === null || lon === null) {
    el('settingsError').textContent = 'Nieprawidłowe współrzędne. Podaj stopnie dziesiętne lub stopnie, minuty i sekundy.';
  } else if (!/^\d+$/.test(rawInterval) || !goodInterval(interval)
    || !/^\d+$/.test(rawIdle) || !goodInterval(idle)
    ) {
    el('settingsError').textContent = 'ADS-B: 30–900 s; animacja co 1 s.';
  } else {
    applySettings(newRadius, {lat, lon}, interval * 1000, idle * 1000);
  }
});
function selectCenter(c) {
  el('latitudeInput').value = formatCoord(c.lat);
  el('longitudeInput').value = formatCoord(c.lon);
  el('settingsForm').requestSubmit();
}
el('restoreCenter').addEventListener('click', () => selectCenter(CENTERS.Zaborów));
el('centerApartment').addEventListener('click', () => selectCenter(CENTERS.Mieszkanie));
el('centerWork').addEventListener('click', () => selectCenter(CENTERS.Praca));
el('refresh').addEventListener('click', () => {
  if(!canPoll()){showPowerState();return;}
  clearTimeout(timer);
  void pollPositions();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearTimeout(timer);
    clearAutoRouteTimer();
    if (positionAbort) positionAbort.abort();
    if (detailAbort) detailAbort.abort();
    } else {
    if(canPoll()){
      if(positionInFlight)restartAfterFlight=true;
      void pollPositions();
    } else showPowerState();
  }
});
// Zegar i predykcja pracują lokalnie; nie wywołują żadnych API.
updateClock();
setInterval(() => {
  updateClock();
  updatePower();
  if (canPoll() && positionsReceivedMs && current.length) {
    const visible = visiblePredictions();
    updateVisibleCounts(visible);
    radarPoints(visible);
    paintCards(false, visible);
    // Przy dłuższych odstępach ADS-B lista lotów zmienia się też w wyniku
    // prognozowania. Trasy próbujemy ustalać dla wszystkich widocznych lotów.
    // Sam timer nie zużywa kredytów: serwer nadal kontroluje budżet i cache.
    if (!lastDataStale && autoPreferred && autoReady && !autoPending
        && visible.some(f => /^[A-Z0-9]{3,10}$/.test(String(f.flight||'')))) {
      void autoRoutesIfNeeded(requestEpoch);
    }
  }
}, ANIMATION_MS);
radarPoints();
// Tylko status licznika w D1; samo sprawdzenie nie pobiera kredytów FR24.
setInterval(() => {if(canPoll())void refreshAutoStatus();}, 60_000);
renderSourceMode();
void refreshAutoStatus(true);
if(canPoll())void pollPositions();else showPowerState();
