# Rozliczenia i przełączanie organizacji

## Zakres

- Jedno konto może mieć aktywne członkostwa z różnymi rolami. Rozliczenia, Zadania (Work Items i odczyt Asystenta Szefa), Faktury i Dokumenty korzystają z wyboru organizacji zapisanego osobno w każdej karcie. Wybór pozostaje po nawigacji i odświeżeniu. CRM, Pulpit i Automatyzacje nie są objęte tym przełącznikiem.
- Interfejs jawnie przekazuje `organization_id`, a API sprawdza aktualne członkostwo i rolę. Wybór w przeglądarce nie nadaje uprawnień. Zmiana organizacji usuwa poprzedni widok. Po utracie dostępu do zapamiętanej organizacji aplikacja nie podstawia innej. Błąd pobrania dostępu można ponowić bez odświeżania strony.
- W **Rozliczenia → Generowanie naliczeń** (`/rozliczenia/naliczenia`) operator może wybrać istniejący model i okres, przygotować podgląd, potwierdzić wygenerowanie i odczytać wynik wybranej partii. Nie ma dostępu do administracji modelami ani ogólnego odczytu Rozliczeń. Uprawnienie do zarządzania modelami należy do administratora organizacji.
- W dodatkowej organizacji pozostałe obsługiwane widoki są tylko do odczytu; wyjątki stanowią jawnie nadane akcje Rozliczeń. Zadania prywatne pozostają chronione niezależnie od członkostwa. Podgląd i pobranie dokumentu sprawdzają zakres i dostęp do pliku; pobranie zapisuje audyt.
- Zarządzanie własnością organizacji opisuje [osobny dokument](ORGANIZATION_OWNERSHIP.md). Pakiet nie dodaje panelu do zarządzania dodatkowymi członkostwami.

## Weryfikacja

- Na izolowanych danych sprawdzono jedno logowanie i dwie karty z różnymi rolami, odświeżenie, przechodzenie przez cztery moduły, izolację rekordów i odmowę dostępu do obcego pliku. Zapis naliczenia i modelu wykonano wyłącznie na danych testowych.
- Regresje DOM sprawdzają niezależność kart, odmowę po cofnięciu członkostwa także dla automatycznego wyboru oraz ignorowanie spóźnionych odpowiedzi po zmianie trasy. Przeszło 72 testów backendu na izolowanej SQLite, pełne `test:models`, typecheck i produkcyjny build Next.
- Weryfikacja na PostgreSQL i końcowy test najnowszego buildu w dwóch kartach na docelowych danych pozostają otwarte. Wyniki testów izolowanych nie zastępują tej próby.

## Scenariusz odbioru tylko do odczytu

1. Uruchom frontend Next i tymczasowy backend na loopbacku bez migracji, resetu, seeda, workerów ani połączeń z usługami zewnętrznymi. Użyj wymuszonego trybu SQLite read-only i istniejącego harnessu z sesją w pamięci, jeśli obowiązuje zakaz zapisów. Sam bootstrap `validate` nie wyłącza zapisów podczas żądań; zwykłe logowanie utrwala sesję.
2. Użyj dwóch kart w tej samej sesji i wybierz odrębne organizacje, w których konto ma role administratora i operatora. Sprawdź widoczność administracji modeli tylko dla administratora oraz dostęp operatora do generowania naliczeń. Nie zatwierdzaj naliczeń i nie zapisuj modelu.
3. Przejdź w obu kartach przez Rozliczenia, Zadania, Faktury i Dokumenty, a następnie odśwież. Sprawdź role, zakres żądań i widoczne rekordy. Jeśli lista jest pusta, oznacz porównanie rekordów jako niewykonane. Nie pobieraj plików i nie cofaj członkostw w próbie bez zapisu.
4. Zatrzymaj tymczasowe procesy i potwierdź niezmienność bazy. Zapisy i cofnięcie dostępu sprawdzaj osobno na izolowanych danych.
