// ============================================================
// Wiederholung einer Aufgabe: Regel (Woche, Monat, Jahr) und
// Intervall («alle X», sql/modul/21). Intervall 1 ist der
// Normalfall «jede Woche».
//
// Rein und client-tauglich: keine Datenbank, keine Server-Importe.
// ============================================================

export type Wiederholung = 'woechentlich' | 'monatlich' | 'jaehrlich'
export const WIEDERHOLUNGEN: Wiederholung[] = ['woechentlich', 'monatlich', 'jaehrlich']

/** Grenze wie im CHECK der Datenbank */
export const MAX_INTERVALL = 99

export function istIntervall(wert: unknown): wert is number {
  return typeof wert === 'number' && Number.isInteger(wert) && wert >= 1 && wert <= MAX_INTERVALL
}

// Nächste Fälligkeit gemäss Regel, ausgehend von der bisherigen
// Fälligkeit; liegt das Ergebnis nicht in der Zukunft (Task wurde
// verspätet geschlossen), wird um ganze Intervalle weitergeschaltet,
// bis es das tut — der Takt bleibt so erhalten.
// Monatlich: gleicher Tag, auf Monatsende geklemmt (31. → 28./30.).
export function naechsteFaelligkeit(dueDate: string, regel: Wiederholung, intervall = 1): string {
  const heute = new Date()
  heute.setHours(0, 0, 0, 0)
  const d = new Date(`${dueDate}T00:00:00`)
  const zielTag = d.getDate()
  // Unter 1 käme die Schleife nie in der Zukunft an
  const schritt = istIntervall(intervall) ? intervall : 1
  do {
    if (regel === 'woechentlich') {
      d.setDate(d.getDate() + 7 * schritt)
    } else {
      d.setDate(1)
      if (regel === 'monatlich') d.setMonth(d.getMonth() + schritt)
      else d.setFullYear(d.getFullYear() + schritt)
      const letzterTag = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
      d.setDate(Math.min(zielTag, letzterTag))
    }
  } while (d <= heute)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// ---- Formular ----------------------------------------------
// Im Formular ist die Wiederholung EIN Wert, damit der Abgleich mit
// Änderungen anderer (./abgleich) Regel und Intervall nie trennt:
//   ''               keine
//   'woechentlich'   jede Woche
//   'woechentlich:3' eigener Rhythmus, alle 3 Wochen

/** Formularwert aus der gespeicherten Aufgabe */
export function wiederholungAlsWert(regel: string | null | undefined, intervall: number | null | undefined): string {
  if (!regel) return ''
  return intervall && intervall > 1 ? `${regel}:${intervall}` : regel
}

/** Formularwert zerlegen. `intervall` ist null, solange die Eingabe keine gültige Zahl ist. */
export function wiederholungAusWert(wert: string): { regel: Wiederholung | null; intervall: number | null; eigen: boolean } {
  if (!wert) return { regel: null, intervall: 1, eigen: false }
  const [regel, zahl] = wert.split(':')
  if (zahl === undefined) return { regel: regel as Wiederholung, intervall: 1, eigen: false }
  const n = /^\d+$/.test(zahl) ? Number(zahl) : NaN
  return { regel: regel as Wiederholung, intervall: istIntervall(n) ? n : null, eigen: true }
}
