import { Mikrofon, Wiedergabe } from './ton.js';
import { Rad } from './rad.js';
import { Verbindung } from './verbindung.js';
import { Verlauf } from './verlauf.js';

const el = (id) => document.getElementById(id);
const rad = new Rad(el('rad'));

const MIKROFON = {
  verweigert: 'Das Mikrofon ist für diese Seite gesperrt. Klicke links neben der Adresse auf das Symbol, erlaube das Mikrofon und rufe noch einmal an.',
  fehlt: 'Der Browser findet kein Mikrofon. Schließe eines an und rufe noch einmal an.',
  belegt: 'Das Mikrofon lässt sich nicht öffnen. Schließe andere Programme, die es benutzen, und rufe noch einmal an.',
  unsicher: 'Der Browser gibt das Mikrofon nur über HTTPS oder localhost frei. Öffne die Seite über eine solche Adresse.',
};
const ENDE = {
  aufgelegt: 'Aufgelegt.',
  zeit: 'Die Zeit für dieses Gespräch ist um.',
  leerlauf: 'Es war länger still, deshalb ist das Gespräch beendet.',
};
const ENDE_FEHLER = {
  besetzt: 'Gerade ist besetzt. Versuche es in ein paar Minuten noch einmal.',
  zu_viele_gespraeche: 'Von deinem Anschluss kamen zu viele Anrufe. In einer Stunde geht es wieder.',
  tageslimit: 'Das Tageslimit der Demo ist erreicht. Morgen geht es wieder.',
  ki_zugang: 'Der Server kann sich nicht bei Gemini anmelden. Prüfe GEMINI_API_KEY, GEMINI_MODELL und GEMINI_STIMME in der Datei .env.',
  ki_kontingent: 'Das Gemini-Kontingent ist aufgebraucht. Versuche es später noch einmal.',
  ki_nicht_erreichbar: 'Die KI ist gerade nicht erreichbar. Versuche es in ein paar Minuten noch einmal.',
  server_nicht_erreichbar: 'Der Server antwortet nicht. Prüfe, ob er läuft, und rufe noch einmal an.',
  verbindung_verloren: 'Die Verbindung kam nicht zurück. Prüfe dein Internet und rufe noch einmal an.',
  sitzung_abgelaufen: 'Die Unterbrechung war zu lang. Rufe noch einmal an.',
  anderswo_geoeffnet: 'Das Gespräch läuft in einem anderen Fenster weiter.',
  server_stopp: 'Der Server wurde beendet. Starte ihn und rufe noch einmal an.',
};

let anruf = null; // null, solange kein Gespräch läuft

function zeige() {
  const a = anruf;
  const haupt = el('haupt');
  haupt.textContent = a ? 'Auflegen' : 'Anrufen';
  haupt.classList.toggle('auflegen', !!a);
  el('bedienung').hidden = el('tippen').hidden = !a || a.phase === 'mikrofon';
  el('stumm').hidden = !a?.mikrofon;
  el('stumm').setAttribute('aria-pressed', !!a?.mikrofon?.stumm);
  el('stopp').disabled = !a?.wiedergabe.laeuft;
  rad.dreht = !!a && ['verbinden', 'getrennt'].includes(a.phase);
  rad.quelle = null;
  if (!a) return;
  if (a.wiedergabe.laeuft) {
    rad.quelle = a.wiedergabe.analyse;
    rad.farbe = '#C81E26';
  } else if (a.phase === 'bereit' && a.mikrofon && !a.mikrofon.stumm) {
    rad.quelle = a.mikrofon.analyse;
    rad.farbe = '#FFFFFF';
  }
  el('status').textContent = {
    mikrofon: 'Erlaube im Browser das Mikrofon.',
    verbinden: 'Es klingelt.',
    getrennt: 'Verbindung unterbrochen. Ich verbinde neu.',
    bereit: a.wiedergabe.laeuft ? 'Die KI spricht.'
      : !a.mikrofon ? 'Schreib deine Frage ins Feld.'
        : a.mikrofon.stumm ? 'Dein Mikrofon ist aus.' : 'Die KI hört zu.',
  }[a.phase];
}

function melde(text, ohneMikrofon = false) {
  el('meldung-text').textContent = text ?? '';
  el('meldung').hidden = !text;
  el('ohne-mikrofon').hidden = !ohneMikrofon;
}

function zeigeKarte(termin) {
  el('karte-leer').hidden = !!termin;
  el('karte-daten').hidden = !termin;
  if (!termin) return;
  el('k-name').textContent = termin.name;
  el('k-anliegen').textContent = termin.anliegen;
  el('k-tag').textContent = new Date(`${termin.datum}T12:00:00`).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
  el('k-uhrzeit').textContent = `${termin.uhrzeit} Uhr`;
}

// Nur textContent: Was Mensch oder KI sagen, wird nie als HTML gelesen.
function zeigeEintrag(eintrag) {
  if (!eintrag) return;
  const liste = el('verlauf');
  const unten = liste.scrollHeight - liste.scrollTop - liste.clientHeight < 60;
  el('mitschrift-leer').hidden = true;
  liste.hidden = false;
  if (!eintrag.li) {
    eintrag.li = document.createElement('li');
    eintrag.li.className = eintrag.von;
    if (eintrag.von !== 'system') {
      const wer = document.createElement('span');
      wer.className = 'nur-vorlesen';
      wer.textContent = eintrag.von === 'ki' ? 'KI: ' : 'Du: ';
      eintrag.li.append(wer);
    }
    eintrag.li.append(document.createElement('span'));
    liste.insertBefore(eintrag.li, eintrag.vor?.li ?? null);
  }
  eintrag.li.querySelector('span:last-of-type').textContent = eintrag.text.trim();
  if (eintrag.unterbrochen && !eintrag.li.querySelector('small')) {
    const notiz = document.createElement('small');
    notiz.textContent = 'Unterbrochen';
    eintrag.li.append(notiz);
  }
  if (unten) liste.scrollTop = liste.scrollHeight;
}
const notiz = (text) => zeigeEintrag({ von: 'system', text });

async function rufeAn(mitMikrofon) {
  melde(null);
  el('verlauf').replaceChildren();
  el('verlauf').hidden = true;
  el('mitschrift-leer').hidden = false;
  zeigeKarte(null);

  const a = { phase: mitMikrofon ? 'mikrofon' : 'verbinden', verlauf: new Verlauf(), mikrofon: null, verwerfen: false, antwortLaeuft: false };
  a.wiedergabe = new Wiedergabe({ beiWechsel: () => { if (a === anruf) zeige(); } });
  a.wiedergabe.wecke();
  anruf = a;
  zeige();

  if (mitMikrofon) {
    const mikrofon = new Mikrofon();
    try {
      await mikrofon.oeffne({
        beiTon: (pcm) => { if (a.phase === 'bereit') a.verbindung.sendeTon(pcm); },
        beiEnde: () => {
          if (a !== anruf) return;
          mikrofon.schliesse();
          a.mikrofon = null;
          a.verbindung?.sende({ typ: 'ton_pause' });
          melde('Das Mikrofon wurde getrennt. Du kannst weiter schreiben oder neu anrufen.');
          zeige();
        },
      });
    } catch (fehler) {
      mikrofon.schliesse();
      if (a === anruf) beende(MIKROFON[fehler.grund] ?? MIKROFON.belegt, true, true);
      return;
    }
    if (a !== anruf) return mikrofon.schliesse(); // währenddessen aufgelegt
    a.mikrofon = mikrofon;
    a.phase = 'verbinden';
    zeige();
  }

  a.verbindung = new Verbindung({
    adresse: `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/gespraech`,
    beiTon: (ton) => {
      a.antwortLaeuft = true;
      if (!a.verwerfen) a.wiedergabe.spiele(ton);
    },
    beiNachricht: (n) => verarbeite(a, n),
    beiGetrennt: () => {
      a.phase = 'getrennt';
      a.wiedergabe.stoppe();
      a.verlauf.antwortFertig();
      a.verwerfen = a.antwortLaeuft = false;
      zeige();
    },
    beiEnde: (grund) => beende(ENDE[grund] ?? ENDE_FEHLER[grund] ?? ENDE_FEHLER.ki_nicht_erreichbar, !ENDE[grund]),
  });
}

function stoppeAntwort(a) {
  if (!a.wiedergabe.stoppe()) return;
  a.verwerfen = a.antwortLaeuft; // Rest dieser Antwort nicht mehr abspielen
  zeigeEintrag(a.verlauf.unterbrochen());
}

function verarbeite(a, n) {
  if (n.typ === 'sitzung') {
    a.endeUm = Date.now() + n.restSekunden * 1000;
    zeigeKarte(n.termin);
  } else if (n.typ === 'bereit') {
    if (a.schonBereit) notiz(n.gedaechtnisVerloren ? 'Wieder verbunden. Die KI erinnert sich nicht mehr an das bisher Gesagte.' : 'Wieder verbunden.');
    a.schonBereit = true;
    a.phase = 'bereit';
  } else if (n.typ === 'ki_getrennt') {
    a.phase = 'getrennt';
    a.verlauf.antwortFertig();
    a.verwerfen = a.antwortLaeuft = false;
  } else if (n.typ === 'text') {
    zeigeEintrag(a.verlauf.text(n.von, n.text, n.getippt));
  } else if (n.typ === 'unterbrochen') {
    // Die Person ist ins Wort gefallen: sofort still sein
    if (a.wiedergabe.stoppe()) zeigeEintrag(a.verlauf.unterbrochen());
    else a.verlauf.antwortFertig();
    a.verwerfen = a.antwortLaeuft = false;
  } else if (n.typ === 'antwort_fertig') {
    a.verlauf.antwortFertig();
    a.verwerfen = a.antwortLaeuft = false;
  } else if (n.typ === 'termin') {
    zeigeKarte(n.termin);
  } else if (n.typ === 'hinweis') {
    if (n.grund === 'zeit_bald_um') notiz('Noch 30 Sekunden, dann endet das Gespräch.');
    if (n.grund === 'text_abgelehnt') notiz('Die Nachricht ging nicht durch. Warte kurz und sende sie noch einmal.');
  }
  zeige();
}

function beende(text, istFehler = false, ohneMikrofon = false) {
  const a = anruf;
  if (!a) return;
  anruf = null;
  a.mikrofon?.schliesse();
  a.wiedergabe.schliesse();
  zeige();
  el('rest').textContent = '';
  el('status').textContent = istFehler ? 'Kein Gespräch.' : text;
  melde(istFehler ? text : null, ohneMikrofon);
}

el('haupt').addEventListener('click', () => {
  if (!anruf) rufeAn(true);
  else if (anruf.verbindung) anruf.verbindung.auflegen();
  else beende(ENDE.aufgelegt);
});
el('ohne-mikrofon').addEventListener('click', async () => {
  await rufeAn(false);
  el('eingabe').focus();
});
el('stumm').addEventListener('click', () => {
  const m = anruf?.mikrofon;
  if (!m) return;
  m.stumm = !m.stumm;
  if (m.stumm) anruf.verbindung?.sende({ typ: 'ton_pause' });
  zeige();
});
el('stopp').addEventListener('click', () => {
  if (anruf) stoppeAntwort(anruf);
});
el('tippen').addEventListener('submit', (ereignis) => {
  ereignis.preventDefault();
  const text = el('eingabe').value.trim();
  if (!text || anruf?.phase !== 'bereit') return;
  stoppeAntwort(anruf);
  if (anruf.verbindung.sende({ typ: 'text', text })) el('eingabe').value = '';
});

addEventListener('offline', () => anruf?.verbindung?.netzWeg());
addEventListener('online', () => anruf?.verbindung?.netzDa());
addEventListener('pagehide', () => anruf?.verbindung?.auflegen());
setInterval(() => {
  if (!anruf?.endeUm || anruf.phase === 'getrennt') return;
  const s = Math.max(0, Math.round((anruf.endeUm - Date.now()) / 1000));
  el('rest').textContent = `Noch ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} Minuten`;
}, 500);
