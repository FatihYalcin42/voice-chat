# Voice-Chat: KI-Empfang im Browser

Du rufst im Browser in einer Fahrradwerkstatt an, und eine KI antwortet mit Stimme. Sie kennt Preise und Öffnungszeiten, nimmt Terminwünsche auf und lässt sich jederzeit unterbrechen.

> **Portfolio-Projekt mit Beispieldaten.** Die „Beispielrad Fahrradwerkstatt“ ist frei erfunden. Es gibt keinen Kunden dahinter, und Termine werden nicht gespeichert.
>
> **Stand: noch ohne echtes Gespräch.** Server und Oberfläche sind mit einer nachgestellten KI getestet. Mit der echten Gemini API lief das Projekt bisher nicht, weil dafür ein eigener Schlüssel nötig ist.

*English: A browser voice chat with an AI receptionist for a fictional bike shop. Speech-to-speech via the Gemini Live API, proxied through a small Node server that keeps the API key private and enforces time and usage limits. Handles barge-in, dropped connections and denied microphones. So far tested against a simulated Gemini server only, not against the live API. Documentation is in German.*

![Oberfläche während eines Gesprächs mit ausgefüllter Reparaturkarte](docs/oberflaeche.png)

*Das Bild stammt aus dem automatischen Browser-Test mit nachgestellter KI.*

## Aufbau

```mermaid
flowchart LR
  subgraph Browser
    M[Mikrofon] --> U[Umrechnen auf 16 kHz]
    W[Wiedergabe 24 kHz]
    K[Reparaturkarte und Mitschrift]
  end
  subgraph Server["Eigener Server (Node.js)"]
    L[Herkunft und Limits prüfen] --> S[Sitzung]
    S <--> T[Termin-Regeln]
  end
  U -- WebSocket --> L
  S -- WebSocket --> W
  S --> K
  S <-- "WebSocket, mit API-Schlüssel" --> G[Gemini Live API]
```

- **Sprache zu Sprache:** Ein Modell hört zu und spricht selbst. Es gibt keine Kette aus Spracherkennung, Textmodell und Vorlesen.
- **Schlüssel nur auf dem Server:** Der Browser spricht nie direkt mit Google. Dadurch kann der Server auch Dauer und Anzahl der Gespräche hart begrenzen.
- **Ins Wort fallen:** Gemini erkennt, dass jemand spricht. Der Browser verwirft dann sofort den Ton, der noch in der Warteschlange liegt.
- **Abbrüche:** Fällt eine Seite aus, bleibt das Gespräch 45 Sekunden offen und wird danach mit Gedächtnis fortgesetzt. Geht das Gedächtnis verloren, sagt die Oberfläche das.
- **Die KI schlägt vor, der Code entscheidet:** Ob ein Termin frei ist, prüft der Server. Die KI kann nur Termine abfragen, vormerken und löschen.
- **Wenig Pakete:** Im Betrieb braucht der Server nur `ws`. Die Oberfläche kommt ohne Framework aus.

## Testergebnisse

Stand 28.12.2026.

| Was | Womit | Ergebnis |
| --- | --- | --- |
| Termin-Regeln, Limits, Tonumrechnung, Mitschrift, Server, Verbindungsabbrüche | `npm test`, KI nachgestellt | 45 von 45 |
| Oberfläche in Chrome: Mikrofon verweigert, kein Mikrofon, unterbrechen, Netzausfall, stumm, Handygröße | `npm run test:browser`, KI nachgestellt, Testton als Mikrofon | 9 von 9 |
| Echtes Gespräch mit Gemini | `npm run test:live` | nicht gelaufen, kein Schlüssel |

**Nicht getestet:**

- ein echtes Gespräch mit Gemini. Das Format der Nachrichten ist nur mit der [Doku](https://aistudio.google.com/api-reference/live) abgeglichen, Stimme `Kore` und Sprache `de` sind unbestätigt. Auch Wartezeit, Verständlichkeit und Qualität der Antworten sind offen
- ein Mensch, der in ein echtes Mikrofon spricht
- Echo über Lautsprecher: Die KI könnte sich selbst hören und unterbrechen. Mit Kopfhörern passiert das nicht
- Safari, Firefox und echte Handys
- Dialekte, laute Umgebung und mehrere Personen
- Betrieb im Internet hinter einem Proxy und viele gleichzeitige Gespräche

## Einrichten

Voraussetzung: Node.js ab Version 22.9 und ein Schlüssel für die Gemini API.

1. Abhängigkeiten laden: `npm install`
2. `.env.example` nach `.env` kopieren und dort `GEMINI_API_KEY` eintragen. Den Schlüssel gibt es in [Google AI Studio](https://aistudio.google.com/apikey).
3. Starten: `npm start`
4. <http://localhost:3000> öffnen, auf „Anrufen“ klicken und das Mikrofon erlauben

Danach zeigt `npm run test:live`, ob das Gespräch mit Gemini funktioniert. Der Test spricht mit der macOS-Stimme „Anna“, stellt sieben Aufgaben und schreibt einen Bericht. Er läuft nur auf einem Mac und verbraucht Kontingent.

Eigene Firma: Alle Angaben stehen in [`daten/firma.json`](daten/firma.json).

## Kosten und Limits

Preise laut [Google](https://aistudio.google.com/docs/pricing) am 28.12.2026 für `gemini-live-1`: etwa 0,005 US-Dollar pro Minute Zuhören und 0,018 US-Dollar pro Minute Sprechen. Der bisherige Verlauf kann bei jeder Antwort mitgerechnet werden, lange Gespräche kosten dann mehr. Es gibt ein kostenloses Kontingent mit engen Grenzen.

| Grenze | Voreinstellung |
| --- | --- |
| Dauer eines Gesprächs | 5 Minuten |
| Stille | Ende nach 60 Sekunden |
| Gleichzeitige Gespräche | 2 |
| Gespräche pro Stunde und Anschluss | 10 |
| Alle Gespräche pro Tag | 40, zusammen höchstens 60 Minuten |

Alle Werte lassen sich in der `.env` ändern. Der Tagesstand übersteht einen Neustart.

## Sicherheit und Datenschutz

Einzelheiten in [docs/sicherheit.md](docs/sicherheit.md). Kurz: Der Server nimmt nur Verbindungen von der eigenen Seite an, liefert nur fest eingetragene Dateien aus und protokolliert keine Gesprächsinhalte. Ton und Text gehen an Google. Im kostenlosen Kontingent kann Google sie je nach Region zur Verbesserung seiner Produkte nutzen.

## Ordner

| Ordner | Inhalt |
| --- | --- |
| `server/` | Webserver, Sitzung, Verbindung zu Gemini, Limits, Termin-Regeln |
| `public/` | Oberfläche, Aufnahme und Wiedergabe |
| `daten/` | Angaben zur erfundenen Werkstatt |
| `tests/` | Tests mit nachgestellter KI, Browser-Tests und Live-Test |
| `docs/` | Sicherheit |
| `scripts/` | Suche nach Geheimnissen |

## Bekannte Grenzen

- **Nur eine Vorführung:** Termine landen auf der Karte, aber in keinem Kalender. Belegte Zeiten sind feste Beispieldaten, jede Woche dieselben.
- **Feiertage:** Nur bundesweite Feiertage mit festem Datum sind hinterlegt, Ostern zum Beispiel nicht.
- **KI kann irren:** Termine prüft der Code. Gesprochene Preise und Auskünfte kommen direkt vom Modell und werden nicht nachgeprüft.
- **Mitschrift:** Sie wird getrennt vom Ton erzeugt und kann vom Gesagten abweichen.
- **Ein Prozess:** Offene Gespräche liegen im Arbeitsspeicher. Mehrere Server nebeneinander bräuchten einen gemeinsamen Speicher.
- **Kein Login:** Für eine öffentliche Demo reichen die Limits gegen hohe Kosten. Sie verhindern nicht, dass jemand das Tageskontingent leert.
- **Öffentlich nur mit bezahltem Konto:** Google erlaubt Apps für Nutzer in Europa laut [Nutzungsbedingungen](https://aistudio.google.com/docs/terms) nur mit den bezahlten Diensten, und sie dürfen sich nicht an Minderjährige richten.

## Lizenz

[MIT](LICENSE). Die Schrift Overpass steht unter der [SIL Open Font License](public/schriften/LIZENZ-Overpass.txt).
