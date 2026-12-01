# Własność organizacji

Własność organizacji nie jest rolą globalną. Jedna organizacja ma najwyżej jeden wpis w `organization_ownership`. Wskazane konto musi być aktywnym administratorem z aktywnym członkostwem podstawowym w tej organizacji (aktualny model uprawnień CASI używa właśnie członkostwa podstawowego). Dodatkowi administratorzy nie stają się współwłaścicielami.

- `POST /api/organizations` wymaga `initial_admin: { login, password, display_name? }`. Konto, członkostwo, organizacja, własność i audyt są zapisywane wspólnie. Rola i organizacja administratora są wyznaczane przez serwer. Nie wysyłać hasła przez niezabezpieczone HTTP ani nie przechowywać go w logach.
- Nowa techniczna organizacja domyślna startuje jako nieaktywna. Jawny seed demonstracyjny używa z góry określonych kont testowych. Nie jest to reguła migracji danych organizacji rzeczywistych.
- `GET /api/organizations/{id}/ownership` zwraca stan dla członka danej organizacji lub właściciela systemu. Propozycję widzą tylko obie jej strony. `POST` pod `/ownership/offer` jest dostępny tylko dla właściciela; `/accept` tylko dla wskazanego odbiorcy z identyfikatorem bieżącej propozycji. Właściciel może użyć `/cancel` lub złożyć nową propozycję zamiast starej.
- Akceptacja blokuje równoległe zmiany tożsamości, ponownie sprawdza właściciela, odbiorcę i aktywność organizacji, awansuje odbiorcę w koncie i członkostwie, przenosi własność i dodaje audyt w jednej transakcji. Dotychczasowy właściciel pozostaje administratorem; dopiero teraz może zmienić rolę lub opuścić firmę przez uprawnioną zmianę konta. Zmiana organizacji, dezaktywacja albo reset poświadczeń odbiorcy unieważnia oczekującą propozycję.
- Ekran Next: **Ustawienia → Własność organizacji**. Przy zmianie roli odbiorcy odświeżenie aplikacji aktualizuje nawigację; API pobiera rolę z aktualnego konta.

## Decyzje przed migracją danych rzeczywistych

Schemat v1 zapisywał administratorów, użytkowników i członkostwa, ale nie zapisywał właściciela firmy. Jeden aktywny administrator to kandydat, nie dowód własności. Kilku administratorów oznacza potrzebę wskazania osoby upoważnionej; zero aktywnych członków wymaga najpierw utworzenia albo reaktywacji właściwego konta. Jeśli rola lub członkostwo na koncie są niespójne, najpierw trzeba uporządkować konto i jego członkostwo przez autoryzowaną ścieżkę. Globalny `system_owner` nigdy nie jest kandydatem. Nie używać czasu utworzenia, kolejności wierszy ani domyślnych loginów do rozstrzygania.

Migracja v2 jest addytywna. Nie przypisuje ról, właścicieli ani nie dezaktywuje działających starszych organizacji. Te bez wpisu są przejściowo oznaczone jako wymagające decyzji; nie należy traktować tego stanu jako docelowej zgodności. Na izolowanej kopii po migracji można ustalić zakres decyzji bez odczytywania nazw i danych kont:

```sql
SELECT o.organization_id
FROM organizations o
LEFT JOIN organization_ownership w ON w.organization_id = o.organization_id
WHERE o.is_active = 1 AND w.organization_id IS NULL
ORDER BY o.organization_id;
```

Przed zatwierdzeniem rollout’u: zweryfikować upoważnienie biznesowe dla każdej organizacji z listy, potem właściciel systemu jawnie wskazuje członka w Ustawieniach lub przez `POST /api/organizations/{id}/ownership/assign` z `recipient_user_id`. Dozwolone tylko dla organizacji bez właściciela; audyt jest obowiązkowy. Jeśli wskazane konto nie jest administratorem, otrzymuje rolę `organization_admin`. Po przypisaniu zwykła zmiana właściciela wymaga zgody odbiorcy. Jeśli nie da się potwierdzić osoby, odłożyć aktywację lub wyłączyć organizację wyłącznie po świadomej decyzji operacyjnej. Nie używać ręcznego SQL do zmiany właściciela.

Weryfikacja przed rollout’em: brak aktywnych organizacji bez właściciela, weryfikacja aktywnej roli i członkostwa istniejących właścicieli, próba akceptacji na staging PostgreSQL i kontrola audytu. Schemat technicznie gotowy nie oznacza, że zweryfikowano biznesowe przypisania.

## Zachowanie członkostw i próba SQLite

Bootstrap uzupełnia tylko brakujące członkostwo podstawowe konta ze wskazaną organizacją, jeśli nie ma ono jeszcze ani członkostwa podstawowego, ani wpisu dla tej pary konto–organizacja. Nie przebudowuje istniejących rekordów: zachowuje ich ID, rolę, stan oraz daty `granted_at` i `updated_at`. Niespójnych istniejących rekordów nie koryguje automatycznie.

Na świeżej izolowanej kopii zweryfikowano przejście v1 → v2 oraz aktualizację bezpośrednio ze starszego, niewersjonowanego schematu do v2. W obu próbach zachowano członkostwa, użytkowników, organizacje i dane rozliczeń. Bezpośrednia aktualizacja dodała też przewidzianą we wcześniejszych migracjach pustą kolumnę `billing_next_step_events.parent_event_id`; istniejące wartości pozostały bez zmian. Powtórny bootstrap nie zmienił danych biznesowych. `PRAGMA quick_check` i `PRAGMA foreign_key_check` przeszły, a odtworzone kopie stanu pierwotnego i v1 miały identyczne SHA-256 jak odpowiednie kopie sprzed migracji. Migracja nie przypisała żadnego właściciela.

Test regresyjny wykazał zmianę ID i dat przed poprawką, a po poprawce przeszedł wraz z całym uruchomionym zestawem: 43 testy własności, organizacji, autoryzacji oraz modeli i naliczeń Billing (w tym HTTP na lokalnym loopbacku). Testy działały na oddzielnej, nowej bazie SQLite. PostgreSQL nie był uruchamiany.
