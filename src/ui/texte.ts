import { createElement, Fragment, type ReactNode } from 'react'
// ============================================================
// Übersetzung der Oberfläche. `machT` und das Wörterbuch liegen seit
// v1.30.0 in `src/texte.ts`, weil Mails und Fehlermeldungen auf dem
// Server dieselben brauchen; hier bleiben die Re-Exporte und das,
// was React braucht.
//
// Warum als Prop und nicht über den Host-Adapter: die Oberfläche
// besteht aus Client-Komponenten. Die laufen im Browser, wo die
// serverseitige Konfiguration nicht existiert. Die Seite reicht das
// Wörterbuch deshalb als gewöhnliche Prop herein.
// ============================================================

export { machT, type Woerterbuch, type T } from '../texte'

/**
 * Setzt React-Knoten an die Platzhalter `{0}`, `{1}` … eines bereits
 * übersetzten Textes — für Sätze mit Hervorhebung mitten im Satz:
 *
 *   einsetzen(satzMitPlatzhalter, <strong>…</strong>)
 *
 * `txt()` ohne Werte lässt die Platzhalter stehen, und
 * `werkzeug/texte-pruefen.mjs` findet den Schlüssel wie gewohnt.
 */
export function einsetzen(text: string, ...knoten: ReactNode[]): ReactNode {
  const teile = text.split(/\{(\d+)\}/)
  return createElement(
    Fragment,
    null,
    ...teile.map((teil, i) => createElement(Fragment, { key: i }, i % 2 === 1 ? knoten[Number(teil)] : teil)),
  )
}
