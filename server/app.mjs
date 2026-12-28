// HTTP-Server für die Oberfläche und WebSocket /gespraech für den Ton.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { WebSocketServer } from 'ws';
import { Limits } from './limits.mjs';
import { Sitzung } from './sitzung.mjs';

const KOPF = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cache-Control': 'no-cache',
};

// Feste Liste statt Dateisuche: Andere Pfade gibt es nicht.
const DATEIEN = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/stil.css': ['stil.css', 'text/css; charset=utf-8'],
  '/symbol.svg': ['symbol.svg', 'image/svg+xml'],
  '/schriften/overpass.woff2': ['schriften/overpass.woff2', 'font/woff2'],
  ...Object.fromEntries(['app', 'aufnahme-worklet', 'rad', 'ton', 'verbindung', 'verlauf']
    .map((n) => [`/${n}.js`, [`${n}.js`, 'text/javascript; charset=utf-8']])),
};

const MAX_OFFENE_SOCKETS = 50;

export function erstelleApp(einstellungen, { basis, verbrauchsdatei = null, gnadenfrist = 45_000, wartezeit = 1000, puls = 5000, protokoll = (e) => console.log(JSON.stringify(e)) } = {}) {
  const limits = new Limits(einstellungen, { datei: verbrauchsdatei });
  const sitzungen = new Map();
  const inhalte = new Map(Object.entries(DATEIEN).map(([pfad, [datei, typ]]) =>
    [pfad, { typ, inhalt: readFileSync(new URL(`../public/${datei}`, import.meta.url)) }]));

  const server = createServer((anfrage, antwort) => {
    if (anfrage.method !== 'GET' && anfrage.method !== 'HEAD') {
      antwort.writeHead(405, { ...KOPF, Allow: 'GET, HEAD' }).end();
      return;
    }
    const datei = inhalte.get(anfrage.url.split('?')[0]);
    if (!datei) {
      antwort.writeHead(404, { ...KOPF, 'Content-Type': 'text/plain; charset=utf-8' }).end('Nicht gefunden');
      return;
    }
    antwort.writeHead(200, { ...KOPF, 'Content-Type': datei.typ, 'Content-Length': datei.inhalt.length });
    antwort.end(anfrage.method === 'HEAD' ? undefined : datei.inhalt);
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024, perMessageDeflate: false });

  server.on('upgrade', (anfrage, socket, kopf) => {
    socket.on('error', () => socket.destroy());
    const ablehnen = (status) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    if (anfrage.url !== '/gespraech') return ablehnen('404 Not Found');
    // Browser senden Origin immer mit. So können fremde Webseiten das Kontingent nicht verbrauchen.
    if (!einstellungen.herkunft.includes(anfrage.headers.origin)) return ablehnen('403 Forbidden');
    if (wss.clients.size >= MAX_OFFENE_SOCKETS) return ablehnen('503 Service Unavailable');
    wss.handleUpgrade(anfrage, socket, kopf, (ws) => neuerBrowser(ws, ipVon(anfrage)));
  });

  // X-Forwarded-For ist fälschbar. Nur der letzte Eintrag stammt vom eigenen Proxy.
  function ipVon(anfrage) {
    const weitergeleitet = einstellungen.hinterProxy && anfrage.headers['x-forwarded-for'];
    return weitergeleitet ? weitergeleitet.split(',').at(-1).trim() : anfrage.socket.remoteAddress;
  }

  function neuerBrowser(ws, ip) {
    ws.lebt = true;
    ws.on('pong', () => { ws.lebt = true; });
    ws.on('error', () => ws.terminate());
    const frist = setTimeout(() => ws.close(1008), 5000);
    ws.once('message', (daten, binaer) => {
      clearTimeout(frist);
      let n = null;
      try { if (!binaer) n = JSON.parse(daten.toString()); } catch { /* bleibt null */ }
      if (n?.typ !== 'start') return ws.close(1008);
      const schluss = (grund) => { ws.send(JSON.stringify({ typ: 'ende', grund })); ws.close(1000); };

      if (n.sitzung !== undefined) {
        const alt = typeof n.sitzung === 'string' ? sitzungen.get(n.sitzung) : null;
        if (!alt?.verbinde(ws)) schluss('sitzung_abgelaufen');
        return;
      }
      if (!einstellungen.schluessel) return schluss('ki_zugang');
      const freigabe = limits.starte(ip);
      if (freigabe.grund) return schluss(freigabe.grund);
      const neu = new Sitzung({ einstellungen, basis, freigabe, gnadenfrist, wartezeit, protokoll, beiEnde: (s) => sitzungen.delete(s.id) });
      sitzungen.set(neu.id, neu);
      neu.verbinde(ws);
    });
    ws.on('close', () => clearTimeout(frist));
  }

  // Der Browser erkennt am ausbleibenden Puls eine tote Leitung, der Server am ausbleibenden Pong.
  const pulsUhr = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.lebt) { ws.terminate(); continue; }
      ws.lebt = false;
      ws.ping();
      if (ws.readyState === 1) ws.send('{"typ":"puls"}');
    }
  }, puls);

  return {
    server,
    limits,
    async schliesse() {
      clearInterval(pulsUhr);
      for (const s of [...sitzungen.values()]) s.beende('server_stopp');
      for (const ws of wss.clients) ws.close(1001);
      setTimeout(() => { for (const ws of wss.clients) ws.terminate(); }, 500).unref();
      server.closeIdleConnections();
      await new Promise((fertig) => server.close(fertig));
    },
  };
}
