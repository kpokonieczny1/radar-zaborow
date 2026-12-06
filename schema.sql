-- Uruchom RAZ w Cloudflare D1 -> Console po stworzeniu bazy RadarZaborow.
CREATE TABLE IF NOT EXISTS radar_fr24_budget (
  day TEXT PRIMARY KEY, spent INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS radar_fr24_routes (
  route_key TEXT PRIMARY KEY, data_json TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_radar_routes_expiry ON radar_fr24_routes(expires_at);
-- W razie potrzeby wyczyść archiwum: DELETE FROM radar_fr24_routes WHERE expires_at < unixepoch();
