// Begrenzt Gespräche pro IP, pro Tag und gleichzeitig.
// Die Tageswerte stehen in einer Datei, damit ein Neustart sie nicht auf null setzt.
import { readFileSync, writeFileSync } from 'node:fs';
import { isIPv6 } from 'node:net';

const STUNDE = 3_600_000;
const MINDESTDAUER = 30;

export function tagInBerlin(zeit) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(zeit);
}

// Bei IPv6 hat ein Anschluss meist ein ganzes /64-Netz. Sonst wäre die Bremse leicht zu umgehen.
export function ipSchluessel(ip = '') {
  if (ip.startsWith('::ffff:') && ip.includes('.')) return ip.slice(7);
  if (!isIPv6(ip)) return ip;
  const [links, rechts] = ip.split('%')[0].split('::');
  const teile = links ? links.split(':') : [];
  if (rechts !== undefined) {
    const ende = rechts ? rechts.split(':') : [];
    while (teile.length + ende.length < 8) teile.push('0');
    teile.push(...ende);
  }
  return teile.slice(0, 4).map((t) => parseInt(t, 16).toString(16)).join(':') + '::/64';
}

export class Limits {
  #e; #datei; #jetzt; #laufend = 0; #proIp = new Map(); #tag;

  constructor(einstellungen, { datei = null, jetzt = Date.now } = {}) {
    this.#e = einstellungen;
    this.#datei = datei;
    this.#jetzt = jetzt;
    this.#tag = { tag: tagInBerlin(jetzt()), gespraeche: 0, sekunden: 0 };
    if (!datei) return;
    try {
      const alt = JSON.parse(readFileSync(datei, 'utf8'));
      if (alt.tag === this.#tag.tag && Number.isFinite(alt.gespraeche) && Number.isFinite(alt.sekunden)) this.#tag = alt;
    } catch (fehler) {
      if (fehler.code !== 'ENOENT') console.warn('Verbrauchsdatei ist nicht lesbar, die Tageszählung beginnt neu.');
    }
  }

  get stand() { return { ...this.#tag, laufend: this.#laufend }; }

  // Ergebnis: { grund } bei Ablehnung, sonst { sekunden, beende(verbraucht) }.
  // Die volle Dauer wird vorab abgezogen und am Ende berichtigt. So bleibt sie auch nach einem Absturz gezählt.
  starte(ip) {
    this.#neuerTag();
    const jetzt = this.#jetzt();
    for (const [k, zeiten] of this.#proIp) {
      const frisch = zeiten.filter((z) => jetzt - z < STUNDE);
      if (frisch.length) this.#proIp.set(k, frisch); else this.#proIp.delete(k);
    }
    const schluessel = ipSchluessel(ip);
    const zeiten = this.#proIp.get(schluessel) ?? [];
    const sekunden = Math.min(this.#e.maxSekunden, this.#e.maxSekundenProTag - this.#tag.sekunden);

    if (this.#laufend >= this.#e.maxGleichzeitig) return { grund: 'besetzt' };
    if (zeiten.length >= this.#e.maxProStundeUndIp) return { grund: 'zu_viele_gespraeche' };
    if (this.#tag.gespraeche >= this.#e.maxProTag || sekunden < MINDESTDAUER) return { grund: 'tageslimit' };

    this.#proIp.set(schluessel, [...zeiten, jetzt]);
    this.#laufend++;
    this.#tag.gespraeche++;
    this.#tag.sekunden += sekunden;
    this.#speichern();

    const tag = this.#tag.tag;
    let offen = true;
    return {
      sekunden,
      beende: (verbraucht) => {
        if (!offen) return;
        offen = false;
        this.#laufend--;
        this.#neuerTag();
        if (this.#tag.tag !== tag) return;
        this.#tag.sekunden -= sekunden - Math.min(sekunden, Math.ceil(verbraucht));
        this.#speichern();
      },
    };
  }

  #neuerTag() {
    const tag = tagInBerlin(this.#jetzt());
    if (tag !== this.#tag.tag) this.#tag = { tag, gespraeche: 0, sekunden: 0 };
  }

  #speichern() {
    if (this.#datei) writeFileSync(this.#datei, JSON.stringify(this.#tag));
  }
}
