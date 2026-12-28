// Eine WebSocket-Verbindung zur Gemini Live API (BidiGenerateContent).
// Der Schlüssel steckt in der Adresse. Deshalb wird die Adresse nie ausgegeben.
import WebSocket from 'ws';

const GEMINI = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

export class Gemini {
  #ws; #beendet = false;
  bereit = false;

  constructor({ schluessel, basis = GEMINI, setup, beiNachricht, beiEnde }) {
    const ende = (code, grund) => {
      if (this.#beendet) return;
      this.#beendet = true;
      const warBereit = this.bereit;
      this.bereit = false;
      beiEnde({ code, grund, warBereit });
    };
    this.#ws = new WebSocket(`${basis}?key=${encodeURIComponent(schluessel)}`, { handshakeTimeout: 10_000, maxPayload: 8 * 1024 * 1024 });
    this.#ws.on('open', () => this.#sende({ setup }));
    this.#ws.on('message', (daten) => {
      if (this.#beendet) return;
      let nachricht;
      try { nachricht = JSON.parse(daten.toString()); } catch { return; }
      if (nachricht.setupComplete) this.bereit = true;
      beiNachricht(nachricht);
    });
    this.#ws.on('unexpected-response', (anfrage, antwort) => {
      anfrage.destroy();
      ende(antwort.statusCode, 'handshake');
    });
    this.#ws.on('error', () => ende(1006, 'verbindung'));
    this.#ws.on('close', (code, grund) => ende(code, grund.toString()));
  }

  #sende(objekt) {
    if (this.#ws.readyState === WebSocket.OPEN) this.#ws.send(JSON.stringify(objekt));
  }

  sendeTon(pcm) {
    if (this.bereit) this.#sende({ realtimeInput: { audio: { data: pcm.toString('base64'), mimeType: 'audio/pcm;rate=16000' } } });
  }

  // turnComplete löst laut Doku ausdrücklich eine Antwort aus und unterbricht eine laufende.
  sendeText(text) {
    if (this.bereit) this.#sende({ clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true } });
  }
  tonPause() { if (this.bereit) this.#sende({ realtimeInput: { audioStreamEnd: true } }); }
  sendeErgebnisse(functionResponses) { this.#sende({ toolResponse: { functionResponses } }); }

  // Schließt ohne beiEnde. Für alles, was wir selbst beenden.
  schliesse() {
    this.#beendet = true;
    this.bereit = false;
    if (this.#ws.readyState === WebSocket.CONNECTING) this.#ws.terminate();
    else this.#ws.close(1000);
  }
}
