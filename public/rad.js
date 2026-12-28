// Zeichnet das Laufrad. Die Speichen schwingen mit der Stimme, die gerade zu hören ist.
const SPEICHEN = 32;
const TINTE = '#14302E';

export class Rad {
  #flaeche; #stift; #winkel = 0; #tempo = 0; #pegel = new Float32Array(SPEICHEN / 2); #werte = null; #ruhig;
  dreht = false; // beim Verbinden
  quelle = null; // AnalyserNode oder null
  farbe = TINTE;

  constructor(flaeche) {
    this.#flaeche = flaeche;
    this.#stift = flaeche.getContext('2d');
    this.#ruhig = matchMedia('(prefers-reduced-motion: reduce)');
    const bild = (zeit) => { this.#zeichne(zeit); requestAnimationFrame(bild); };
    requestAnimationFrame(bild);
  }

  #hoere() {
    const n = this.#pegel.length;
    if (this.quelle) {
      this.#werte ??= new Uint8Array(this.quelle.frequencyBinCount);
      this.quelle.getByteFrequencyData(this.#werte);
    }
    const hoechste = this.quelle ? Math.min(this.#werte.length, Math.round(3500 / (this.quelle.context.sampleRate / this.quelle.fftSize))) : 0;
    for (let i = 0; i < n; i++) {
      let ziel = 0;
      if (this.quelle) {
        const von = Math.floor(1 + (i / n) * (hoechste - 1));
        const bis = Math.max(von + 1, Math.floor(1 + ((i + 1) / n) * (hoechste - 1)));
        for (let k = von; k < bis; k++) ziel = Math.max(ziel, this.#werte[k] / 255);
        ziel = Math.max(0, ziel - 0.25) / 0.75;
      }
      this.#pegel[i] += (ziel - this.#pegel[i]) * (ziel > this.#pegel[i] ? 0.5 : 0.12);
    }
  }

  #zeichne(zeit) {
    const dichte = devicePixelRatio || 1;
    const breite = this.#flaeche.clientWidth;
    if (!breite) return;
    if (this.#flaeche.width !== Math.round(breite * dichte)) this.#flaeche.width = this.#flaeche.height = Math.round(breite * dichte);
    this.#hoere();
    const ruhig = this.#ruhig.matches;
    this.#tempo += ((this.dreht && !ruhig ? 0.045 : 0) - this.#tempo) * 0.05;
    this.#winkel += this.#tempo;

    const c = this.#stift;
    const r = breite / 2;
    c.setTransform(dichte, 0, 0, dichte, 0, 0);
    c.clearRect(0, 0, breite, breite);
    c.translate(r, r);
    c.rotate(this.#winkel);

    // Reifen und Felge
    const kreis = (radius, dicke, farbe) => {
      c.beginPath();
      c.arc(0, 0, radius, 0, Math.PI * 2);
      c.lineWidth = dicke;
      c.strokeStyle = farbe;
      c.stroke();
    };
    kreis(r * 0.955, r * 0.07, TINTE);
    kreis(r * 0.875, r * 0.05, '#FFFFFF');
    // Ventil, damit man die Drehung sieht
    c.fillStyle = TINTE;
    c.fillRect(-r * 0.012, -r * 0.86, r * 0.024, r * 0.1);

    // Speichen, dreifach gekreuzt wie an einem echten Laufrad
    const aussen = r * 0.85;
    const innen = r * 0.29;
    for (let i = 0; i < SPEICHEN; i++) {
      const a = ((i + 0.5) / SPEICHEN) * Math.PI * 2;
      const seite = i % 2 ? 1 : -1;
      const b = a + seite * 1.12;
      const x1 = Math.sin(a) * aussen;
      const y1 = -Math.cos(a) * aussen;
      const x2 = Math.sin(b) * innen;
      const y2 = -Math.cos(b) * innen;
      const pegel = this.#pegel[Math.min(i, SPEICHEN - 1 - i)];
      const ausschlag = ruhig ? 0 : pegel * r * 0.16 * Math.sin(zeit / 28 + i * 1.7);
      const laenge = Math.hypot(x2 - x1, y2 - y1);
      c.beginPath();
      c.moveTo(x1, y1);
      c.quadraticCurveTo((x1 + x2) / 2 - ((y2 - y1) / laenge) * ausschlag, (y1 + y2) / 2 + ((x2 - x1) / laenge) * ausschlag, x2, y2);
      c.lineWidth = 1.4 + pegel * 3;
      c.strokeStyle = pegel > 0.05 ? this.farbe : TINTE;
      c.stroke();
    }
  }
}
