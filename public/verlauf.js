// Setzt die stückweise ankommende Mitschrift zu ganzen Beiträgen zusammen.
// Der Text der Person kann verspätet kommen, auch wenn die KI schon antwortet.
export class Verlauf {
  eintraege = [];
  #ki = null; #nutzer = null;

  text(von, text, getippt = false) {
    if (von === 'ki') {
      this.#ki ??= this.#neu('ki');
      this.#ki.text += text;
      return this.#ki;
    }
    // Kommt der Text erst, während die KI schon antwortet, gehört er vor die Antwort.
    if (getippt || !this.#nutzer) this.#nutzer = this.#neu('nutzer', getippt ? null : this.#ki);
    this.#nutzer.text += text;
    return this.#nutzer;
  }

  antwortFertig() {
    if (this.#ki) this.#nutzer = null;
    this.#ki = null;
  }

  // Liefert die abgebrochene Antwort. War ihr Text schon vollständig, ist es der letzte KI-Beitrag.
  unterbrochen() {
    const eintrag = this.#ki ?? this.eintraege.findLast((e) => e.von === 'ki') ?? null;
    if (eintrag) eintrag.unterbrochen = true;
    this.antwortFertig();
    return eintrag;
  }

  #neu(von, vor = null) {
    const eintrag = { von, text: '', unterbrochen: false, vor };
    this.eintraege.splice(vor ? this.eintraege.indexOf(vor) : this.eintraege.length, 0, eintrag);
    return eintrag;
  }
}
