// Bedient die Oberfläche in einem echten Chrome. Als Mikrofon dient ein Testton von Chrome,
// als KI die Attrappe. Kostet nichts. Aufruf: npm run test:browser
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { erstelleApp } from '../../server/app.mjs';
import { leseEinstellungen } from '../../server/einstellungen.mjs';
import { freieTermine } from '../../server/empfang.mjs';
import { antwortTon, starteAttrappe, warteBis } from '../hilfe/gemini-attrappe.mjs';

const BILDER = fileURLToPath(new URL('../ausgabe/', import.meta.url));
mkdirSync(BILDER, { recursive: true });

async function aufbau(t, { mikrofon = 'erlaubt', groesse = { width: 1280, height: 860 }, env = {} } = {}) {
  const gemini = await starteAttrappe();
  let app;
  const port = await new Promise((fertig) => {
    // Erst Port holen, dann als erlaubte Herkunft eintragen
    const einstellungen = leseEinstellungen({ GEMINI_API_KEY: 'test', ...env });
    app = erstelleApp(einstellungen, { basis: gemini.basis, wartezeit: 300, puls: 1000, protokoll() {} });
    app.server.listen(0, '127.0.0.1', () => {
      einstellungen.herkunft.push(`http://127.0.0.1:${app.server.address().port}`);
      fertig(app.server.address().port);
    });
  });
  const args = ['--use-fake-device-for-media-stream', '--autoplay-policy=document-user-activation-required', '--mute-audio'];
  if (mikrofon === 'erlaubt') args.push('--use-fake-ui-for-media-stream');
  if (mikrofon === 'verweigert') args.push('--deny-permission-prompts');
  const chrome = await chromium.launch({ channel: 'chrome', headless: true, args });
  const kontext = await chrome.newContext({ viewport: groesse, permissions: mikrofon === 'erlaubt' ? ['microphone'] : [] });
  const seite = await kontext.newPage();
  const fehler = [];
  seite.on('console', (m) => { if (m.type() === 'error' && !/ERR_INTERNET_DISCONNECTED|WebSocket connection/.test(m.text())) fehler.push(m.text()); });
  seite.on('pageerror', (e) => fehler.push(e.message));
  t.after(async () => { await chrome.close(); await app.schliesse(); await gemini.schliesse(); });
  await seite.goto(`http://127.0.0.1:${port}/`);
  const status = (text, ms = 5000) => seite.locator('#status', { hasText: text }).waitFor({ timeout: ms });
  return { gemini, app, seite, kontext, fehler, status, bild: (n) => seite.screenshot({ path: `${BILDER}${n}.png` }) };
}

describe('Oberfläche in Chrome', { concurrency: 3 }, () => {

test('Gespräch: Mikrofonton kommt an, Antwort wird gespielt, Termin steht auf der Karte', async (t) => {
  const { gemini, seite, status, bild, fehler, app } = await aufbau(t);
  await bild('1-start');
  await seite.click('#haupt');
  await status('Die KI hört zu.');
  await warteBis(() => gemini.letzte.ton > 32_000, 'eine Sekunde Mikrofonton');
  const v = gemini.letzte;
  v.sende({ serverContent: { inputTranscription: { text: 'Ich brauche am Freitag eine kleine Inspektion. Mein Name ist Alex Beispiel.' } } });
  let datum;
  for (let i = 1; !datum; i++) {
    const d = new Date(Date.now() + i * 86_400_000).toISOString().slice(0, 10);
    const { wochentag, frei } = freieTermine(d);
    if (wochentag === 'Freitag' && frei.length) datum = d;
  }
  v.sende({ toolCall: { functionCalls: [{ id: '1', name: 'termin_vormerken', args: { name: 'Alex Beispiel', anliegen: 'kleine Inspektion', datum, uhrzeit: '09:00' } }] } });
  v.sende(antwortTon(2));
  v.sende({ serverContent: { outputTranscription: { text: 'Alles klar, Freitag um neun Uhr ist vorgemerkt.' } } });
  await status('Die KI spricht.');
  await seite.waitForTimeout(500);
  await bild('2-gespraech');
  v.sende({ serverContent: { outputTranscription: { text: ' <img src=x onerror=alert(1)>' }, turnComplete: true } });
  await seite.locator('#verlauf li.ki', { hasText: '<img src=x' }).waitFor();
  assert.equal(await seite.locator('#k-name').textContent(), 'Alex Beispiel');
  assert.match(await seite.locator('#k-tag').textContent(), /^Freitag, /);
  assert.equal(await seite.locator('#verlauf img').count(), 0); // HTML bleibt Text
  await status('Die KI hört zu.');
  await seite.click('#haupt');
  await status('Aufgelegt.');
  await warteBis(() => app.limits.stand.laufend === 0, 'Server beendet');
  assert.deepEqual(fehler, []);
});

test('Mikrofon verweigert: klare Meldung, keine Kosten, Schreiben geht trotzdem', async (t) => {
  const { gemini, seite, status, bild, app } = await aufbau(t, { mikrofon: 'verweigert' });
  await seite.click('#haupt');
  await seite.locator('#meldung-text', { hasText: 'Das Mikrofon ist für diese Seite gesperrt' }).waitFor();
  assert.equal(gemini.verbindungen.length, 0);
  assert.equal(app.limits.stand.gespraeche, 0);
  await bild('3-mikrofon-verweigert');
  await seite.click('#ohne-mikrofon');
  await status('Schreib deine Frage ins Feld.');
  await seite.fill('#eingabe', 'Habt ihr am Samstag offen?');
  await seite.press('#eingabe', 'Enter');
  await warteBis(() => gemini.letzte.texte.includes('Habt ihr am Samstag offen?'), 'Text');
  await seite.locator('#verlauf li.nutzer', { hasText: 'Samstag' }).waitFor();
});

test('Kein Mikrofon vorhanden', async (t) => {
  const { seite, gemini } = await aufbau(t);
  await seite.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('', 'NotFoundError')); });
  await seite.click('#haupt');
  await seite.locator('#meldung-text', { hasText: 'findet kein Mikrofon' }).waitFor();
  assert.equal(gemini.verbindungen.length, 0);
});

test('Nutzer unterbricht: lange Antwort verstummt sofort, die neue wird gespielt', async (t) => {
  const { gemini, seite, status } = await aufbau(t);
  await seite.click('#haupt');
  await status('Die KI hört zu.');
  const v = gemini.letzte;
  v.sende({ serverContent: { outputTranscription: { text: 'Eine sehr lange Antwort' } } });
  v.sende(antwortTon(20));
  await status('Die KI spricht.');
  const start = Date.now();
  v.sende({ serverContent: { interrupted: true } });
  await status('Die KI hört zu.', 1000);
  assert.ok(Date.now() - start < 500, `${Date.now() - start} ms`);
  await seite.locator('#verlauf li.ki small', { hasText: 'Unterbrochen' }).waitFor();
  v.sende(antwortTon(1));
  await status('Die KI spricht.');
});

test('Knopf „Antwort stoppen“ verwirft auch den Rest derselben Antwort', async (t) => {
  const { gemini, seite, status } = await aufbau(t);
  await seite.click('#haupt');
  await status('Die KI hört zu.');
  const v = gemini.letzte;
  v.sende(antwortTon(20));
  await status('Die KI spricht.');
  await seite.click('#stopp');
  await status('Die KI hört zu.');
  v.sende(antwortTon(5));
  await seite.waitForTimeout(300);
  assert.equal(await seite.locator('#status').textContent(), 'Die KI hört zu.');
  v.sende({ serverContent: { turnComplete: true } });
  v.sende(antwortTon(1));
  await status('Die KI spricht.');
});

test('Netz fällt aus und kommt wieder: dasselbe Gespräch läuft weiter', async (t) => {
  const { gemini, seite, status, bild, app } = await aufbau(t);
  await seite.click('#haupt');
  await status('Die KI hört zu.');
  // Chrome trennt offene WebSockets beim Offline-Schalten nicht selbst, deshalb zusätzlich das Netz-Ereignis
  await seite.context().setOffline(true);
  await status('Verbindung unterbrochen');
  await bild('4-verbindung-weg');
  await seite.waitForTimeout(1200);
  await seite.context().setOffline(false);
  await status('Die KI hört zu.', 8000);
  await seite.locator('#verlauf li.system', { hasText: 'Wieder verbunden.' }).waitFor();
  assert.equal(app.limits.stand.gespraeche, 1);
  assert.deepEqual(gemini.letzte.setup.sessionResumption, { handle: 'griff-1' });
  const vorher = gemini.letzte.ton;
  await warteBis(() => gemini.letzte.ton > vorher + 16_000, 'Mikrofonton fließt wieder');
});

test('Gemini bricht ab: Hinweis und Fortsetzung', async (t) => {
  const { gemini, seite, status } = await aufbau(t);
  await seite.click('#haupt');
  await status('Die KI hört zu.');
  gemini.letzte.ws.terminate();
  await status('Verbindung unterbrochen');
  await status('Die KI hört zu.');
  assert.equal(gemini.verbindungen.length, 2);
});

test('Stumm: es geht kein Ton mehr raus', async (t) => {
  const { gemini, seite, status } = await aufbau(t);
  await seite.click('#haupt');
  await status('Die KI hört zu.');
  await seite.click('#stumm');
  await status('Dein Mikrofon ist aus.');
  await warteBis(() => gemini.letzte.tonPausen === 1, 'Pause gemeldet');
  const vorher = gemini.letzte.ton;
  await seite.waitForTimeout(500);
  assert.equal(gemini.letzte.ton, vorher);
});

test('Handy: nichts ragt über den Rand', async (t) => {
  const { seite, bild, status } = await aufbau(t, { groesse: { width: 360, height: 740 } });
  await bild('5-handy-start');
  await seite.click('#haupt');
  await status('Die KI hört zu.');
  assert.ok(await seite.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await seite.screenshot({ path: `${BILDER}6-handy-gespraech.png`, fullPage: true });
});

});
