import { fileURLToPath } from 'node:url';
import { erstelleApp } from './app.mjs';
import { leseEinstellungen } from './einstellungen.mjs';

let einstellungen;
try {
  einstellungen = leseEinstellungen();
} catch (fehler) {
  console.error(fehler.message);
  process.exit(1);
}
const app = erstelleApp(einstellungen, { verbrauchsdatei: fileURLToPath(new URL('../verbrauch.json', import.meta.url)) });

app.server.on('error', (fehler) => {
  console.error(fehler.code === 'EADDRINUSE' ? `Port ${einstellungen.port} ist belegt. Setze PORT in der .env auf einen anderen Wert.` : fehler.message);
  process.exit(1);
});
app.server.listen(einstellungen.port, einstellungen.adresse, () => {
  console.log(`Bereit: http://localhost:${app.server.address().port}`);
  if (!einstellungen.schluessel) console.log('GEMINI_API_KEY fehlt noch. Trage ihn in die Datei .env ein und starte neu.');
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => { await app.schliesse(); process.exit(0); });
}
