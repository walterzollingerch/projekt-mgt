// ============================================================
// Host-Adapter — alles, was von der Gastgeber-App abhängt.
//
// Das Modul selbst kennt weder Firma noch Domain noch Absender.
// Jede App meldet ihre Werte EINMAL an, bevor sie das Modul
// benutzt (siehe README, Abschnitt «Einbinden»).
//
// Sprache: Deutsch ist die führende Sprache und im Modul fest
// eingebaut. `texte` ist die Stelle, an der eine App einzelne
// Beschriftungen überschreibt — fehlt ein Eintrag, bleibt der
// deutsche Text stehen. Damit ist eine unvollständige Übersetzung
// sichtbar, aber nie kaputt.
// ============================================================

export interface ProjektMgtHost {
  /** Basis-Adresse für Links in Benachrichtigungen, OHNE Schrägstrich am Ende */
  appUrl: string

  /**
   * Unter welchem Pfad die Oberfläche des Moduls in dieser App
   * hängt, OHNE Schrägstrich am Ende — z.B. `/aufgaben` im Portal,
   * `/dashboard/projekte` in Terramay. Daraus baut das Modul die
   * Deep-Links in seinen Benachrichtigungen.
   *
   * Die Oberfläche selbst bekommt denselben Wert als Prop von der
   * Seite: Client-Komponenten laufen im Browser, wo diese
   * serverseitige Konfiguration nicht existiert.
   */
  basisPfad: string

  marke: {
    /** Kopfzeile der Mail, z.B. «TOM TALENT — Projekt-Mgt» */
    titel: string
    /** Grussformel am Fuss, z.B. «TOM TALENT Mgt AG» */
    absender: string
    /** Anzeigename im Von-Feld */
    mailVonName: string
    /** Adresse im Von-Feld */
    mailVonAdresse: string
  }

  /**
   * Dokument-Screening. Das Modul beschreibt, was ein Screening
   * liefern darf, und führt den bestätigten Plan aus — WELCHES
   * Sprachmodell das Dokument liest, entscheidet die App in einer
   * eigenen Route. So bekommt das Modul keine Abhängigkeit dazu,
   * die beide Apps mitschleppen müssten.
   *
   * Fehlt der Eintrag, zeigt die Oberfläche den Screening-Knopf
   * gar nicht erst — eine App ohne Analyse-Route hat das Feature
   * schlicht nicht.
   */
  screening?: {
    /** Pfad der eigenen Analyse-Route, z.B. `/api/aufgaben/screening/analysieren` */
    analyseUrl: string
    /** Pfad der Ausführungs-Route, die `routes/screening.ts` re-exportiert */
    ausfuehrenUrl: string
  }

  /**
   * Mailversand des Moduls. Standard: an. Mit `false` verschickt das
   * Modul gar nichts — keine Zuweisungs-, Änderungs-, Notiz- und
   * Abschluss-Mails und keine Tagesmail. Für Apps, die ihre eigene
   * Benachrichtigung führen und die Aufgaben dort mit aufnehmen
   * (Zermatt Unplugged: Mail von Kollab). Die Oberfläche bekommt
   * denselben Entscheid als Prop `ohneTagesmail`, weil Client-
   * Komponenten diese serverseitige Konfiguration nicht kennen.
   */
  mails?: boolean

  /**
   * Überschreibungen einzelner Texte auf dem Server (`t()`). Die
   * Oberfläche liest sie NICHT — Client-Komponenten bekommen ihr
   * Wörterbuch als Prop `texte` (siehe `src/ui/texte.ts`).
   */
  texte?: Record<string, string>
}

let host: ProjektMgtHost | null = null

/**
 * Einmal pro Prozess aufrufen, bevor irgendeine Funktion des Moduls
 * benutzt wird. Mehrfaches Aufrufen mit denselben Werten ist
 * harmlos — die App-Einstiegspunkte importieren ihr Setup-Modul
 * jeweils selbst.
 */
export function projektMgtKonfigurieren(neu: ProjektMgtHost): void {
  host = neu
}

export function hostLesen(): ProjektMgtHost {
  if (!host) {
    throw new Error(
      'projekt-mgt ist nicht konfiguriert. Die App muss projektMgtKonfigurieren({...}) ' +
      'aufrufen, bevor sie das Modul benutzt — siehe README, Abschnitt «Einbinden».'
    )
  }
  return host
}

/** Text übersetzen; ohne Eintrag bleibt der deutsche Originaltext stehen. */
export function t(deutsch: string): string {
  return host?.texte?.[deutsch] ?? deutsch
}
