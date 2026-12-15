# Kitoru — nauka japońskiego

Aplikacja do nauki japońskich słówek z lekcji 1–16 (Minna no Nihongo), zrobiona jako instalowana aplikacja webowa (PWA). Działa na komputerze i telefonie, także bez internetu. Postęp jest zapisany na urządzeniu (localStorage).

## Zakładki

- **Start**: co dziś do zrobienia, seria dni nauki, słówko dnia.
- **Fiszki**: powtórki rozłożone w czasie. Znane słówka wracają coraz rzadziej, błędne szybko wracają. Odpowiadasz na trzy sposoby: wpisując, wybierając z 4 albo klikając „Znam / Nie znam”. Po odpowiedzi widać przykładowe zdanie. Słówka, które sprawiały kłopot, idą na początek powtórki, wracają częściej i można je przećwiczyć osobno przyciskiem „Utrwal trudne”.
- **Moje trudne (⭐)**: gwiazdką ☆ przy słówku (w Fiszkach, Quizie, Randomkach i na liście słówek) oznaczasz je jako trudne. Trafia do grupy „⭐ Trudne”: w Fiszkach jest osobne miejsce, żeby się ich uczyć, zrobić z nich quiz albo przejrzeć listę; na Starcie widać, ile ich jest. Po fiszkach i quizie można dodać wszystkie błędne naraz.
- **Quiz**: losowy test z wybranych lekcji, wynik i lista błędów.
- **Testy**: cztery stałe testy do każdej lekcji (słownictwo; gramatyka i partykuły; czytanie kanji i słuchanie; zdania z przykładów) i 🎲 test losowy lekcji, za każdym razem z innymi pytaniami (także z dodatkowej puli pytań z gramatyki). Osobno 🎲 test losowy z zakresu lekcji (np. 1–16, 20 pytań) i dwa egzaminy próbne w stylu JLPT N5 (słownictwo, gramatyka, czytanie, słuchanie). Zaliczenie od 80%, najlepszy wynik jest zapamiętany.
- **Randomki** (ikona 窓 w rogu): małe okienko (w Edge/Chrome zawsze na wierzchu), które co X minut pokazuje losowe słówko z wybranych lekcji lub grup i wysyła powiadomienie Windows.
- **Słówka**: lista i wyszukiwarka z przykładowym zdaniem przy każdym słówku, dodawanie własnych słówek i grupy słówek (📁), których można się uczyć w Fiszkach, Quizie i Randomkach.
- **Gramatyka**: notatki z plików GRAMATYKA do każdej lekcji (z furiganą i odsłuchem przykładów, w lekcji 14 ściągawka formy て, ramki „Prościej” z wyjaśnieniami), ćwiczenia z partykuł (ok. 160 zdań, częściej wracają te z błędem) i trener odmiany czasowników (forma て; formy ない, słownikowa i た czekają na lekcje 17–19).
- **Kanji** (漢): trzy części. **Z lekcji**: kanji z lekcji 1–16 (każdy znak przy lekcji, w której jego słówko pojawia się pierwszy raz) i cała biblioteka (441 znaków). **JLPT**: wszystkie poziomy N5–N1 (2223 znaki; N5 w grupach tematycznych, wyższe od najczęstszych). **Quiz** z wyborem (znak → znaczenie, znak → czytanie, znaczenie → znak) z wybranych lekcji albo poziomów. Karta znaku: animowana kolejność kresek, rozpisanie kreska po kresce, czytania on/kun z odsłuchem (wyróżnione te z Twoich słówek i podstawowe, rzadsze schowane), słówka z lekcji. Wyszukiwarka po polsku, kaną, romaji i znaku.
- **Notatki**: karteczki samoprzylepne (5 kolorów, zapisują się same; 📌 przypina karteczkę na ekranie — przeciąga się ją za taśmę i zostaje na każdej zakładce; szybka karteczka przyciskiem 📝 w rogu z każdego miejsca) i dłuższe notatki, które można przypisać do lekcji — widać je wtedy pod gramatyką tej lekcji.
- **Postępy**: wykres 14 dni, trafność, stan kart, postęp lekcji.
- **Ustawienia**: motyw (auto, jasny, ciemny; szybki przełącznik ☾/☀ w rogu), lekcje, kierunek, limit nowych, imię do powitania, synchronizacja między urządzeniami, kopia postępu (eksport/import między urządzeniami).

## Synchronizacja

Opcjonalna, przez prywatnego Gista na koncie GitHub (`sync.js`). Dane są szyfrowane na urządzeniu: AES-256-GCM, klucz z hasła przez PBKDF2-SHA256 (600 000 rund), trzymany w IndexedDB jako nieeksportowalny. Na GitHub trafia tylko szyfrogram. Token potrzebuje wyłącznie uprawnienia `gist`. Łączenie jest trójstronne (ostatnia wspólna wersja + urządzenie + chmura), więc zmiany z obu urządzeń się zachowują, a usunięte rzeczy nie wracają. Motyw i podobne ustawienia zostają osobno na każdym urządzeniu.

## Odpowiedzi po japońsku

Przyjmowane są rōmaji, kana i kanji. Aplikacja wybacza długie samogłoski (`benkyou`, `benkyo`, `benkyō`), zapis `si/shi`, `tu/tsu`, nawiasy typu „(na)”. Pod polem widać podgląd rōmaji zamienionego na hiraganę. Gdy aplikacja się pomyli, kliknij „Miałem rację”.

## Skróty

- `Enter`: sprawdź / dalej
- `1`–`4`: wybór odpowiedzi
- `←` / `→` albo `1` / `2`: Nie znam / Znam

## Uruchomienie lokalne

```
uv run --no-project python -m http.server 8765
```

Potem http://localhost:8765. Żeby zainstalować aplikację na telefonie, strona musi być pod adresem https (np. GitHub Pages).

## Dane

- `kanji.js`: kanji z poziomami JLPT, polskimi znaczeniami i czytaniami (poziomy i czytania: [kanji-data](https://github.com/davidluzgouveia/kanji-data), MIT, na podstawie KANJIDIC); `kvg/*.json`: kształty i kolejność kresek z [KanjiVG](https://kanjivg.tagaini.net) © Ulrich Apel, CC BY-SA 3.0, wczytywane przy otwarciu karty znaku.
- `vocab.js`: słówka, `grammar.js`: notatki z gramatyki, `particles.js`: ćwiczenia z partykuł, `sentences.js`: przykładowe zdania, `tests.js`: pytania do testów z lekcji i egzaminów N5 (zapis `漢字[かな]` to furigana).

`vocab.js` i `grammar.js` powstały z plików `SŁÓWKA-*.docx` i PDF-ów z folderu „Lekcje jepońskiego/Zbiór lekcji”.
