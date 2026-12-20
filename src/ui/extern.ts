// ============================================================
// Externe Mitarbeitende in der Oberfläche (sql/modul/18).
//
// Die Grenze zieht die Datenbank. Hier steht, was davon sichtbar wird:
// welche Knöpfe eine externe Person gar nicht erst bekommt, und woran
// interne Personen ein externes Mitglied erkennen.
// ============================================================

/** Gesetzt = die angemeldete Person ist extern. Kommt als Prop von der Seite. */
export interface ExternSicht {
  /** Interne Ansprechperson — ausser sich selbst die einzige, der Externe Aufgaben zuweisen dürfen */
  verantwortlichId: string | null
}

export interface ExternePerson {
  full_name: string
  extern?: boolean | null
  arbeitet_fuer?: string | null
}

/** Name mit dem Zusatz «extern · Firma» — überall, wo Interne jemanden auswählen */
export function personMitHerkunft(p: ExternePerson, txt: (d: string, ...w: (string | number)[]) => string): string {
  if (!p.extern) return p.full_name
  return p.arbeitet_fuer ? txt('{0} (extern · {1})', p.full_name, p.arbeitet_fuer) : txt('{0} (extern)', p.full_name)
}

/** Wem eine externe Person zuweisen darf: sich selbst und ihrer Ansprechperson */
export function zuweisbarFuerExterne(profilId: string, userId: string, extern: ExternSicht): boolean {
  return profilId === userId || profilId === extern.verantwortlichId
}
