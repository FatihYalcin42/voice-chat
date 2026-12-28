import test from 'node:test';
import assert from 'node:assert/strict';
import { freieTermine, fuehreAus, merkeTermin, systemanweisung, werkzeuge } from '../server/empfang.mjs';

const JETZT = Date.parse('2027-01-05T10:30:00+01:00'); // Dienstag, 10:30 Uhr

test('freie Zeiten: ohne belegte und heute ohne vergangene', () => {
  assert.deepEqual(freieTermine('2027-01-06', JETZT).frei, ['09:00', '10:00', '13:00', '14:00', '16:00']);
  assert.deepEqual(freieTermine('2027-01-05', JETZT).frei, ['11:00', '13:00', '16:00']);
  assert.deepEqual(freieTermine('2027-01-09', JETZT).frei, ['11:00', '13:00']);
});

test('geschlossene Tage, Vergangenheit, zu weit voraus und Unsinn', () => {
  assert.match(freieTermine('2027-01-10', JETZT).hinweis, /Sonntag/);
  assert.match(freieTermine('2027-01-01', Date.parse('2026-12-28T12:00:00+01:00')).hinweis, /Feiertag/);
  assert.match(freieTermine('2027-01-04', JETZT).fehler, /Vergangenheit/);
  assert.match(freieTermine('2027-06-01', JETZT).fehler, /60 Tage/);
  for (const d of ['2027-02-30', 'morgen', '', null, undefined, {}]) assert.match(freieTermine(d, JETZT).fehler, /ungültig/);
});

test('Tageswechsel richtet sich nach deutscher Zeit', () => {
  const kurzNachMitternacht = Date.parse('2027-01-06T00:15:00+01:00');
  assert.match(freieTermine('2027-01-05', kurzNachMitternacht).fehler, /Vergangenheit/);
});

const gut = { name: 'Alex Beispiel', anliegen: 'kleine Inspektion', datum: '2027-01-08', uhrzeit: '09:00' };

test('Termin vormerken', () => {
  assert.deepEqual(merkeTermin(gut, JETZT).termin, { ...gut, wochentag: 'Freitag' });
});

test('Termin nur mit vollständigen und möglichen Angaben', () => {
  assert.match(merkeTermin({ ...gut, uhrzeit: '10:00' }, JETZT).fehler, /nicht frei/);
  assert.match(merkeTermin({ ...gut, uhrzeit: '03:00' }, JETZT).fehler, /nicht frei/);
  assert.match(merkeTermin({ ...gut, datum: '2027-01-11' }, JETZT).fehler, /geschlossen/);
  assert.match(merkeTermin({ ...gut, name: ' ' }, JETZT).fehler, /Name/);
  assert.match(merkeTermin({ ...gut, anliegen: 'x'.repeat(121) }, JETZT).fehler, /Anliegen/);
  assert.match(merkeTermin({}, JETZT).fehler, /Name/);
  assert.match(merkeTermin(undefined, JETZT).fehler, /Name/);
});

test('Steuerzeichen und spitze Klammern werden entfernt, fremde Felder verworfen', () => {
  const { termin } = merkeTermin({ ...gut, name: '<b>Alex</b>\n\u202Ex', preis: 0 }, JETZT);
  assert.equal(termin.name, 'b Alex /b x');
  assert.equal('preis' in termin, false);
});

test('Werkzeuge: löschen, unbekannt, fehlende Angaben', () => {
  assert.equal(fuehreAus('termin_loeschen', {}).termin, null);
  assert.match(fuehreAus('datei_lesen', {}).antwort.fehler, /gibt es nicht/);
  assert.match(fuehreAus('termin_vormerken', null).antwort.fehler, /Name/);
  assert.equal(fuehreAus('termin_vormerken', { ...gut, uhrzeit: '10:00' }, JETZT).termin, undefined);
});

test('Systemanweisung enthält Kalender und Wissen, jedes Werkzeug ist umgesetzt', () => {
  const text = systemanweisung(JETZT);
  assert.match(text, /Dienstag 2027-01-05 \(heute\), Mittwoch 2027-01-06 \(morgen\)/);
  assert.match(text, /49 Euro/);
  for (const w of werkzeuge) assert.doesNotMatch(JSON.stringify(fuehreAus(w.name, {})), /gibt es nicht/);
});
