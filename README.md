# Radar Zaborów 21.9 — radar hybrydowy adsb.fi / ADSB.lol / FR24

## Zmiany 21.9

- **Główne pozycje: adsb.fi Open Data v3**: publiczny endpoint `https://opendata.adsb.fi/api/v3/lat/{lat}/lon/{lon}/dist/{nm}`, dane zgodne z parserem readsb/ADSB.lol (`ac`). Odczyty co **30 s przy wykrytych lotach** i **60 s bez wykrytych lotów**, z cache 28 s; osobne liczniki czasu blokady po błędach 403/429 i timeoutach.
- **Zapasowe pozycje: ADSB.lol** – przełączenie tylko gdy adsb.fi nie zwraca prawidłowej odpowiedzi; brak równoległego wywołania obu serwisów, nie przełączamy przy pustej, prawidłowej liście samolotów. Gdy radarem kieruje ADSB.lol, utrzymujemy odstęp ~180 s i cache 175 s.
- Gdy obaj dostawcy nie działają, pozostaje ostatni poprawny odczyt na maks. 10 min, jednoznacznie oznaczony jako **NIEAKTUALNE**, bez animacji i bez płatnych zapytań FR24 dla starych lotów.
- adsb.fi jest **wyłącznie do użytku osobistego, niekomercyjnego**, wymaga podania źródła i linku – stopka radaru zawiera aktywny link do https://adsb.fi/. Publiczny limit to **1 żądanie/s**. Przed wykorzystaniem radaru komercyjnie należy uzyskać zgodę operatora. Warunki: https://github.com/adsbfi/opendata/blob/main/README.md
- Nie zmieniono automatu tras FR24, jego D1 ani budżetu 250 szacowanych kredytów/dzień. Nie wracamy do OpenSky.
- **Weryfikacja po wdrożeniu:** numer 21.9, status `adsb.fi` przy dostępności nowego źródła; `ADSB.lol` tylko przy awarii. Jeśli Cloudflare otrzyma HTTP 403 od adsb.fi, zobaczymy właściwy komunikat o dostępie do obu źródeł.

## Zmiany 21.8

- Rozróżniamy faktyczny limit **ADSB.lol HTTP 429**, odmowę **HTTP 403** i błąd sieciowy/timeout. Wcześniej wszystkie błędy pośrednio oznaczano jako „przerwa po limicie”, nawet jeśli nie nastąpiło przekroczenie limitu.
- Przestrzegamy nagłówka `Retry-After` (liczba sekund lub data HTTP) i przekazujemy `retry_seconds` do interfejsu. Radar nie odpyta ponownie ADSB.lol przed zakończeniem zalecanej przerwy (z zastrzeżeniem, że wielu niezależnych odwiedzających może nadal korzystać z innych izolatów).
- W ramach pojedynczego izolatu Cloudflare równoczesne żądania o ten sam obszar są scalane do jednego zapytania ADSB.lol. Nie jest to globalna blokada we wszystkich centrach danych Cloudflare.
- Po pomyślnym zapytaniu zapamiętujemy **ostatni znany odczyt na maksymalnie 10 minut**. Przy czasowym błędzie API pokazujemy go z komunikatem `NIEAKTUALNE`, przygaszonymi ikonami i **bez dalszego szacowania ich ruchu**. Gdy nie ma jeszcze żadnego poprawnego odczytu, pokazujemy dokładny powód problemu i planowaną próbę.
- Na czas nieaktualnych danych automatyczne uzupełnianie tras FR24 jest wstrzymane, aby nie ponosić kosztów dla starych lotów.
- Nie zwiększamy częstotliwości żądań ADSB.lol ani płatnego FR24. Nadal obowiązuje istniejący dzienny limit 250 szacowanych kredytów FR24. Tryb OpenSky pozostaje wyłączony.
- Bez klucza ADSB.lol API udostępnia 500 żądań na dobę **na adres IP wyjściowy**. Ponieważ Cloudflare korzysta z IP infrastruktury chmurowej, limit może zostać osiągnięty również przez innych użytkowników współdzielących wyjście. Użycie własnego klucza `ADSBLOL_API_KEY` jest już obsługiwane przez backend i pozwala mieć własny limit; klucz musi być poprawnie dodany do Cloudflare Production jako secret. Dokumentacja: https://www.adsb.lol/docs/open-data/api .

## Zmiany 21.7

- **Trasy bez „Odśwież”:** po zakończeniu pobierania statusu FR24 AUTO radar sam inicjuje wyszukanie tras istniejących już na mapie. Po odroczeniu przez limit w D1 lub przy kolejnych partiach samolotów automatycznie planuje następne sprawdzenie, bez dodatkowego pobrania pozycji ADS-B.
- Zachowujemy konserwatywny odstęp **co najmniej 180 sekund między próbami zapytań FR24** po udanej odpowiedzi (oraz wszystkie zabezpieczenia D1, w tym 250 szacowanych kredytów/dzień). Nie zwiększamy częstotliwości odpłatnych zapytań względem poprzedniego cyklu ADSB.lol.
- **Zdjęcia:** przy tymczasowej niedostępności Planespotters.net z Cloudflare tablet próbuje pobrać zdjęcie bezpośrednio przez przeglądarkę (CORS). Maksymalnie 2 równoległe próby i 4 maszyny naraz, 10 minut przerwy na dany hex, backoff po 403/429; tylko zdjęcia właściwego numeru ICAO/rejestracji z podpisem autora. Jeśli serwis lub CORS odmawia dostępu albo nie ma zdjęcia, pozostaje informacja zamiast obcego zdjęcia.
- **Godzina odświeżenia:** zawsze strefa `Europe/Warsaw`; osobno godzina danych i faktyczna godzina sprawdzenia, oznaczenie wyniku z pamięci podręcznej.
- Bez zmian: pozycje ADSB.lol, estymacja ruchu, nocna przerwa, FR24 AUTO i dotychczasowe budżety.

## Zmiany 21.6

- ADSB.lol jest jedynym źródłem pozycji: wyłączono próby połączenia z OpenSky, które blokowały pobieranie przy timeoutach OAuth.
- Co 1 sekundę animujemy **prognozę pozycji** w oparciu o ostatni kurs i prędkość, maksymalnie przez 175 s (ADSB.lol odświeża około co 180 s). Prognoza NIE jest nowym pomiarem. Symbole stają się półprzezroczyste wraz z wiekiem danych.
- Ograniczono równoległe wyszukiwanie zdjęć Planespotters.net do 3; przejściowe błędy są cache'owane jedynie przez 90 s, brak fotografii przez 15 min, a trafne zdjęcia przez 6 godzin.
- Obsługujemy miniaturę zapasową tego samego samolotu, rozróżniamy „szukanie”, „brak zdjęcia” i „tymczasowy błąd”. Nie podstawiamy fotografii innych maszyn.
- Poprawiono rozpoznawanie typu statku powietrznego z ADSB.lol (wcześniej mógł wyświetlać się „ADSB_ICAO” zamiast modelu).
- Bez zmian w FR24 AUTO, D1 i limicie 250 szacowanych kredytów.

## Zmiany 21.5

- Zwiększono limit oczekiwania na pobranie tokenu OAuth2 OpenSky z 8 do 15 sekund, jak w oficjalnym kliencie OpenSky.
- Nadal nie ponawiamy natychmiast nieudanych żądań. Przy timeout OpenSky zachowujemy źródło zapasowe ADSB.lol i informację o przyczynie błędu.
- Nie zmieniono FR24, jego limitów ani mechanizmu pobierania pozycji OpenSky po uzyskaniu tokenu.

## Zmiany 21.4

- Dodano dokładną diagnostykę czasu oczekiwania na OpenSky: osobno `OAuth token` (15 s) i `states/all` (10 s). Bez ujawniania sekretów.
- Podczas trzyminutowej przerwy po błędzie OpenSky zachowuje ostatni komunikat diagnostyczny w izolacie; ADSB.lol pozostaje rezerwowym źródłem.
- Nie zwiększono liczby zapytań do OpenSky ani FR24; dla OpenSky obowiązują te same limity czasu i mechanizm zapasowy.

## Zmiany 21.3

- FR24 sprawdza maksymalnie trzy numery lotów w jednym zapytaniu i odbiera maksymalnie 6 wyników. Rezerwuje maksymalnie 12 kredytów przed zapytaniem (po odpowiedzi koryguje do szacowanego rzeczywistego zużycia), zachowując dzienny budżet 250 i odstęp 45 s.
- Radar odróżnia trasę oczekującą na sprawdzenie od braku potwierdzonej trasy w FR24.

## Zmiany 21.2

- Ujednolicono numer wersji w tytule, interfejsie i modułach API.
- W wersji 21.2 automat wysyłał jeden callsign na zapytanie `flight-summary/light`; w 21.3 ulepszono to do trzech callsignów w jednym zapytaniu, z limitem 6 rekordów.
- Puste wyniki zdjęć Planespotters.net są odświeżane po 10 minutach zamiast po 6 godzinach; znalezione fotografie nadal są zapamiętywane na 6 godzin.
- Nie zmieniono źródeł pozycji (OpenSky / ADSB.lol), ograniczenia do 250 oszacowanych kredytów dziennie ani minimalnej przerwy 45 s między płatnymi zapytaniami.
- Wdrożenie wymaga włączonego automatycznego publikowania z gałęzi `main` w Cloudflare Pages albo ręcznego wdrożenia.

## Najważniejsze

- Radar pobiera pozycje tylko z ADSB.lol, z odstępem około 180 s wynikającym z limitu bezpłatnego API. Symbol porusza się co 1 s na podstawie **szacowanej** trajektorii i przestaje przewidywać po 175 s.
- FR24 **nie jest już ręcznym trybem pozycyjnym**. Jeśli warunki są spełnione, może automatycznie uzupełniać trasę nowego rejsu z `flight-summary/light`, bez klikania przy każdej wizycie.
- **Regulamin FR24, punkt 6.3.1, zabrania uzupełniania innych źródeł danych lotniczych FR24 bez odrębnego uprawnienia.** Dlatego implementacja jest **domyślnie zablokowana**. Nie ustawiaj `FR24_HYBRID_PERMISSION_GRANTED=yes`, dopóki nie uzyskasz zgody FR24 (najlepiej pisemnej) na ten sposób integracji.
- Bez zgody wszystko nadal działa w trybie ADSB.lol, ale trasy FR24 nie są pobierane, a kredyty FR24 pozostają nietknięte.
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
5. **Zabezpiecz cały projekt logowaniem Cloudflare Access**, zanim uruchomisz automatyczne FR24 na publicznej witrynie. Inaczej każdy użytkownik mógłby wywołać publiczny endpoint aż do dziennego limitu.
6. Po wdrożeniu sprawdź `/api/fr24-auto` – bez kluczy i bez płatnych zapytań podaje stan usługi. Jeśli `enabled:true`, automat może rozpocząć pracę przy pojawieniu się samolotu.

**UWAGA**: `FR24_HYBRID_PERMISSION_GRANTED` jest deklaracją operatora, że ma wymagane uprawnienie. Nie służy obchodzeniu warunków licencji.

## Techniczne zasady oszczędzania kredytów

- FR24 `flight-summary/light` zwraca do 6 wyników w jednym zapytaniu (`limit=6`) i wymaga bieżącego zakresu ostatnich 24 godzin. Koszt wg dokumentacji: 1 kredyt za lot aktywny, 2 za zakończony niedawno, 1 za pustą odpowiedź.
- D1 **przed** każdym zapytaniem w wersji 21.3 rezerwuje 12 kredytów, a po prawidłowej odpowiedzi koryguje ich szacunek według liczby zwróconych rekordów. Dzięki temu równoległe otwarcie kilku tabletów nie przekroczy budżetu utworzonego dla tego modułu, o ile opłaty FR24 odpowiadają taryfie dokumentacyjnej.
- Odrębne programy i stare wdrożenia korzystające z tego samego `FR24_API_TOKEN` nie podlegają temu licznikowi. Nie gwarantuje on ochrony całego konta.
- Prawidłowa pusta odpowiedź ADSB.lol nie uruchamia dodatkowego FR24 do ustalania pozycji. FR24 jest odpytywany tylko wtedy, gdy jest nieustalona trasa rzeczywiście widocznego lotu.
- Ponieważ nowe rekordy FR24 mogą być widoczne z opóźnieniem, dla części lotów trasa pozostanie nieznana. Kod nie przedstawia niezweryfikowanej trasy jako pewnej.

Źródła: https://www.flightradar24.com/terms-of-service , https://fr24api.flightradar24.com/docs/endpoints/flight-summary , https://fr24api.flightradar24.com/docs/credit-overview , https://developers.cloudflare.com/pages/functions/bindings/
