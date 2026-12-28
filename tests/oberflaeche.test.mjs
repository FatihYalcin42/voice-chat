import test from 'node:test';
import assert from 'node:assert/strict';
import { Umrechner, zuFloat } from '../public/ton.js';
import { Verlauf } from '../public/verlauf.js';

const sinus = (rate, hz, sekunden = 1) => Float32Array.from({ length: rate * sekunden }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));
const lautstaerke = (pcm) => Math.sqrt(pcm.reduce((s, w) => s + (w / 32768) ** 2, 0) / pcm.length);

test('Umrechnen auf 16 kHz: Länge und Lautstärke bleiben erhalten', () => {
  for (const rate of [16000, 44100, 48000, 96000, 8000]) {
    const pcm = new Umrechner(rate).rechne(sinus(rate, 440));
    assert.ok(Math.abs(pcm.length - 16000) <= 1, `${rate}: ${pcm.length}`);
    assert.ok(Math.abs(lautstaerke(pcm) - 0.3535) < 0.01, `${rate}: ${lautstaerke(pcm)}`);
  }
});

test('Umrechnen in Blöcken ergibt dasselbe wie am Stück', () => {
  const ganz = sinus(44100, 300);
  const u = new Umrechner(44100);
  const teile = [];
  for (let i = 0; i < ganz.length; i += 1764) teile.push(...u.rechne(ganz.subarray(i, i + 1764)));
  const amStueck = [...new Umrechner(44100).rechne(ganz)];
  assert.equal(teile.length, amStueck.length);
  assert.ok(teile.every((w, i) => Math.abs(w - amStueck[i]) <= 1));
});

test('Zu lauter Ton wird begrenzt statt umzukippen', () => {
  assert.deepEqual([...new Umrechner(16000).rechne(Float32Array.of(2, -2, 0))], [32767, -32768, 0]);
  assert.deepEqual([...zuFloat(Int16Array.of(-32768, 0, 16384).buffer)], [-1, 0, 0.5]);
});

const kurz = (v) => v.eintraege.map((e) => `${e.von}${e.unterbrochen ? '!' : ''}:${e.text}`);

test('Mitschrift: Stücke werden zusammengesetzt', () => {
  const v = new Verlauf();
  v.text('ki', 'Hallo'); v.text('ki', ' du.'); v.antwortFertig();
  v.text('nutzer', 'Was '); v.text('nutzer', 'kostet'); v.text('ki', '49'); v.text('nutzer', ' das?'); v.text('ki', ' Euro.'); v.antwortFertig();
  v.text('nutzer', 'Danke');
  assert.deepEqual(kurz(v), ['ki:Hallo du.', 'nutzer:Was kostet das?', 'ki:49 Euro.', 'nutzer:Danke']);
});

test('Mitschrift: verspäteter Text der Person steht vor der Antwort', () => {
  const v = new Verlauf();
  v.text('ki', 'Ja.'); v.text('nutzer', 'Offen?');
  assert.deepEqual(kurz(v), ['nutzer:Offen?', 'ki:Ja.']);
});

test('Mitschrift: Unterbrechung', () => {
  const v = new Verlauf();
  v.text('nutzer', 'Preise?'); v.text('ki', 'Die kleine'); v.unterbrochen();
  v.text('nutzer', 'Stopp, '); v.antwortFertig(); v.text('nutzer', 'nur Samstag'); v.text('ki', 'Ab zehn.');
  assert.deepEqual(kurz(v), ['nutzer:Preise?', 'ki!:Die kleine', 'nutzer:Stopp, nur Samstag', 'ki:Ab zehn.']);
  assert.equal(new Verlauf().unterbrochen(), null);
});
