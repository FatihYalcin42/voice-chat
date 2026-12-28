// Ein Gespräch. Verbindet einen Browser mit Gemini und überlebt kurze Abbrüche auf beiden Seiten.
import { randomBytes } from 'node:crypto';
import { Gemini } from './gemini.mjs';
import { BEGRUESSUNG, fuehreAus, systemanweisung, werkzeuge } from './empfang.mjs';

const TON_PRO_SEKUNDE = 32_000; // 16 kHz, 16 Bit, mono
const KI_TON_PRO_SEKUNDE = 48_000; // 24 kHz, 16 Bit, mono
const MAX_NEUVERBINDUNGEN = 5;
const MAX_STAU = 4 * 1024 * 1024;

export class Sitzung {
  id = randomBytes(18).toString('base64url');
  #o; #browser = null; #gemini = null; #griff = null; #termin = null;
  #zu = false; #begruesst = false; #neuverbindungen = 0;
  #verbraucht = 0; #verbundenSeit = 0; #letzteAktivitaet = Date.now();
  #uhren = {}; #tonGuthaben = 3 * TON_PRO_SEKUNDE; #tonZeit = Date.now(); #letzterText = 0;
  #tokens = { einText: 0, einTon: 0, aus: 0 };

  // o: { einstellungen, basis, freigabe, gnadenfrist, wartezeit, beiEnde, protokoll }
  constructor(o) { this.#o = o; }

  get beendet() { return this.#zu; }

  verbinde(browser) {
    if (this.#zu) return false;
    this.#browser?.close(4000, 'ersetzt');
    clearTimeout(this.#uhren.gnade);
    this.#zeitAnhalten();
    this.#browser = browser;
    this.#verbundenSeit = Date.now();
    this.#letzteAktivitaet = Date.now();
    const rest = Math.max(0, this.#o.freigabe.sekunden - this.#verbraucht);
    this.#uhren.ende = setTimeout(() => this.beende('zeit'), rest * 1000);
    if (rest > 30) this.#uhren.warnung = setTimeout(() => this.#an({ typ: 'hinweis', grund: 'zeit_bald_um' }), (rest - 30) * 1000);
    this.#uhren.leerlauf = setInterval(() => {
      if (Date.now() - this.#letzteAktivitaet > this.#o.einstellungen.leerlaufSekunden * 1000) this.beende('leerlauf');
    }, 1000);

    browser.on('message', (daten, binaer) => { if (browser === this.#browser) this.#vomBrowser(daten, binaer); });
    browser.on('close', () => { if (browser === this.#browser) this.#browserWeg(); });
    this.#an({ typ: 'sitzung', id: this.id, restSekunden: Math.floor(rest), termin: this.#termin });
    this.#oeffneGemini();
    return true;
  }

  beende(grund) {
    if (this.#zu) return;
    this.#zu = true;
    this.#zeitAnhalten();
    clearTimeout(this.#uhren.gnade);
    clearTimeout(this.#uhren.neu);
    this.#gemini?.schliesse();
    this.#an({ typ: 'ende', grund });
    this.#browser?.close(1000);
    this.#o.freigabe.beende(this.#verbraucht);
    // Bewusst ohne Inhalte, Namen und IP.
    this.#o.protokoll({ ereignis: 'gespraech_beendet', grund, sekunden: Math.round(this.#verbraucht), tokens: this.#tokens });
    this.#o.beiEnde(this);
  }

  #an(objekt) {
    if (this.#browser?.readyState === 1) this.#browser.send(JSON.stringify(objekt));
  }

  #zeitAnhalten() {
    for (const name of ['ende', 'warnung']) clearTimeout(this.#uhren[name]);
    clearInterval(this.#uhren.leerlauf);
    if (this.#verbundenSeit) this.#verbraucht += (Date.now() - this.#verbundenSeit) / 1000;
    this.#verbundenSeit = 0;
  }

  #browserWeg() {
    this.#zeitAnhalten();
    this.#browser = null;
    clearTimeout(this.#uhren.neu);
    this.#gemini?.schliesse(); // Ohne Zuhörer keine Kosten
    this.#gemini = null;
    if (!this.#zu) this.#uhren.gnade = setTimeout(() => this.beende('abgebrochen'), this.#o.gnadenfrist);
  }

  #vomBrowser(daten, binaer) {
    if (binaer) {
      // Nicht mehr Ton annehmen, als ein Mensch in Echtzeit sprechen kann.
      const jetzt = Date.now();
      this.#tonGuthaben = Math.min(3 * TON_PRO_SEKUNDE, this.#tonGuthaben + ((jetzt - this.#tonZeit) / 1000) * TON_PRO_SEKUNDE * 1.1);
      this.#tonZeit = jetzt;
      if (daten.length % 2 || daten.length > this.#tonGuthaben) return;
      this.#tonGuthaben -= daten.length;
      this.#gemini?.sendeTon(daten);
      return;
    }
    let n;
    try { n = JSON.parse(daten.toString()); } catch { return; }
    if (n?.typ === 'auflegen') this.beende('aufgelegt');
    else if (n?.typ === 'ton_pause') this.#gemini?.tonPause();
    else if (n?.typ === 'text' && typeof n.text === 'string') {
      const text = n.text.trim();
      if (!text || text.length > 300 || !this.#gemini?.bereit || Date.now() - this.#letzterText < 1000) {
        return this.#an({ typ: 'hinweis', grund: 'text_abgelehnt' });
      }
      this.#letzterText = Date.now();
      this.#letzteAktivitaet = Date.now();
      this.#gemini.sendeText(text);
      this.#an({ typ: 'text', von: 'nutzer', text, getippt: true });
    }
  }

  #oeffneGemini() {
    this.#gemini?.schliesse();
    const mitGriff = this.#griff;
    const { einstellungen: e } = this.#o;
    const gemini = new Gemini({
      schluessel: e.schluessel,
      basis: this.#o.basis,
      setup: {
        model: `models/${e.modell}`,
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { languageCode: 'de', voiceConfig: { prebuiltVoiceConfig: { voiceName: e.stimme } } },
        },
        systemInstruction: { parts: [{ text: systemanweisung() }] },
        tools: [{ functionDeclarations: werkzeuge }],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        sessionResumption: mitGriff ? { handle: mitGriff } : {},
      },
      beiNachricht: (n) => this.#vonGemini(n, mitGriff),
      beiEnde: (ende) => { if (gemini === this.#gemini) this.#geminiWeg(ende, mitGriff); },
    });
    this.#gemini = gemini;
  }

  #vonGemini(n, mitGriff) {
    if (this.#zu) return;
    if (n.setupComplete) {
      // Ohne Griff kennt die KI ein schon begonnenes Gespräch nicht mehr. Das sagen wir offen.
      this.#an({ typ: 'bereit', gedaechtnisVerloren: this.#begruesst && !mitGriff });
      if (!this.#begruesst) {
        this.#begruesst = true;
        this.#gemini.sendeText(BEGRUESSUNG);
      }
    }
    if (n.sessionResumptionUpdate?.resumable && n.sessionResumptionUpdate.newHandle) this.#griff = n.sessionResumptionUpdate.newHandle;
    if (n.usageMetadata) this.#zaehle(n.usageMetadata);

    const s = n.serverContent;
    if (s) {
      if (s.interrupted) this.#an({ typ: 'unterbrochen' });
      if (s.inputTranscription?.text) {
        this.#letzteAktivitaet = Math.max(this.#letzteAktivitaet, Date.now());
        this.#an({ typ: 'text', von: 'nutzer', text: s.inputTranscription.text });
      }
      if (s.outputTranscription?.text) this.#an({ typ: 'text', von: 'ki', text: s.outputTranscription.text });
      for (const teil of s.modelTurn?.parts ?? []) {
        if (!teil.inlineData?.mimeType?.startsWith('audio/pcm')) continue;
        const ton = Buffer.from(teil.inlineData.data, 'base64');
        // Ton kommt schneller als abgespielt. Die Spieldauer zählt als Aktivität.
        this.#letzteAktivitaet = Math.max(this.#letzteAktivitaet, Date.now()) + (ton.length / KI_TON_PRO_SEKUNDE) * 1000;
        if (this.#browser?.readyState !== 1) continue;
        if (this.#browser.bufferedAmount > MAX_STAU) { this.#browser.terminate(); return; }
        this.#browser.send(ton, { binary: true });
      }
      if (s.interrupted) this.#letzteAktivitaet = Date.now();
      if (s.turnComplete) this.#an({ typ: 'antwort_fertig' });
    }

    if (n.toolCall?.functionCalls) {
      const antworten = n.toolCall.functionCalls.slice(0, 10).map(({ id, name, args }) => {
        const { antwort, termin } = fuehreAus(name, args);
        if (termin !== undefined) {
          this.#termin = termin;
          this.#an({ typ: 'termin', termin });
        }
        return { id, name, response: antwort };
      });
      this.#gemini?.sendeErgebnisse(antworten);
    }

    if (n.goAway) this.#oeffneGemini(); // Gemini kündigt das Ende an: rechtzeitig mit Griff neu verbinden
  }

  #geminiWeg({ code, grund, warBereit }, mitGriff) {
    if (this.#zu || !this.#browser) return;
    this.#o.protokoll({ ereignis: 'gemini_getrennt', code, warBereit });
    if (/quota|exhausted|credit/i.test(grund) || code === 429 || code === 402) return this.beende('ki_kontingent');
    const abgelehnt = !warBereit && [1007, 1008, 400, 401, 403, 404].includes(code);
    if (abgelehnt && !mitGriff) return this.beende('ki_zugang');
    if (abgelehnt) this.#griff = null; // Griff abgelaufen: ohne Gedächtnis weiter
    if (++this.#neuverbindungen > MAX_NEUVERBINDUNGEN) return this.beende('ki_nicht_erreichbar');
    this.#an({ typ: 'ki_getrennt' });
    this.#uhren.neu = setTimeout(() => this.#oeffneGemini(), this.#o.wartezeit * this.#neuverbindungen);
  }

  #zaehle(u) {
    for (const d of u.promptTokensDetails ?? []) {
      if (d.modality === 'AUDIO') this.#tokens.einTon += d.tokenCount ?? 0;
      else this.#tokens.einText += d.tokenCount ?? 0;
    }
    this.#tokens.aus += u.responseTokenCount ?? 0;
  }
}
