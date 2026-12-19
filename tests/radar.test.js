import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {onRequestGet as routeStatus, onRequestPost as routeRequest} from '../functions/api/fr24-auto.js';
import {matchRoute, estimateCredits} from '../functions/api/fr24-match.js';

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('HTML loads one external stylesheet and script', () => {
  const html = source('index.html');
  assert.match(html, /radar\.css\?v=\d+\.\d+/);
  assert.match(html, /radar\.js\?v=\d+\.\d+/);
  assert.doesNotMatch(html, /<style\b|<script>/);
});

test('frontend parses, uses ADS-B positions and considers all visible flights for routes', () => {
  const js = source('assets/radar.js');
  assert.doesNotThrow(() => new Function(js));
  assert.match(js, /fetch\(apiUrl\(\)/);
  assert.doesNotMatch(js, /sourceMode|fr24Pin|changeMode\(/);
  assert.doesNotMatch(js, /return Number\.isFinite\(f\.km\) && f\.km <= 10/);
  assert.match(js, /const needs=visiblePredictions\(now\)\.filter/);
  assert.ok(js.includes("visible.some(f => /^[A-Z0-9]{3,10}$/.test(String(f.flight||''))"));
  assert.match(js, /if\(!autoRouteTimer\)scheduleAutoRoutes\(epoch\)/);
  assert.match(js, /ROUTE_LOOKUP_MESSAGES/);
});

test('OpenSky is removed; both ADS-B providers remain', () => {
  const code = source('functions/api/flights.js');
  assert.doesNotMatch(code, /OpenSky|OPENSKY/);
  assert.match(code, /opendata\.adsb\.fi/);
  assert.match(code, /api\.adsb\.lol/);
});

test('FR24 remains fail-closed without explicit provider permission', async () => {
  const env = {FR24_AUTO_ROUTES_ENABLED:'yes',FR24_API_TOKEN:'test-only'};
  const get = await routeStatus({env});
  assert.equal(get.status, 200);
  const state = await get.json();
  assert.equal(state.enabled, false);
  assert.match(state.reason, /zgoda/i);
  const post = await routeRequest({env,request:new Request('https://radar.invalid/api/fr24-auto',{method:'POST'})});
  assert.equal(post.status, 403);
});

test('live flight with matching aircraft provides origin and destination', () => {
  const identity={callsign:'LOT123',hex:'48ABCD',registration:'SP-LAB'};
  const now=Date.now();
  const result=matchRoute(identity,[{
    callsign:'LOT123',hex:'48ABCD',reg:'SP-LAB',flight_ended:false,
    last_seen:new Date(now-2*60_000).toISOString(),
    origin_icao:'EDDF',destination_icao:'EPWA',flight:'LO123'
  }],now);
  assert.equal(result.lookup_status,'matched');
  assert.equal(result.from.code,'EDDF');
  assert.equal(result.to.code,'EPWA');
});

test('diagnostic distinguishes unmatched ICAO identity from missing callsign', () => {
  const a={callsign:'LOT123',hex:'48ABCD',registration:'SP-LAB'};
  const records=[{callsign:'LOT123',hex:'48FFFF',reg:'SP-LAB',flight_ended:false}];
  assert.equal(matchRoute(a,records).lookup_status,'hex_mismatch');
  assert.equal(matchRoute({...a,callsign:'LOT999'},records).lookup_status,'callsign_missing');
});

test('historical flight_ended string is not displayed as live, billed correctly', () => {
  const a={callsign:'LOT123',hex:'48ABCD',registration:'SP-LAB'};
  const hist={callsign:'LOT123',hex:'48ABCD',reg:'SP-LAB',flight_ended:'true',
    origin_icao:'EDDF',destination_icao:'EPWA'};
  assert.equal(matchRoute(a,[hist]).lookup_status,'flight_ended');
  assert.equal(estimateCredits([hist,{flight_ended:'false'}]),3);
});

test('empty ADS-B snapshot replaces the initial waiting message', () => {
  const js = source('assets/radar.js');
  const start = js.indexOf('function paintCards(');
  const end = js.indexOf('function updateVisuals(', start);
  assert.ok(start >= 0 && end > start);
  const code = js.slice(start, end);
  const list = {
    innerHTML: '<div class="empty">Oczekiwanie na dane ADS-B…</div>',
    querySelector(selector) {
      return selector === '[data-empty-state="no-flights"]' && this.innerHTML.includes('data-empty-state="no-flights"') ? {} : null;
    },
    querySelectorAll() { return []; }
  };
  const run = new Function('list', 'code',
    `const el = () => list;
     const k = x => x.hex;
     let cardKeys = '';
     const radius = 10;
     const visiblePredictions = () => [];
     const flightCard = () => '';
     const merged = x => x;
     const attachMediaErrors = () => {};
     eval(code);
     paintCards(false, []);
     return list.innerHTML;`);
  const result = run(list, code);
  assert.match(result, /Brak samolotów w promieniu 10 km/);
  assert.doesNotMatch(result, /Oczekiwanie na dane/);
});

test('fallback cache cannot suppress attempts to return to adsb.fi', () => {
  const code=source('functions/api/flights.js');
  const section=code.slice(code.indexOf('async function loadFreePositions('),code.indexOf('// Scalaj jednoczesne zapytania'));
  assert.ok(section.indexOf("getCache(ctx,'primary',a)") < section.indexOf('getAdsbFi('));
  assert.ok(section.indexOf('getAdsbFi(') < section.indexOf("getCache(ctx,'backup',a)"));
  assert.match(section,/source_refresh_seconds:180/);
  assert.match(section,/next_poll_seconds:30/);
  assert.doesNotMatch(section,/getCache\(ctx,'free',a\)/);
});

test('settings distinguish checking frequency from actual source freshness', () => {
  const js=source('assets/radar.js');
  const html=source('index.html');
  assert.match(js,/sourceRefreshMs = Math.max/);
  assert.match(js,/sourceRefreshMs>pollingInterval\(\)/);
  assert.match(html,/Sprawdzanie: brak lotów/);
  assert.match(html,/Sprawdzanie: są loty/);
});
