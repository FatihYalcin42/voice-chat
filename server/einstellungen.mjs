// Liest die Einstellungen aus den Umgebungsvariablen und bricht bei Unsinn sofort ab.

function zahl(env, name, vorgabe, min, max) {
  const roh = env[name];
  if (roh === undefined || roh === '') return vorgabe;
  const wert = Number(roh);
  if (!Number.isInteger(wert) || wert < min || wert > max) {
    throw new Error(`${name} muss eine ganze Zahl von ${min} bis ${max} sein.`);
  }
  return wert;
}

export function leseEinstellungen(env = process.env) {
  const port = zahl(env, 'PORT', 3000, 0, 65535);
  const herkunft = (env.ERLAUBTE_HERKUNFT || `http://localhost:${port},http://127.0.0.1:${port}`)
    .split(',').map((h) => h.trim()).filter(Boolean);
  if (herkunft.includes('*')) throw new Error('ERLAUBTE_HERKUNFT darf nicht * sein.');
  return {
    schluessel: (env.GEMINI_API_KEY || '').trim(),
    modell: env.GEMINI_MODELL || 'gemini-live-1',
    stimme: env.GEMINI_STIMME || 'Kore',
    port,
    adresse: env.ADRESSE || '127.0.0.1',
    herkunft,
    hinterProxy: env.HINTER_PROXY === '1',
    maxSekunden: zahl(env, 'MAX_SEKUNDEN_PRO_GESPRAECH', 300, 30, 840),
    maxGleichzeitig: zahl(env, 'MAX_GLEICHZEITIG', 2, 1, 100),
    maxProStundeUndIp: zahl(env, 'MAX_GESPRAECHE_PRO_STUNDE_UND_IP', 10, 1, 1000),
    maxProTag: zahl(env, 'MAX_GESPRAECHE_PRO_TAG', 40, 1, 10000),
    maxSekundenProTag: zahl(env, 'MAX_MINUTEN_PRO_TAG', 60, 1, 10000) * 60,
    leerlaufSekunden: zahl(env, 'LEERLAUF_SEKUNDEN', 60, 10, 110),
  };
}
