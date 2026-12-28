// Aufnahme umrechnen und Antworten abspielen.

export const ZIELRATE = 16000;
const KI_RATE = 24000;

// Rechnet Mikrofonton beliebiger Rate in 16-kHz-PCM um. Jeder neue Wert ist der Mittelwert
// über seinen Zeitabschnitt, auch über die Grenze zwischen zwei Blöcken hinweg.
export class Umrechner {
  constructor(rate) {
    this.schritt = rate / ZIELRATE;
    this.summe = 0;
    this.gefuellt = 0;
  }

  rechne(eingang) {
    const aus = new Int16Array(Math.ceil((eingang.length + this.gefuellt) / this.schritt) + 1);
    let n = 0;
    for (const wert of eingang) {
      let rest = 1;
      while (this.gefuellt + rest >= this.schritt - 1e-9) {
        const teil = this.schritt - this.gefuellt;
        const mittel = Math.max(-1, Math.min(1, (this.summe + wert * teil) / this.schritt));
        aus[n++] = Math.round(mittel * (mittel < 0 ? 32768 : 32767));
        rest -= teil;
        this.summe = 0;
        this.gefuellt = 0;
      }
      if (rest > 1e-9) {
        this.summe += wert * rest;
        this.gefuellt += rest;
      }
    }
    return aus.slice(0, n);
  }
}

export function zuFloat(puffer) {
  const pcm = new Int16Array(puffer);
  const aus = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) aus[i] = pcm[i] / 32768;
  return aus;
}

export const MIKROFON_FEHLER = {
  NotAllowedError: 'verweigert',
  SecurityError: 'verweigert',
  NotFoundError: 'fehlt',
  OverconstrainedError: 'fehlt',
  NotReadableError: 'belegt',
  AbortError: 'belegt',
};

export class Mikrofon {
  #strom; #kontext; #knoten;
  stumm = false;

  // Wirft einen Fehler mit .grund: verweigert, fehlt, belegt oder unsicher
  async oeffne({ beiTon, beiEnde }) {
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('Mikrofon'), { grund: 'unsicher' });
    try {
      this.#strom = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (fehler) {
      throw Object.assign(new Error('Mikrofon'), { grund: MIKROFON_FEHLER[fehler.name] ?? 'belegt' });
    }
    this.#strom.getAudioTracks()[0].addEventListener('ended', beiEnde);
    this.#kontext = new AudioContext();
    await this.#kontext.audioWorklet.addModule('/aufnahme-worklet.js');
    await this.#kontext.resume();
    const quelle = this.#kontext.createMediaStreamSource(this.#strom);
    this.analyse = this.#kontext.createAnalyser();
    this.analyse.fftSize = 512;
    this.#knoten = new AudioWorkletNode(this.#kontext, 'aufnahme', { numberOfOutputs: 0 });
    const umrechner = new Umrechner(this.#kontext.sampleRate);
    this.#knoten.port.onmessage = ({ data }) => {
      const pcm = umrechner.rechne(data);
      if (!this.stumm && pcm.length) beiTon(pcm);
    };
    quelle.connect(this.analyse);
    quelle.connect(this.#knoten);
  }

  schliesse() {
    if (this.#knoten) this.#knoten.port.onmessage = null;
    for (const spur of this.#strom?.getTracks() ?? []) spur.stop();
    if (this.#kontext?.state !== 'closed') this.#kontext?.close();
  }
}

export class Wiedergabe {
  #kontext; #lautstaerke; #ende = 0; #quellen = new Set();

  constructor({ beiWechsel }) {
    this.beiWechsel = beiWechsel;
    // Gleiche Rate wie die Antwort, damit an den Blockgrenzen nichts knackt.
    this.#kontext = new AudioContext({ sampleRate: KI_RATE });
    this.analyse = this.#kontext.createAnalyser();
    this.analyse.fftSize = 512;
    this.analyse.connect(this.#kontext.destination);
    this.#neueLautstaerke();
  }

  get laeuft() { return this.#quellen.size > 0; }

  // Muss direkt im Klick aufgerufen werden, sonst sperrt der Browser den Ton.
  wecke() { return this.#kontext.resume(); }

  spiele(puffer) {
    const werte = zuFloat(puffer);
    if (!werte.length) return;
    const block = this.#kontext.createBuffer(1, werte.length, KI_RATE);
    block.copyToChannel(werte, 0);
    const quelle = this.#kontext.createBufferSource();
    quelle.buffer = block;
    quelle.connect(this.#lautstaerke);
    this.#ende = Math.max(this.#ende, this.#kontext.currentTime + 0.06);
    quelle.start(this.#ende);
    this.#ende += block.duration;
    const warStill = !this.laeuft;
    this.#quellen.add(quelle);
    quelle.onended = () => {
      if (this.#quellen.delete(quelle) && !this.laeuft) this.beiWechsel(false);
    };
    if (warStill) this.beiWechsel(true);
  }

  // Bricht sofort ab und verwirft alles, was noch in der Warteschlange liegt.
  stoppe() {
    if (!this.laeuft) return false;
    const jetzt = this.#kontext.currentTime;
    this.#lautstaerke.gain.setTargetAtTime(0, jetzt, 0.01);
    for (const quelle of this.#quellen) quelle.stop(jetzt + 0.05);
    this.#quellen.clear();
    this.#ende = 0;
    this.#neueLautstaerke();
    this.beiWechsel(false);
    return true;
  }

  schliesse() {
    this.#quellen.clear();
    this.#kontext.close();
  }

  #neueLautstaerke() {
    this.#lautstaerke = this.#kontext.createGain();
    this.#lautstaerke.connect(this.analyse);
  }
}
