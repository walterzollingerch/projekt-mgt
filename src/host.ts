// ============================================================
// Host-Adapter — alles, was von der Gastgeber-App abhängt.
//
// Das Modul selbst kennt weder Firma noch Domain noch Absender.
// Jede App meldet ihre Werte EINMAL an, bevor sie das Modul
// benutzt (siehe README, Abschnitt «Einbinden»).
//
// Sprache: Deutsch ist die führende Sprache und im Modul fest
// eingebaut. `texte` bzw. `texteFuer` ist die Stelle, an der eine App
// einzelne Beschriftungen überschreibt — fehlt ein Eintrag, bleibt
// der deutsche Text stehen. Damit ist eine unvollständige Übersetzung
// sichtbar, aber nie kaputt.
//
// Mails gehen in der Sprache der EMPFÄNGERIN (`sprachen`),
// Fehlermeldungen der Routen in der Sprache der Person, die gerade
// fragt (`anfrageSprache`). Eine App ohne diese Einträge bleibt
// deutsch bzw. bei ihrem einen Wörterbuch `texte`.
// ============================================================

import { machT, type T, type Woerterbuch } from './texte'

/** Eine Person, wie die Benachrichtigungen sie brauchen */
export interface HostPerson {
  id: string
  full_name: string
  email: string
  /** Externes Konto (sql/modul/18): bekommt nur Mails zu Projekten, in denen es noch Mitglied ist */
  extern?: boolean
}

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
   * Name und Adresse für Benachrichtigungen. Fehlt der Eintrag, liest
   * das Modul `mitarbeiter_verzeichnis` mit den Rechten der handelnden
   * Person. Eine App mit externen Konten MUSS ihn setzen: Externe sehen
   * dort keine Mailadressen, ihre Notiz erreichte sonst niemanden.
   *
   * Läuft nur auf dem Server und gibt nichts an den Browser weiter.
   * Gesperrte und abgelaufene Konten lässt die App weg.
   */
  personen?: (profileIds: string[]) => Promise<HostPerson[]>

  /**
   * Überschreibungen einzelner Texte auf dem Server (`t()`), für eine
   * App mit EINER Sprache. Die Oberfläche liest sie NICHT — Client-
   * Komponenten bekommen ihr Wörterbuch als Prop `texte` (siehe
   * `src/ui/texte.ts`).
   */
  texte?: Woerterbuch

  /**
   * Wörterbuch für eine Sprache (z.B. `en`); `undefined` heisst
   * Deutsch. Hat Vorrang vor `texte`. Dasselbe Wörterbuch, das die
   * Seite der Oberfläche als Prop gibt — `werkzeug/texte-pruefen.mjs`
   * prüft Oberfläche, Mails und Fehlermeldungen in einem Zug.
   */
  texteFuer?: (sprache: string) => Woerterbuch | undefined

  /**
   * Sprache je Profil-ID, für Mails. Fehlt eine ID in der Antwort,
   * geht ihre Mail deutsch. Wirft die Funktion, ebenfalls — eine Mail
   * scheitert nie an der Sprache.
   */
  sprachen?: (profileIds: string[]) => Promise<Map<string, string>>

  /**
   * Sprache der Person, die die laufende Anfrage stellt — für die
   * Fehlermeldungen der Routen. Wird nur bei einem Fehler gefragt.
   */
  anfrageSprache?: () => Promise<string | undefined>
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

/** Übersetzungsfunktion für eine Sprache; ohne Sprache wie `t()`. */
export function tFuer(sprache?: string): T {
  return machT((sprache ? host?.texteFuer?.(sprache) : undefined) ?? host?.texte)
}

/** Region für Datumsformate: `de-CH`, `en-CH` … */
export function localeFuer(sprache?: string): string {
  return `${sprache || 'de'}-CH`
}

/** Sprache einer Empfängerin; im Zweifel `undefined` (= Deutsch). */
export async function spracheVon(profileId?: string | null): Promise<string | undefined> {
  if (!profileId || !host?.sprachen) return undefined
  try {
    return (await host.sprachen([profileId])).get(profileId)
  } catch (fehler) {
    console.error('Projekt-Mgt: Sprache der Empfängerin nicht lesbar, Mail geht deutsch:', fehler)
    return undefined
  }
}

/** Sprache der fragenden Person; im Zweifel `undefined` (= Deutsch). */
export async function anfrageSprache(): Promise<string | undefined> {
  try {
    return await host?.anfrageSprache?.()
  } catch {
    return undefined
  }
}
