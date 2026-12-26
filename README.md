# Imposter

Partyspiel als installierbare Web-App. Reines HTML, CSS und JavaScript ohne Build-Schritt.

- `public/words.js`: Kategorien und Wörter im Format `Wort|Hinweis`, bei Bibelwörtern `Wort|Hinweis|Stelle`
- `public/game.js`: Spiellogik für die Variante mit einem Handy
- `public/app.js`: Oberfläche
- `public/online.js`, `public/config.js`: Verbindung zu den Online-Räumen
- `supabase/migrations`: Datenbank für die Räume, abgetrennt im Schema `imposter`

Online-Räume einrichten: Migration in Supabase einspielen, dann Projekt-URL und Publishable Key in `public/config.js` eintragen. Ohne diese Angaben läuft nur die Variante mit einem Handy.

Tests: `npm test`
