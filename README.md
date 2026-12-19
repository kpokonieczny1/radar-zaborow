# Radar Zaborów 22.6

Terminal (mapa + lista samolotów), działający automatycznie i bez klikania w ikony. Używa Cloudflare Pages **wraz z Pages Functions**; samo GitHub Pages nie uruchomi API.

## Gdzie co jest

| Plik | Przeznaczenie |
|---|---|
| `index.html` | Sama struktura interfejsu |
| `assets/radar.css` | Style terminala i responsywność |
| `assets/radar.js` | Ustawienia, odświeżanie, wizualizacje, zdjęcia, trasy |
| `functions/api/flights.js` | Pozycje: adsb.fi (podstawowe), ADSB.lol (zapasowe) |
| `functions/api/fr24-auto.js` | Opcjonalne trasy FR24, ograniczenie kredytów i cache D1 |
| `functions/api/flight-metadata.js` | Zdjęcia Planespotters.net, bez FR24 |
| `functions/api/airports.js` | Nazwy lotnisk i kraje ISO-3 |
| `functions/api/aircraft-age.js` | Wiek samolotu, jeśli znany |
| `schema.sql` | Tabele Cloudflare D1 dla budżetu i pamięci tras |

Stare nieużywane endpointy FR24 Sandbox, ręcznych tras i licznika zostały usunięte. Przestarzała kopia JavaScript (`browser-test.js`) zastąpiona testami w `tests/`. Historia zmian pozostaje w Git.

## Zmiana 22.2

Przy braku trasy terminal pokazuje konkretną przyczynę: zatrzymane trasy, brak uprawnienia, brak konfiguracji, błąd modułu lub faktyczny brak danych. Błędy żądań nie są już cicho ignorowane; nie wykonuje to żadnych dodatkowych płatnych zapytań.

## Zmiana 22.2 — diagnoza dopasowania tras

Odpowiedź FR24 może poprawnie zawierać rekordy, mimo że żaden nie pasuje do obserwowanego samolotu. W terminalu odróżniamy: brak callsignu, zakończony lot, niezgodność ICAO24 lub rejestracji, zbyt stary rekord i brak kodów lotnisk. Dodatkowy moduł `functions/api/fr24-match.js` testuje te warunki bez płatnych zapytań. Wartość `lookup_status` jest zapisywana razem z trasą w D1 przez 15–45 minut.

Poprawiono też rozpoznawanie flagi `flight_ended` zapisanej jako wartość logiczna lub tekst przy szacowaniu kredytów. Bez zmian limitu 250/dzień, odświeżania, klucza API i warunku licencyjnego.

## Zmiana 22.3 — automatyczne trasy dla samolotów wchodzących w strefę między pomiarami

Poprawiono błąd: wyświetlana odległość była wyliczana z pozycji przewidywanej, a wyzwalacz tras FR24 sprawdzał **nieaktualną odległość z ostatniego pomiaru**. Przy awaryjnym ADSB.lol (co ok. 180 s) samolot mógł pojawić się na radarze wewnątrz 10 km bez rozpoczęcia sprawdzania trasy.

Teraz ten sam widoczny zestaw, uwzględniający prognozę pozycji, wyzwala uzupełnianie tras również między odczytami. Prognozowane pozycje nie są nowymi pomiarami, a wykrycie w strefie na podstawie prognozy jest obarczone niepewnością. Serwerowy limit kredytów, 180-sekundowe odstępy, cache oraz wymaganie zgody FR24 pozostają bez zmian. Nie dodano cyklicznych płatnych zapytań bez nowego kandydata.

## Zmiana 22.4 — trasy dla wszystkich samolotów w ustawionym zasięgu

Usunięto sztywny warunek odległości 10 km z automatycznego pobierania tras. Każdy samolot widoczny na liście w bieżącym promieniu radaru (np. 30 km), z rozpoznanym callsignem, może otrzymać trasę FR24 bez klikania. Pozostawiono automatyczne grupowanie po trzy loty, cache, minimalne odstępy 180 s, blokadę nieaktualnych danych i limit 250 szacowanych kredytów na dobę. Większy zasięg może szybciej zużywać ten budżet; niczego nie dopłacamy automatycznie.

## Zmiana 22.5 — prawidłowy stan pustej listy

Naprawiono wyświetlanie „Oczekiwanie na dane ADS-B…” po pomyślnym pobraniu zera lotów. Wcześniejsza optymalizacja pomijała renderowanie pustego wyniku, ponieważ na starcie porównywała dwa identyczne puste zestawy kluczy. Teraz sprawdza również, czy lista rzeczywiście pokazuje właściwy komunikat. Przy poprawnej pustej odpowiedzi radar wyświetla „Brak samolotów w promieniu X km”. Pozycje, wywołania FR24 i limity kredytów nie zostały zmienione.

## Zmiana 22.6 — poprawka odświeżania ADS-B

Odstępy 30/60 s oznaczają sprawdzanie dostępności **głównego** adsb.fi. W poprzednim kodzie przejście na zapasowe ADSB.lol tworzyło 175-sekundowy cache „free”, który całkowicie blokował próby szybkiego powrotu do adsb.fi. Teraz cache jest rozdzielony: 28 s dla adsb.fi i 175 s dla zapasowego ADSB.lol. Radar ponawia sprawdzanie głównego źródła zgodnie z ustawieniami, ale nie pobiera ponownie zapasowych danych, dopóki ich cache nie wygaśnie.

Przy zapasowym ADSB.lol (bez klucza) nowe dane są ograniczone do średnio około 180 s ze względu na oficjalny limit 500 zapytań na dobę. **Nie obiecujemy odświeżania nowych pomiarów co 30/60 s, gdy adsb.fi jest niedostępne**. Przy widocznym „ADSB.lol” interfejs pokazuje osobno częstotliwość sprawdzania i częstotliwość nowych pozycji oraz komunikat błędu głównego źródła. Nie zmieniono FR24 ani limitów jego kredytów.

## Działanie

- Domyślny środek: Zaborów (52.2629444444, 20.6860833333), promień **10 km**; zachowane inne środki i ustawienia lokalne (stare ustawienia interwału są migrowane przy odczycie).
- Pozycje ADS-B: sprawdzanie adsb.fi co 30 s przy wykrytych lotach, 60 s bez nich, o ile pozwala źródło. Zapasowe ADSB.lol bez klucza pobieramy najwyżej raz na ok. 180 s. Jednosekundowe przesuwanie ikon jest **szacowaniem**, a nie pomiarem.
- Opcjonalny automat FR24 sprawdza trasy samolotów z **aktualnych danych, widocznych w wybranym zasięgu radaru**. Maks. 3 callsigny na zapytanie, pamięć wyników, odstęp co najmniej 180 s i domyślny budżet 250 oszacowanych kredytów dziennie.
- Nieznana/niepełna trasa pozostaje oznaczona, bez domyślania się. Zdjęcia są dodatkiem, nie wymagają FR24.
- Nocna przerwa 00:00–06:00 (Europe/Warsaw), ręczne zatrzymanie i zatrzymanie przy ukrytej karcie. Przy problemach API ostatnie dane są najwyżej 10 min oznaczone jako nieaktualne; wtedy nie pytamy FR24.

## Licencje i bezpieczeństwo

**FR24 obecnie zabrania uzupełniania swoich danych do bieżących danych od innego dostawcy bez odrębnego uprawnienia, także do użytku niekomercyjnego.** Patrz punkt 6.3.1: https://www.flightradar24.com/terms-of-service .

Dlatego moduł FR24 pozostaje **domyślnie wyłączony**. Nie ustawiaj `FR24_HYBRID_PERMISSION_GRANTED=yes` bez wyraźnej zgody FR24. Sam abonament API nie oznacza takiej zgody.

Po otrzymaniu zgody: Cloudflare D1 (SQL w `schema.sql`), binding `RADAR_DB`, sekret `FR24_API_TOKEN`, zmienne `FR24_AUTO_ROUTES_ENABLED=yes`, `FR24_AUTO_DAILY_BUDGET=250` i `FR24_HYBRID_PERMISSION_GRANTED=yes`. Cały projekt zabezpiecz **Cloudflare Access**, bo publiczne endpointy mogą powodować kosztowne zapytania. Status: `GET /api/fr24-auto` jest bezpłatny, `POST /api/fr24-auto` odrzuca wywołania bez zgody i kompletnej konfiguracji. Dzienny licznik D1 jest szacunkiem jedynie tego modułu, nie saldem całego konta.

adsb.fi dopuszcza osobiste niekomercyjne korzystanie z atrybucją: https://github.com/adsbfi/opendata . Zasady ADSB.lol: https://www.adsb.lol/docs/open-data/api .

## Testy

Node.js 20+ (bez dodatkowych bibliotek):

```bash
npm test
```

Testy kontrolują strukturę plików, składnię JavaScript, usunięcie OpenSky oraz domyślne blokowanie płatnych wywołań FR24. Nie sprawdzają pracy terminala na fizycznym urządzeniu ani połączeń z usługami zewnętrznymi.
