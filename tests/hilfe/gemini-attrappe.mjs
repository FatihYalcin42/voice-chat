// Spielt die Gemini Live API nach, damit Tests nichts kosten und Fehler gezielt auslösen können.
import { WebSocketServer } from 'ws';

export async function starteAttrappe() {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((r) => wss.once('listening', r));
  const a = {
    basis: `ws://127.0.0.1:${wss.address().port}/`,
    verbindungen: [], // je Verbindung: { ws, url, setup, ton (Bytes), texte, ergebnisse }
    ablehnen: null, // { code, grund }: Verbindung nach dem Setup schließen
    get letzte() { return a.verbindungen.at(-1); },
    schliesse: () => new Promise((r) => { for (const c of wss.clients) c.terminate(); wss.close(r); }),
  };
  wss.on('connection', (ws, anfrage) => {
    const v = { ws, url: anfrage.url, setup: null, ton: 0, texte: [], ergebnisse: [], tonPausen: 0, sende: (o) => ws.send(JSON.stringify(o)) };
    a.verbindungen.push(v);
    ws.on('message', (daten) => {
      const n = JSON.parse(daten);
      if (n.setup) {
        v.setup = n.setup;
        if (a.ablehnen) return ws.close(a.ablehnen.code, a.ablehnen.grund);
        v.sende({ setupComplete: {} });
        v.sende({ sessionResumptionUpdate: { resumable: true, newHandle: `griff-${a.verbindungen.length}` } });
      }
      if (n.realtimeInput?.audio) { v.ton += Buffer.from(n.realtimeInput.audio.data, 'base64').length; }
      if (n.realtimeInput?.audioStreamEnd) v.tonPausen++;
      if (n.clientContent?.turnComplete) v.texte.push(n.clientContent.turns[0].parts[0].text);
      if (n.toolResponse) v.ergebnisse.push(...n.toolResponse.functionResponses);
    });
  });
  return a;
}

// Sinuston als 24-kHz-PCM
export function ton(sekunden) {
  const pcm = new Int16Array(24000 * sekunden).map((_, i) => 9000 * Math.sin(i * 0.06) * (0.6 + 0.4 * Math.sin(i / 1500)));
  return Buffer.from(pcm.buffer);
}

export const antwortTon = (sekunden) => ({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: ton(sekunden).toString('base64') } }] } } });

export async function warteBis(bedingung, was, ms = 4000) {
  const ende = Date.now() + ms;
  while (Date.now() < ende) {
    const wert = await bedingung();
    if (wert) return wert;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Zeit abgelaufen: ${was}`);
}
