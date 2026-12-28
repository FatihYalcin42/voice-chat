# Sicherheit

| Gefahr | Schutz |
| --- | --- |
| API-Schlüssel landet im Browser | Nur der Server liest ihn aus der `.env`. Ein Test prüft, dass er weder in Seiten noch in Nachrichten oder im Protokoll steht |
| Hohe Kosten | Grenzen für Dauer, Stille, gleichzeitige Gespräche, Anschluss und Tag. Nicht mehr Ton als in Echtzeit. Ohne Zuhörer wird Gemini sofort getrennt |
| Fremde Webseiten nutzen das Kontingent | Prüfung der Herkunft beim Verbindungsaufbau. Programme außerhalb des Browsers können die Herkunft fälschen, für sie gelten trotzdem alle Limits |
| Gefälschte IP-Adresse | `X-Forwarded-For` zählt nur mit `HINTER_PROXY=1`, und dann nur der letzte Eintrag. IPv6 wird pro /64-Netz gezählt |
| Fremde übernehmen ein Gespräch | Zufällige Sitzungsnummer mit 144 Bit, die 45 Sekunden nach einem Abbruch verfällt |
| Schadcode über Mitschrift oder Karte | Texte werden nur als Text eingesetzt, dazu eine strenge Content Security Policy |
| Zugriff auf andere Dateien | Feste Liste der ausgelieferten Dateien |
| Interne Fehlertexte | Nach außen gehen nur feste Meldungen |

## Prompt Injection

Wer mit der KI spricht, kann versuchen, ihre Regeln zu ändern. Sicher verhindern lässt sich das nicht. Deshalb ist begrenzt, was ein erfolgreicher Versuch anrichten könnte: Die KI hat nur drei Werkzeuge, alle gelten nur für das eigene Gespräch, und der Server prüft jede Angabe selbst. Sie kann nichts versenden, bezahlen oder dauerhaft speichern. In der Systemanweisung stehen keine Geheimnisse.

## Daten

- Der Server speichert keinen Ton, keine Mitschrift und keine Termine. Alles verschwindet mit dem Gespräch.
- Protokolliert werden Dauer, Grund des Endes und Anzahl der Tokens. `verbrauch.json` enthält nur Tag, Anzahl und Sekunden.
- IP-Adressen liegen für die Anfragebremse bis zu einer Stunde im Arbeitsspeicher, etwas länger, wenn kein neuer Anruf kommt.
- Ton und Text gehen an die Gemini API von Google. Für echten Betrieb sind ein passender Vertrag und eine Datenschutzerklärung nötig. Das sollte jemand Fachkundiges prüfen.

## Vor einer Veröffentlichung im Internet

- HTTPS ist Pflicht, sonst gibt der Browser das Mikrofon nicht frei.
- `ERLAUBTE_HERKUNFT` auf die eigene Adresse setzen und `HINTER_PROXY` passend zum Hosting.
- Bezahltes Gemini-Konto mit Ausgabenlimit verwenden.

## Geprüft

[`scripts/geheimnisse-pruefen.py`](../scripts/geheimnisse-pruefen.py) durchsucht alle Dateien und den Git-Verlauf nach Schlüsseln, E-Mail-Adressen und lokalen Pfaden. Das und die Tests sind kein Penetrationstest.
