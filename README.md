# Löpsida: Garmin → intervals.icu → egen webbsida

En landningssida som visar dina löppass, veckodistans, personbästa och form/återhämtning.
Den uppdateras automatiskt varje timme.

```
Epix Gen 2 → Garmin Connect → intervals.icu → GitHub Actions (varje timme) → GitHub Pages
```

## Filer

| Fil | Vad den gör |
|---|---|
| `index.html`, `style.css`, `app.js` | Själva sidan |
| `data/activities.json` | Dina pass och hälsodata (just nu **exempeldata**, ersätts automatiskt) |
| `scripts/fetch_intervals.py` | Hämtar data från intervals.icu och skriver `data/activities.json` |
| `scripts/testa_intervals.sh` | Testar att din API-nyckel fungerar (körs på din Mac) |
| `.github/workflows/update.yml` | Kör hämtningen varje timme och publicerar sidan |

**Integritet:** kartorna visar bara de 12 senaste passen. 300 m runt start och mål
klipps bort, så att det inte syns var du bor. Ingen rå GPS-data sparas.

---

## Uppsättning steg för steg

### 1. Skapa en API-nyckel i intervals.icu
Logga in på intervals.icu → **Settings** → längst ner under **Developer Settings** → **Generate API key**.
Kopiera nyckeln. **Dela den aldrig med någon**, och klistra inte in den i chattar.

### 2. Testa nyckeln
Öppna Terminal i mappen med de här filerna och kör:

```bash
bash scripts/testa_intervals.sh
```

Klistra in nyckeln när du blir ombedd. Den syns inte och sparas inte någonstans.
Testet visar om dina Garmin-pass, kartor, personbästa och hälsodata går att hämta.

### 2b. Äldre pass från Garmin Connect (valfritt)
intervals.icu har bara ditt senaste år. För äldre pass:
1. Gå till Garmin Connect på webben → **Aktiviteter → Alla aktiviteter**. Filtrera gärna på Löpning.
2. **Rulla ner tills alla pass har laddats.** Bara de rader som syns kommer med i exporten.
3. Klicka **Exportera CSV** och kör sedan:

```bash
ruby scripts/importera_csv.rb ~/Downloads/Activities.csv
```

Passen hamnar i `data/history.json`. Du kan köra importen flera gånger, och dubbletter slås ihop.

### 3. Lägg upp koden på GitHub
1. Skapa ett konto på <https://github.com> om du inte har ett.
2. Skapa ett nytt repo (**New repository**), t.ex. `lopning`. Välj **Public**, eftersom
   GitHub Pages är gratis för publika repon.
3. Ladda upp filerna:
   - Det enklaste är appen **GitHub Desktop**.
   - Du kan också använda **Add file → Upload files** på webben. Mappen `.github` är dold i Finder.
     Skapa den därför med **Add file → Create new file**, döp filen till `.github/workflows/update.yml`
     och klistra in innehållet.

### 4. Lägg in nyckeln som secret
I repot: **Settings → Secrets and variables → Actions → New repository secret**.
Namn: `INTERVALS_API_KEY`. Värde: din nyckel.

### 5. Slå på GitHub Pages
**Settings → Pages → Build and deployment → Source: GitHub Actions**

### 6. Kör första hämtningen
**Actions → "Uppdatera löpdata och publicera sidan" → Run workflow**.
När den är klar (grön bock) finns sidan på `https://DITT-ANVÄNDARNAMN.github.io/lopning/`.

### 7. Gör sidan till din
Byt namn och text högst upp i `index.html`. Färgerna finns överst i `style.css`.

---

## Om Garmin-data blockeras
I oktober 2026 ändrade Garmin sina villkor. intervals.icu har sagt att de troligen
måste stänga av API-åtkomst till data som kommer från Garmin. Om det händer kommer
passen tillbaka tomma, och hämtningen stoppas utan att skriva över sidans data.

Möjliga lösningar då:
- Garmins utvecklarprogram, som enligt uppgift ska öppnas för privatpersoner.
- Det inofficiella biblioteket `garminconnect`, som hämtar direkt från Garmin Connect.
- Att ladda upp FIT-filer själv till intervals.icu. Egna uppladdningar väntas inte omfattas.

## Bra att veta
- intervals.icu tillåter 5 000 anrop per dag. En körning per timme använder bara några få.
- GitHub kan pausa schemalagda körningar i repon som inte haft aktivitet på 60 dagar.
  Du får i så fall ett mejl och kan slå på dem igen under Actions.
- **Förhandsgranska lokalt:** kör `ruby -run -e httpd . -p 8000` i mappen och öppna
  <http://localhost:8000>.
