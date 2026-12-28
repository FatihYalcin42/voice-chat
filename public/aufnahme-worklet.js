// Sammelt etwa 40 ms Ton und reicht ihn an die Seite weiter.
class Aufnahme extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(Math.round(sampleRate * 0.04));
    this.n = 0;
  }

  process([eingang]) {
    for (const wert of eingang[0] ?? []) {
      this.block[this.n++] = wert;
      if (this.n === this.block.length) {
        this.port.postMessage(this.block.slice());
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('aufnahme', Aufnahme);
