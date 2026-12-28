import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Limits, ipSchluessel } from '../server/limits.mjs';
import { leseEinstellungen } from '../server/einstellungen.mjs';

const E = { maxSekunden: 300, maxGleichzeitig: 2, maxProStundeUndIp: 3, maxProTag: 5, maxSekundenProTag: 1000 };
const START = Date.parse('2027-01-05T10:00:00+01:00');
const uhr = () => { const u = () => u.zeit; u.zeit = START; return u; };

test('gleichzeitige Gespräche', () => {
  const l = new Limits(E, { jetzt: uhr() });
  const a = l.starte('1.1.1.1');
  l.starte('2.2.2.2');
  assert.equal(l.starte('3.3.3.3').grund, 'besetzt');
  a.beende(10);
  a.beende(10); // doppelt beenden zählt nur einmal
  assert.equal(l.stand.laufend, 1);
  assert.equal(l.starte('3.3.3.3').grund, undefined);
});

test('pro IP und Stunde, danach wieder frei', () => {
  const jetzt = uhr();
  const l = new Limits(E, { jetzt });
  for (let i = 0; i < 3; i++) l.starte('1.1.1.1').beende(1);
  assert.equal(l.starte('1.1.1.1').grund, 'zu_viele_gespraeche');
  assert.equal(l.starte('::ffff:1.1.1.1').grund, 'zu_viele_gespraeche');
  assert.equal(l.starte('2.2.2.2').grund, undefined);
  jetzt.zeit += 3_600_001;
  assert.equal(l.starte('1.1.1.1').grund, undefined);
});

test('Gespräche pro Tag, am nächsten Tag wieder frei', () => {
  const jetzt = uhr();
  const l = new Limits(E, { jetzt });
  for (let i = 0; i < 5; i++) l.starte(`1.1.1.${i}`).beende(1);
  assert.equal(l.starte('9.9.9.9').grund, 'tageslimit');
  jetzt.zeit += 86_400_000;
  assert.equal(l.starte('9.9.9.9').grund, undefined);
});

test('Minuten pro Tag: letztes Gespräch wird kürzer, danach ist Schluss', () => {
  const l = new Limits(E, { jetzt: uhr() });
  for (let i = 0; i < 3; i++) l.starte(`1.1.1.${i}`).beende(300);
  const letztes = l.starte('2.2.2.2');
  assert.equal(letztes.sekunden, 100);
  letztes.beende(100);
  assert.equal(l.starte('3.3.3.3').grund, 'tageslimit');
});

test('Zählung übersteht Neustart und Absturz', (t) => {
  const ordner = mkdtempSync(join(tmpdir(), 'limits-'));
  t.after(() => rmSync(ordner, { recursive: true }));
  const datei = join(ordner, 'verbrauch.json');
  const l = new Limits(E, { jetzt: uhr(), datei });
  l.starte('1.1.1.1').beende(20);
  l.starte('1.1.1.1'); // Absturz: nie beendet, zählt voll
  assert.deepEqual(new Limits(E, { jetzt: uhr(), datei }).stand, { tag: '2027-01-05', gespraeche: 2, sekunden: 320, laufend: 0 });
  writeFileSync(datei, 'kaputt');
  assert.equal(new Limits(E, { jetzt: uhr(), datei }).stand.gespraeche, 0);
});

test('IPv6 zählt pro /64-Netz', () => {
  assert.equal(ipSchluessel('2001:db8:1:2:aaaa::1'), ipSchluessel('2001:db8:1:2:bbbb::9'));
  assert.notEqual(ipSchluessel('2001:db8:1:2::1'), ipSchluessel('2001:db8:1:3::1'));
  assert.equal(ipSchluessel('::1'), '0:0:0:0::/64');
});

test('Einstellungen lehnen Unsinn ab', () => {
  assert.equal(leseEinstellungen({}).adresse, '127.0.0.1');
  assert.throws(() => leseEinstellungen({ MAX_GLEICHZEITIG: '-1' }), /MAX_GLEICHZEITIG/);
  assert.throws(() => leseEinstellungen({ PORT: 'abc' }), /PORT/);
  assert.throws(() => leseEinstellungen({ ERLAUBTE_HERKUNFT: '*' }), /ERLAUBTE_HERKUNFT/);
});
