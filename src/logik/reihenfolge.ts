// ============================================================
// Eigene Reihenfolge der Aufgaben (sql/modul/17) — die eine Stelle,
// die sagt, wie `tasks.position` gelesen und geschrieben wird.
//
// Eine Gruppe sind die Mutter-Aufgaben eines Ordners (bzw. ohne
// Ordner) oder die Unter-Aufgaben eines Mutter-Tasks. Innerhalb der
// Gruppe gilt:
//   - Aufgaben mit Position zuerst, aufsteigend.
//   - Aufgaben ohne Position (nie von Hand eingeordnet, also auch
//     jede neue Aufgabe) danach, untereinander nach Fälligkeit.
//
// Verschieben ändert möglichst nur EINE Zeile: Die Aufgabe bekommt
// die Mitte zwischen ihren neuen Nachbarn. Nur wenn das nicht geht —
// ein Nachbar ohne Position, eine zu kleine Lücke, eine Gruppe, die
// nicht aufsteigend nummeriert ist —, wird die ganze Gruppe neu in
// Tausenderschritten nummeriert. Das hält den Abgleich mit einer
// zweiten Installation klein und lässt `geaendert_am` der übrigen
// Aufgaben in Ruhe.
//
// Rein und client-tauglich: Server (`updateTask`) und Oberfläche
// (sofortige Anzeige) rechnen mit derselben Funktion.
// ============================================================

import { vergleicheFaelligkeit, type Faelligkeit } from './faelligkeit'

/** Abstand beim Durchnummerieren */
export const SCHRITT = 1000

/** Kleinste Lücke, in die noch eine Mitte gesetzt wird */
const KLEINSTE_LUECKE = 1e-6

/** Höchstens so viele Aufgaben in einer Gruppe — schützt den Server vor riesigen Listen */
export const MAX_GRUPPE = 500

export interface Einordnung {
  id: string
  position: number | null | undefined
}

/** Wert aus der Datenbank oder einer Anfrage als Position lesen; alles andere ist «keine» */
export function alsPosition(wert: unknown): number | null {
  return typeof wert === 'number' && Number.isFinite(wert) ? wert : null
}

/**
 * Sortierung «eigene Reihenfolge»: eingeordnete Aufgaben nach
 * Position, danach die übrigen nach Fälligkeit (ohne Datum zuoberst,
 * wie überall).
 */
export function vergleicheReihenfolge(
  a: { position?: number | null; due_date?: Faelligkeit },
  b: { position?: number | null; due_date?: Faelligkeit }
): number {
  const pa = alsPosition(a.position)
  const pb = alsPosition(b.position)
  if (pa !== null && pb !== null) return pa - pb || vergleicheFaelligkeit(a.due_date, b.due_date)
  if (pa !== null) return -1
  if (pb !== null) return 1
  return vergleicheFaelligkeit(a.due_date, b.due_date)
}

/**
 * Neue Positionen, nachdem `verschoben` an seinen Platz in `gruppe`
 * gesetzt wurde. `gruppe` ist die ganze Gruppe in der NEUEN
 * Reihenfolge, die verschobene Aufgabe eingeschlossen. Zurück kommen
 * nur die Aufgaben, deren Position sich ändert.
 */
export function neuePositionen(gruppe: Einordnung[], verschoben: string): Map<string, number> {
  const aus = new Map<string, number>()
  const index = gruppe.findIndex(g => g.id === verschoben)
  if (index === -1) return aus

  const andere = gruppe.filter(g => g.id !== verschoben).map(g => alsPosition(g.position))
  const alleEingeordnet = andere.every((p): p is number => p !== null)
  const aufsteigend = alleEingeordnet && andere.every((p, i) => i === 0 || (p as number) > (andere[i - 1] as number))

  if (aufsteigend) {
    const vorher = index > 0 ? alsPosition(gruppe[index - 1].position) : null
    const nachher = index < gruppe.length - 1 ? alsPosition(gruppe[index + 1].position) : null
    let ziel: number | null
    if (vorher === null && nachher === null) ziel = SCHRITT
    else if (vorher === null) ziel = (nachher as number) - SCHRITT
    else if (nachher === null) ziel = vorher + SCHRITT
    else ziel = nachher - vorher > KLEINSTE_LUECKE ? (vorher + nachher) / 2 : null
    if (ziel !== null) {
      if (alsPosition(gruppe[index].position) !== ziel) aus.set(verschoben, ziel)
      return aus
    }
  }

  // Durchnummerieren
  gruppe.forEach((g, i) => {
    const ziel = (i + 1) * SCHRITT
    if (alsPosition(g.position) !== ziel) aus.set(g.id, ziel)
  })
  return aus
}

/** Eine Aufgabe in der Liste um einen Platz nach oben (-1) oder unten (+1) — für die Pfeil-Knöpfe */
export function umEinsVerschoben<T extends { id: string }>(liste: T[], id: string, richtung: -1 | 1): T[] | null {
  const i = liste.findIndex(t => t.id === id)
  const ziel = i + richtung
  if (i === -1 || ziel < 0 || ziel >= liste.length) return null
  const neu = [...liste]
  ;[neu[i], neu[ziel]] = [neu[ziel], neu[i]]
  return neu
}
