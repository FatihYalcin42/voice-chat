import test from 'node:test';
import assert from 'node:assert/strict';
import { connect } from 'node:net';
import WebSocket from 'ws';
import { erstelleApp } from '../server/app.mjs';
import { leseEinstellungen } from '../server/einstellungen.mjs';
import { Sitzung } from '../server/sitzung.mjs';
import { firma, freieTermine } from '../server/empfang.mjs';
import { Verbindung } from '../public/verbindung.js';
import { antwortTon, starteAttrappe, warteBis } from './hilfe/gemini-attrappe.mjs';

const SCHLUESSEL = 'test-schluessel-nur-fuer-tests';
const HERKUNFT = 'http://localhost:3000';

async function aufbau(t, env = {}, optionen = {}) {
  const gemini = await starteAttrappe();
  const protokoll = [];
  const app = erstelleApp(leseEinstellungen({ GEMINI_API_KEY: SCHLUESSEL, ...env }), {
    basis: gemini.basis, wartezeit: 10, gnadenfrist: 300, protokoll: (e) => protokoll.push(e), ...optionen,
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  t.after(async () => { await app.schliesse(); await gemini.schliesse(); });
  return { gemini, app, protokoll, port, http: `http://127.0.0.1:${port}`, adresse: `ws://127.0.0.1:${port}/gespraech` };
}

function browser(adresse, start = { typ: 'start' }, kopf = { origin: HERKUNFT }) {
  const ws = new WebSocket(adresse, { headers: kopf });
  const b = { ws, alles: [], ton: 0, code: null, status: null, finde: (typ) => b.alles.find((n) => n.typ === typ), sende: (o) => ws.send(JSON.stringify(o)) };
  ws.on('open', () => { if (start) b.sende(start); });
  ws.on('message', (d, binaer) => { if (binaer) b.ton += d.length; else b.alles.push(JSON.parse(d)); });
  ws.on('close', (c) => { b.code = c; });
  ws.on('unexpected-response', (_, r) => { b.status = r.statusCode; ws.terminate(); });
  ws.on('error', () => {});
  b.warte = (typ, ms) => warteBis(() => b.finde(typ), `Nachricht ${typ}, bisher ${JSON.stringify(b.alles)}`, ms);
  return b;
}

test('Oberfläche wird mit Schutz-Kopfzeilen ausgeliefert, sonst nichts', async (t) => {
  const { http } = await aufbau(t);
  const seite = await fetch(http);
  assert.equal(seite.status, 200);
  assert.match(seite.headers.get('content-security-policy'), /default-src 'none'.*frame-ancestors 'none'/);
  assert.equal(seite.headers.get('x-content-type-options'), 'nosniff');
  const html = await seite.text();
  assert.doesNotMatch(html, /<script(?![^>]*src=)|style="|\son\w+="/);
  for (const [, pfad] of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) assert.equal((await fetch(http + pfad)).status, 200, pfad);
  for (const p of ['/.env', '/package.json', '/server/start.mjs', '/verbrauch.json', '/%2e%2e/.env', '/.git/config']) assert.equal((await fetch(http + p)).status, 404, p);
  assert.equal((await fetch(http, { method: 'POST' })).status, 405);
  const roh = await new Promise((fertig) => {
    let text = '';
    const s = connect(new URL(http).port, '127.0.0.1', () => s.end('GET /../.env HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'));
    s.on('data', (d) => { text += d; }).on('close', () => fertig(text));
  });
  assert.match(roh, /^HTTP\/1.1 404/);
});

test('Fremde Herkunft, fehlende Herkunft und falscher Pfad werden abgelehnt', async (t) => {
  const { adresse, gemini } = await aufbau(t);
  for (const [a, kopf, status] of [[adresse, { origin: 'https://fremd.example' }, 403], [adresse, {}, 403], [`${adresse}x`, { origin: HERKUNFT }, 404]]) {
    const b = browser(a, undefined, kopf);
    await warteBis(() => b.status === status, `Status ${status}, war ${b.status}`);
  }
  assert.equal(gemini.verbindungen.length, 0);
});

test('Ganzes Gespräch: Begrüßung, Ton in beide Richtungen, Mitschrift, Ende', async (t) => {
  const { adresse, gemini, protokoll, app } = await aufbau(t);
  const b = browser(adresse);
  await b.warte('bereit');
  const v = gemini.letzte;
  assert.equal(v.setup.model, 'models/gemini-live-1');
  assert.deepEqual(v.setup.generationConfig.responseModalities, ['AUDIO']);
  await warteBis(() => v.texte.length === 1, 'Begrüßung');
  b.ws.send(Buffer.alloc(1280));
  await warteBis(() => v.ton === 1280, 'Ton bei Gemini');
  b.ws.send(Buffer.alloc(1281)); // halber Messwert
  v.sende({ serverContent: { inputTranscription: { text: 'Hallo' } } });
  v.sende(antwortTon(0.5));
  v.sende({ serverContent: { outputTranscription: { text: 'Guten Tag' }, turnComplete: true }, usageMetadata: { responseTokenCount: 7, promptTokensDetails: [{ modality: 'TEXT', tokenCount: 5 }, { modality: 'AUDIO', tokenCount: 3 }] } });
  await b.warte('antwort_fertig');
  assert.equal(b.ton, 24000);
  assert.equal(v.ton, 1280);
  assert.deepEqual(b.alles.filter((n) => n.typ === 'text').map((n) => [n.von, n.text]), [['nutzer', 'Hallo'], ['ki', 'Guten Tag']]);
  b.sende({ typ: 'auflegen' });
  assert.equal((await b.warte('ende')).grund, 'aufgelegt');
  await warteBis(() => b.code === 1000 && v.ws.readyState === 3, 'beide Seiten zu');
  assert.deepEqual(protokoll.at(-1).tokens, { einText: 5, einTon: 3, aus: 7 });
  assert.equal(app.limits.stand.laufend, 0);
});

test('Schlüssel und innere Regeln erreichen den Browser und das Protokoll nie', async (t) => {
  const { adresse, gemini, protokoll, http } = await aufbau(t);
  gemini.ablehnen = { code: 1008, grund: `API key ${SCHLUESSEL} not valid` };
  const b = browser(adresse);
  assert.equal((await b.warte('ende')).grund, 'ki_zugang');
  assert.match(gemini.letzte.url, new RegExp(SCHLUESSEL)); // Gegenprobe: Gemini bekommt ihn
  const seiten = await Promise.all(['/', '/app.js', '/verbindung.js', '/ton.js'].map((p) => fetch(http + p).then((r) => r.text())));
  assert.doesNotMatch(JSON.stringify([b.alles, protokoll, seiten]), new RegExp(`${SCHLUESSEL}|generativelanguage|So sprichst du`));
});

test('Ohne Schlüssel gibt es eine klare Meldung und keinen Verbindungsversuch', async (t) => {
  const { adresse, gemini } = await aufbau(t, { GEMINI_API_KEY: '' });
  assert.equal((await browser(adresse).warte('ende')).grund, 'ki_zugang');
  assert.equal(gemini.verbindungen.length, 0);
});

test('Kontingent aufgebraucht: keine weiteren Versuche', async (t) => {
  const { adresse, gemini } = await aufbau(t);
  gemini.ablehnen = { code: 1011, grund: 'You exceeded your current quota' };
  assert.equal((await browser(adresse).warte('ende')).grund, 'ki_kontingent');
  assert.equal(gemini.verbindungen.length, 1);
});

test('Gemini dauerhaft gestört: nach fünf neuen Versuchen ist Schluss', async (t) => {
  const { adresse, gemini } = await aufbau(t);
  gemini.ablehnen = { code: 1011, grund: 'internal' };
  assert.equal((await browser(adresse).warte('ende')).grund, 'ki_nicht_erreichbar');
  assert.equal(gemini.verbindungen.length, 6);
});

test('Nutzer unterbricht: Nachricht kommt vor dem Ton der neuen Antwort', async (t) => {
  const { adresse, gemini } = await aufbau(t);
  const b = browser(adresse);
  await b.warte('bereit');
  const folge = [];
  b.ws.on('message', (d, binaer) => folge.push(binaer ? 'ton' : JSON.parse(d).typ));
  gemini.letzte.sende(antwortTon(1));
  gemini.letzte.sende({ serverContent: { interrupted: true } });
  gemini.letzte.sende(antwortTon(0.2));
  await warteBis(() => folge.length === 3, 'drei Nachrichten');
  assert.deepEqual(folge, ['ton', 'unterbrochen', 'ton']);
});

test('Gemini bricht ab: Gespräch geht mit Gedächtnis weiter, ohne zweite Begrüßung', async (t) => {
  const { adresse, gemini } = await aufbau(t);
  const b = browser(adresse);
  await b.warte('bereit');
  await warteBis(() => gemini.letzte.texte.length === 1, 'Begrüßung');
  gemini.letzte.ws.terminate();
  await b.warte('ki_getrennt');
  await warteBis(() => b.alles.filter((n) => n.typ === 'bereit').length === 2, 'wieder bereit');
  assert.deepEqual(gemini.letzte.setup.sessionResumption, { handle: 'griff-1' });
  assert.equal(b.alles.at(-1).gedaechtnisVerloren, false);
  assert.equal(gemini.letzte.texte.length, 0);
});

test('Griff abgelaufen: weiter ohne Gedächtnis, und das wird gesagt', async (t) => {
  const { adresse, gemini } = await aufbau(t);
  const b = browser(adresse);
  await b.warte('bereit');
  gemini.ablehnen = { code: 1008, grund: 'handle not found' };
  gemini.letzte.ws.terminate();
  await warteBis(() => gemini.verbindungen.length === 2, 'Versuch mit Griff');
  gemini.ablehnen = null;
  await warteBis(() => b.alles.filter((n) => n.typ === 'bereit').length === 2, 'wieder bereit');
  assert.deepEqual(gemini.letzte.setup.sessionResumption, {});
  assert.equal(b.alles.at(-1).gedaechtnisVerloren, true);
});

test('Gemini kündigt das Ende an: nahtloser Wechsel', async (t) => {
  const { adresse, gemini } = await aufbau(t);
  const b = browser(adresse);
  await b.warte('bereit');
  gemini.letzte.sende({ goAway: { timeLeft: '10s' } });
  await warteBis(() => b.alles.filter((n) => n.typ === 'bereit').length === 2, 'wieder bereit');
  assert.equal(b.finde('ki_getrennt'), undefined);
});

function naechsterFreitag() {
  for (let i = 1; i < 30; i++) {
    const d = new Date(Date.now() + i * 86_400_000).toISOString().slice(0, 10);
    const { wochentag, frei } = freieTermine(d);
    if (wochentag === 'Freitag' && frei.length) return d;
  }
}
const TERMIN = { name: 'Alex Beispiel', anliegen: 'Platten', datum: naechsterFreitag(), uhrzeit: '09:00' };

test('Browser bricht ab: Gespräch und Termin sind danach noch da, Gemini wird so lange getrennt', async (t) => {
  const { adresse, gemini } = await aufbau(t);
  const b = browser(adresse);
  const { id } = await b.warte('sitzung');
  await b.warte('bereit');
  gemini.letzte.sende({ toolCall: { functionCalls: [{ id: 'w1', name: 'termin_vormerken', args: TERMIN }] } });
  assert.equal((await b.warte('termin')).termin.uhrzeit, '09:00');
  await warteBis(() => gemini.letzte.ergebnisse[0]?.response.status === 'vorgemerkt', 'Antwort an die KI');
  const alt = gemini.letzte;
  b.ws.terminate();
  await warteBis(() => alt.ws.readyState === 3, 'Gemini getrennt');
  const c = browser(adresse, { typ: 'start', sitzung: id });
  assert.equal((await c.warte('sitzung')).termin.name, 'Alex Beispiel');
  assert.equal((await c.warte('bereit')).gedaechtnisVerloren, false);
});

test('Browser kommt nicht zurück: Gespräch endet und macht den Platz frei', async (t) => {
  const { adresse, app, protokoll } = await aufbau(t);
  const b = browser(adresse);
  const { id } = await b.warte('sitzung');
  b.ws.terminate();
  await warteBis(() => app.limits.stand.laufend === 0, 'Platz frei');
  assert.equal(protokoll.at(-1).grund, 'abgebrochen');
  assert.equal((await browser(adresse, { typ: 'start', sitzung: id }).warte('ende')).grund, 'sitzung_abgelaufen');
});

test('Erfundene oder kaputte Sitzungsnummer wird abgelehnt', async (t) => {
  const { adresse, gemini } = await aufbau(t);
  for (const sitzung of ['x', 5, null, {}]) assert.equal((await browser(adresse, { typ: 'start', sitzung }).warte('ende')).grund, 'sitzung_abgelaufen');
  assert.equal(gemini.verbindungen.length, 0);
});

test('KI will unmöglichen Termin: Fehler zurück an die KI, Karte bleibt leer', async (t) => {
  const { adresse, gemini } = await aufbau(t);
  const b = browser(adresse);
  await b.warte('bereit');
  gemini.letzte.sende({ toolCall: { functionCalls: [{ id: 'w1', name: 'termin_vormerken', args: { ...TERMIN, uhrzeit: firma.belegt.Freitag[0] } }, { id: 'w2', name: 'server_loeschen', args: {} }] } });
  await warteBis(() => gemini.letzte.ergebnisse.length === 2, 'Ergebnisse');
  assert.match(gemini.letzte.ergebnisse[0].response.fehler, /nicht frei/);
  assert.match(gemini.letzte.ergebnisse[1].response.fehler, /gibt es nicht/);
  assert.equal(b.finde('termin'), undefined);
});

test('Limits: besetzt, pro Stunde und pro Tag', async (t) => {
  const { adresse } = await aufbau(t, { MAX_GLEICHZEITIG: '1', MAX_GESPRAECHE_PRO_STUNDE_UND_IP: '2' });
  const a = browser(adresse);
  await a.warte('bereit');
  assert.equal((await browser(adresse).warte('ende')).grund, 'besetzt');
  a.sende({ typ: 'auflegen' });
  await a.warte('ende');
  const c = browser(adresse);
  await c.warte('bereit');
  c.sende({ typ: 'auflegen' });
  await c.warte('ende');
  assert.equal((await browser(adresse).warte('ende')).grund, 'zu_viele_gespraeche');
});

test('Gefälschtes X-Forwarded-For umgeht die Bremse nicht', async (t) => {
  for (const [env, erwartet] of [[{}, 'zu_viele_gespraeche'], [{ HINTER_PROXY: '1' }, 'zu_viele_gespraeche']]) {
    const { adresse } = await aufbau(t, { MAX_GESPRAECHE_PRO_STUNDE_UND_IP: '1', ...env });
    const a = browser(adresse, undefined, { origin: HERKUNFT, 'x-forwarded-for': '1.1.1.1, 7.7.7.7' });
    await a.warte('bereit');
    assert.equal((await browser(adresse, undefined, { origin: HERKUNFT, 'x-forwarded-for': '2.2.2.2, 7.7.7.7' }).warte('ende')).grund, erwartet);
  }
});

test('Zeitlimit und Leerlauf beenden das Gespräch', async (t) => {
  const e = leseEinstellungen({ GEMINI_API_KEY: SCHLUESSEL });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
  for (const [sekunden, vor, grund] of [[45, 45_000, 'zeit'], [300, 62_000, 'leerlauf']]) {
    const gesendet = [];
    const ws = { readyState: 1, bufferedAmount: 0, on() {}, send: (x) => gesendet.push(JSON.parse(x)), close() {} };
    let verbraucht = null;
    const s = new Sitzung({ einstellungen: e, basis: 'ws://127.0.0.1:1/', freigabe: { sekunden, beende: (v) => { verbraucht = v; } }, gnadenfrist: 1000, wartezeit: 1e9, protokoll() {}, beiEnde() {} });
    s.verbinde(ws);
    for (let i = 0; i < vor / 1000; i++) t.mock.timers.tick(1000);
    assert.equal(gesendet.at(-1).grund, grund);
    assert.equal(gesendet.some((n) => n.grund === 'zeit_bald_um'), grund === 'zeit');
    assert.ok(Math.abs(verbraucht - vor / 1000) <= 2, `${verbraucht}`);
  }
});

test('Tonflut wird auf Echtzeit begrenzt, zu große Pakete trennen', async (t) => {
  const { adresse, gemini } = await aufbau(t);
  const b = browser(adresse);
  await b.warte('bereit');
  for (let i = 0; i < 40; i++) b.ws.send(Buffer.alloc(16_000)); // 20 Sekunden Ton auf einmal
  b.sende({ typ: 'ton_pause' });
  await warteBis(() => gemini.letzte.tonPausen === 1, 'Pause');
  assert.ok(gemini.letzte.ton <= 4 * 32_000, `${gemini.letzte.ton}`);
  b.ws.send(Buffer.alloc(40_000));
  await warteBis(() => b.code === 1009 || b.code === 1006, 'getrennt');
});

test('Text: gültig geht durch, zu lang, leer und zu schnell nicht', async (t) => {
  const { adresse, gemini } = await aufbau(t);
  const b = browser(adresse);
  await b.warte('bereit');
  for (const text of ['x'.repeat(301), '   ', 'Habt ihr offen?', 'zu schnell']) b.sende({ typ: 'text', text });
  b.sende({ typ: 'text', text: 5 });
  b.ws.send('kein json');
  b.ws.send('null');
  await warteBis(() => b.alles.filter((n) => n.grund === 'text_abgelehnt').length === 3, 'drei Ablehnungen');
  await warteBis(() => gemini.letzte.texte.length === 2, 'Text bei Gemini');
  assert.equal(gemini.letzte.texte[1], 'Habt ihr offen?');
});

test('Wer nicht mit "start" beginnt, fliegt raus', async (t) => {
  const { adresse, gemini } = await aufbau(t);
  const b = browser(adresse, { typ: 'text', text: 'hi' });
  await warteBis(() => b.code === 1008, 'getrennt');
  const c = browser(adresse, null);
  c.ws.on('open', () => c.ws.send(Buffer.alloc(100)));
  await warteBis(() => c.code === 1008, 'getrennt');
  assert.equal(gemini.verbindungen.length, 0);
});

// Der Browser-Teil der Verbindung gegen den echten Server
class MitHerkunft extends WebSocket { constructor(a) { super(a, { headers: { origin: HERKUNFT } }); this.on('error', () => {}); } }
function client(adresse, extra = {}) {
  const c = { alles: [], getrennt: 0, ende: null };
  c.v = new Verbindung({ adresse, WebSocket: MitHerkunft, pause: 20, beiNachricht: (n) => c.alles.push(n), beiTon() {}, beiGetrennt: () => c.getrennt++, beiEnde: (g) => { c.ende = g; }, ...extra });
  c.bereit = (n) => warteBis(() => c.alles.filter((x) => x.typ === 'bereit').length === n, `${n}-mal bereit`);
  return c;
}

test('Client: Netz weg und wieder da setzt dasselbe Gespräch fort', async (t) => {
  const { adresse, app } = await aufbau(t);
  const c = client(adresse);
  await c.bereit(1);
  c.v.netzWeg();
  c.v.netzDa();
  await c.bereit(2);
  const ids = c.alles.filter((n) => n.typ === 'sitzung').map((n) => n.id);
  assert.equal(ids[0], ids[1]);
  assert.equal(c.getrennt, 1);
  assert.equal(app.limits.stand.gespraeche, 1);
  c.v.auflegen();
  assert.equal(c.ende, 'aufgelegt');
  await warteBis(() => app.limits.stand.laufend === 0, 'Server hat beendet');
});

test('Client: tote Leitung fällt am fehlenden Puls auf', async (t) => {
  const { adresse } = await aufbau(t); // Server-Puls alle 5 s, hier absichtlich zu selten
  const c = client(adresse, { pulsFrist: 150 });
  await c.bereit(2);
  assert.ok(c.getrennt >= 1);
  c.v.auflegen();
});

test('Client: Server gar nicht erreichbar', async () => {
  const c = client('ws://127.0.0.1:1/gespraech');
  await warteBis(() => c.ende === 'server_nicht_erreichbar', 'Meldung');
});
