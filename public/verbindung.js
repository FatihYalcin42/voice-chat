// Verbindung zum eigenen Server. Verbindet nach einem Abbruch neu und setzt dasselbe Gespräch fort.

const PULS_FRIST = 12_000;
const AUFGEBEN_NACH = 40_000; // Der Server hält ein Gespräch 45 Sekunden offen

export class Verbindung {
  #o; #ws = null; #id = null; #zu = false; #getrenntSeit = 0; #versuche = 0; #uhr; #wachhund;

  // o: { adresse, beiNachricht, beiTon, beiGetrennt, beiEnde, WebSocket, pulsFrist, pause }
  constructor(o) {
    this.#o = { WebSocket: globalThis.WebSocket, pulsFrist: PULS_FRIST, pause: 500, ...o };
    this.#oeffne();
  }

  sendeTon(pcm) { if (this.#offen) this.#ws.send(pcm); }
  sende(objekt) {
    if (!this.#offen) return false;
    this.#ws.send(JSON.stringify(objekt));
    return true;
  }

  auflegen() {
    this.sende({ typ: 'auflegen' });
    this.#beende('aufgelegt');
  }

  // Das Betriebssystem meldet den Netzwechsel oft früher als der WebSocket.
  netzWeg() { if (!this.#zu && this.#ws) this.#verloren(this.#ws); }
  netzDa() {
    if (this.#zu || !this.#getrenntSeit || this.#ws) return;
    clearTimeout(this.#uhr);
    this.#oeffne();
  }

  get #offen() { return this.#ws?.readyState === 1; }

  #oeffne() {
    const ws = new this.#o.WebSocket(this.#o.adresse);
    ws.binaryType = 'arraybuffer';
    this.#ws = ws;
    this.#bewache(ws);
    ws.onopen = () => ws.send(JSON.stringify(this.#id ? { typ: 'start', sitzung: this.#id } : { typ: 'start' }));
    ws.onmessage = ({ data }) => {
      if (ws !== this.#ws) return;
      this.#bewache(ws);
      if (typeof data !== 'string') return this.#o.beiTon(data);
      const n = JSON.parse(data);
      if (n.typ === 'puls') return;
      if (n.typ === 'ende') return this.#beende(n.grund);
      if (n.typ === 'sitzung') {
        this.#id = n.id;
        this.#getrenntSeit = 0;
        this.#versuche = 0;
      }
      this.#o.beiNachricht(n);
    };
    ws.onclose = ({ code }) => {
      if (ws !== this.#ws) return;
      if (code === 4000) this.#beende('anderswo_geoeffnet');
      else this.#verloren(ws);
    };
  }

  #bewache(ws) {
    clearTimeout(this.#wachhund);
    this.#wachhund = setTimeout(() => { if (ws === this.#ws) this.#verloren(ws); }, this.#o.pulsFrist);
  }

  #verloren(ws) {
    this.#loese(ws);
    if (!this.#id) return this.#beende('server_nicht_erreichbar');
    if (!this.#getrenntSeit) {
      this.#getrenntSeit = Date.now();
      this.#o.beiGetrennt();
    }
    if (Date.now() - this.#getrenntSeit > AUFGEBEN_NACH) return this.#beende('verbindung_verloren');
    this.#uhr = setTimeout(() => this.#oeffne(), Math.min(4000, this.#o.pause * 2 ** this.#versuche++));
  }

  #loese(ws) {
    clearTimeout(this.#wachhund);
    if (!ws) return;
    ws.onopen = ws.onmessage = ws.onclose = null;
    this.#ws = null;
    ws.close();
  }

  #beende(grund) {
    if (this.#zu) return;
    this.#zu = true;
    clearTimeout(this.#uhr);
    this.#loese(this.#ws);
    this.#o.beiEnde(grund);
  }
}
