import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {onRequestGet as routeStatus, onRequestPost as routeRequest} from '../functions/api/fr24-auto.js';

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('HTML loads one external stylesheet and script', () => {
  const html = source('index.html');
  assert.match(html, /radar\.css\?v=22\.0/);
  assert.match(html, /radar\.js\?v=22\.0/);
  assert.doesNotMatch(html, /<style\b|<script>/);
});

test('frontend parses, asks only ADS-B for positions and selects near flights for routes', () => {
  const js = source('assets/radar.js');
  assert.doesNotThrow(() => new Function(js));
  assert.match(js, /fetch\(apiUrl\(\)/);
  assert.doesNotMatch(js, /sourceMode|fr24Pin|changeMode\(/);
  assert.match(js, /Number\.isFinite\(f\.km\) && f\.km <= 10/);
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
