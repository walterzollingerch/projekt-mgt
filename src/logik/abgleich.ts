// ============================================================
// Offenes Aufgaben-Formular mit dem neuen Stand zusammenführen, wenn
// jemand anderes die Aufgabe inzwischen geändert hat.
//
// Drei Fassungen pro Feld: `basis` (womit das Formular geöffnet wurde),
// `eingabe` (was jetzt drinsteht) und `neu` (Datenbank).
//
//   · Feld nicht angefasst        → neuer Wert
//   · nur hier geändert           → Eingabe bleibt
//   · hier UND dort geändert      → Eingabe bleibt, Feld ist ein Konflikt
//
// Der erste Fall ist mehr als Anzeige: «Speichern» schickt alle Felder.
// Ohne Nachführen setzte es fremde Änderungen still zurück.
// ============================================================

type Wert = string | boolean | string[]

export function gleicherWert(a: Wert, b: Wert): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false
    const menge = new Set(a)
    return b.every(x => menge.has(x))
  }
  return a === b
}

export function fuehreZusammen<F extends { [K in keyof F]: Wert }>(
  basis: F,
  eingabe: F,
  neu: F
): { form: F; konflikte: (keyof F)[] } {
  const form = { ...eingabe }
  const konflikte: (keyof F)[] = []
  for (const feld of Object.keys(neu) as (keyof F)[]) {
    if (gleicherWert(basis[feld], neu[feld])) continue
    if (gleicherWert(eingabe[feld], basis[feld])) form[feld] = neu[feld]
    else if (!gleicherWert(eingabe[feld], neu[feld])) konflikte.push(feld)
  }
  return { form, konflikte }
}
