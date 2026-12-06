# Radar Zaborów 21.2 — radar hybrydowy ADS-B / FR24

## Zmiany 21.2\n\n- Ujednolicono numer wersji w tytule, interfejsie i modułach API.\n- Automat FR24 wysyła jeden callsign na zapytanie `flight-summary/light` z limitem do 3 rekordów, aby wyniki dla innych lotów nie wypierały oczekiwanego rejsu.\n- Puste wyniki zdjęć Planespotters.net są odświeżane po 10 minutach zamiast po 6 godzinach; znalezione fotografie nadal są zapamiętywane na 6 godzin.\n- Nie zmieniono źródeł pozycji (OpenSky / ADSB.lol), ograniczenia do 250 oszacowanych kredytów dziennie ani minimalnej przerwy 45 s między płatnymi zapytaniami.\n- Wdrożenie wymaga włączonego automatycznego publikowania z gałęzi `main` w Cloudflare Pages albo ręcznego wdrożenia.\n\n## Najważniejsze

- Radar **zawsze** odczytuje pozycje z OpenSky/ADSB.lol co 30/60 s (lub wolniej z rezerwowego źródła). Symbol porusza się co 1 s.
- FR24 **nie jest już ręcznym trybem pozycyjnym**. Jeśli warunki są spełnione, może automatycznie uzupełniać trasę nowego rejsu z `flight-summary/light`, bez klikania przy każdej wizycie.
- **Regulamin FR24, punkt 6.3.1, zabrania uzupełniania innych źródeł danych lotniczych FR24 bez odrębnego uprawnienia.** Dlatego implementacja jest **domyślnie zablokowana**. Nie ustawiaj `FR24_HYBRID_PERMISSION_GRANTED=yes`, dopóki nie uzyskasz zgody FR24 (najlepiej pisemnej) na ten sposób integracji.
- Bez zgody wszystko nadal działa w trybie OpenSky/ADSB.lol, ale trasy FR24 nie są pobierane, a kredyty FR24 pozostają nietknięte.
- D1 zapewnia globalny dzienny budżet (domyślnie 250 kredytów szacowanych) i globalną przerwę minimum 45 s między płatnymi zapytaniami. Warstwa FR24 nie działa, jeśli D1 jest niedostępne.
- D1 pamięta trasę 45 minut, pusty wynik przez 15 minut; szacunek budżetu to kredyty zużyte przez ten automat **danego dnia**, a NIE dokładne saldo FR24.
- Po kliknięciu FR24: AUTO ✓ można **ręcznie wstrzymać** tylko sprawdzanie tras FR24 na tablecie. Stan AUTO jest domyślnie włączony po każdym uruchomieniu, bez PIN-u.
- Przerwa nocna 00:00–06:00, ręczne zatrzymanie radaru, zdjęcia, zegar, mapa OSM, trzy lokalizacje i lotniska pozostają.

## Instalacja (po uzyskaniu zgody FR24)

1. Podmień w GitHub `index.html` i `functions/api/flights.js`, dodaj `functions/api/fr24-auto.js`; pozostałe funkcje API z ZIP możesz zachować/podmienić.
2. W Cloudflare -> D1 utwórz nową bazę, np. `radar-zaborow-db`. W zakładce Console uruchom zawartość `schema.sql` (obydwie instrukcje CREATE TABLE + indeks).
3. W Cloudflare Workers & Pages -> radar-zaborow -> Settings -> Bindings -> Add -> D1, dodaj bindowanie **`RADAR_DB`** do utworzonej bazy i wdroż ponownie projekt. Dokumentacja: https://developers.cloudflare.com/pages/functions/bindings/
4. W Settings -> Variables and Secrets dodaj (Production):
   - `FR24_AUTO_ROUTES_ENABLED=yes` — włączenie automatu.
   - `FR24_HYBRID_PERMISSION_GRANTED=yes` — **wyłącznie po otrzymaniu zgody na łączenie dostawców**.
   - `FR24_AUTO_DAILY_BUDGET=250` — limit oszacowanego zużycia **tego automatu** na dzień czasu polskiego.
   - `FR24_API_TOKEN` — istniejący sekret z FR24.
   - `OPENSKY_CLIENT_ID`, `OPENSKY_CLIENT_SECRET` — istniejące dane OpenSky.
5. **Zabezpiecz cały projekt logowaniem Cloudflare Access**, zanim uruchomisz automatyczne FR24 na publicznej witrynie. Inaczej każdy użytkownik mógłby wywołać publiczny endpoint aż do dziennego limitu.
6. Po wdrożeniu sprawdź `/api/fr24-auto` – bez kluczy i bez płatnych zapytań podaje stan usługi. Jeśli `enabled:true`, automat może rozpocząć pracę przy pojawieniu się samolotu.

**UWAGA**: `FR24_HYBRID_PERMISSION_GRANTED` jest deklaracją operatora, że ma wymagane uprawnienie. Nie służy obchodzeniu warunków licencji.

## Techniczne zasady oszczędzania kredytów

- FR24 `flight-summary/light` zwraca do 3 wyników w jednym zapytaniu (`limit=3`) i wymaga bieżącego zakresu ostatnich 24 godzin. Koszt wg dokumentacji: 1 kredyt za lot aktywny, 2 za zakończony niedawno, 1 za pustą odpowiedź.
- D1 **przed** każdym zapytaniem rezerwuje 6 kredytów, a po prawidłowej odpowiedzi koryguje ich szacunek według liczby zwróconych rekordów. Dzięki temu równoległe otwarcie kilku tabletów nie przekroczy budżetu utworzonego dla tego modułu, o ile opłaty FR24 odpowiadają taryfie dokumentacyjnej.
- Odrębne programy i stare wdrożenia korzystające z tego samego `FR24_API_TOKEN` nie podlegają temu licznikowi. Nie gwarantuje on ochrony całego konta.
- Prawidłowa pusta odpowiedź OpenSky nie uruchamia dodatkowego FR24 do ustalania pozycji. FR24 jest odpytywany tylko wtedy, gdy jest nieustalona trasa rzeczywiście widocznego lotu.
- Ponieważ nowe rekordy FR24 mogą być widoczne z opóźnieniem, dla części lotów trasa pozostanie nieznana. Kod nie przedstawia niezweryfikowanej trasy jako pewnej.

Źródła: https://www.flightradar24.com/terms-of-service , https://fr24api.flightradar24.com/docs/endpoints/flight-summary , https://fr24api.flightradar24.com/docs/credit-overview , https://developers.cloudflare.com/pages/functions/bindings/
