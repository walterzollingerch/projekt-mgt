'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState, useCallback, useRef, type DragEvent } from 'react'
import { ArrowLeft, Plus, Search, Users, Archive, RotateCcw, CheckCircle2, Circle, Trash2, Pencil, MessageSquare, UserPlus, UserMinus, Paperclip, Bell, X, Repeat, Folder, FolderTree, ChevronDown, ChevronRight, ArrowUp, ArrowDown, Tags, FileUp, Sparkles, LayoutList, Columns3, CornerDownRight, Lock, ArrowDownUp, CalendarOff } from 'lucide-react'
import Button from './komponenten/Button'
import Badge from './komponenten/Badge'
import Modal from './komponenten/Modal'
import BoardRahmen from './komponenten/BoardRahmen'
import TagChip from './komponenten/TagChip'
import TextMitLinks from './komponenten/TextMitLinks'
import LinksAusText from './komponenten/LinksAusText'
import TagAuswahl from './komponenten/TagAuswahl'
import { enterSpeichert } from './komponenten/enterSpeichert'
import Input from './komponenten/Input'
import { createClient } from './supabaseBrowser'
import { formatDate } from '../hilfen'
import TagModusSchalter from './komponenten/TagModusSchalter'
import { PrivateTagChips, PrivateTagFilter, PrivateTagWahl, PrivateTagsDialog } from './komponenten/PrivateTags'
import { usePrivateTags } from './usePrivateTags'
import ScreeningDialog from './komponenten/ScreeningDialog'
import EinladenFormular, { type EinladenAngebot } from './komponenten/EinladenFormular'
import PersonenFilter, { filterePersonen, leererPersonenFilter } from './komponenten/PersonenFilter'
import { TAG_FARBEN, TAG_CHIP_WAEHLBAR, ordnerFarbKlassen, passtZuTags, tagsVonTask, type TagFarbe, type TagModus, type TagRow, type TaskTagRef } from '../logik/tags'
import { hatFaelligkeit, vergleicheFaelligkeit } from '../logik/faelligkeit'
import { neuePositionen, umEinsVerschoben, vergleicheReihenfolge } from '../logik/reihenfolge'
import { planLesen, type ImportPlan } from '../logik/csvImport'
import { einsetzen, machT, type Woerterbuch } from './texte'
import { useAktualisierung } from './useAktualisierung'
import { fuehreZusammen, gleicherWert } from '../logik/abgleich'
import { personMitHerkunft, zuweisbarFuerExterne, type ExternSicht } from './extern'

interface ProfileOption {
  id: string
  full_name: string
  email: string
  /* Für die Firmen-Eingrenzung im Mitglieder-Dialog; optional, weil
     die Embeds auf `profiles` sie nicht mitladen */
  company_id?: string | null
  /* Externes Konto (sql/modul/18) und für wen es arbeitet */
  extern?: boolean | null
  arbeitet_fuer?: string | null
}

interface MemberRow {
  id: string
  profile_id: string
  /* Nur bei Externen wirksam: sieht alle nicht vertraulichen Aufgaben */
  ganzes_projekt?: boolean
  profile: ProfileOption | null
}

interface ProjectRow {
  id: string
  /* null beim persönlichen Projekt — es gehört zu keiner Firma */
  company_id: string | null
  name: string
  beschreibung: string | null
  status: 'aktiv' | 'archiviert'
  /* Gesetzt = persönliches Projekt «Eigene Tasks» dieser Person.
     Optional, weil eine Seite die Spalte vielleicht nicht mitlädt —
     erkannt wird das Projekt dann an der fehlenden Firma. */
  persoenlich_fuer?: string | null
  company: { id: string; name: string } | null
  members: MemberRow[]
}

/**
 * Ist das das persönliche Projekt «Eigene Tasks»?
 *
 * Zwei Kennzeichen, weil das erste fehlen kann: `persoenlich_fuer`
 * lädt nur, wer die Spalte auswählt. Die fehlende Firma ist dagegen
 * gleichwertig und immer da — der CHECK `projects_firma_oder_persoenlich`
 * lässt genau eine der beiden Spalten gesetzt sein. Sichtbar ist ein
 * persönliches Projekt ohnehin nur seiner eigenen Person.
 */
function istPersoenlich(p: { company_id: string | null; persoenlich_fuer?: string | null }): boolean {
  return !!p.persoenlich_fuer || !p.company_id
}

interface FolderRow {
  id: string
  project_id: string
  name: string
  /* Eine der Tag-Farben oder null (sql/modul/16). Optional: eine
     Seite, die die Spalte nicht mitlädt, zeigt den Ordner farblos. */
  farbe?: string | null
  position: number
}

interface TaskRow {
  id: string
  project_id: string
  titel: string
  beschreibung: string | null
  assignee_id: string | null
  created_by: string | null
  /* null = ohne Fälligkeitsdatum; die Aufgabe gilt dann als fällig
     (sql/modul/16, ../logik/faelligkeit) */
  due_date: string | null
  status: 'offen' | 'geschlossen'
  wiederholung: 'woechentlich' | 'monatlich' | 'jaehrlich' | null
  parent_task_id: string | null
  folder_id: string | null
  /* Eigene Reihenfolge in Ordner bzw. Mutter-Task (sql/modul/17);
     null oder fehlend = nicht eingeordnet, steht hinten */
  position?: number | null
  /* Nur für Beteiligte sichtbar (sql/modul/13). Optional: eine Seite,
     die die Spalte nicht mitlädt, zeigt einfach keine Kennzeichnung. */
  vertraulich?: boolean
  closed_at: string | null
  assignee: ProfileOption | null
  /* Notiz-Anzahl aus dem Server-Select task_notes(count) */
  notes?: { count: number }[]
  /* Tags aus dem Embed task_tag_zuordnungen(tag:task_tags(...)) */
  tags?: TaskTagRef[]
}

const wiederholungLabels = (txt: (d: string) => string): Record<string, string> => ({
  woechentlich: txt('Jede Woche am gleichen Tag'),
  monatlich: txt('Jeden Monat am gleichen Tag'),
  jaehrlich: txt('Jedes Jahr am gleichen Tag'),
})

function noteCount(task: TaskRow): number {
  return task.notes?.[0]?.count ?? 0
}

interface NoteRow {
  id: string
  text: string
  file_path: string | null
  file_name: string | null
  created_at: string
  author: { id: string; full_name: string } | null
}

interface WatcherRow {
  profile_id: string
  profile: { id: string; full_name: string } | null
}

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024

interface MoveProjekt {
  id: string
  name: string
  company_id: string | null
  company_name: string | null
  /* Gesetzt = persönliches Projekt. Optional — ohne die Spalte
     erkennt istPersoenlich() es an der fehlenden Firma. */
  persoenlich_fuer?: string | null
}

interface ProjektClientProps {
  project: ProjectRow
  initialTasks: TaskRow[]
  initialFolders: FolderRow[]
  /* Tags der Firma dieses Projekts (gelten firmenweit) */
  initialTags: TagRow[]
  profiles: ProfileOption[]
  /* Firmen für die Eingrenzung im Mitglieder-Dialog. Fehlen sie,
     gibt es dort nur die Suche. */
  companies?: { id: string; name: string }[]
  /* Aktive Projekte, in denen ich Mitglied bin — Ziele beim Umhängen */
  moveProjekte: MoveProjekt[]
  isManager: boolean
  userId: string
  /** Beschriftungen überschreiben; fehlt ein Eintrag, bleibt der
   *  deutsche Text stehen. Inhalte werden nie übersetzt. */
  texte?: Woerterbuch
  /** Unter welchem Pfad die Modul-Seiten in dieser App hängen
   *  (Portal `/aufgaben`, Terramay `/dashboard/projekte`). */
  basisPfad?: string
  /** Routen des Dokument-Screenings (`host.screening`). Fehlt der
   *  Eintrag, hat diese App das Feature nicht und der Knopf
   *  erscheint gar nicht erst — die Analyse gehört der App, nicht
   *  dem Modul. */
  screening?: { analyseUrl: string; ausfuehrenUrl: string }
  /** Sprache der Person (`de`, `pt`, `en`) — das Screening antwortet in
   *  ihr. Bewusst getrennt von `texte`: das Wörterbuch übersetzt
   *  Beschriftungen, die Sprache steuert erzeugte Inhalte. */
  sprache?: string
  /** Gesetzt, wenn die angemeldete Person extern ist (sql/modul/18):
   *  nur eigene Aufgaben, kein Umsortieren, Importieren, Verwalten. */
  extern?: ExternSicht
  /** Titel der Mutter-Tasks, die eine externe Person nicht öffnen darf
   *  (`mutter_task_titel()`), nach Task-ID */
  mutterTitel?: Record<string, string>
  /** Gesetzt = die angemeldete Person darf in DIESES Projekt Externe
   *  einladen. Ob sie es darf, entscheidet und prüft die App. */
  einladen?: EinladenAngebot
  /** Die App setzt den Rahmen selbst: keine eigene Breite und kein Innenabstand. */
  eingebettet?: boolean
}

const leeresTaskFormular = { titel: '', beschreibung: '', assignee_id: '', due_date: '', wiederholung: '', folder_id: '', tag_ids: [] as string[], vertraulich: false }
const emptyDetailForm = { ...leeresTaskFormular, project_id: '' }

// Tag-IDs einer Aufgabe
function tagIdsVon(task: TaskRow): string[] {
  return (task.tags ?? []).map(z => z.tag?.id).filter((id): id is string => !!id)
}

// Formular des Aufgaben-Dialogs aus der gespeicherten Aufgabe
type DetailFormular = typeof emptyDetailForm
function formularVon(task: TaskRow): DetailFormular {
  return {
    titel: task.titel,
    beschreibung: task.beschreibung ?? '',
    assignee_id: task.assignee_id ?? '',
    due_date: task.due_date ?? '',
    wiederholung: task.wiederholung ?? '',
    folder_id: task.folder_id ?? '',
    tag_ids: tagIdsVon(task),
    project_id: task.project_id,
    vertraulich: !!task.vertraulich,
  }
}

const TASK_SPALTEN = '*, assignee:mitarbeiter_verzeichnis!tasks_assignee_id_fkey(id, full_name, email), notes:task_notes(count), tags:task_tag_zuordnungen(tag:task_tags(id, name, farbe))'

// Nur setzen, was sich unterscheidet — sonst zeichnet jedes Signal die
// ganze Seite neu, auch das der eigenen Änderung
function wennAnders<T>(neu: T): (alt: T) => T {
  return alt => (JSON.stringify(alt) === JSON.stringify(neu) ? alt : neu)
}

// Reihenfolge nach Fälligkeit — ohne Datum zuoberst, denn diese
// Aufgaben gelten als fällig
const nachFaelligkeit = (a: TaskRow, b: TaskRow) => vergleicheFaelligkeit(a.due_date, b.due_date)

// Offene Tasks hierarchisch ordnen: Mutter-Tasks in der gewählten
// Sortierung, ihre offenen Unter-Tasks direkt eingerückt darunter —
// nach Fälligkeit, in der eigenen Reihenfolge nach ihrer Position
function hierarchisch(
  offen: TaskRow[],
  vergleich: (a: TaskRow, b: TaskRow) => number = nachFaelligkeit,
  kinderVergleich: (a: TaskRow, b: TaskRow) => number = nachFaelligkeit
): { task: TaskRow; istKind: boolean }[] {
  const wurzeln = offen
    .filter(t => !t.parent_task_id)
    .sort(vergleich)
  const result: { task: TaskRow; istKind: boolean }[] = []
  for (const wurzel of wurzeln) {
    result.push({ task: wurzel, istKind: false })
    offen
      .filter(t => t.parent_task_id === wurzel.id)
      .sort(kinderVergleich)
      .forEach(kind => result.push({ task: kind, istKind: true }))
  }
  // Offene Unter-Tasks, deren Mutter bereits geschlossen/gelöscht
  // wurde (Altbestand), nicht verlieren
  const enthalten = new Set(result.map(r => r.task.id))
  offen.filter(t => !enthalten.has(t.id)).forEach(t => result.push({ task: t, istKind: true }))
  return result
}

// Reihenfolge innerhalb einer Personen-Spalte: Wurzeln in der
// gewählten Sortierung (`vergleich`), darunter eingerückt die
// Unter-Tasks, die derselben Person gehören.
// Ein Unter-Task, dessen Mutter-Task in einer anderen Spalte steht,
// zählt hier als Wurzel — die Karte nennt dann den Mutter-Task.
function spaltenReihenfolge(
  liste: TaskRow[],
  vergleich: (a: TaskRow, b: TaskRow) => number = nachFaelligkeit
): { task: TaskRow; unterMutter: boolean }[] {
  const ids = new Set(liste.map(t => t.id))
  const nachDatum = vergleich
  const result: { task: TaskRow; unterMutter: boolean }[] = []
  liste
    .filter(t => !t.parent_task_id || !ids.has(t.parent_task_id))
    .sort(nachDatum)
    .forEach(wurzel => {
      result.push({ task: wurzel, unterMutter: false })
      liste.filter(t => t.parent_task_id === wurzel.id).sort(nachDatum)
        .forEach(kind => result.push({ task: kind, unterMutter: true }))
    })
  return result
}

function istUeberfaellig(task: TaskRow): boolean {
  if (task.status !== 'offen') return false
  const heute = new Date()
  heute.setHours(0, 0, 0, 0)
  // Ohne Datum fällig, aber nicht überfällig
  if (!hatFaelligkeit(task.due_date)) return false
  return new Date(`${task.due_date}T00:00:00`) < heute
}

// Offen und ohne Datum: wird überall statt des Datums ausgewiesen
function istOhneFaelligkeit(task: TaskRow): boolean {
  return task.status === 'offen' && !hatFaelligkeit(task.due_date)
}

// Wie die offenen Aufgaben angeordnet sind: als Liste nach Ordnern,
// als Board mit einer Spalte je Ordner oder als Board mit einer
// Spalte je zuständiger Person. Die Wahl ist eine persönliche
// Gewohnheit und keine Eigenschaft des Projekts — sie liegt deshalb
// im Browser, nicht in der Datenbank.
//
// Das Ordner-Board ist das, was andere Werkzeuge «Board» nennen: Die
// Spalten sind die Ordner, also frei benannt und beliebig viele. Es
// gibt es auch in «Eigene Tasks» — dort ist das Personen-Board
// sinnlos, weil alles derselben Person gehört.
type Ansicht = 'ordner' | 'board' | 'personen'
const ANSICHT_SCHLUESSEL = 'projekt-mgt.ansicht'

// Sortierung der offenen Aufgaben — wie die Ansicht eine persönliche
// Gewohnheit, deshalb ebenfalls im Browser. «eigene» ist die von Hand
// gesetzte Reihenfolge (sql/modul/17): Die Reihenfolge selbst gilt
// für das ganze Projekt, ob man nach ihr sortiert, entscheidet jede
// Person für sich.
type BoardSortierung = 'datum' | 'tags' | 'eigene'
const SORTIERUNG_SCHLUESSEL = 'projekt-mgt.board-sortierung'

function alsSortierung(wert: string | null): BoardSortierung {
  return wert === 'tags' || wert === 'eigene' ? wert : 'datum'
}

function gespeicherteSortierung(): BoardSortierung {
  try {
    return alsSortierung(localStorage.getItem(SORTIERUNG_SCHLUESSEL))
  } catch {
    return 'datum'
  }
}

// Wo eine gezogene Aufgabe in der eigenen Reihenfolge landen würde:
// vor oder nach der Aufgabe, über der sie gerade schwebt
type Einfuegen = { id: string; nachher: boolean }

function gespeicherteAnsicht(): Ansicht {
  try {
    const wert = localStorage.getItem(ANSICHT_SCHLUESSEL)
    return wert === 'personen' || wert === 'board' ? wert : 'ordner'
  } catch {
    return 'ordner'
  }
}

// Board nach Personen gegliedert: eine Zeile je zuständige Person,
// darin die Ordner als Spalten. Ebenfalls eine persönliche Wahl. Die
// zugeklappten Zeilen gelten je Projekt.
const GLIEDERUNG_SCHLUESSEL = 'projekt-mgt.board-nach-personen'
const zeilenSchluessel = (projektId: string) => `projekt-mgt.board-zeilen-zu.${projektId}`

function gespeicherteGliederung(): boolean {
  try {
    return localStorage.getItem(GLIEDERUNG_SCHLUESSEL) === '1'
  } catch {
    return false
  }
}

function gespeicherteZeilenZu(projektId: string): Set<string> {
  try {
    const wert: unknown = JSON.parse(localStorage.getItem(zeilenSchluessel(projektId)) ?? '[]')
    return new Set(Array.isArray(wert) ? wert.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

export default function ProjektClient({ project: initialProject, initialTasks, initialFolders, initialTags, profiles, companies = [], moveProjekte, isManager, userId, basisPfad = '/aufgaben', screening, sprache, texte, extern, einladen, mutterTitel = {}, eingebettet = false }: ProjektClientProps) {
  // Externe Person in einem Firmenprojekt. In «Eigene Tasks» gelten
  // für sie keine Grenzen — dort gehört ihr alles.
  const externSicht = extern && !istPersoenlich(initialProject) ? extern : null
  // Externe legen für sich an; interne entscheiden selbst
  const emptyTaskForm = { ...leeresTaskFormular, assignee_id: externSicht ? userId : '' }
  const txt = machT(texte)
  // Farbnamen hier statt TAG_FARB_LABELS (logik/tags.ts): nur
  // txt() mit festem Text macht sie übersetzbar und für texte-pruefen sichtbar
  const farbLabels: Record<TagFarbe, string> = {
    grau: txt('Grau'),
    blau: txt('Blau'),
    gruen: txt('Grün'),
    gelb: txt('Gelb'),
    orange: txt('Orange'),
    rot: txt('Rot'),
    violett: txt('Violett'),
    tuerkis: txt('Türkis'),
  }
  const supabase = createClient()
  const router = useRouter()
  const [project, setProject] = useState(initialProject)
  const [members, setMembers] = useState(initialProject.members)
  const [tasks, setTasks] = useState(initialTasks)
  const [folders, setFolders] = useState(initialFolders)
  const [tags, setTags] = useState(initialTags)
  const [tab, setTab] = useState<'offen' | 'archiv'>('offen')
  // Anordnung der offenen Aufgaben — startet mit «ordner», damit
  // Server und erster Client-Render übereinstimmen; die gespeicherte
  // Wahl kommt gleich danach aus dem localStorage.
  const [ansicht, setAnsicht] = useState<Ansicht>('ordner')
  useEffect(() => { setAnsicht(gespeicherteAnsicht()) }, [])
  const [boardSortierung, setBoardSortierung] = useState<BoardSortierung>('datum')
  useEffect(() => { setBoardSortierung(gespeicherteSortierung()) }, [])
  const sortierungWaehlen = (s: BoardSortierung) => {
    setBoardSortierung(s)
    try { localStorage.setItem(SORTIERUNG_SCHLUESSEL, s) } catch { /* wie bei der Ansicht */ }
  }
  const ansichtWaehlen = (a: Ansicht) => {
    setAnsicht(a)
    try { localStorage.setItem(ANSICHT_SCHLUESSEL, a) } catch { /* privater Modus o. ä. — dann gilt die Wahl nur bis zum Neuladen */ }
  }
  const [nachPersonen, setNachPersonen] = useState(false)
  // Zugeklappte Personenzeilen im Board ('' = nicht zugewiesen)
  const [zeilenZu, setZeilenZu] = useState<Set<string>>(new Set())
  useEffect(() => {
    setNachPersonen(gespeicherteGliederung())
    setZeilenZu(gespeicherteZeilenZu(initialProject.id))
  }, [initialProject.id])
  const gliederungWaehlen = (an: boolean) => {
    setNachPersonen(an)
    try { localStorage.setItem(GLIEDERUNG_SCHLUESSEL, an ? '1' : '0') } catch { /* wie bei der Ansicht */ }
  }
  const zeileUmschalten = (personId: string) => {
    const next = new Set(zeilenZu)
    if (next.has(personId)) next.delete(personId)
    else next.add(personId)
    setZeilenZu(next)
    try { localStorage.setItem(zeilenSchluessel(initialProject.id), JSON.stringify([...next])) } catch { /* wie bei der Ansicht */ }
  }
  // Ansicht der Übersicht, aus der dieser Task geöffnet wurde (Query
  // `zurueck`). Leer beim direkten Aufruf und bei Deep-Links aus Mails.
  const [zurueckQuery, setZurueckQuery] = useState('')
  const zurueckHref = zurueckQuery ? `${basisPfad}?${zurueckQuery}` : basisPfad
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  // Modals
  const [taskModalOpen, setTaskModalOpen] = useState(false)
  const [taskForm, setTaskForm] = useState(emptyTaskForm)
  // Gesetzt, wenn der Anlegen-Dialog einen Unter-Task erstellt
  const [subtaskParent, setSubtaskParent] = useState<TaskRow | null>(null)
  const [memberModalOpen, setMemberModalOpen] = useState(false)
  const [memberError, setMemberError] = useState('')
  const [memberBusyId, setMemberBusyId] = useState<string | null>(null)
  const [memberFilter, setMemberFilter] = useState(leererPersonenFilter)
  const [projectModalOpen, setProjectModalOpen] = useState(false)
  const [projectForm, setProjectForm] = useState({ name: initialProject.name, beschreibung: initialProject.beschreibung ?? '' })

  // Ordner
  const [folderModalOpen, setFolderModalOpen] = useState(false)
  const [folderError, setFolderError] = useState('')
  const [folderBusyId, setFolderBusyId] = useState<string | null>(null)
  const [neuerFolderName, setNeuerFolderName] = useState('')
  const [editFolderId, setEditFolderId] = useState<string | null>(null)
  const [editFolderName, setEditFolderName] = useState('')
  // '' = ohne Farbe
  const [neuerFolderFarbe, setNeuerFolderFarbe] = useState<TagFarbe | ''>('')
  const [editFolderFarbe, setEditFolderFarbe] = useState<TagFarbe | ''>('')
  // Drag & Drop zwischen Ordnern: welche Aufgabe gerade gezogen wird
  // und über welcher Gruppe sie schwebt ('ohne' = ohne Ordner)
  const [ziehtTaskId, setZiehtTaskId] = useState<string | null>(null)
  const [zielGruppe, setZielGruppe] = useState<string | null>(null)
  const [ziehFehler, setZiehFehler] = useState('')
  // Häkchen in Liste und Boards: welche Aufgaben gerade gespeichert
  // werden, und die Meldung danach (mit «Rückgängig» oder als Fehler)
  const [hakenLaeuft, setHakenLaeuft] = useState<Set<string>>(new Set())
  const [hakenMeldung, setHakenMeldung] = useState<{ text: string; fehler?: boolean; zurueck?: TaskRow } | null>(null)
  useEffect(() => {
    if (!hakenMeldung) return
    const timer = setTimeout(() => setHakenMeldung(null), 10_000)
    return () => clearTimeout(timer)
  }, [hakenMeldung])
  // Eigene Reihenfolge: Einfügemarke beim Ziehen über eine Aufgabe
  const [einfuegen, setEinfuegen] = useState<Einfuegen | null>(null)
  // Eingeklappte Ordner-Sektionen ('ohne' = Aufgaben ohne Ordner)
  const [eingeklappt, setEingeklappt] = useState<Set<string>>(new Set())

  // CSV-Import (Todoist-Projektvorlage)
  const [importModalOpen, setImportModalOpen] = useState(false)
  const [importDatei, setImportDatei] = useState('')
  const [importPlan, setImportPlan] = useState<ImportPlan | null>(null)
  const [importErsatzDatum, setImportErsatzDatum] = useState('')
  const [importFehler, setImportFehler] = useState('')
  const [importLaeuft, setImportLaeuft] = useState(false)
  const importDateiRef = useRef<HTMLInputElement>(null)

  // Dokument-Screening (Protokoll/Mail → bestätigte Aktionen)
  const [screeningOpen, setScreeningOpen] = useState(false)

  // Tags (Firma) — Verwaltung und Filter
  const [tagModalOpen, setTagModalOpen] = useState(false)
  // Private Tags (sql/modul/20). `neuePrivate`: im Anlegen-Dialog gewählt,
  // gespeichert erst mit der Aufgabe.
  const privat = usePrivateTags(txt)
  const [privatDialogOffen, setPrivatDialogOffen] = useState(false)
  const [neuePrivate, setNeuePrivate] = useState<string[]>([])
  const [tagError, setTagError] = useState('')
  const [tagBusyId, setTagBusyId] = useState<string | null>(null)
  const [neuerTagName, setNeuerTagName] = useState('')
  const [neuerTagFarbe, setNeuerTagFarbe] = useState<TagFarbe>('blau')
  const [editTagId, setEditTagId] = useState<string | null>(null)
  const [editTagName, setEditTagName] = useState('')
  const [editTagFarbe, setEditTagFarbe] = useState<TagFarbe>('grau')
  // Gewählte Filter-Tags (ODER-Verknüpfung)
  const [filterTags, setFilterTags] = useState<Set<string>>(new Set())
  const [tagModus, setTagModus] = useState<TagModus>('oder')

  // Task-Detail
  const [detailTask, setDetailTask] = useState<TaskRow | null>(null)
  const [detailForm, setDetailForm] = useState(emptyDetailForm)
  // Aktualisierung, während der Dialog offen ist: Felder, die hier und
  // anderswo geändert wurden, und was sonst mit der Aufgabe geschah
  const [detailKonflikte, setDetailKonflikte] = useState<(keyof DetailFormular)[]>([])
  const [detailHinweis, setDetailHinweis] = useState<'' | 'geschlossen' | 'offen' | 'weg'>('')
  // Bestätigung, nachdem ein Task in ein anderes Projekt umgehängt wurde
  const [moveHinweis, setMoveHinweis] = useState<{ text: string; href?: string } | null>(null)
  const [notes, setNotes] = useState<NoteRow[]>([])
  const [notesLoading, setNotesLoading] = useState(false)
  const [noteText, setNoteText] = useState('')
  // '' = nichts läuft; sonst steht drin, welcher der beiden Knöpfe
  // gedrückt wurde — nur der zeigt den Ladekringel
  const [noteSaving, setNoteSaving] = useState<'' | 'notiz' | 'abschluss'>('')
  const [noteFile, setNoteFile] = useState<File | null>(null)
  const [informId, setInformId] = useState('')
  const [watchers, setWatchers] = useState<WatcherRow[]>([])
  const [focusNotes, setFocusNotes] = useState(false)
  const notesRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const openDetail = useCallback((task: TaskRow, mitNotizen = false) => {
    setFocusNotes(mitNotizen)
    setDetailTask(task)
    setDetailForm(formularVon(task))
    setDetailKonflikte([])
    setDetailHinweis('')
    setNoteText('')
    setNoteFile(null)
    setInformId('')
    setError('')
  }, [])

  // Deep-Link aus der Zuweisungs-Mail: /aufgaben/[id]?task=<taskId>
  // `zurueck` kommt aus der Übersicht und beschreibt die Ansicht, aus der
  // der Task geöffnet wurde (z. B. die überfälligen Tasks). Über
  // URLSearchParams neu serialisiert — so landet nur Query im Link.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    setZurueckQuery(new URLSearchParams(params.get('zurueck') ?? '').toString())
    const taskId = params.get('task')
    if (!taskId) return
    const task = initialTasks.find(t => t.id === taskId)
    if (task) openDetail(task)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // null = Laden gescheitert
  const ladeNotizen = async (taskId: string) => {
    const [{ data: notizen }, { data: beobachter }] = await Promise.all([
      supabase
        .from('task_notes')
        .select('id, text, file_path, file_name, created_at, author:mitarbeiter_verzeichnis!task_notes_author_id_fkey(id, full_name)')
        .eq('task_id', taskId)
        .order('created_at', { ascending: true }),
      supabase
        .from('task_watchers')
        .select('profile_id, profile:mitarbeiter_verzeichnis!task_watchers_profile_id_fkey(id, full_name)')
        .eq('task_id', taskId),
    ])
    return { notizen: notizen as unknown as NoteRow[] | null, beobachter: beobachter as unknown as WatcherRow[] | null }
  }

  // --- Änderungen anderer übernehmen (sql/modul/19) ---
  // Geladen wird mit dem Client der Person, die RLS entscheidet also wie
  // beim Öffnen der Seite. Übernommen wird nur, was sicher neuer ist als
  // der Bildschirm: Läuft gerade eine eigene Änderung oder wird eine
  // Aufgabe gezogen, wartet der Abgleich und lädt danach frisch.
  const laufend = useRef(0)
  const eigenerStand = useRef(0)
  const laedt = useRef(false)
  const abgleichFaellig = useRef(false)
  const gezogen = useRef(false)
  const abgleichenRef = useRef<() => void>(() => {})

  // Ersetzt fetch() für jede eigene Änderung
  const aendern = async (url: string, init: RequestInit) => {
    laufend.current++
    try {
      return await fetch(url, init)
    } finally {
      laufend.current--
      eigenerStand.current++
      // Mit Abstand, damit die Antwort zuerst in der Liste steht
      if (abgleichFaellig.current) setTimeout(() => abgleichenRef.current(), 300)
    }
  }

  const abgleichen = async () => {
    if (laufend.current > 0 || gezogen.current || laedt.current) {
      abgleichFaellig.current = true
      return
    }
    laedt.current = true
    abgleichFaellig.current = false
    const stand = eigenerStand.current
    const offeneId = detailTask?.id
    try {
      const [aufgaben, ordner, firmenTags, detail] = await Promise.all([
        supabase.from('tasks').select(TASK_SPALTEN).eq('project_id', project.id).order('due_date', { ascending: true, nullsFirst: true }),
        supabase.from('project_folders').select('id, project_id, name, farbe, position').eq('project_id', project.id).order('position', { ascending: true }),
        project.company_id
          ? supabase.from('task_tags').select('id, company_id, name, farbe, position').eq('company_id', project.company_id).order('position', { ascending: true })
          : null,
        offeneId ? ladeNotizen(offeneId) : null,
      ])
      if (stand !== eigenerStand.current || laufend.current > 0 || gezogen.current) {
        abgleichFaellig.current = true
        return
      }
      if (aufgaben.data) {
        const neu = aufgaben.data as unknown as TaskRow[]
        setTasks(wennAnders(neu))
        abgleichDetailRef.current(neu, offeneId)
      }
      if (ordner.data) setFolders(wennAnders(ordner.data as unknown as FolderRow[]))
      if (firmenTags?.data) {
        const neu = firmenTags.data as unknown as TagRow[]
        setTags(wennAnders(neu))
        // Ein gelöschter Tag darf nicht unsichtbar weiterfiltern
        setFilterTags(prev => {
          const bleibt = [...prev].filter(id => neu.some(t => t.id === id))
          return bleibt.length === prev.size ? prev : new Set(bleibt)
        })
      }
      if (detail && detailIdRef.current === offeneId) {
        if (detail.notizen) setNotes(wennAnders(detail.notizen))
        if (detail.beobachter) setWatchers(wennAnders(detail.beobachter))
      }
    } catch {
      // Kein Netz: Der nächste Anlass lädt wieder
    } finally {
      laedt.current = false
      if (abgleichFaellig.current && laufend.current === 0 && !gezogen.current) setTimeout(() => abgleichenRef.current(), 300)
    }
  }

  // Offener Dialog: Was die Person nicht angefasst hat, zieht nach; was
  // sie geändert hat, bleibt (Regel in logik/abgleich.ts)
  const abgleichDetail = (neueTasks: TaskRow[], offeneId?: string) => {
    if (!detailTask || detailTask.id !== offeneId) return
    const neu = neueTasks.find(t => t.id === offeneId)
    if (!neu) {
      setDetailHinweis('weg')
      return
    }
    const basis = formularVon(detailTask)
    const ziel = formularVon(neu)
    const { konflikte } = fuehreZusammen(basis, detailForm, ziel)
    setDetailForm(prev => fuehreZusammen(basis, prev, ziel).form)
    setDetailKonflikte(prev => [...new Set([...prev, ...konflikte])])
    if (neu.status !== detailTask.status) setDetailHinweis(neu.status)
    else setDetailHinweis(prev => (prev === 'weg' ? '' : prev))
    setDetailTask(wennAnders<TaskRow | null>(neu))
  }
  const abgleichDetailRef = useRef(abgleichDetail)
  const detailIdRef = useRef<string | undefined>(undefined)
  useEffect(() => {
    abgleichenRef.current = () => { void abgleichen() }
    abgleichDetailRef.current = abgleichDetail
    detailIdRef.current = detailTask?.id
  })

  useEffect(() => {
    gezogen.current = ziehtTaskId !== null
    if (ziehtTaskId === null && abgleichFaellig.current) setTimeout(() => abgleichenRef.current(), 300)
  }, [ziehtTaskId])

  useAktualisierung(({ projekt }) => {
    void abgleichen()
    privat.neuLaden()
    // Projekt, Mitglieder und die Mutter-Titel für Externe liefert die
    // Seite der App
    if (projekt || externSicht) router.refresh()
  }, { projektId: project.id, sekunden: 20 })

  const [serverProjekt, setServerProjekt] = useState(initialProject)
  if (serverProjekt !== initialProject) {
    setServerProjekt(initialProject)
    setProject(initialProject)
    setMembers(initialProject.members)
  }

  // Notizen (chronologisch) und Beobachter laden, sobald ein Task
  // geöffnet wird
  useEffect(() => {
    if (!detailTask) return
    let cancelled = false
    setNotesLoading(true)
    ladeNotizen(detailTask.id).then(({ notizen, beobachter }) => {
      if (!cancelled) {
        setNotes(notizen ?? [])
        setWatchers(beobachter ?? [])
        setNotesLoading(false)
      }
    })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailTask?.id])

  // Beim Klick aufs Notiz-Symbol direkt zu den Notizen scrollen
  useEffect(() => {
    if (focusNotes && detailTask && !notesLoading) {
      notesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      setFocusNotes(false)
    }
  }, [focusNotes, detailTask, notesLoading])

  const offeneAnzahl = useMemo(() => tasks.filter(t => t.status === 'offen').length, [tasks])
  const archivAnzahl = useMemo(() => tasks.filter(t => t.status === 'geschlossen').length, [tasks])

  // Offene Tasks nach Ordner gruppiert; Aufgaben ohne Ordner stehen
  // als letzte Gruppe. Ordner ohne offene Aufgaben bleiben sichtbar —
  // sonst liesse sich dort nichts mehr einsortieren.
  // Tag-Filter: je nach Modus mindestens einer der gewählten Tags
  // («oder») oder alle («und»). Mutter-Tasks passender Unter-Tasks
  // bleiben als Kontext sichtbar.
  const privatVonTask = privat.vonTask
  const passtZuTagFilter = useCallback(
    (task: TaskRow) => passtZuTags([...tagIdsVon(task), ...privatVonTask(task.id).map(t => t.id)], filterTags, tagModus),
    [filterTags, tagModus, privatVonTask]
  )

  const nachTagFilter = useCallback((liste: TaskRow[]) => {
    if (filterTags.size === 0) return liste
    const treffer = new Set(liste.filter(passtZuTagFilter).map(t => t.id))
    const eltern = new Set(
      liste.filter(t => treffer.has(t.id) && t.parent_task_id).map(t => t.parent_task_id as string)
    )
    return liste.filter(t => treffer.has(t.id) || eltern.has(t.id))
  }, [filterTags, passtZuTagFilter])

  // Sortierung der offenen Aufgaben, in der Liste und in beiden
  // Boards. Eigene Reihenfolge: nach Position (sql/modul/17). Nach Tags: in der
  // Reihenfolge der Tag-Pflege nach dem ersten Tag der Aufgabe,
  // Aufgaben ohne Tag zuletzt; innerhalb desselben Tags nach Fälligkeit
  const boardVergleich = useMemo(() => {
    if (boardSortierung === 'eigene') return vergleicheReihenfolge
    if (boardSortierung !== 'tags') return nachFaelligkeit
    const tagRang = (t: TaskRow) => {
      const erster = tagsVonTask(t.tags, tags)[0]
      if (!erster) return Number.MAX_SAFE_INTEGER
      const i = tags.findIndex(g => g.id === erster.id)
      return i === -1 ? Number.MAX_SAFE_INTEGER - 1 : i
    }
    return (a: TaskRow, b: TaskRow) => tagRang(a) - tagRang(b) || nachFaelligkeit(a, b)
  }, [boardSortierung, tags])
  // Unter-Tasks: in der eigenen Reihenfolge nach Position, sonst wie
  // bisher nach Fälligkeit
  const kinderVergleich = boardSortierung === 'eigene' ? vergleicheReihenfolge : nachFaelligkeit

  const offeneGruppen = useMemo(() => {
    const offen = nachTagFilter(tasks.filter(t => t.status === 'offen'))
    const bekannt = new Set(folders.map(f => f.id))
    const gruppen: { folder: FolderRow | null; eintraege: { task: TaskRow; istKind: boolean }[] }[] =
      folders.map(f => ({ folder: f, eintraege: hierarchisch(offen.filter(t => t.folder_id === f.id), boardVergleich, kinderVergleich) }))
    const ohne = hierarchisch(offen.filter(t => !t.folder_id || !bekannt.has(t.folder_id)), boardVergleich, kinderVergleich)
    // Während eine Aufgabe gezogen wird, steht «Ohne Ordner» auch leer
    // da — sonst gäbe es kein Ziel, um sie aus einem Ordner zu nehmen
    if (ohne.length > 0 || folders.length === 0 || ziehtTaskId) gruppen.push({ folder: null, eintraege: ohne })
    return gruppen
  }, [tasks, folders, nachTagFilter, ziehtTaskId, boardVergleich, kinderVergleich])
  const archivierteTasks = useMemo(() => {
    const geschlossen = nachTagFilter(tasks.filter(t => t.status === 'geschlossen'))
      .sort((a, b) => (b.closed_at ?? '').localeCompare(a.closed_at ?? ''))
    const q = search.trim().toLowerCase()
    if (!q) return geschlossen
    return geschlossen.filter(t =>
      t.titel.toLowerCase().includes(q) ||
      (t.beschreibung ?? '').toLowerCase().includes(q) ||
      (t.assignee?.full_name ?? '').toLowerCase().includes(q)
    )
  }, [tasks, search, nachTagFilter])

  const istMitglied = members.some(m => m.profile_id === userId)
  const darfTasksBearbeiten = isManager || istMitglied
  // Ordner, Import, Screening, Ziehen und eigene Reihenfolge
  const darfGestalten = darfTasksBearbeiten && !externSicht


  // Offene Tasks nach zuständiger Person: «Ich» zuerst, dann die
  // anderen alphabetisch, «Nicht zugewiesen» zuletzt. Gezeigt wird,
  // wer offene Aufgaben hat — ausser mir selbst: meine Spalte steht
  // auch leer da, sonst fehlt der Platz, um sich etwas zuzuteilen.
  // Unter-Tasks stehen bei ihrer eigenen zuständigen Person, mit dem
  // Mutter-Task als Hinweis; die Ordner-Hierarchie gibt es hier nicht.
  const personenSpalten = useMemo(() => {
    const offen = nachTagFilter(tasks.filter(t => t.status === 'offen'))
      .sort(nachFaelligkeit)
    const vergleich = boardVergleich
    const namen = new Map<string, string>()
    members.forEach(m => { if (m.profile) namen.set(m.profile_id, m.profile.full_name) })
    // Zuständige, die kein Mitglied mehr sind, tauchen trotzdem auf
    offen.forEach(t => { if (t.assignee) namen.set(t.assignee.id, t.assignee.full_name) })
    const mitgliedIds = new Set(members.map(m => m.profile_id))
    const proPerson = new Map<string, TaskRow[]>()
    offen.forEach(t => {
      const key = t.assignee_id ?? ''
      proPerson.set(key, [...(proPerson.get(key) ?? []), t])
    })
    const eintraege = (id: string) => spaltenReihenfolge(proPerson.get(id) ?? [], vergleich)
    const spalten: { id: string; name: string; istIch: boolean; eintraege: ReturnType<typeof spaltenReihenfolge> }[] = []
    if (istMitglied || proPerson.has(userId)) {
      // Mit Namen statt nur «Ich»: auf einem geteilten Bildschirm oder
      // in einer Besprechung weiss sonst niemand, wer gemeint ist
      const eigenerName = namen.get(userId)
      spalten.push({ id: userId, name: eigenerName ? txt('{0} (ich)', eigenerName) : txt('Ich'), istIch: true, eintraege: eintraege(userId) })
    }
    Array.from(namen.entries())
      // Während eine Karte gezogen wird, stehen auch die Mitglieder ohne
      // offene Aufgaben da — sonst liesse sich ihnen nichts übergeben
      .filter(([id]) => id !== userId && ((proPerson.get(id)?.length ?? 0) > 0 || (!!ziehtTaskId && mitgliedIds.has(id))))
      .sort((a, b) => a[1].localeCompare(b[1]))
      .forEach(([id, name]) => spalten.push({ id, name, istIch: false, eintraege: eintraege(id) }))
    if ((proPerson.get('')?.length ?? 0) > 0 || ziehtTaskId) {
      spalten.push({ id: '', name: txt('Nicht zugewiesen'), istIch: false, eintraege: eintraege('') })
    }
    return spalten
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, members, userId, istMitglied, nachTagFilter, boardVergleich, ziehtTaskId])

  // Ordner-Board: eine Spalte je Ordner, davor «Ohne Ordner». Anders
  // als in der Liste steht jede Spalte immer da, auch leer — sie ist
  // das Ziel, in das man eine Karte zieht.
  const ordnerSpalten = useMemo(() => {
    const offen = nachTagFilter(tasks.filter(t => t.status === 'offen'))
    const bekannt = new Set(folders.map(f => f.id))
    const spalten: { folder: FolderRow | null; eintraege: { task: TaskRow; istKind: boolean }[] }[] = [
      { folder: null, eintraege: hierarchisch(offen.filter(t => !t.folder_id || !bekannt.has(t.folder_id)), boardVergleich, kinderVergleich) },
      ...folders.map(f => ({ folder: f, eintraege: hierarchisch(offen.filter(t => t.folder_id === f.id), boardVergleich, kinderVergleich) })),
    ]
    return spalten
  }, [tasks, folders, nachTagFilter, boardVergleich, kinderVergleich])

  // Das persönliche Projekt «Eigene Tasks»: keine Firma, genau ein
  // Mitglied, alles mir zugewiesen. Es wird nicht verwaltet — weder
  // umbenannt noch archiviert, und Mitglieder oder Tags gibt es dort
  // nicht (sql/modul/09). Die Verwaltungsknöpfe entfallen deshalb,
  // auch für Projektverwalter.
  const istEigenesProjekt = istPersoenlich(project)
  const darfVerwalten = isManager && !istEigenesProjekt
  // Wirksame Ansicht: im eigenen Projekt gibt es kein Personen-Board
  const sicht: Ansicht = istEigenesProjekt && ansicht === 'personen' ? 'ordner' : ansicht
  // Boards nutzen die ganze Fensterbreite, damit mehr Spalten Platz haben;
  // Liste und Archiv bleiben in der gut lesbaren Breite
  const volleBreite = tab === 'offen' && sicht !== 'ordner'
  // Eigene Reihenfolge (sql/modul/17): umsortiert wird in der Liste
  // und im Ordner-Board. Nicht im Personen-Board — dort heisst Ziehen
  // «übergeben» — und nicht, solange ein Tag-Filter Aufgaben
  // ausblendet: «einen Platz nach oben» ginge dann an einer
  // unsichtbaren Aufgabe vorbei.
  // Das Board ist gerade in Personenzeilen gegliedert
  const gegliedert = sicht === 'board' && nachPersonen && !istEigenesProjekt
  const reihenfolgeAktiv = boardSortierung === 'eigene' && darfGestalten && sicht !== 'personen' && filterTags.size === 0

  // Personenzeilen des Boards: dieselben Personen wie im Personen-
  // Board, ihre Aufgaben nach Ordner verteilt. Wer erst während des
  // Ziehens dazukommt (Mitglieder ohne offene Aufgaben), steht unten,
  // und «Ohne Ordner» rechts, solange es leer ist: Sonst rutschte das
  // Board beim Ziehen unter dem Mauszeiger weg, und die Karte landete
  // bei der falschen Person.
  const personenZeilen = useMemo(() => {
    if (!gegliedert) return []
    const bekannt = new Set(folders.map(f => f.id))
    const ordnerVonTask = (t: TaskRow) => (t.folder_id && bekannt.has(t.folder_id) ? t.folder_id : null)
    const alle = personenSpalten.flatMap(p => p.eintraege.map(e => e.task))
    const ohneOrdnerBelegt = alle.some(t => !ordnerVonTask(t))
    const spalten: (FolderRow | null)[] = ohneOrdnerBelegt || folders.length === 0
      ? [null, ...folders]
      : ziehtTaskId ? [...folders, null] : [...folders]
    const zeilen = personenSpalten.map(person => ({
      person,
      zellen: spalten.map(folder => ({
        folder,
        // Unter-Tasks liegen immer im Ordner ihres Mutter-Tasks, die
        // Einrückung aus der Personen-Spalte stimmt also auch hier
        eintraege: person.eintraege
          .filter(e => ordnerVonTask(e.task) === (folder?.id ?? null))
          .map(e => ({ task: e.task, istKind: e.unterMutter })),
      })),
    }))
    const belegt = (z: typeof zeilen[number]) => z.person.istIch || z.person.eintraege.length > 0
    return [...zeilen.filter(belegt), ...zeilen.filter(z => !belegt(z))]
  }, [gegliedert, personenSpalten, folders, ziehtTaskId])

  const titelRef = useRef<HTMLInputElement>(null)

  // Die API löst die zuständige Person über einen Join auf. Kommt sie
  // dort nicht mit (in einer Gastgeber-App kann die Sicht auf Profile
  // enger sein als die Mitgliederliste), stand bis zum Neuladen
  // «Nicht zugewiesen» da. Dann aus den Projektmitgliedern ergänzen.
  const mitZustaendigem = (task: TaskRow): TaskRow => {
    if (!task.assignee_id || task.assignee) return task
    const m = members.find(x => x.profile_id === task.assignee_id)?.profile
    return m ? { ...task, assignee: m } : task
  }

  // --- Task anlegen ---
  // `weiter`: danach gleich den nächsten anlegen — das Fenster bleibt
  // offen (beim Unter-Task mit demselben Mutter-Task, sonst im selben
  // Ordner). Ohne `weiter` führt ein Unter-Task zurück zu seinem
  // Mutter-Task, statt in der Liste zu landen.
  const handleCreateTask = async (weiter = false) => {
    setError('')
    if (!taskForm.titel.trim()) {
      setError(txt('Der Titel ist ein Pflichtfeld.'))
      return
    }
    if (!subtaskParent && taskForm.wiederholung && !taskForm.due_date) {
      setError(txt('Eine wiederkehrende Aufgabe braucht ein Fertigstellungsdatum.'))
      return
    }
    setLoading(true)
    const res = await aendern('/api/aufgaben/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        project_id: project.id,
        titel: taskForm.titel,
        beschreibung: taskForm.beschreibung,
        assignee_id: taskForm.assignee_id || null,
        // Leer = ohne Fälligkeitsdatum
        due_date: taskForm.due_date || null,
        wiederholung: taskForm.wiederholung || null,
        parent_task_id: subtaskParent?.id ?? null,
        // Unter-Tasks landen im Ordner ihres Mutter-Tasks
        folder_id: subtaskParent ? null : (taskForm.folder_id || null),
        tag_ids: taskForm.tag_ids,
        // Unter-Tasks übernehmen den Wert des Mutter-Tasks (DB-Trigger)
        vertraulich: subtaskParent ? !!subtaskParent.vertraulich : taskForm.vertraulich,
      }),
    })
    const result = await res.json()
    setLoading(false)
    if (!res.ok) {
      setError(result.error || txt('Fehler beim Anlegen.'))
      return
    }
    setTasks(prev => [...prev.filter(t => t.id !== result.task.id), { ...mitZustaendigem(result.task), notes: [{ count: 0 }] }])
    void privat.anhaengen(result.task.id, neuePrivate)
    setNeuePrivate([])
    if (weiter) {
      setTaskForm({ ...emptyTaskForm, folder_id: subtaskParent ? '' : taskForm.folder_id })
      titelRef.current?.focus()
      return
    }
    const mutter = subtaskParent
    setTaskForm(emptyTaskForm)
    setSubtaskParent(null)
    setTaskModalOpen(false)
    if (mutter) openDetail(tasks.find(t => t.id === mutter.id) ?? mutter)
  }

  // --- Task-Detail speichern / schliessen / reaktivieren ---
  const patchTask = async (body: Record<string, unknown>): Promise<boolean> => {
    if (!detailTask) return false
    setLoading(true)
    const res = await aendern(`/api/aufgaben/tasks/${detailTask.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const result = await res.json()
    setLoading(false)
    if (!res.ok) {
      setError(result.error || txt('Fehler beim Speichern.'))
      return false
    }
    // Vertrauliche Aufgabe abgegeben, ohne Ersteller:in oder
    // Beobachter:in zu sein: ab jetzt nicht mehr sichtbar
    if (result.zugriffEntfallen) {
      const weg = detailTask.id
      setTasks(prev => prev.filter(t => t.id !== weg && t.parent_task_id !== weg))
      setDetailTask(null)
      setMoveHinweis({ text: txt('Gespeichert. Die Aufgabe ist vertraulich und du bist nicht mehr beteiligt — sie ist für dich ab jetzt nicht mehr sichtbar.') })
      return false
    }
    // Der Folge-Task hat die privaten Tags übernommen
    if (result.folgeTask) privat.neuLaden()
    // Notiz-Zähler beibehalten — die API liefert ihn nicht mit
    setTasks(prev => {
      const next = prev.map(t => (t.id === result.task.id ? { ...mitZustaendigem(result.task), notes: t.notes } : t))
      // Wiederkehrender Task: beim Schliessen erstellt die API den
      // Folge-Task — direkt in die Liste aufnehmen
      return result.folgeTask ? [...next.filter(t => t.id !== result.folgeTask.id), { ...result.folgeTask, notes: [{ count: 0 }] }] : next
    })
    setDetailTask(prev => (prev ? { ...mitZustaendigem(result.task), notes: prev.notes } : mitZustaendigem(result.task)))
    return true
  }

  const handleSaveDetail = async () => {
    setError('')
    if (!detailForm.titel.trim()) {
      setError(txt('Der Titel ist ein Pflichtfeld.'))
      return
    }
    if (!detailTask) return
    if (!detailTask.parent_task_id && detailForm.wiederholung && !detailForm.due_date) {
      setError(txt('Eine wiederkehrende Aufgabe braucht ein Fertigstellungsdatum.'))
      return
    }
    // Angefangene Notiz zuerst anfügen — scheitert das, bleibt das
    // Fenster mit der Meldung offen und nichts ist halb gespeichert
    if (notizAngefangen && !(await handleAddNote(false))) return
    const taskId = detailTask.id
    const zielProjekt = detailForm.project_id !== detailTask.project_id
      ? moveProjekte.find(p => p.id === detailForm.project_id) ?? null
      : null

    // Tags gelten pro Firma: beim Umhängen in eine andere Firma
    // fallen sie weg, innerhalb derselben Firma bleiben sie
    const firmenwechsel = !!zielProjekt && zielProjekt.company_id !== project.company_id

    const ok = await patchTask({
      titel: detailForm.titel,
      beschreibung: detailForm.beschreibung,
      assignee_id: detailForm.assignee_id || null,
      // Leer = Fälligkeitsdatum wegnehmen
      due_date: detailForm.due_date || null,
      wiederholung: detailForm.wiederholung || null,
      // Beim Umhängen fällt die Ordner-Zuordnung serverseitig weg
      folder_id: zielProjekt ? null : (detailForm.folder_id || null),
      tag_ids: firmenwechsel ? [] : detailForm.tag_ids,
      project_id: detailForm.project_id,
      // Nur Mutter-Tasks — Unter-Tasks folgen ihnen (DB-Trigger)
      ...(detailTask.parent_task_id ? {} : { vertraulich: detailForm.vertraulich }),
    })
    if (!ok) return

    // Die Unter-Tasks ziehen die Vertraulichkeit mit (DB-Trigger) —
    // lokal nachführen, damit die Kennzeichnung stimmt
    if (!detailTask.parent_task_id) {
      setTasks(prev => prev.map(t => (t.parent_task_id === taskId ? { ...t, vertraulich: detailForm.vertraulich } : t)))
    }

    // Unter-Tasks liegen immer im Ordner ihrer Mutter (DB-Trigger) —
    // lokal nachziehen, damit sie in der richtigen Gruppe landen
    if (!zielProjekt) {
      const neuerOrdner = detailForm.folder_id || null
      setTasks(prev => prev.map(t => (t.parent_task_id === taskId ? { ...t, folder_id: neuerOrdner } : t)))
    }

    if (zielProjekt) {
      // Task (und seine Unter-Tasks) liegen jetzt in einem anderen
      // Projekt — aus dieser Liste entfernen
      setTasks(prev => prev.filter(t => t.id !== taskId && t.parent_task_id !== taskId))
      setMoveHinweis({
        text: txt('Aufgabe wurde ins Projekt «{0}» verschoben.', zielProjekt.name),
        href: `${basisPfad}/${zielProjekt.id}?task=${taskId}`,
      })
    }
    setDetailTask(null)
  }

  // Wer aus der Fällig- oder Suchansicht kam, will nach dem Schliessen
  // dorthin zurück — nicht in den Ordner, in dem der Task lag. `replace`,
  // weil die Projektseite mit dem eben geschlossenen Task kein sinnvolles
  // Ziel für den Zurück-Knopf des Browsers mehr ist.
  const zurueckWennAusUebersicht = () => {
    if (zurueckQuery) router.replace(zurueckHref)
  }

  const handleClose = async () => {
    // Mit angefangener Notiz wird daraus die Schlussnotiz — wie
    // «Anfügen & schliessen», eine Mail für beides
    if (notizAngefangen) {
      await handleAddNote(true)
      return
    }
    if (await patchTask({ action: 'schliessen' })) {
      setDetailTask(null)
      zurueckWennAusUebersicht()
    }
  }

  const handleReactivate = async () => {
    if (await patchTask({ action: 'reaktivieren' })) {
      setDetailTask(null)
      setTab('offen')
    }
  }

  const handleDeleteTask = async () => {
    if (!detailTask || !confirm(txt('Task endgültig löschen? (Schliessen archiviert ihn stattdessen.)'))) return
    setLoading(true)
    const res = await aendern(`/api/aufgaben/tasks/${detailTask.id}`, { method: 'DELETE' })
    setLoading(false)
    if (res.ok) {
      setTasks(prev => prev.filter(t => t.id !== detailTask.id))
      setDetailTask(null)
    }
  }

  // --- Notiz anfügen (optional mit Datei und zu informierender Person) ---
  // `mitAbschluss` macht daraus eine Schlussnotiz: der Server schliesst
  // den Task gleich mit und verschickt dafür nur eine Mail.
  // Eine Datei darf auch ohne Text angefügt werden — der Server
  // verlangt einen Text, also steht dann ein kurzer Hinweis da.
  // Gibt zurück, ob die Notiz gespeichert ist (für «Speichern», das
  // eine angefangene Notiz mitnimmt).
  const handleAddNote = async (mitAbschluss = false): Promise<boolean> => {
    if (!detailTask || (!noteText.trim() && !noteFile)) return false
    const text = noteText.trim() || txt('Datei angefügt')
    setError('')
    setNoteSaving(mitAbschluss ? 'abschluss' : 'notiz')

    // Datei zuerst in den privaten Storage laden
    let filePath: string | null = null
    if (noteFile) {
      const path = `${detailTask.id}/${crypto.randomUUID()}-${noteFile.name}`
      const { error: uploadError } = await supabase.storage
        .from('task-attachments')
        .upload(path, noteFile)
      if (uploadError) {
        setError(txt('Datei konnte nicht hochgeladen werden.'))
        setNoteSaving('')
        return false
      }
      filePath = path
    }

    const res = await aendern(`/api/aufgaben/tasks/${detailTask.id}/notizen`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        file_path: filePath,
        file_name: noteFile?.name ?? null,
        inform_profile_id: informId || null,
        schliessen: mitAbschluss,
      }),
    })
    const result = await res.json()
    setNoteSaving('')
    if (res.ok) {
      setNotes(prev => [...prev.filter(n => n.id !== result.note.id), result.note])
      setNoteText('')
      setNoteFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      if (informId && !watchers.some(w => w.profile_id === informId)) {
        const profil = memberOptions.find(m => m.id === informId)
        setWatchers(prev => [...prev, { profile_id: informId, profile: profil ? { id: profil.id, full_name: profil.full_name } : null }])
      }
      setInformId('')
      if (result.watcherFehler) setError(result.watcherFehler)
      // Bei einer Schlussnotiz liefert die API den geschlossenen Task
      // (und bei einer Wiederholung den Folge-Task) gleich mit —
      // Notiz-Zähler beibehalten, den liefert sie nicht
      setTasks(prev => {
        const next = prev.map(t =>
          t.id === detailTask.id
            ? { ...(result.task ?? t), notes: [{ count: noteCount(t) + 1 }] }
            : t
        )
        return result.folgeTask ? [...next.filter(t => t.id !== result.folgeTask.id), { ...result.folgeTask, notes: [{ count: 0 }] }] : next
      })
      // Konnte nicht geschlossen werden (z. B. noch offene Unter-Tasks):
      // Notiz ist trotzdem gespeichert, das Fenster bleibt mit dem Grund offen
      if (result.abschlussFehler) setError(result.abschlussFehler)
      else if (result.task) {
        setDetailTask(null)
        zurueckWennAusUebersicht()
      }
      return true
    } else {
      setError(result.error || txt('Notiz konnte nicht gespeichert werden.'))
      return false
    }
  }

  // Angefangene Notiz (Text oder gewählte Datei), die noch nicht
  // angefügt ist. Früher ging sie beim «Speichern» still verloren —
  // wer Text ins Notizfeld schreibt, erwartet, dass er gespeichert wird.
  const notizAngefangen = !!noteText.trim() || !!noteFile

  // Detail-Fenster schliessen (Abbrechen, X; ohne Bearbeitungsrecht
  // auch Escape und Klick daneben): eine
  // angefangene Notiz nicht kommentarlos wegwerfen
  const detailSchliessen = () => {
    if (notizAngefangen && !confirm(txt('Die Notiz ist noch nicht angefügt. Fenster trotzdem schliessen und die Notiz verwerfen?'))) return
    setDetailTask(null)
  }

  // Anhang über eine kurzlebige signierte URL öffnen (privater Bucket)
  const handleOpenAttachment = async (note: NoteRow) => {
    if (!note.file_path) return
    const { data } = await supabase.storage
      .from('task-attachments')
      .createSignedUrl(note.file_path, 60, { download: note.file_name ?? undefined })
    if (data?.signedUrl) window.open(data.signedUrl, '_blank')
  }

  // Beobachter entfernen (RLS: Beteiligte und Projektverwaltung,
  // sql/modul/14 — der Knopf erscheint nur dort)
  const handleRemoveWatcher = async (profileId: string) => {
    if (!detailTask) return
    const { error: delError } = await supabase
      .from('task_watchers')
      .delete()
      .eq('task_id', detailTask.id)
      .eq('profile_id', profileId)
    if (!delError) setWatchers(prev => prev.filter(w => w.profile_id !== profileId))
  }

  // --- Ordner ---
  const offeneImOrdner = (folderId: string) =>
    tasks.filter(t => t.folder_id === folderId && t.status === 'offen').length
  const gesamtImOrdner = (folderId: string) =>
    tasks.filter(t => t.folder_id === folderId).length

  const toggleGruppe = (key: string) => {
    setEingeklappt(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const handleCreateFolder = async () => {
    if (!neuerFolderName.trim()) return
    setFolderError('')
    setFolderBusyId('neu')
    const res = await aendern(`/api/aufgaben/projekte/${project.id}/ordner`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: neuerFolderName, farbe: neuerFolderFarbe || null }),
    })
    const result = await res.json()
    setFolderBusyId(null)
    if (!res.ok) {
      setFolderError(result.error || txt('Ordner konnte nicht angelegt werden.'))
      return
    }
    setFolders(prev => [...prev.filter(f => f.id !== result.folder.id), result.folder])
    setNeuerFolderName('')
    setNeuerFolderFarbe('')
  }

  const handleRenameFolder = async (folderId: string) => {
    if (!editFolderName.trim()) return
    setFolderError('')
    setFolderBusyId(folderId)
    const res = await aendern(`/api/aufgaben/ordner/${folderId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: editFolderName, farbe: editFolderFarbe || null }),
    })
    const result = await res.json()
    setFolderBusyId(null)
    if (!res.ok) {
      setFolderError(result.error || txt('Ordner konnte nicht gespeichert werden.'))
      return
    }
    setFolders(prev => prev.map(f => (f.id === folderId ? { ...f, name: result.folder.name, farbe: result.folder.farbe ?? null } : f)))
    setEditFolderId(null)
  }

  // Reihenfolge tauschen — beide betroffenen Ordner bekommen ihre
  // neue Position, damit auch Altbestände sauber durchnummeriert sind
  const handleMoveFolder = async (index: number, richtung: -1 | 1) => {
    const ziel = index + richtung
    if (ziel < 0 || ziel >= folders.length) return
    const neu = [...folders]
    ;[neu[index], neu[ziel]] = [neu[ziel], neu[index]]
    const nummeriert = neu.map((f, i) => ({ ...f, position: i }))
    setFolders(nummeriert)
    setFolderError('')
    await Promise.all(
      [nummeriert[index], nummeriert[ziel]].map(f =>
        aendern(`/api/aufgaben/ordner/${f.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ position: f.position }),
        })
      )
    )
  }

  const handleDeleteFolder = async (folder: FolderRow) => {
    const offen = offeneImOrdner(folder.id)
    if (offen > 0) {
      setFolderError(txt(offen === 1 ? '«{0}» enthält noch {1} offene Aufgabe — zuerst schliessen oder in einen anderen Ordner verschieben.' : '«{0}» enthält noch {1} offene Aufgaben — zuerst schliessen oder in einen anderen Ordner verschieben.', folder.name, offen))
      return
    }
    const archiviert = gesamtImOrdner(folder.id)
    const frage = archiviert > 0
      ? txt('Ordner «{0}» löschen? Die {1} archivierten Aufgaben bleiben erhalten und stehen danach ohne Ordner.', folder.name, archiviert)
      : txt('Ordner «{0}» löschen?', folder.name)
    if (!confirm(frage)) return

    setFolderError('')
    setFolderBusyId(folder.id)
    const res = await aendern(`/api/aufgaben/ordner/${folder.id}`, { method: 'DELETE' })
    setFolderBusyId(null)
    if (!res.ok) {
      const result = await res.json().catch(() => ({}))
      setFolderError(result.error || txt('Ordner konnte nicht gelöscht werden.'))
      return
    }
    setFolders(prev => prev.filter(f => f.id !== folder.id))
    setTasks(prev => prev.map(t => (t.folder_id === folder.id ? { ...t, folder_id: null } : t)))
  }

  const alsFarbe = (farbe: string | null | undefined): TagFarbe | '' =>
    (TAG_FARBEN as readonly string[]).includes(farbe ?? '') ? (farbe as TagFarbe) : ''

  // Aufgabe per Drag & Drop in einen anderen Ordner legen (null = ohne
  // Ordner). Die Liste wird sofort umgestellt und bei einem Fehler
  // zurückgesetzt. Unter-Tasks folgen ihrem Mutter-Task (DB-Trigger)
  // und werden hier nur lokal nachgeführt. Eine Mail löst das nicht aus.
  const verschiebeInOrdner = async (taskId: string, folderId: string | null) => {
    const task = tasks.find(t => t.id === taskId)
    if (!task || task.parent_task_id || (task.folder_id ?? null) === folderId) return
    const vorher = task.folder_id
    const setze = (ziel: string | null) =>
      setTasks(prev => prev.map(t => (t.id === taskId || t.parent_task_id === taskId ? { ...t, folder_id: ziel } : t)))
    setZiehFehler('')
    setze(folderId)
    // Das Ziel aufklappen, sonst verschwindet die Aufgabe scheinbar
    setEingeklappt(prev => {
      const key = folderId ?? 'ohne'
      if (!prev.has(key)) return prev
      const next = new Set(prev)
      next.delete(key)
      return next
    })
    try {
      const res = await aendern(`/api/aufgaben/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder_id: folderId }),
      })
      if (!res.ok) {
        const result = await res.json().catch(() => ({}))
        setze(vorher)
        setZiehFehler(result.error || txt('Die Aufgabe konnte nicht verschoben werden.'))
      }
    } catch {
      setze(vorher)
      setZiehFehler(txt('Die Aufgabe konnte nicht verschoben werden.'))
    }
  }

  // --- Eigene Reihenfolge (sql/modul/17) ---
  // Ordner einer Aufgabe, wie die Ansicht ihn zeigt: ein unbekannter
  // Ordner zählt als «ohne Ordner»
  const ordnerVon = (t: TaskRow) => (t.folder_id && folders.some(f => f.id === t.folder_id) ? t.folder_id : null)

  // Die Gruppe, in der eine Aufgabe ihren Platz hat — offene Mutter-
  // Tasks desselben Ordners bzw. offene Unter-Tasks desselben
  // Mutter-Tasks —, in der eigenen Reihenfolge
  const geschwisterVon = (t: TaskRow) => tasks
    .filter(x => x.status === 'offen' && (x.parent_task_id ?? null) === (t.parent_task_id ?? null)
      && (t.parent_task_id ? true : ordnerVon(x) === ordnerVon(t)))
    .sort(vergleicheReihenfolge)

  // Davon die, die in derselben Spalte stehen: im gegliederten Board
  // nur die Aufgaben derselben Person
  const sichtbareGeschwister = (t: TaskRow) =>
    geschwisterVon(t).filter(x => !gegliedert || (x.assignee_id ?? '') === (t.assignee_id ?? ''))

  // Neue Reihenfolge speichern. `neueIds` ist die ganze Gruppe in der
  // neuen Reihenfolge, die Aufgabe eingeschlossen; `zielOrdner` ist
  // gesetzt, wenn ein Mutter-Task dabei in einen anderen Ordner geht.
  // Die Anzeige rechnet mit derselben Regel wie der Server und
  // übernimmt danach dessen Positionen. Eine Mail löst das nicht aus.
  const ordneEin = async (taskId: string, neueIds: string[], zielOrdner?: string | null) => {
    const task = tasks.find(t => t.id === taskId)
    if (!task) return
    const ordnerWechsel = zielOrdner !== undefined && !task.parent_task_id && ordnerVon(task) !== zielOrdner
    const vorher = tasks
    const nachId = new Map(tasks.map(t => [t.id, t]))
    const lokal = neuePositionen(neueIds.map(id => ({ id, position: nachId.get(id)?.position ?? null })), taskId)
    if (lokal.size === 0 && !ordnerWechsel) return
    setZiehFehler('')
    setTasks(prev => prev.map(t => {
      let neu = t
      const pos = lokal.get(t.id)
      if (pos !== undefined) neu = { ...neu, position: pos }
      if (ordnerWechsel && (t.id === taskId || t.parent_task_id === taskId)) neu = { ...neu, folder_id: zielOrdner ?? null }
      return neu
    }))
    if (ordnerWechsel) {
      // Das Ziel aufklappen, sonst verschwindet die Aufgabe scheinbar
      setEingeklappt(prev => {
        const key = zielOrdner ?? 'ohne'
        if (!prev.has(key)) return prev
        const next = new Set(prev)
        next.delete(key)
        return next
      })
    }
    try {
      const res = await aendern(`/api/aufgaben/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reihenfolge: neueIds, ...(ordnerWechsel ? { folder_id: zielOrdner ?? null } : {}) }),
      })
      const result = await res.json().catch(() => ({}))
      if (!res.ok) {
        setTasks(vorher)
        setZiehFehler(result.error || txt('Die Reihenfolge konnte nicht gespeichert werden.'))
        return
      }
      const positionen = (result.positionen ?? {}) as Record<string, number>
      if (Object.keys(positionen).length > 0) {
        setTasks(prev => prev.map(t => (typeof positionen[t.id] === 'number' ? { ...t, position: positionen[t.id] } : t)))
      }
    } catch {
      setTasks(vorher)
      setZiehFehler(txt('Die Reihenfolge konnte nicht gespeichert werden.'))
    }
  }

  // Pfeil-Knöpfe: einen Platz nach oben oder unten — auch auf dem
  // Handy, wo es kein Ziehen gibt
  const verschiebeUmEins = (task: TaskRow, richtung: -1 | 1) => {
    if (gegliedert) {
      // An der nächsten Aufgabe derselben Person vorbei; was dazwischen
      // bei anderen liegt, ist in dieser Zeile nicht zu sehen
      const zeile = sichtbareGeschwister(task)
      const nachbar = zeile[zeile.findIndex(t => t.id === task.id) + richtung]
      if (nachbar) legeAb(task.id, nachbar, richtung === 1)
      return
    }
    const neu = umEinsVerschoben(geschwisterVon(task), task.id, richtung)
    if (neu) ordneEin(task.id, neu.map(t => t.id))
  }

  // Lässt sich `gezogen` vor oder nach `ziel` einordnen? Mutter-Tasks
  // zu Mutter-Tasks (auch in einem anderen Ordner), Unter-Tasks nur
  // innerhalb ihres Mutter-Tasks. Im gegliederten Board nur in der
  // eigenen Zeile — bei einer anderen Person heisst Ablegen «übergeben»
  const passtZumEinordnen = (gezogen: TaskRow | null | undefined, ziel: TaskRow) =>
    !!gezogen && gezogen.id !== ziel.id && ziel.status === 'offen' && gezogen.status === 'offen'
    && (gezogen.parent_task_id ?? null) === (ziel.parent_task_id ?? null)
    && (!gegliedert || (gezogen.assignee_id ?? '') === (ziel.assignee_id ?? ''))

  // Gezogene Aufgabe vor oder nach `ziel` ablegen
  const legeAb = (gezogenId: string, ziel: TaskRow, nachher: boolean) => {
    const gezogen = tasks.find(t => t.id === gezogenId)
    if (!gezogen || !passtZumEinordnen(gezogen, ziel)) return
    const gruppe = geschwisterVon(ziel).filter(t => t.id !== gezogenId)
    const stelle = gruppe.findIndex(t => t.id === ziel.id) + (nachher ? 1 : 0)
    const neu = [...gruppe.slice(0, stelle), gezogen, ...gruppe.slice(stelle)]
    ordneEin(gezogenId, neu.map(t => t.id), ziel.parent_task_id ? undefined : ordnerVon(ziel))
  }

  // Gezogene Aufgabe auf die freie Fläche eines Ordners gelegt: in der
  // eigenen Reihenfolge ans Ende dieses Ordners
  const haengeAnOrdner = (gezogenId: string, folderId: string | null) => {
    const gezogen = tasks.find(t => t.id === gezogenId)
    if (!gezogen || gezogen.parent_task_id) return
    const gruppe = tasks
      .filter(x => x.status === 'offen' && !x.parent_task_id && x.id !== gezogenId && ordnerVon(x) === folderId)
      .sort(vergleicheReihenfolge)
    ordneEin(gezogenId, [...gruppe.map(t => t.id), gezogenId], folderId)
  }

  // Ziehen über eine Aufgabe: Einfügemarke davor oder danach. Fängt
  // das Ereignis ab, damit der Ordner darunter nicht zusätzlich als
  // Ziel aufleuchtet.
  const einordnenHandler = (task: TaskRow) => {
    if (!reihenfolgeAktiv || task.status !== 'offen') return {}
    return {
      onDragOver: (e: DragEvent<HTMLDivElement>) => {
        const gezogen = ziehtTaskId ? tasks.find(t => t.id === ziehtTaskId) : null
        if (!passtZumEinordnen(gezogen, task)) return
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = 'move'
        const r = e.currentTarget.getBoundingClientRect()
        const nachher = e.clientY > r.top + r.height / 2
        if (einfuegen?.id !== task.id || einfuegen.nachher !== nachher) setEinfuegen({ id: task.id, nachher })
        if (zielGruppe) setZielGruppe(null)
      },
      onDrop: (e: DragEvent<HTMLDivElement>) => {
        const id = e.dataTransfer.getData('text/plain') || ziehtTaskId
        const gezogen = id ? tasks.find(t => t.id === id) : null
        if (!id || !passtZumEinordnen(gezogen, task)) return
        e.preventDefault()
        e.stopPropagation()
        const nachher = einfuegen?.id === task.id ? einfuegen.nachher : false
        setZiehtTaskId(null)
        setZielGruppe(null)
        setEinfuegen(null)
        legeAb(id, task, nachher)
      },
    }
  }

  // Einfügemarke als Linie über oder unter der Aufgabe
  const einfuegeMarke = (task: TaskRow) =>
    einfuegen?.id === task.id
      ? { boxShadow: `0 ${einfuegen.nachher ? 3 : -3}px 0 0 var(--pm-akzent,#1a5276)` }
      : undefined

  // ↑/↓ an jeder Aufgabe, solange die eigene Reihenfolge aktiv ist
  const renderPfeile = (task: TaskRow) => {
    if (!reihenfolgeAktiv || task.status !== 'offen') return null
    const gruppe = sichtbareGeschwister(task)
    const i = gruppe.findIndex(t => t.id === task.id)
    const knopf = 'p-1 rounded text-gray-400 hover:text-[var(--pm-akzent,#1a5276)] hover:bg-gray-100 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-gray-400 disabled:cursor-default transition-colors'
    return (
      <span className="inline-flex items-center shrink-0" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
        <button type="button" className={knopf} disabled={i <= 0} title={txt('Einen Platz nach oben')} aria-label={txt('«{0}» einen Platz nach oben', task.titel)} onClick={() => verschiebeUmEins(task, -1)}>
          <ArrowUp size={14} />
        </button>
        <button type="button" className={knopf} disabled={i === -1 || i >= gruppe.length - 1} title={txt('Einen Platz nach unten')} aria-label={txt('«{0}» einen Platz nach unten', task.titel)} onClick={() => verschiebeUmEins(task, 1)}>
          <ArrowDown size={14} />
        </button>
      </span>
    )
  }

  // Häkchen an der Aufgabe: schliessen, ohne sie zu öffnen. Derselbe
  // Aufruf wie im Aufgaben-Dialog, also gleiche Rechte, Mails und
  // Folge-Tasks. `setzeStatus` dient auch dem «Rückgängig» danach.
  const setzeStatus = async (task: TaskRow, action: 'schliessen' | 'reaktivieren') => {
    setHakenMeldung(null)
    setHakenLaeuft(prev => new Set(prev).add(task.id))
    try {
      const res = await aendern(`/api/aufgaben/tasks/${task.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      const result = await res.json().catch(() => ({}))
      if (!res.ok) {
        setHakenMeldung({ text: result.error || txt('Fehler beim Speichern.'), fehler: true })
        return
      }
      setTasks(prev => {
        const next = prev.map(t => (t.id === task.id ? { ...mitZustaendigem(result.task), notes: t.notes } : t))
        return result.folgeTask ? [...next.filter(t => t.id !== result.folgeTask.id), { ...result.folgeTask, notes: [{ count: 0 }] }] : next
      })
      if (result.folgeTask) privat.neuLaden()
      if (action === 'reaktivieren') return
      // Bei einer Wiederholung kein «Rückgängig»: der Folge-Task ist
      // schon da und bliebe stehen — dort fragt schliesseAusListe vorher
      setHakenMeldung(result.folgeTask
        ? { text: txt('«{0}» ist geschlossen, der nächste Task ist angelegt.', task.titel) }
        : { text: txt('«{0}» ist geschlossen und liegt im Archiv.', task.titel), zurueck: task })
    } catch {
      setHakenMeldung({ text: txt('Fehler beim Speichern.'), fehler: true })
    } finally {
      setHakenLaeuft(prev => {
        const next = new Set(prev)
        next.delete(task.id)
        return next
      })
    }
  }

  const schliesseAusListe = (task: TaskRow) => {
    if (task.wiederholung && hatFaelligkeit(task.due_date)
      && !confirm(txt('«{0}» wiederholt sich: Beim Schliessen entsteht gleich der nächste Task. Schliessen?', task.titel))) return
    void setzeStatus(task, 'schliessen')
  }

  const renderHaken = (task: TaskRow) => {
    // Externe nur bei eigenen Aufgaben, wie im Aufgaben-Dialog
    const darf = darfTasksBearbeiten && (!externSicht || task.created_by === userId || task.assignee_id === userId)
    if (!darf || task.status !== 'offen') return null
    const offeneKinder = tasks.filter(t => t.parent_task_id === task.id && t.status === 'offen').length
    return (
      <span className="shrink-0 -my-2 -ml-2 inline-flex" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
        <button
          type="button"
          disabled={offeneKinder > 0 || hakenLaeuft.has(task.id)}
          onClick={() => schliesseAusListe(task)}
          title={offeneKinder > 0
            ? txt('Erst möglich, wenn alle Unter-Tasks geschlossen sind ({0} offen)', offeneKinder)
            : txt('Schliessen & archivieren')}
          aria-label={txt('«{0}» schliessen', task.titel)}
          className="group/haken p-2 rounded-full text-gray-400 enabled:hover:text-green-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--pm-akzent,#1a5276)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          <Circle size={20} className="group-enabled/haken:group-hover/haken:hidden" />
          <CheckCircle2 size={20} className="hidden group-enabled/haken:group-hover/haken:block" />
        </button>
      </span>
    )
  }

  // Karte im Personen-Board in die Spalte einer anderen Person
  // gezogen: die Zuständigkeit wechselt ('' = niemand). Das ist
  // dieselbe Änderung wie im Aufgaben-Dialog und verschickt dieselben
  // Mails — darum die Rückfrage, ein versehentliches Ablegen soll
  // niemanden benachrichtigen. `zielOrdner` kommt aus dem gegliederten
  // Board: dort kann dieselbe Bewegung auch den Ordner wechseln.
  const uebergebeAn = async (taskId: string, profileId: string, name: string, zielOrdner?: string | null) => {
    const task = tasks.find(t => t.id === taskId)
    if (!task || (task.assignee_id ?? '') === profileId) return
    const frage = profileId === ''
      ? txt('Zuständigkeit für «{0}» entfernen? Die bisher zuständige Person wird per E-Mail informiert.', task.titel)
      : profileId === userId
        ? txt('Aufgabe «{0}» selbst übernehmen? Die bisher zuständige Person wird per E-Mail informiert.', task.titel)
        : txt('Aufgabe «{0}» an {1} übergeben? {1} und die bisher zuständige Person werden per E-Mail informiert.', task.titel, name)
    if (!confirm(frage)) return
    // Unter-Tasks bleiben im Ordner ihres Mutter-Tasks
    const ordnerWechsel = zielOrdner !== undefined && !task.parent_task_id && ordnerVon(task) !== zielOrdner
    setZiehFehler('')
    try {
      const res = await aendern(`/api/aufgaben/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignee_id: profileId || null, ...(ordnerWechsel ? { folder_id: zielOrdner } : {}) }),
      })
      const result = await res.json().catch(() => ({}))
      if (!res.ok) {
        setZiehFehler(result.error || txt('Die Aufgabe konnte nicht übergeben werden.'))
        return
      }
      // Vertrauliche Aufgabe abgegeben, ohne sonst beteiligt zu sein
      if (result.zugriffEntfallen) {
        setTasks(prev => prev.filter(t => t.id !== taskId && t.parent_task_id !== taskId))
        setMoveHinweis({ text: txt('Gespeichert. Die Aufgabe ist vertraulich und du bist nicht mehr beteiligt — sie ist für dich ab jetzt nicht mehr sichtbar.') })
        return
      }
      setTasks(prev => prev.map(t => (
        t.id === taskId ? { ...mitZustaendigem(result.task), notes: t.notes }
          : ordnerWechsel && t.parent_task_id === taskId ? { ...t, folder_id: zielOrdner ?? null }
            : t
      )))
    } catch {
      setZiehFehler(txt('Die Aufgabe konnte nicht übergeben werden.'))
    }
  }

  const oeffneOrdnerVerwaltung = (folder?: FolderRow) => {
    setFolderError('')
    setNeuerFolderName('')
    setNeuerFolderFarbe('')
    setEditFolderId(folder?.id ?? null)
    setEditFolderName(folder?.name ?? '')
    setEditFolderFarbe(alsFarbe(folder?.farbe))
    setFolderModalOpen(true)
  }

  // --- Tags (Firma) ---
  // Wie oft ein Tag in DIESEM Projekt verwendet wird; firmenweit kann
  // er in weiteren Projekten hängen (Hinweis beim Löschen)
  const tagVerwendung = (tagId: string) =>
    tasks.filter(t => tagIdsVon(t).includes(tagId)).length

  const toggleFilterTag = (tagId: string) => {
    setFilterTags(prev => {
      const next = new Set(prev)
      if (next.has(tagId)) next.delete(tagId)
      else next.add(tagId)
      return next
    })
  }

  const toggleFormTag = (tagId: string, ziel: 'neu' | 'detail') => {
    const umschalten = (ids: string[]) =>
      ids.includes(tagId) ? ids.filter(id => id !== tagId) : [...ids, tagId]
    if (ziel === 'neu') setTaskForm(f => ({ ...f, tag_ids: umschalten(f.tag_ids) }))
    else setDetailForm(f => ({ ...f, tag_ids: umschalten(f.tag_ids) }))
  }

  const handleCreateTag = async () => {
    if (!neuerTagName.trim()) return
    setTagError('')
    setTagBusyId('neu')
    const res = await aendern(`/api/aufgaben/firmen/${project.company_id}/tags`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: neuerTagName, farbe: neuerTagFarbe }),
    })
    const result = await res.json()
    setTagBusyId(null)
    if (!res.ok) {
      setTagError(result.error || txt('Tag konnte nicht angelegt werden.'))
      return
    }
    setTags(prev => [...prev.filter(t => t.id !== result.tag.id), result.tag])
    setNeuerTagName('')
  }

  const handleSaveTag = async (tagId: string) => {
    if (!editTagName.trim()) return
    setTagError('')
    setTagBusyId(tagId)
    const res = await aendern(`/api/aufgaben/tags/${tagId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: editTagName, farbe: editTagFarbe }),
    })
    const result = await res.json()
    setTagBusyId(null)
    if (!res.ok) {
      setTagError(result.error || txt('Tag konnte nicht gespeichert werden.'))
      return
    }
    setTags(prev => prev.map(t => (t.id === tagId ? { ...t, name: result.tag.name, farbe: result.tag.farbe } : t)))
    // Die Chips an den Aufgaben ziehen mit
    setTasks(prev => prev.map(t => ({
      ...t,
      tags: (t.tags ?? []).map(z =>
        z.tag && z.tag.id === tagId
          ? { tag: { id: z.tag.id, name: result.tag.name as string, farbe: result.tag.farbe as string } }
          : z
      ),
    })))
    setEditTagId(null)
  }

  // Reihenfolge tauschen — wie bei den Ordnern werden beide
  // betroffenen Tags neu durchnummeriert
  const handleMoveTag = async (index: number, richtung: -1 | 1) => {
    const ziel = index + richtung
    if (ziel < 0 || ziel >= tags.length) return
    const neu = [...tags]
    ;[neu[index], neu[ziel]] = [neu[ziel], neu[index]]
    const nummeriert = neu.map((t, i) => ({ ...t, position: i }))
    setTags(nummeriert)
    setTagError('')
    await Promise.all(
      [nummeriert[index], nummeriert[ziel]].map(t =>
        aendern(`/api/aufgaben/tags/${t.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ position: t.position }),
        })
      )
    )
  }

  const handleDeleteTag = async (tag: TagRow) => {
    const hier = tagVerwendung(tag.id)
    const frage = hier > 0
      ? txt(hier === 1 ? 'Tag «{0}» löschen? Er wird aus {1} Aufgabe dieses Projekts entfernt — und aus allen weiteren Aufgaben von {2}. Die Aufgaben selbst bleiben bestehen.' : 'Tag «{0}» löschen? Er wird aus {1} Aufgaben dieses Projekts entfernt — und aus allen weiteren Aufgaben von {2}. Die Aufgaben selbst bleiben bestehen.', tag.name, hier, project.company?.name ?? txt('dieser Firma'))
      : txt('Tag «{0}» löschen? Er verschwindet aus allen Projekten von {1}.', tag.name, project.company?.name ?? txt('dieser Firma'))
    if (!confirm(frage)) return

    setTagError('')
    setTagBusyId(tag.id)
    const res = await aendern(`/api/aufgaben/tags/${tag.id}`, { method: 'DELETE' })
    setTagBusyId(null)
    if (!res.ok) {
      const result = await res.json().catch(() => ({}))
      setTagError(result.error || txt('Tag konnte nicht gelöscht werden.'))
      return
    }
    setTags(prev => prev.filter(t => t.id !== tag.id))
    setTasks(prev => prev.map(t => ({ ...t, tags: (t.tags ?? []).filter(z => z.tag?.id !== tag.id) })))
    setFilterTags(prev => {
      if (!prev.has(tag.id)) return prev
      const next = new Set(prev)
      next.delete(tag.id)
      return next
    })
    setTaskForm(f => ({ ...f, tag_ids: f.tag_ids.filter(id => id !== tag.id) }))
    setDetailForm(f => ({ ...f, tag_ids: f.tag_ids.filter(id => id !== tag.id) }))
  }

  // --- Mitglieder verwalten ---
  const kandidaten = profiles.filter(p => !members.some(m => m.profile_id === p.id))
  const gefiltert = filterePersonen(kandidaten, memberFilter)
  const handleAddMember = async (profileId: string) => {
    setMemberError('')
    setMemberBusyId(profileId)
    const res = await aendern(`/api/aufgaben/projekte/${project.id}/mitglieder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile_id: profileId }),
    })
    const result = await res.json()
    setMemberBusyId(null)
    if (res.ok) {
      // Die Antwort kann das Profil schuldig bleiben (ältere Server-
      // Fassung, RLS) — die Person steht aber in der Auswahlliste
      const member = result.member
      setMembers(prev => [...prev.filter(m => m.profile_id !== profileId), { ...member, profile: member.profile ?? profiles.find(p => p.id === profileId) ?? null }])
    } else {
      setMemberError(result.error || txt('Mitglied konnte nicht zugefügt werden.'))
    }
  }

  const handleRemoveMember = async (profileId: string) => {
    setMemberError('')
    setMemberBusyId(profileId)
    const res = await aendern(`/api/aufgaben/projekte/${project.id}/mitglieder?profileId=${profileId}`, { method: 'DELETE' })
    setMemberBusyId(null)
    if (res.ok) {
      setMembers(prev => prev.filter(m => m.profile_id !== profileId))
    } else {
      const result = await res.json().catch(() => ({}))
      setMemberError(result.error || txt('Mitglied konnte nicht entfernt werden.'))
    }
  }

  const handleMemberSicht = async (profileId: string, ganzesProjekt: boolean) => {
    setMemberError('')
    setMemberBusyId(profileId)
    const res = await aendern(`/api/aufgaben/projekte/${project.id}/mitglieder`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile_id: profileId, ganzes_projekt: ganzesProjekt }),
    })
    setMemberBusyId(null)
    if (res.ok) {
      setMembers(prev => prev.map(m => (m.profile_id === profileId ? { ...m, ganzes_projekt: ganzesProjekt } : m)))
    } else {
      const result = await res.json().catch(() => ({}))
      setMemberError(result.error || txt('Die Sicht des Mitglieds konnte nicht gespeichert werden.'))
    }
  }

  // --- Projekt bearbeiten ---
  const handleSaveProject = async () => {
    setError('')
    if (!projectForm.name.trim()) {
      setError(txt('Der Projektname darf nicht leer sein.'))
      return
    }
    setLoading(true)
    const res = await aendern(`/api/aufgaben/projekte/${project.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(projectForm),
    })
    const result = await res.json()
    setLoading(false)
    if (!res.ok) {
      setError(result.error || txt('Fehler beim Speichern.'))
      return
    }
    setProject(prev => ({ ...prev, ...result.project, members: prev.members }))
    setProjectModalOpen(false)
  }

  const memberOptions = members
    .map(m => m.profile)
    .filter((p): p is ProfileOption => !!p)
    .sort((a, b) => a.full_name.localeCompare(b.full_name))

  // Wer im Feld «Zuständig» zur Wahl steht. Hat jemand Internes die
  // Aufgabe einer externen Person weitergegeben, bleibt der jetzige
  // Name stehen — sonst zeigte das Feld fälschlich «Nicht zugewiesen».
  const zustaendigeZurWahl = (task: TaskRow | null) => !externSicht
    ? memberOptions
    : memberOptions.filter(m => zuweisbarFuerExterne(m.id, userId, externSicht) || m.id === task?.assignee_id)

  // Interne sollen merken, dass die Aufgabe das Haus verlässt
  const externHinweis = (profilId: string) => {
    const person = !externSicht && profilId ? memberOptions.find(m => m.id === profilId) : null
    if (!person?.extern) return null
    return (
      <p className="text-xs text-amber-800">
        {txt('{0} ist extern und sieht diese Aufgabe samt Notizen und Anhängen.', person.full_name)}
      </p>
    )
  }

  // --- CSV-Import (Todoist-Projektvorlage) ---

  // Vorgabe für Aufgaben ohne lesbares Datum: in einer Woche.
  // Fälligkeit ist Pflichtfeld, Todoist-Aufgaben haben aber oft
  // keines — ohne Vorgabe liesse sich gar nichts importieren.
  const inEinerWoche = () => {
    const d = new Date()
    d.setDate(d.getDate() + 7)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  }

  const oeffneImport = () => {
    setImportDatei('')
    setImportPlan(null)
    setImportFehler('')
    setImportErsatzDatum(inEinerWoche())
    if (importDateiRef.current) importDateiRef.current.value = ''
    setImportModalOpen(true)
  }

  const handleImportDatei = async (datei: File | null) => {
    setImportFehler('')
    setImportPlan(null)
    if (!datei) return
    setImportDatei(datei.name)
    const text = await datei.text()
    const ergebnis = planLesen(text, memberOptions)
    if (!ergebnis.ok) {
      setImportFehler(ergebnis.fehler)
      return
    }
    setImportPlan(ergebnis.plan)
  }

  /**
   * Schreibt den Plan. Bewusst direkt über die Datenbank statt über
   * /api/aufgaben/tasks: dieser Weg verschickt pro Aufgabe eine
   * Zuweisungs-Mail, und ein Import von fünfzig Aufgaben wäre für
   * die Betroffenen eine Lawine. Zugriff und Regeln bleiben
   * unverändert — die RLS und die Trigger prüfen jede Zeile.
   */
  const handleImportAusfuehren = async () => {
    if (!importPlan) return
    setImportFehler('')
    setImportLaeuft(true)

    // 1. Fehlende Ordner anlegen; bestehende gleichen Namens weiter
    //    benutzen, statt Dubletten zu erzeugen
    const ordnerKarte = new Map(folders.map(f => [f.name.toLowerCase(), f.id]))
    const fehlende = importPlan.ordner.filter(name => !ordnerKarte.has(name.toLowerCase()))
    let neueOrdner: FolderRow[] = []
    if (fehlende.length > 0) {
      const startPosition = folders.reduce((max, f) => Math.max(max, f.position), -1) + 1
      const { data, error: ordnerFehler } = await supabase
        .from('project_folders')
        .insert(fehlende.map((name, i) => ({
          project_id: project.id,
          name,
          position: startPosition + i,
          created_by: userId,
        })))
        .select('id, project_id, name, position')
      if (ordnerFehler || !data) {
        setImportLaeuft(false)
        setImportFehler(txt('Die Ordner konnten nicht angelegt werden — es wurde nichts importiert.'))
        return
      }
      neueOrdner = data as FolderRow[]
      for (const f of neueOrdner) ordnerKarte.set(f.name.toLowerCase(), f.id)
    }

    // 2. Aufgaben. Die IDs entstehen hier, damit die Unter-Aufgaben
    //    ihre Mutter kennen, ohne dass wir die Rückgabe der Reihe
    //    nach zuordnen müssten — PostgREST garantiert die Reihenfolge
    //    nicht.
    const muetter = importPlan.aufgaben.map(a => ({
      id: crypto.randomUUID(),
      aufgabe: a,
    }))
    const zeileVon = (a: typeof importPlan.aufgaben[number], id: string, parent: string | null) => ({
      id,
      project_id: project.id,
      titel: a.titel,
      beschreibung: a.beschreibung,
      assignee_id: a.zustaendigId,
      // Ohne Ersatzdatum entsteht die Aufgabe ohne Fälligkeit
      due_date: a.faellig ?? (importErsatzDatum || null),
      // Unter-Aufgaben erben den Ordner ihrer Mutter (DB-Trigger)
      folder_id: parent ? null : (a.ordner ? ordnerKarte.get(a.ordner.toLowerCase()) ?? null : null),
      parent_task_id: parent,
      created_by: userId,
    })

    const { error: mutterFehler } = await supabase
      .from('tasks')
      .insert(muetter.map(m => zeileVon(m.aufgabe, m.id, null)))
    if (mutterFehler) {
      setImportLaeuft(false)
      setImportFehler(txt('Die Aufgaben konnten nicht angelegt werden: {0}', mutterFehler.message))
      return
    }

    const kinder = muetter.flatMap(m =>
      m.aufgabe.unterAufgaben.map(k => zeileVon(k, crypto.randomUUID(), m.id))
    )
    if (kinder.length > 0) {
      const { error: kindFehler } = await supabase.from('tasks').insert(kinder)
      if (kindFehler) {
        setImportLaeuft(false)
        setImportFehler(txt('Die Aufgaben sind angelegt, die Unter-Aufgaben nicht: {0}', kindFehler.message))
        return
      }
    }

    // 3. Frisch laden statt den lokalen Stand nachzubauen — nach einem
    //    Import mit Ordnern, Unter-Aufgaben und Triggern ist die
    //    Datenbank die verlässlichere Quelle
    const { data: neueTasks } = await supabase
      .from('tasks')
      .select(TASK_SPALTEN)
      .eq('project_id', project.id)
      .order('due_date', { ascending: true, nullsFirst: true })

    setImportLaeuft(false)
    if (neueOrdner.length > 0) setFolders(prev => [...prev, ...neueOrdner])
    if (neueTasks) setTasks(neueTasks as unknown as TaskRow[])
    setImportModalOpen(false)
    setTab('offen')
  }

  /**
   * Aufgaben frisch aus der Datenbank holen. Nach einem Sammelvorgang
   * (Screening) ist sie die verlässlichere Quelle als ein von Hand
   * nachgebauter lokaler Stand — dazwischen liegen Trigger,
   * Wiederholungen und Unter-Aufgaben.
   */
  const tasksNeuLaden = useCallback(async () => {
    const { data } = await supabase
      .from('tasks')
      .select(TASK_SPALTEN)
      .eq('project_id', project.id)
      .order('due_date', { ascending: true, nullsFirst: true })
    if (data) setTasks(data as unknown as TaskRow[])
  }, [supabase, project.id])

  // Ersteller des geöffneten Tasks — er wird wie der Verantwortliche bei
  // jeder Notiz informiert (nur einmal anzeigen, wenn beides dieselbe Person ist)
  const detailErsteller = detailTask && detailTask.created_by && detailTask.created_by !== detailTask.assignee_id
    ? memberOptions.find(m => m.id === detailTask.created_by) ?? null
    : null

  // Beteiligt am geöffneten Task: zuständig, erstellt oder
  // Beobachter. Nur Beteiligte und die Projektverwaltung dürfen die
  // Aufgabe abschirmen — auf «vertraulich» stellen, nach «Eigene
  // Tasks» übernehmen oder Beobachter entfernen (sql/modul/14).
  // Dieselbe Regel steht in der Datenbank; hier bleiben nur die
  // Knöpfe weg, die ohnehin abgewiesen würden.
  const detailBeteiligt = !!detailTask && (
    detailTask.assignee_id === userId ||
    detailTask.created_by === userId ||
    watchers.some(w => w.profile_id === userId)
  )
  const darfAbschirmen = darfVerwalten || detailBeteiligt
  // Externe (sql/modul/18): Inhalt nur bei selbst erstellten Aufgaben,
  // Status auch bei zugewiesenen, Notizen überall, wo sie beteiligt sind
  const darfInhalt = !externSicht || detailTask?.created_by === userId
  const darfStatus = darfInhalt || detailTask?.assignee_id === userId
  const detailBearbeitbar = darfInhalt && detailTask?.status === 'offen'

  // Felder, bei denen die eigene Eingabe noch vom Stand der anderen
  // abweicht, mit deren Wert
  const gespeichert = detailTask ? formularVon(detailTask) : emptyDetailForm
  const offeneKonflikte = detailKonflikte.filter(f => !gleicherWert(detailForm[f], gespeichert[f]))
  const konfliktFelder: Record<keyof DetailFormular, string> = {
    titel: txt('Titel'),
    beschreibung: txt('Beschreibung'),
    assignee_id: txt('Zuständig'),
    due_date: txt('Fertigstellungsdatum'),
    wiederholung: txt('Wiederholung'),
    folder_id: txt('Ordner'),
    tag_ids: txt('Tags'),
    project_id: txt('Projekt'),
    vertraulich: txt('Vertraulich'),
  }
  const konfliktWert = (feld: keyof DetailFormular): string => {
    if (!detailTask) return ''
    switch (feld) {
      case 'assignee_id': return detailTask.assignee?.full_name ?? txt('Nicht zugewiesen')
      case 'due_date': return hatFaelligkeit(detailTask.due_date) ? formatDate(detailTask.due_date) : txt('Ohne Fälligkeitsdatum')
      case 'wiederholung': return wiederholungLabels(txt)[detailTask.wiederholung ?? ''] ?? '–'
      case 'folder_id': return folders.find(f => f.id === detailTask.folder_id)?.name ?? '–'
      case 'tag_ids': return tagsVonTask(detailTask.tags, tags).map(t => t.name).join(', ') || '–'
      case 'vertraulich': return detailTask.vertraulich ? txt('Ja') : txt('Nein')
      default: return String(gespeichert[feld]) || '–'
    }
  }
  const uebernehmeAndere = () => {
    setDetailForm(f => ({ ...f, ...Object.fromEntries(offeneKonflikte.map(feld => [feld, gespeichert[feld]])) }))
    setDetailKonflikte([])
  }

  // Unter-Tasks des geöffneten Tasks (für Anzeige und Abschluss-Sperre)
  const detailKinder = detailTask ? tasks.filter(t => t.parent_task_id === detailTask.id) : []
  const detailOffeneKinder = detailKinder.filter(t => t.status === 'offen').length
  const detailMutter = detailTask?.parent_task_id
    ? tasks.find(t => t.id === detailTask.parent_task_id) ?? null
    : null
  const darfNotieren = darfTasksBearbeiten && (
    !externSicht || detailBeteiligt || detailMutter?.assignee_id === userId || detailMutter?.created_by === userId
  )

  // Zielprojekt beim Umhängen; wechselt dabei die Firma, gelten die
  // Tags dort nicht mehr
  const detailZielProjekt = detailTask && detailForm.project_id !== detailTask.project_id
    ? moveProjekte.find(p => p.id === detailForm.project_id) ?? null
    : null
  const detailFirmenwechsel = !!detailZielProjekt && detailZielProjekt.company_id !== project.company_id

  // Ziele beim Umhängen. «Eigene Tasks» steht nur Beteiligten und
  // der Projektverwaltung offen — dort sieht die Aufgabe sonst
  // niemand mehr, auch kein Administrator (sql/modul/14).
  const detailMoveZiele = externSicht ? [] : moveProjekte.filter(p =>
    darfAbschirmen || !istPersoenlich(p) || p.id === detailTask?.project_id
  )

  // Schalter «Vertraulich» für den Anlegen- und den Detail-Dialog
  const vertraulichSchalter = (an: boolean, setzen: (an: boolean) => void, mitUnterTasks = false) => (
    <label className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer">
      <input
        type="checkbox"
        checked={an}
        onChange={e => setzen(e.target.checked)}
        className="mt-0.5 w-4 h-4 shrink-0 accent-[var(--pm-akzent,#1a5276)]"
      />
      <span>
        <span className="inline-flex items-center gap-1 font-medium"><Lock size={13} />{txt('Vertraulich')}</span>
        <span className="block text-xs text-gray-500">
          {txt('Titel und Inhalt sehen nur die zuständige Person, wer die Aufgabe erstellt hat, wer bei Notizen informiert wird — und Administratoren. Andere Projektmitglieder sehen die Aufgabe nicht.')}
          {mitUnterTasks && <> {txt('Die Unter-Tasks ziehen mit.')}</>}
        </span>
      </span>
    </label>
  )

  // Farbwahl im Ordner-Dialog: dieselben Farben wie bei den Tags,
  // dazu «Ohne Farbe»
  const renderOrdnerFarbwahl = (wert: TagFarbe | '', setze: (f: TagFarbe | '') => void) => (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={txt('Farbe des Ordners')}>
      <button
        type="button"
        onClick={() => setze('')}
        aria-pressed={wert === ''}
        className={`text-xs rounded-full px-2.5 py-0.5 border transition-colors ${wert === '' ? 'bg-gray-700 text-white border-gray-700' : 'bg-white text-gray-600 border-gray-300 hover:border-gray-400'}`}
      >
        {txt('Ohne Farbe')}
      </button>
      {TAG_FARBEN.map(f => (
        <button key={f} type="button" onClick={() => setze(f)} aria-pressed={wert === f} title={farbLabels[f]}>
          <TagChip name={farbLabels[f]} farbe={f} aktiv={wert === f} size="sm" className={wert === f ? '' : TAG_CHIP_WAEHLBAR} />
        </button>
      ))}
    </div>
  )

  // Die Zeile ist ein <div role="button"> statt eines <button>: Firefox
  // lässt sich Schaltflächen nicht ziehen. Tastatur (Enter, Leertaste)
  // und Fokus bleiben wie bei einer Schaltfläche.
  const renderTaskRow = (task: TaskRow, istKind = false) => {
    // Ziehen in einen anderen Ordner: offene Mutter-Tasks, sobald das
    // Projekt Ordner hat. Unter-Tasks folgen ihrem Mutter-Task. In der
    // eigenen Reihenfolge lässt sich jede offene Aufgabe ziehen, um sie
    // umzusortieren. Auf Touch-Geräten gibt es kein Ziehen — dort
    // bleiben das Feld «Ordner» im Aufgaben-Dialog und die Pfeile.
    const ziehbar = darfGestalten && task.status === 'offen'
      && (reihenfolgeAktiv || (folders.length > 0 && !task.parent_task_id))
    return (
    <div
      key={task.id}
      role="button"
      tabIndex={0}
      style={einfuegeMarke(task)}
      {...einordnenHandler(task)}
      draggable={ziehbar}
      onDragStart={ziehbar ? e => {
        e.dataTransfer.setData('text/plain', task.id)
        e.dataTransfer.effectAllowed = 'move'
        // Verzögert: ändert sich die Seite noch im dragstart (die Gruppe
        // «Ohne Ordner» erscheint), bricht Chrome das Ziehen sofort ab
        setTimeout(() => setZiehtTaskId(task.id), 0)
      } : undefined}
      onDragEnd={ziehbar ? () => { setZiehtTaskId(null); setZielGruppe(null); setEinfuegen(null) } : undefined}
      onClick={() => openDetail(task)}
      onKeyDown={e => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          openDetail(task)
        }
      }}
      title={!ziehbar ? undefined : reihenfolgeAktiv ? txt('Öffnen — oder ziehen, um die Reihenfolge zu ändern') : txt('Öffnen — oder in einen anderen Ordner ziehen')}
      className={`w-full text-left bg-white rounded-lg border border-gray-200 shadow-sm p-4 hover:border-[var(--pm-akzent,#1a5276)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--pm-akzent,#1a5276)] cursor-pointer transition-colors flex items-start sm:items-center justify-between gap-3 ${ziehtTaskId === task.id ? 'opacity-50' : ''} ${istKind ? 'ml-3 w-[calc(100%-0.75rem)] sm:ml-6 sm:w-[calc(100%-1.5rem)] border-l-4 border-l-[var(--pm-akzent-mittel,#d4e6f1)]' : ''}`}
    >
      {renderHaken(task)}
      <div className="min-w-0 flex-1">
        {/* Auf dem Handy zwei Zeilen: bei den üblichen langen Titeln
            («TASK 1398: Prüfen & Auswahl ob man …») lässt eine einzelne
            gekürzte Zeile die Aufgaben nicht mehr unterscheiden. */}
        <div className="font-medium text-gray-800 line-clamp-2 sm:line-clamp-none sm:truncate">{task.titel}</div>
        {tagsVonTask(task.tags, tags).length + privatVonTask(task.id).length > 0 && (
          <div className="flex flex-wrap items-center gap-1 mt-1.5">
            {tagsVonTask(task.tags, tags).map(t => (
              <TagChip key={t.id} name={t.name} farbe={t.farbe} />
            ))}
            <PrivateTagChips tags={privatVonTask(task.id)} />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs text-gray-500">
          {/* Bei offenen Aufgaben mit Datum steht es rechts im Abzeichen */}
          {hatFaelligkeit(task.due_date) ? (
            task.status === 'geschlossen' && <span>{txt('Fällig:')} {formatDate(task.due_date)}</span>
          ) : (
            <span className={`inline-flex items-center gap-1 ${task.status === 'offen' ? 'text-amber-700 font-medium' : ''}`}>
              <CalendarOff size={12} />{txt('Ohne Fälligkeitsdatum')}
            </span>
          )}
          <span>{task.assignee ? task.assignee.full_name : txt('Nicht zugewiesen')}</span>
          {task.wiederholung && (
            <span className="inline-flex items-center gap-1" title={wiederholungLabels(txt)[task.wiederholung]}>
              <Repeat size={12} />
              {task.wiederholung === 'woechentlich' ? txt('wöchentlich') : task.wiederholung === 'monatlich' ? txt('monatlich') : txt('jährlich')}
            </span>
          )}
          {(() => {
            const kinder = tasks.filter(t => t.parent_task_id === task.id)
            if (kinder.length === 0) return null
            const erledigt = kinder.filter(k => k.status === 'geschlossen').length
            return <span title={txt('Unter-Tasks erledigt')}>{txt('{0}/{1} Unter-Tasks', erledigt, kinder.length)}</span>
          })()}
          {task.status === 'geschlossen' && task.closed_at && (
            <span>{txt('Geschlossen: {0}', formatDate(task.closed_at))}</span>
          )}
          {/* Im Offen-Tab steht der Ordner schon über der Gruppe */}
          {task.status === 'geschlossen' && task.folder_id && (
            <span className="inline-flex items-center gap-1">
              <Folder size={12} />
              {folders.find(f => f.id === task.folder_id)?.name ?? txt('Ordner')}
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-wrap justify-end items-center gap-x-2 gap-y-1 shrink-0 max-w-[45%] sm:max-w-none">
        {renderPfeile(task)}
        {noteCount(task) > 0 && (
          <span
            role="button"
            title={txt('Notizen öffnen')}
            onClick={e => { e.stopPropagation(); openDetail(task, true) }}
            className="inline-flex items-center gap-1 text-xs text-[var(--pm-akzent,#1a5276)] bg-[var(--pm-akzent-hell,#eaf2f8)] hover:bg-[var(--pm-akzent-mittel,#d4e6f1)] rounded-full px-2.5 py-1.5 transition-colors"
          >
            <MessageSquare size={13} />
            {noteCount(task)}
          </span>
        )}
        {task.vertraulich && (
          <Badge variant="warning" className="whitespace-nowrap">
            <span title={txt('Nur für Beteiligte sichtbar')} className="inline-flex items-center"><Lock size={11} className="mr-1" />{txt('Vertraulich')}</span>
          </Badge>
        )}
        {task.status === 'geschlossen'
          ? <Badge variant="default"><Archive size={11} className="mr-1" />{txt('Archiviert')}</Badge>
          : istUeberfaellig(task)
            ? <Badge variant="danger" className="whitespace-nowrap">{txt('Überfällig · {0}', formatDate(task.due_date as string))}</Badge>
            : istOhneFaelligkeit(task)
              ? <Badge variant="warning" className="whitespace-nowrap">{txt('Fällig · ohne Datum')}</Badge>
              // Statt «Offen» das Datum — offen ist hier ohnehin alles
              : <Badge variant="info" className="whitespace-nowrap">{txt('bis {0}', formatDate(task.due_date as string))}</Badge>}
      </div>
    </div>
  )}

  // Karte in der Personen-Ansicht: kompakter als die Listenzeile. Was
  // die Spalte schon sagt (die zuständige Person), fehlt; was die
  // Liste über die Gruppe sagt (der Ordner), steht dafür auf der Karte.
  // Unter-Tasks: steht der Mutter-Task direkt darüber (gleiche Person),
  // ist die Karte eingerückt wie in der Liste. Gehört er einer anderen
  // Person, nennt die Karte ihn samt Person — und umgekehrt zählt der
  // Mutter-Task seine offenen Unter-Tasks auf, die bei anderen liegen.
  // `ordnerBoard`: die Karte steht im Ordner-Board. Dort sagt die
  // Spalte den Ordner, also nennt die Karte stattdessen die Person;
  // gezogen wird in einen anderen Ordner statt zu einer anderen Person.
  const renderKarte = (task: TaskRow, unterMutter = false, ordnerBoard = false) => {
    const mutter = task.parent_task_id ? tasks.find(t => t.id === task.parent_task_id) : null
    const kinder = tasks.filter(t => t.parent_task_id === task.id)
    const kinderAnderswo = kinder.filter(k => k.status === 'offen' && k.assignee_id !== task.assignee_id)
    const ordner = task.folder_id ? folders.find(f => f.id === task.folder_id) : null
    const ueberfaellig = istUeberfaellig(task)
    const personVon = (t: TaskRow) => t.assignee?.full_name ?? (t.assignee_id === userId ? txt('Ich') : txt('Nicht zugewiesen'))
    // Ziehen in die Spalte einer anderen Person wechselt die
    // Zuständigkeit. Wie die Listenzeile ein <div role="button">,
    // weil Firefox Schaltflächen nicht ziehen lässt.
    // Im Ordner-Board nur Mutter-Tasks — Unter-Tasks folgen ihrem
    // Ordner; in der eigenen Reihenfolge auch sie, zum Umsortieren,
    // und im gegliederten Board, zum Übergeben
    const ziehbar = darfGestalten && task.status === 'offen' && (!ordnerBoard || !task.parent_task_id || reihenfolgeAktiv || gegliedert)
    return (
      <div
        key={task.id}
        role="button"
        tabIndex={0}
        style={ordnerBoard ? einfuegeMarke(task) : undefined}
        {...(ordnerBoard ? einordnenHandler(task) : {})}
        draggable={ziehbar}
        onDragStart={ziehbar ? e => {
          e.dataTransfer.setData('text/plain', task.id)
          e.dataTransfer.effectAllowed = 'move'
          // Verzögert — siehe renderTaskRow
          setTimeout(() => setZiehtTaskId(task.id), 0)
        } : undefined}
        onDragEnd={ziehbar ? () => { setZiehtTaskId(null); setZielGruppe(null); setEinfuegen(null) } : undefined}
        onClick={() => openDetail(task)}
        onKeyDown={e => {
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault()
            openDetail(task)
          }
        }}
        title={!ziehbar ? undefined : gegliedert ? txt('Öffnen — oder in eine andere Spalte oder zu einer anderen Person ziehen') : ordnerBoard && reihenfolgeAktiv ? txt('Öffnen — oder ziehen, um die Reihenfolge zu ändern') : ordnerBoard ? txt('Öffnen — oder in eine andere Spalte ziehen') : txt('Öffnen — oder in die Spalte einer anderen Person ziehen')}
        className={`text-left bg-white rounded-lg border border-gray-200 shadow-sm p-3 hover:border-[var(--pm-akzent,#1a5276)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--pm-akzent,#1a5276)] cursor-pointer transition-colors flex flex-col gap-1.5 ${ziehtTaskId === task.id ? 'opacity-50' : ''} ${unterMutter ? 'ml-3 w-[calc(100%-0.75rem)] border-l-4 border-l-[var(--pm-akzent-mittel,#d4e6f1)]' : 'w-full'}`}
      >
        {mutter && !unterMutter && (
          <div className="flex items-center gap-1 text-[11px] text-gray-400 min-w-0">
            <CornerDownRight size={11} className="shrink-0" />
            <span className="truncate">{mutter.titel}</span>
            <span className="shrink-0">· {personVon(mutter)}</span>
          </div>
        )}
        {!mutter && task.parent_task_id && mutterTitel[task.parent_task_id] && (
          <div className="flex items-center gap-1 text-[11px] text-gray-400 min-w-0">
            <CornerDownRight size={11} className="shrink-0" />
            <span className="truncate">{mutterTitel[task.parent_task_id]}</span>
          </div>
        )}
        <div className="flex items-start gap-1">
          {renderHaken(task)}
          <div className="min-w-0 font-medium text-sm text-gray-800 line-clamp-3">{task.titel}</div>
        </div>
        {tagsVonTask(task.tags, tags).length + privatVonTask(task.id).length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {tagsVonTask(task.tags, tags).map(t => (
              <TagChip key={t.id} name={t.name} farbe={t.farbe} size="sm" />
            ))}
            <PrivateTagChips tags={privatVonTask(task.id)} size="sm" />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-gray-500">
          {hatFaelligkeit(task.due_date) ? (
            <span className={ueberfaellig ? 'text-red-600 font-semibold' : ''}>
              {formatDate(task.due_date)}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
              <CalendarOff size={12} />{txt('Ohne Fälligkeitsdatum')}
            </span>
          )}
          {task.vertraulich && (
            <span className="inline-flex items-center gap-1 text-amber-700" title={txt('Nur für Beteiligte sichtbar')}>
              <Lock size={12} />{txt('Vertraulich')}
            </span>
          )}
          {noteCount(task) > 0 && (
            <span
              role="button"
              title={txt('Notizen öffnen')}
              onClick={e => { e.stopPropagation(); openDetail(task, true) }}
              className="inline-flex items-center gap-1 text-[var(--pm-akzent,#1a5276)] hover:underline"
            >
              <MessageSquare size={12} />
              {noteCount(task)}
            </span>
          )}
          {task.wiederholung && (
            <span className="inline-flex items-center" title={wiederholungLabels(txt)[task.wiederholung]}>
              <Repeat size={12} />
            </span>
          )}
          {kinder.length > 0 && (
            <span title={txt('Unter-Tasks erledigt')}>
              {kinder.filter(k => k.status === 'geschlossen').length}/{kinder.length}
            </span>
          )}
          {ordnerBoard && !istEigenesProjekt && !gegliedert && (
            <span className="truncate max-w-full">{personVon(task)}</span>
          )}
          {ordner && !ordnerBoard && (
            <span className="inline-flex items-center gap-1 min-w-0 max-w-full">
              <Folder size={12} className={`shrink-0 ${ordnerFarbKlassen(ordner.farbe)?.symbol ?? ''}`} />
              <span className="truncate">{ordner.name}</span>
            </span>
          )}
          {ordnerBoard && reihenfolgeAktiv && task.status === 'offen' && (
            <span className="ml-auto">{renderPfeile(task)}</span>
          )}
        </div>
        {kinderAnderswo.length > 0 && (
          <div className="flex flex-col gap-0.5 pt-1 border-t border-gray-100">
            {kinderAnderswo.map(k => (
              <div key={k.id} className="flex items-center gap-1 text-[11px] text-gray-400 min-w-0">
                <CornerDownRight size={11} className="shrink-0" />
                <span className="truncate">{k.titel}</span>
                <span className="shrink-0">· {personVon(k)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  // Ablageziel im gegliederten Board: eine ANDERE Person, die Mitglied
  // ist, oder «Nicht zugewiesen» — wie im Personen-Board
  const nimmtAn = (personId: string) => {
    const gezogen = ziehtTaskId ? tasks.find(t => t.id === ziehtTaskId) : null
    return !!gezogen && (gezogen.assignee_id ?? '') !== personId
      && (personId === '' || members.some(m => m.profile_id === personId))
  }

  // Eine Spalte des Ordner-Boards. Mit `person` ist sie eine Zelle in
  // der Zeile dieser Person: Ablegen aus einer anderen Zeile übergibt
  // die Aufgabe, und eine neue Aufgabe gehört gleich der Person.
  const renderOrdnerSpalte = (
    { folder, eintraege }: { folder: FolderRow | null; eintraege: { task: TaskRow; istKind: boolean }[] },
    person?: { id: string; name: string }
  ) => {
    const key = `${person ? `${person.id || 'niemand'}:` : ''}${folder?.id ?? 'ohne'}`
    const farbe = ordnerFarbKlassen(folder?.farbe)
    const gezogen = ziehtTaskId ? tasks.find(t => t.id === ziehtTaskId) : null
    // Unter-Tasks wechseln den Ordner nur mit ihrem Mutter-Task
    const andererOrdner = !!gezogen && !gezogen.parent_task_id && (gezogen.folder_id ?? null) !== (folder?.id ?? null)
    const anderePerson = !!person && nimmtAn(person.id)
    const istZiel = anderePerson || (andererOrdner && (!person || (gezogen?.assignee_id ?? '') === person.id))
    // «Ohne Ordner» nur zeigen, wenn dort etwas liegt, es noch
    // keine Ordner gibt oder gerade gezogen wird
    if (!person && !folder && eintraege.length === 0 && folders.length > 0 && !ziehtTaskId) return null
    return (
      <section
        key={key}
        onDragOver={istZiel ? e => {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          if (zielGruppe !== key) setZielGruppe(key)
          if (einfuegen) setEinfuegen(null)
        } : undefined}
        onDrop={istZiel ? e => {
          e.preventDefault()
          const id = e.dataTransfer.getData('text/plain') || ziehtTaskId
          setZiehtTaskId(null)
          setZielGruppe(null)
          setEinfuegen(null)
          if (id) {
            if (person && anderePerson) uebergebeAn(id, person.id, person.name, folder?.id ?? null)
            else if (reihenfolgeAktiv) haengeAnOrdner(id, folder?.id ?? null)
            else verschiebeInOrdner(id, folder?.id ?? null)
          }
        } : undefined}
        className={`w-[78vw] sm:w-72 shrink-0 rounded-lg border bg-gray-50/70 transition-shadow ${farbe ? `border-t-4 ${farbe.kopf}` : ''} ${istZiel && zielGruppe === key ? 'border-[var(--pm-akzent,#1a5276)] ring-2 ring-[var(--pm-akzent,#1a5276)]/40' : istZiel ? 'border-dashed border-[var(--pm-akzent,#1a5276)]/60' : 'border-gray-200'}`}
      >
        <div className="flex items-center gap-2 px-3 py-2.5 border-b border-gray-200 bg-white rounded-t-lg">
          <Folder size={15} className={`shrink-0 ${folder ? (farbe?.symbol ?? 'text-[var(--pm-akzent,#1a5276)]') : 'text-gray-400'}`} />
          <span className={`text-sm font-semibold truncate ${folder ? 'text-gray-800' : 'text-gray-500'}`}>
            {folder ? folder.name : txt('Ohne Ordner')}
          </span>
          <span className="shrink-0 text-xs text-gray-500 bg-gray-100 rounded-full px-2 py-0.5">
            {eintraege.length}
          </span>
          {darfTasksBearbeiten && (!person || !externSicht || zuweisbarFuerExterne(person.id, userId, externSicht)) && (
            <span className="ml-auto flex items-center shrink-0">
              <button
                title={txt('Aufgabe in dieser Spalte anlegen')}
                onClick={() => {
                  setTaskForm({ ...emptyTaskForm, folder_id: folder?.id ?? '', ...(person ? { assignee_id: person.id } : {}) })
                  setSubtaskParent(null)
                  setError('')
                  setTaskModalOpen(true)
                }}
                className="p-1.5 text-gray-400 hover:text-[var(--pm-akzent,#1a5276)] hover:bg-gray-100 rounded-md transition-colors"
              >
                <Plus size={16} />
              </button>
              {folder && darfGestalten && !person && (
                <button
                  title={txt('Spalte bearbeiten (Name, Farbe)')}
                  onClick={() => oeffneOrdnerVerwaltung(folder)}
                  className="p-1.5 text-gray-400 hover:text-[var(--pm-akzent,#1a5276)] hover:bg-gray-100 rounded-md transition-colors"
                >
                  <Pencil size={14} />
                </button>
              )}
            </span>
          )}
        </div>
        <div className="flex flex-col gap-2 p-2 min-h-16">
          {eintraege.length === 0
            ? <p className="text-xs text-gray-400 py-3 text-center">{istZiel ? txt('Hier ablegen') : txt('Keine offenen Aufgaben.')}</p>
            : eintraege.map(({ task, istKind }) => renderKarte(task, istKind, true))}
        </div>
      </section>
    )
  }

  return (
    <div className={eingebettet ? undefined : `${volleBreite ? '' : 'max-w-5xl '}mx-auto px-4 py-6 sm:py-8`}>
      <Link href={zurueckHref} className="inline-flex items-center gap-1 py-1 text-sm text-[var(--pm-akzent,#1a5276)] hover:underline mb-4">
        <ArrowLeft size={15} /> {zurueckQuery ? txt('Zurück zur Übersicht') : txt('Alle Projekte')}
      </Link>

      {/* Unten am Bildschirm: die Liste ist oft weit gescrollt, oben
          sähe niemand das «Rückgängig» */}
      {hakenMeldung && (
        <div
          role={hakenMeldung.fehler ? 'alert' : 'status'}
          className={`fixed z-[1100] left-1/2 -translate-x-1/2 bottom-[calc(1rem+env(safe-area-inset-bottom))] w-[calc(100%-2rem)] sm:w-auto sm:max-w-lg flex items-center gap-3 rounded-lg shadow-lg px-4 py-3 text-sm text-white ${hakenMeldung.fehler ? 'bg-red-700' : 'bg-gray-800'}`}
        >
          <span className="min-w-0 flex-1 line-clamp-2">{hakenMeldung.text}</span>
          {hakenMeldung.zurueck && (
            <button type="button" className="shrink-0 font-semibold underline" onClick={() => { if (hakenMeldung.zurueck) void setzeStatus(hakenMeldung.zurueck, 'reaktivieren') }}>
              {txt('Rückgängig')}
            </button>
          )}
          <button type="button" className="shrink-0 p-1 opacity-80 hover:opacity-100" title={txt('Meldung ausblenden')} aria-label={txt('Meldung ausblenden')} onClick={() => setHakenMeldung(null)}>
            <X size={14} />
          </button>
        </div>
      )}
      {moveHinweis && (
        <div className="mb-4 p-3 rounded-md bg-green-50 border border-green-200 text-sm text-green-800 flex items-center justify-between gap-3">
          <span>✓ {moveHinweis.text}</span>
          {moveHinweis.href && <Link href={moveHinweis.href} className="underline shrink-0">{txt('Dort öffnen')}</Link>}
        </div>
      )}

      <div className="flex flex-wrap items-start justify-between gap-3 mb-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="pm-titel text-xl sm:text-2xl font-bold text-[var(--pm-akzent,#1a5276)] break-words">
              {istEigenesProjekt ? txt('Eigene Tasks') : project.name}
            </h1>
            {project.status === 'archiviert' && <Badge variant="default">{txt('Archiviert')}</Badge>}
          </div>
          <p className="text-sm text-gray-500 mt-1">
            {istEigenesProjekt
              ? txt('Nur für dich sichtbar — alles hier ist dir zugewiesen.')
              : `${project.company?.name ?? ''}${project.beschreibung ? ` — ${project.beschreibung}` : ''}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {darfVerwalten && (
            <>
              <Button variant="outline" size="sm" className="flex-1 sm:flex-none py-2.5 sm:py-1.5 whitespace-nowrap" onClick={() => { setProjectForm({ name: project.name, beschreibung: project.beschreibung ?? '' }); setError(''); setProjectModalOpen(true) }}>
                <Pencil size={14} /> {txt('Bearbeiten')}
              </Button>
              <Button variant="outline" size="sm" className="flex-1 sm:flex-none py-2.5 sm:py-1.5 whitespace-nowrap" onClick={() => setMemberModalOpen(true)}>
                <Users size={14} /> {txt('Mitglieder ({0})', members.length)}
              </Button>
            </>
          )}
          {darfGestalten && (
            <Button variant="outline" size="sm" className="flex-1 sm:flex-none py-2.5 sm:py-1.5 whitespace-nowrap" onClick={() => oeffneOrdnerVerwaltung()}>
              <FolderTree size={14} /> {txt('Ordner ({0})', folders.length)}
            </Button>
          )}
          {darfVerwalten && (
            <Button
              variant="outline"
              size="sm"
              className="flex-1 sm:flex-none py-2.5 sm:py-1.5 whitespace-nowrap"
              onClick={() => { setTagError(''); setEditTagId(null); setNeuerTagName(''); setTagModalOpen(true) }}
            >
              <Tags size={14} /> {txt('Tags ({0})', tags.length)}
            </Button>
          )}
          {darfGestalten && (
            <Button variant="outline" size="sm" className="flex-1 sm:flex-none py-2.5 sm:py-1.5 whitespace-nowrap" onClick={oeffneImport}>
              <FileUp size={14} /> {txt('Import')}
            </Button>
          )}
          {darfGestalten && screening && (
            <Button variant="outline" size="sm" className="flex-1 sm:flex-none py-2.5 sm:py-1.5 whitespace-nowrap" onClick={() => setScreeningOpen(true)}>
              <Sparkles size={14} /> {txt('Screening')}
            </Button>
          )}
          {/* Hauptaktion — auf dem Handy über die ganze Breite. */}
          {darfTasksBearbeiten && (
            <Button size="sm" className="w-full sm:w-auto py-2.5 sm:py-1.5 whitespace-nowrap" onClick={() => { setTaskForm(emptyTaskForm); setSubtaskParent(null); setError(''); setTaskModalOpen(true) }}>
              <Plus size={16} /> {txt('Neuer Task')}
            </Button>
          )}
        </div>
      </div>

      {!isManager && !istEigenesProjekt && (
        <div className="flex flex-wrap items-center gap-1.5 mb-6 text-xs text-gray-500">
          <Users size={13} />
          {memberOptions.map(m => (
            <span key={m.id} className="bg-gray-100 rounded-full px-2 py-0.5">{personMitHerkunft(m, txt)}</span>
          ))}
        </div>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b border-gray-200 mb-4">
        <button
          onClick={() => setTab('offen')}
          className={`px-3 sm:px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${tab === 'offen' ? 'border-[var(--pm-akzent,#1a5276)] text-[var(--pm-akzent,#1a5276)]' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
        >
          {txt('Offen ({0})', offeneAnzahl)}
        </button>
        <button
          onClick={() => setTab('archiv')}
          className={`px-3 sm:px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${tab === 'archiv' ? 'border-[var(--pm-akzent,#1a5276)] text-[var(--pm-akzent,#1a5276)]' : 'border-transparent text-gray-500 hover:text-gray-700'}`}
        >
          {txt('Archiv ({0})', archivAnzahl)}
        </button>
        {/* Anordnung der offenen Aufgaben — im eigenen Projekt ohne
            das Personen-Board, dort gibt es nur eine Person */}
        {tab === 'offen' && (
          <div className="ml-auto flex items-center gap-0.5 mb-1.5" role="group" aria-label={txt('Anordnung')}>
            {/* Sortierung — in der Liste und in beiden Boards. «Eigene
                Reihenfolge» ist die von Hand gesetzte (sql/modul/17). */}
            <label className="inline-flex items-center gap-1 mr-1 text-xs text-gray-500" title={txt('Sortierung')}>
              <ArrowDownUp size={14} className="shrink-0" />
              <span className="sr-only">{txt('Sortierung')}</span>
              <select
                value={boardSortierung}
                onChange={e => sortierungWaehlen(alsSortierung(e.target.value))}
                className="py-1.5 pl-1.5 pr-6 border border-gray-200 rounded-md text-xs bg-white text-gray-700 focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
              >
                <option value="datum">{txt('Nach Datum')}</option>
                <option value="tags">{txt('Nach Tags')}</option>
                <option value="eigene">{txt('Eigene Reihenfolge')}</option>
              </select>
            </label>
            {([
              { wert: 'ordner', Icon: LayoutList, label: txt('Liste') },
              { wert: 'board', Icon: Columns3, label: txt('Board') },
              { wert: 'personen', Icon: Users, label: txt('Nach Personen') },
            ] as const).filter(o => !(istEigenesProjekt && o.wert === 'personen')).map(({ wert, Icon, label }) => (
              <button
                key={wert}
                type="button"
                title={label}
                aria-pressed={sicht === wert}
                onClick={() => ansichtWaehlen(wert)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors ${sicht === wert ? 'bg-[var(--pm-akzent-hell,#eaf2f8)] text-[var(--pm-akzent,#1a5276)]' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-100'}`}
              >
                <Icon size={15} />
                <span className="hidden sm:inline">{label}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Tag-Filter — ab zwei gewählten Tags ist die Verknüpfung
          umschaltbar; passt ein Unter-Task, bleibt sein Mutter-Task
          als Kontext sichtbar */}
      {(tags.length > 0 || privat.tags.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 mb-4">
          {tags.length > 0 && (
            <span className="inline-flex items-center gap-1 text-xs text-gray-500 mr-0.5">
              <Tags size={13} /> {txt('Tags:')}
            </span>
          )}
          {tags.map(t => {
            const aktiv = filterTags.has(t.id)
            return (
              <button key={t.id} type="button" onClick={() => toggleFilterTag(t.id)} title={aktiv ? txt('Filter entfernen') : txt('Nach diesem Tag filtern')}>
                <TagChip
                  name={t.name}
                  farbe={t.farbe}
                  aktiv={aktiv}
                  className={aktiv ? '' : TAG_CHIP_WAEHLBAR}
                />
              </button>
            )
          })}
          <PrivateTagFilter privat={privat} gewaehlt={filterTags} onUmschalten={toggleFilterTag} onVerwalten={() => setPrivatDialogOffen(true)} txt={txt} />
          {filterTags.size > 1 && (
            <TagModusSchalter modus={tagModus} onChange={setTagModus} txt={txt} />
          )}
          {filterTags.size > 0 && (
            <button
              type="button"
              onClick={() => setFilterTags(new Set())}
              className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-gray-700 px-2 py-1"
            >
              <X size={12} /> {txt('Filter zurücksetzen')}
            </button>
          )}
        </div>
      )}

      {/* Eigene Reihenfolge: wie man sie ändert — oder warum gerade nicht */}
      {tab === 'offen' && boardSortierung === 'eigene' && darfGestalten && sicht !== 'personen' && (
        <p className="mb-3 text-xs text-gray-500">
          {filterTags.size > 0
            ? txt('Zum Umsortieren den Tag-Filter zurücksetzen.')
            : txt('Aufgaben ziehen oder mit den Pfeilen verschieben. Die Reihenfolge gilt für alle im Projekt.')}
        </p>
      )}

      {/* Fehler beim Ziehen — in beiden Ansichten (Ordner, Personen) */}
      {tab === 'offen' && ziehFehler && (
        <p role="alert" className="mb-3 p-3 rounded-md bg-red-50 border border-red-200 text-sm text-red-700 flex items-center justify-between gap-3">
          <span>{ziehFehler}</span>
          <button type="button" onClick={() => setZiehFehler('')} title={txt('Schliessen')} className="shrink-0 p-1 hover:text-red-900"><X size={14} /></button>
        </p>
      )}

      {tab === 'offen' && sicht === 'personen' && (
        personenSpalten.every(s => s.eintraege.length === 0) ? (
          <p className="text-sm text-gray-500 py-8 text-center">
            {filterTags.size > 0 ? txt('Keine offenen Aufgaben mit den gewählten Tags.') : txt('Keine offenen Tasks.')}
          </p>
        ) : (
          <BoardRahmen>
            <div className="flex items-start gap-3 sm:gap-4">
              {personenSpalten.map(spalte => {
                // Ablageziel: die Spalte einer ANDEREN Person, die Mitglied
                // ist (nur Mitglieder können zuständig sein), oder «Nicht
                // zugewiesen»
                const zielKey = `person:${spalte.id}`
                const gezogen = ziehtTaskId ? tasks.find(t => t.id === ziehtTaskId) : null
                const istZiel = !!gezogen && (gezogen.assignee_id ?? '') !== spalte.id
                  && (spalte.id === '' || members.some(m => m.profile_id === spalte.id))
                return (
                <section
                  key={spalte.id || 'ohne'}
                  onDragOver={istZiel ? e => {
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'move'
                    if (zielGruppe !== zielKey) setZielGruppe(zielKey)
                  } : undefined}
                  onDrop={istZiel ? e => {
                    e.preventDefault()
                    const id = e.dataTransfer.getData('text/plain') || ziehtTaskId
                    setZiehtTaskId(null)
                    setZielGruppe(null)
                    if (id) uebergebeAn(id, spalte.id, spalte.name)
                  } : undefined}
                  className={`w-[78vw] sm:w-72 shrink-0 rounded-lg border bg-gray-50/70 transition-shadow ${istZiel && zielGruppe === zielKey ? 'border-[var(--pm-akzent,#1a5276)] ring-2 ring-[var(--pm-akzent,#1a5276)]/40' : istZiel ? 'border-dashed border-[var(--pm-akzent,#1a5276)]/60' : 'border-gray-200'}`}
                >
                  <div className="flex items-center gap-2 px-3 py-2.5 border-b border-gray-200 bg-white rounded-t-lg">
                    <span className={`text-sm font-semibold truncate ${spalte.id ? 'text-gray-800' : 'text-gray-500'}`}>
                      {spalte.name}
                    </span>
                    <span className="shrink-0 text-xs text-gray-500 bg-gray-100 rounded-full px-2 py-0.5">
                      {spalte.eintraege.length}
                    </span>
                    {darfTasksBearbeiten && (!externSicht || zuweisbarFuerExterne(spalte.id, userId, externSicht)) && (
                      <button
                        title={spalte.id ? txt('Aufgabe für {0} anlegen', spalte.name) : txt('Aufgabe ohne Zuständige:n anlegen')}
                        onClick={() => {
                          setTaskForm({ ...emptyTaskForm, assignee_id: spalte.id })
                          setSubtaskParent(null)
                          setError('')
                          setTaskModalOpen(true)
                        }}
                        className="ml-auto shrink-0 p-1.5 text-gray-400 hover:text-[var(--pm-akzent,#1a5276)] hover:bg-gray-100 rounded-md transition-colors"
                      >
                        <Plus size={16} />
                      </button>
                    )}
                  </div>
                  <div className="flex flex-col gap-2 p-2">
                    {spalte.eintraege.length === 0
                      ? <p className="text-xs text-gray-400 py-3 text-center">{istZiel ? txt('Hier ablegen') : txt('Keine offenen Aufgaben.')}</p>
                      : spalte.eintraege.map(({ task, unterMutter }) => renderKarte(task, unterMutter))}
                  </div>
                </section>
                )
              })}
            </div>
          </BoardRahmen>
        )
      )}

      {/* Ordner-Board: Spalte = Ordner. Spalten benennen, färben und
          ergänzen heisst Ordner pflegen; eine Karte in eine andere
          Spalte ziehen legt die Aufgabe in den anderen Ordner. */}
      {tab === 'offen' && sicht === 'board' && !istEigenesProjekt && (
        <label className="mb-3 inline-flex items-center gap-2 py-1 text-sm text-gray-600 cursor-pointer">
          <input type="checkbox" checked={nachPersonen} onChange={e => gliederungWaehlen(e.target.checked)} className="h-4 w-4 accent-[var(--pm-akzent,#1a5276)]" />
          {txt('Nach Personen gliedern')}
        </label>
      )}

      {/* Gegliedert: je Person eine Zeile zum Auf- und Zuklappen, darin
          dieselben Spalten. Alle Zeilen scrollen gemeinsam seitlich,
          damit gleiche Spalten untereinander stehen; der Name bleibt
          dabei links stehen. */}
      {tab === 'offen' && gegliedert && (
        personenZeilen.every(z => z.person.eintraege.length === 0) && (filterTags.size > 0 || personenZeilen.length === 0) ? (
          <p className="text-sm text-gray-500 py-8 text-center">
            {filterTags.size > 0 ? txt('Keine offenen Aufgaben mit den gewählten Tags.') : txt('Keine offenen Tasks.')}
          </p>
        ) : (
          <BoardRahmen>
            <div className="flex flex-col gap-3">
              {personenZeilen.map(({ person, zellen }) => {
                const offen = !zeilenZu.has(person.id)
                const zielKey = `zeile:${person.id}`
                // Auf dem Namen abgelegt: übergeben, der Ordner bleibt
                const istZiel = nimmtAn(person.id)
                return (
                  <section key={person.id || 'niemand'} aria-label={person.name}>
                    <button
                      type="button"
                      aria-expanded={offen}
                      onClick={() => zeileUmschalten(person.id)}
                      onDragOver={istZiel ? e => {
                        e.preventDefault()
                        e.dataTransfer.dropEffect = 'move'
                        if (zielGruppe !== zielKey) setZielGruppe(zielKey)
                        if (einfuegen) setEinfuegen(null)
                      } : undefined}
                      onDrop={istZiel ? e => {
                        e.preventDefault()
                        const id = e.dataTransfer.getData('text/plain') || ziehtTaskId
                        setZiehtTaskId(null)
                        setZielGruppe(null)
                        setEinfuegen(null)
                        if (id) uebergebeAn(id, person.id, person.name)
                      } : undefined}
                      className={`sticky left-0 inline-flex items-center gap-2 max-w-[calc(100vw-2rem)] px-2 py-2 rounded-md border text-left hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--pm-akzent,#1a5276)] transition-colors ${istZiel && zielGruppe === zielKey ? 'border-[var(--pm-akzent,#1a5276)] ring-2 ring-[var(--pm-akzent,#1a5276)]/40' : istZiel ? 'border-dashed border-[var(--pm-akzent,#1a5276)]/60' : 'border-transparent'}`}
                    >
                      {offen ? <ChevronDown size={16} className="shrink-0 text-gray-400" /> : <ChevronRight size={16} className="shrink-0 text-gray-400" />}
                      <span className={`text-sm font-semibold truncate ${person.id ? 'text-gray-800' : 'text-gray-500'}`}>{person.name}</span>
                      <span className="shrink-0 text-xs text-gray-500 bg-gray-100 rounded-full px-2 py-0.5">{person.eintraege.length}</span>
                    </button>
                    {offen && (
                      <div className="flex items-start gap-3 sm:gap-4 mt-1">
                        {zellen.map(zelle => renderOrdnerSpalte(zelle, person))}
                      </div>
                    )}
                  </section>
                )
              })}
            </div>
          </BoardRahmen>
        )
      )}

      {tab === 'offen' && sicht === 'board' && !gegliedert && (
        <BoardRahmen>
          <div className="flex items-start gap-3 sm:gap-4">
            {ordnerSpalten.map(spalte => renderOrdnerSpalte(spalte))}
            {/* Neue Spalte = neuer Ordner */}
            {darfGestalten && (
              <button
                type="button"
                onClick={() => oeffneOrdnerVerwaltung()}
                className="w-[60vw] sm:w-56 shrink-0 rounded-lg border border-dashed border-gray-300 text-sm text-gray-500 hover:text-[var(--pm-akzent,#1a5276)] hover:border-[var(--pm-akzent,#1a5276)] px-3 py-3 inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <Plus size={15} /> {txt('Spalte hinzufügen')}
              </button>
            )}
          </div>
        </BoardRahmen>
      )}

      {tab === 'offen' && sicht === 'ordner' && (
        <div className="flex flex-col gap-3">
          {offeneAnzahl === 0 && folders.length === 0 && (
            <p className="text-sm text-gray-500 py-8 text-center">{txt('Keine offenen Tasks.')}</p>
          )}
          {filterTags.size > 0 && offeneGruppen.every(g => g.eintraege.length === 0) && (
            <p className="text-sm text-gray-500 py-8 text-center">{txt('Keine offenen Aufgaben mit den gewählten Tags.')}</p>
          )}
          {offeneGruppen.map(({ folder, eintraege }) => {
            // Bei aktivem Tag-Filter nur Gruppen mit Treffern zeigen
            if (filterTags.size > 0 && eintraege.length === 0) return null
            // Ohne angelegte Ordner bleibt die Liste flach wie bisher
            if (!folder && folders.length === 0) {
              return (
                <div key="flach" className="flex flex-col gap-2">
                  {eintraege.map(({ task, istKind }) => renderTaskRow(task, istKind))}
                </div>
              )
            }
            const key = folder?.id ?? 'ohne'
            const offen = !eingeklappt.has(key)
            const farbe = ordnerFarbKlassen(folder?.farbe)
            // Ablageziel, solange eine Aufgabe aus einer ANDEREN Gruppe gezogen wird
            const gezogen = ziehtTaskId ? tasks.find(t => t.id === ziehtTaskId) : null
            // Unter-Tasks wechseln den Ordner nur mit ihrem Mutter-Task
            const istZiel = !!gezogen && !gezogen.parent_task_id && (gezogen.folder_id ?? null) !== (folder?.id ?? null)
            return (
              <section
                key={key}
                onDragOver={istZiel ? e => {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  if (zielGruppe !== key) setZielGruppe(key)
                  if (einfuegen) setEinfuegen(null)
                } : undefined}
                onDrop={istZiel ? e => {
                  e.preventDefault()
                  const id = e.dataTransfer.getData('text/plain') || ziehtTaskId
                  setZiehtTaskId(null)
                  setZielGruppe(null)
                  setEinfuegen(null)
                  if (id) {
                    if (reihenfolgeAktiv) haengeAnOrdner(id, folder?.id ?? null)
                    else verschiebeInOrdner(id, folder?.id ?? null)
                  }
                } : undefined}
                className={`rounded-lg border bg-gray-50/70 overflow-hidden transition-shadow ${farbe ? `border-l-4 ${farbe.rand}` : ''} ${istZiel && zielGruppe === key ? 'border-[var(--pm-akzent,#1a5276)] ring-2 ring-[var(--pm-akzent,#1a5276)]/40' : istZiel ? 'border-dashed border-[var(--pm-akzent,#1a5276)]/60' : 'border-gray-200'}`}
              >
                <div className="flex items-center border-b border-gray-200 bg-white">
                  <button
                    onClick={() => toggleGruppe(key)}
                    aria-expanded={offen}
                    className="min-w-0 flex-1 flex items-center gap-2 px-3 sm:px-4 py-3 text-left hover:bg-gray-50 transition-colors"
                  >
                    {offen
                      ? <ChevronDown size={16} className="text-gray-400 shrink-0" />
                      : <ChevronRight size={16} className="text-gray-400 shrink-0" />}
                    <Folder size={15} className={`shrink-0 ${folder ? (farbe?.symbol ?? 'text-[var(--pm-akzent,#1a5276)]') : 'text-gray-400'}`} />
                    <span className={`text-sm font-semibold truncate ${folder ? 'text-gray-800' : 'text-gray-500'}`}>
                      {folder ? folder.name : txt('Ohne Ordner')}
                    </span>
                    <span className="ml-auto shrink-0 text-xs text-gray-500 bg-gray-100 rounded-full px-2 py-0.5">
                      {eintraege.length}
                    </span>
                  </button>
                  {darfTasksBearbeiten && (
                    <div className="flex items-center shrink-0 pr-1 sm:pr-2">
                      <button
                        title={txt('Aufgabe in diesem Ordner anlegen')}
                        onClick={() => {
                          setTaskForm({ ...emptyTaskForm, folder_id: folder?.id ?? '' })
                          setSubtaskParent(null)
                          setError('')
                          setTaskModalOpen(true)
                        }}
                        className="p-2.5 text-gray-400 hover:text-[var(--pm-akzent,#1a5276)] hover:bg-gray-100 rounded-md transition-colors"
                      >
                        <Plus size={16} />
                      </button>
                      {folder && (
                        <button
                          title={txt('Ordner bearbeiten (Name, Farbe)')}
                          onClick={() => oeffneOrdnerVerwaltung(folder)}
                          className="p-2.5 text-gray-400 hover:text-[var(--pm-akzent,#1a5276)] hover:bg-gray-100 rounded-md transition-colors"
                        >
                          <Pencil size={15} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {offen && (
                  <div className="flex flex-col gap-2 p-2 sm:p-3">
                    {eintraege.length === 0
                      ? <p className="text-xs text-gray-400 py-3 text-center">{istZiel ? txt('Hier ablegen') : folder ? txt('Keine offenen Aufgaben in diesem Ordner.') : txt('Keine offenen Aufgaben ohne Ordner.')}</p>
                      : eintraege.map(({ task, istKind }) => renderTaskRow(task, istKind))}
                  </div>
                )}
              </section>
            )
          })}
        </div>
      )}

      {tab === 'archiv' && (
        <div className="flex flex-col gap-2">
          <div className="relative mb-2">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={txt('Archiv durchsuchen (Titel, Beschreibung, Zuständiger) …')}
              className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-md text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
            />
          </div>
          {archivierteTasks.length === 0 && (
            <p className="text-sm text-gray-500 py-8 text-center">
              {search || filterTags.size > 0 ? txt('Keine archivierten Tasks gefunden.') : txt('Noch keine archivierten Tasks.')}
            </p>
          )}
          {archivierteTasks.map(t => renderTaskRow(t))}
        </div>
      )}

      {/* Neuer Task / Unter-Task */}
      <Modal
        open={taskModalOpen}
        onClose={() => { setSubtaskParent(null); setNeuePrivate([]); setTaskModalOpen(false) }}
        title={subtaskParent ? txt('Neuer Unter-Task') : txt('Neuer Task')}
        size="lg"
        nurMitKnopf
        footer={
          <>
            <Button variant="ghost" onClick={() => { setNeuePrivate([]); setTaskModalOpen(false) }}>{txt('Abbrechen')}</Button>
            {/* Mehrere am Stück erfassen, ohne jedes Mal zurück zum
                Mutter-Task oder zur Liste */}
            <Button variant="outline" onClick={() => handleCreateTask(true)} disabled={loading}>
              {subtaskParent ? txt('Anlegen & weiterer Unter-Task') : txt('Anlegen & weiterer Task')}
            </Button>
            <Button onClick={() => handleCreateTask(false)} loading={loading}>{txt('Task anlegen')}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-4" onKeyDown={enterSpeichert(() => handleCreateTask(false), loading)}>
          {error && <p className="text-sm text-red-600">{error}</p>}
          {subtaskParent && (
            <p className="text-sm text-gray-600 bg-[var(--pm-akzent-hell,#eaf2f8)] rounded-md px-3 py-2">
              {einsetzen(
                txt('Wird als Unter-Task von {0} angelegt. Der Mutter-Task kann erst geschlossen werden, wenn alle Unter-Tasks geschlossen sind.'),
                <strong key="titel">{txt('«{0}»', subtaskParent.titel)}</strong>,
              )}
            </p>
          )}
          <Input
            ref={titelRef}
            autoFocus
            label={txt('Titel *')}
            className="text-base sm:text-sm"
            value={taskForm.titel}
            onChange={e => setTaskForm(f => ({ ...f, titel: e.target.value }))}
          />
          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium text-gray-700">{txt('Beschreibung')}</label>
            <textarea
              value={taskForm.beschreibung}
              onChange={e => setTaskForm(f => ({ ...f, beschreibung: e.target.value }))}
              rows={3}
              className="w-full px-3 py-2 border border-gray-300 rounded-md text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex flex-col gap-1">
              <label className="text-sm font-medium text-gray-700">{txt('Zuständig')}</label>
              {istEigenesProjekt ? (
                <p className="px-3 py-2 text-sm text-gray-500 bg-gray-50 border border-gray-200 rounded-md">
                  {txt('Du selbst — im eigenen Projekt ist jede Aufgabe dir zugewiesen.')}
                </p>
              ) : (
                <select
                  value={taskForm.assignee_id}
                  onChange={e => setTaskForm(f => ({ ...f, assignee_id: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-base sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
                >
                  <option value="">{txt('Nicht zugewiesen')}</option>
                  {zustaendigeZurWahl(null).map(m => <option key={m.id} value={m.id}>{personMitHerkunft(m, txt)}</option>)}
                </select>
              )}
              {externHinweis(taskForm.assignee_id)}
            </div>
            <Input
              label={txt('Fertigstellungsdatum')}
              helpText={txt('Freiwillig. Ohne Datum gilt die Aufgabe als fällig.')}
              className="text-base sm:text-sm"
              type="date"
              value={taskForm.due_date}
              onChange={e => setTaskForm(f => ({ ...f, due_date: e.target.value }))}
            />
          </div>
          {!subtaskParent && (
            <div className="flex flex-col gap-1">
              <label className="text-sm font-medium text-gray-700">{txt('Wiederholung')}</label>
              <select
                value={taskForm.wiederholung}
                onChange={e => setTaskForm(f => ({ ...f, wiederholung: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-md text-base sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
              >
                <option value="">{txt('Keine')}</option>
                <option value="woechentlich">{txt('Jede Woche am gleichen Tag')}</option>
                <option value="monatlich">{txt('Jeden Monat am gleichen Tag')}</option>
                <option value="jaehrlich">{txt('Jedes Jahr am gleichen Tag')}</option>
              </select>
              <p className="text-xs text-gray-500">{txt('Beim Schliessen wird automatisch der Folge-Task mit der nächsten Fälligkeit erstellt.')}</p>
            </div>
          )}
          {!subtaskParent && folders.length > 0 && (
            <div className="flex flex-col gap-1">
              <label className="text-sm font-medium text-gray-700">{txt('Ordner')}</label>
              <select
                value={taskForm.folder_id}
                onChange={e => setTaskForm(f => ({ ...f, folder_id: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-md text-base sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
              >
                <option value="">{txt('Ohne Ordner')}</option>
                {folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </div>
          )}
          {subtaskParent && subtaskParent.folder_id && (
            <p className="text-xs text-gray-500">
              {txt('Der Unter-Task liegt im Ordner «{0}» des Mutter-Tasks.', folders.find(f => f.id === subtaskParent.folder_id)?.name ?? txt('Unbekannt'))}
            </p>
          )}
          {tags.length === 0 && !istEigenesProjekt && !externSicht && (
            <p className="text-xs text-gray-500">
              {txt('Für diese Firma gibt es noch keine Tags. Anlegen kann sie die Projektverwaltung (Knopf «Tags» im Projekt); zuweisen kann sie danach jedes Projektmitglied.')}
            </p>
          )}
          {/* Tags der Firma — Mehrfachauswahl */}
          {tags.length > 0 && (
            <div className="flex flex-col gap-1">
              <label className="text-sm font-medium text-gray-700">{txt('Tags')}</label>
              <TagAuswahl tags={tags} gewaehlt={taskForm.tag_ids} onUmschalten={id => toggleFormTag(id, 'neu')} txt={txt} />
              <p className="text-xs text-gray-500">{txt('Mehrfachauswahl möglich. Tags gelten für alle Projekte von {0}.', project.company?.name ?? txt('dieser Firma'))}</p>
            </div>
          )}
          <PrivateTagWahl
            privat={privat}
            gewaehlt={neuePrivate}
            onUmschalten={id => setNeuePrivate(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))}
            onVerwalten={() => setPrivatDialogOffen(true)}
            txt={txt}
          />
          {/* Vertraulich — im eigenen Projekt sinnlos (dort sieht ohnehin
              niemand sonst etwas), bei Unter-Tasks vom Mutter-Task geerbt */}
          {!istEigenesProjekt && (subtaskParent
            ? subtaskParent.vertraulich && (
                <p className="inline-flex items-center gap-1.5 text-xs text-amber-800 bg-amber-50 rounded-md px-3 py-2">
                  <Lock size={13} className="shrink-0" />
                  {txt('Vertraulich wie der Mutter-Task — sichtbar nur für die Beteiligten des Mutter-Tasks und dieses Unter-Tasks.')}
                </p>
              )
            : !externSicht && vertraulichSchalter(taskForm.vertraulich, an => setTaskForm(f => ({ ...f, vertraulich: an }))))}
        </div>
      </Modal>

      {/* Task-Detail */}
      <Modal
        open={!!detailTask}
        onClose={detailSchliessen}
        title={detailTask?.status === 'geschlossen' ? txt('Task (archiviert)') : txt('Task')}
        size="xl"
        // Archiviert oder nur lesbar: nichts zu verlieren ausser einer
        // Notiz, und nach der fragt detailSchliessen
        nurMitKnopf={detailBearbeitbar}
        footer={
          detailTask ? (
            <>
              {/* Im eigenen Projekt gibt es keinen Verwalter, der
                  aufräumen könnte — dort darf die Person selbst
                  löschen (Policy tasks_delete_eigen) */}
              {(isManager || istEigenesProjekt) && (
                <Button variant="danger" onClick={handleDeleteTask} loading={loading} className="sm:mr-auto">
                  <Trash2 size={14} /> {txt('Löschen')}
                </Button>
              )}
              {!darfStatus ? null : detailTask.status === 'offen' ? (
                <>
                  {detailBearbeitbar && <Button variant="ghost" onClick={detailSchliessen}>{txt('Abbrechen')}</Button>}
                  <Button
                    variant="secondary"
                    onClick={handleClose}
                    loading={loading}
                    disabled={detailOffeneKinder > 0}
                    title={detailOffeneKinder > 0 ? txt('Erst möglich, wenn alle Unter-Tasks geschlossen sind ({0} offen)', detailOffeneKinder) : undefined}
                  >
                    <CheckCircle2 size={15} />{txt('Schliessen')}<span className="hidden sm:inline">&nbsp;{txt('& archivieren')}</span>
                  </Button>
                  {darfInhalt && <Button onClick={handleSaveDetail} loading={loading}>{txt('Speichern')}</Button>}
                </>
              ) : (
                <Button variant="secondary" onClick={handleReactivate} loading={loading}>
                  <RotateCcw size={15} /> {txt('Reaktivieren')}
                </Button>
              )}
            </>
          ) : undefined
        }
      >
        {detailTask && (
          <div
            className="flex flex-col gap-4"
            onKeyDown={detailTask.status === 'offen' && darfInhalt ? enterSpeichert(handleSaveDetail, loading || noteSaving !== '') : undefined}
          >
            {error && <p className="text-sm text-red-600">{error}</p>}
            {detailHinweis && (
              <p role="status" className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                {detailHinweis === 'weg'
                  ? txt('Diese Aufgabe wurde inzwischen gelöscht oder verschoben, oder du hast keinen Zugriff mehr. Änderungen lassen sich nicht mehr speichern.')
                  : detailHinweis === 'geschlossen'
                    ? txt('Diese Aufgabe wurde inzwischen von jemand anderem geschlossen.')
                    : txt('Diese Aufgabe wurde inzwischen von jemand anderem wieder geöffnet.')}
              </p>
            )}
            {offeneKonflikte.length > 0 && detailTask.status === 'offen' && darfInhalt && (
              <div role="status" className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2 flex flex-col gap-2">
                <p>{txt('Jemand anderes hat diese Aufgabe inzwischen auch geändert. Beim Speichern gilt deine Eingabe.')}</p>
                <ul className="flex flex-col gap-1">
                  {offeneKonflikte.map(feld => (
                    <li key={feld} className="break-words whitespace-pre-wrap max-h-32 overflow-y-auto">
                      <strong>{konfliktFelder[feld]}:</strong> {konfliktWert(feld)}
                    </li>
                  ))}
                </ul>
                <button type="button" onClick={uebernehmeAndere} className="self-start font-semibold underline">
                  {txt('Diese Werte übernehmen')}
                </button>
              </div>
            )}
            {detailTask.vertraulich && (
              <p className="self-start inline-flex items-center gap-1.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-full px-2.5 py-1">
                <Lock size={12} />
                {detailTask.parent_task_id
                  ? txt('Vertraulich wie der Mutter-Task — nur für Beteiligte sichtbar')
                  : txt('Vertraulich — nur für Beteiligte sichtbar')}
              </p>
            )}
            {detailMutter && (
              <button
                type="button"
                onClick={() => openDetail(detailMutter)}
                className="self-start inline-flex items-center gap-1 text-xs text-[var(--pm-akzent,#1a5276)] bg-[var(--pm-akzent-hell,#eaf2f8)] rounded-full px-2.5 py-1 hover:bg-[var(--pm-akzent-mittel,#d4e6f1)] transition-colors"
              >
                {txt('Unter-Task von «{0}»', detailMutter.titel)}
              </button>
            )}
            {/* Den Mutter-Task sieht diese Person nicht — nur seinen Titel */}
            {!detailMutter && detailTask.parent_task_id && mutterTitel[detailTask.parent_task_id] && (
              <p className="self-start text-xs text-gray-600 bg-gray-100 rounded-full px-2.5 py-1">
                {txt('Unter-Task von «{0}»', mutterTitel[detailTask.parent_task_id])}
              </p>
            )}
            {detailOffeneKinder > 0 && detailTask.status === 'offen' && (
              <p className="text-xs text-amber-700 bg-amber-50 rounded-md px-3 py-2">
                {txt('Dieser Task kann erst geschlossen werden, wenn alle Unter-Tasks geschlossen sind ({0} noch offen).', detailOffeneKinder)}
              </p>
            )}
            {detailTask.status === 'offen' && darfInhalt ? (
              <>
                <Input
                  label={txt('Titel *')}
                  className="text-base sm:text-sm"
                  value={detailForm.titel}
                  onChange={e => setDetailForm(f => ({ ...f, titel: e.target.value }))}
                />
                <div className="flex flex-col gap-1">
                  <label className="text-sm font-medium text-gray-700">{txt('Beschreibung')}</label>
                  <textarea
                    value={detailForm.beschreibung}
                    onChange={e => setDetailForm(f => ({ ...f, beschreibung: e.target.value }))}
                    rows={3}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
                  />
                  <LinksAusText text={detailForm.beschreibung} />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="flex flex-col gap-1">
                    <label className="text-sm font-medium text-gray-700">{txt('Zuständig')}</label>
                    {istEigenesProjekt ? (
                      <p className="px-3 py-2 text-sm text-gray-500 bg-gray-50 border border-gray-200 rounded-md">
                        {txt('Du selbst — im eigenen Projekt ist jede Aufgabe dir zugewiesen.')}
                      </p>
                    ) : (
                      <select
                        value={detailForm.assignee_id}
                        onChange={e => setDetailForm(f => ({ ...f, assignee_id: e.target.value }))}
                        className="w-full px-3 py-2 border border-gray-300 rounded-md text-base sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
                      >
                        <option value="">{txt('Nicht zugewiesen')}</option>
                        {zustaendigeZurWahl(detailTask).map(m => <option key={m.id} value={m.id}>{personMitHerkunft(m, txt)}</option>)}
                      </select>
                    )}
                    {externHinweis(detailForm.assignee_id)}
                  </div>
                  <Input
                    label={txt('Fertigstellungsdatum')}
                    helpText={txt('Freiwillig. Ohne Datum gilt die Aufgabe als fällig.')}
                    className="text-base sm:text-sm"
                    type="date"
                    value={detailForm.due_date}
                    onChange={e => setDetailForm(f => ({ ...f, due_date: e.target.value }))}
                  />
                </div>
                {!detailTask.parent_task_id && (
                  <div className="flex flex-col gap-1">
                    <label className="text-sm font-medium text-gray-700">{txt('Wiederholung')}</label>
                    <select
                      value={detailForm.wiederholung}
                      onChange={e => setDetailForm(f => ({ ...f, wiederholung: e.target.value }))}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md text-base sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
                    >
                      <option value="">{txt('Keine')}</option>
                      <option value="woechentlich">{txt('Jede Woche am gleichen Tag')}</option>
                      <option value="monatlich">{txt('Jeden Monat am gleichen Tag')}</option>
                      <option value="jaehrlich">{txt('Jedes Jahr am gleichen Tag')}</option>
                    </select>
                    <p className="text-xs text-gray-500">{txt('Beim Schliessen wird automatisch der Folge-Task mit der nächsten Fälligkeit erstellt.')}</p>
                  </div>
                )}
                {!detailTask.parent_task_id && folders.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <label className="text-sm font-medium text-gray-700">{txt('Ordner')}</label>
                    <select
                      value={detailForm.project_id !== detailTask.project_id ? '' : detailForm.folder_id}
                      onChange={e => setDetailForm(f => ({ ...f, folder_id: e.target.value }))}
                      disabled={detailForm.project_id !== detailTask.project_id}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md text-base sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)] disabled:bg-gray-50 disabled:text-gray-400"
                    >
                      <option value="">{txt('Ohne Ordner')}</option>
                      {folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
                    </select>
                    {detailForm.project_id !== detailTask.project_id
                      ? <p className="text-xs text-amber-700">{txt('Ordner gehören zu einem Projekt — beim Umhängen fällt die Zuordnung weg.')}</p>
                      : detailKinder.length > 0
                        ? <p className="text-xs text-gray-500">{txt('Die Unter-Tasks ziehen in denselben Ordner mit.')}</p>
                        : null}
                  </div>
                )}
                {detailTask.parent_task_id && detailTask.folder_id && (
                  <p className="text-xs text-gray-500">
                    {txt('Ordner: «{0}» — Unter-Tasks folgen dem Ordner des Mutter-Tasks.', folders.find(f => f.id === detailTask.folder_id)?.name ?? txt('Unbekannt'))}
                  </p>
                )}
                {tags.length === 0 && !istEigenesProjekt && !externSicht && (
                  <p className="text-xs text-gray-500">
                    {txt('Für diese Firma gibt es noch keine Tags. Anlegen kann sie die Projektverwaltung (Knopf «Tags» im Projekt); zuweisen kann sie danach jedes Projektmitglied.')}
                  </p>
                )}
{/* Tags der Firma — Mehrfachauswahl */}
                {tags.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <label className="text-sm font-medium text-gray-700">{txt('Tags')}</label>
                    {/* Beim Wechsel in eine andere Firma fallen die Tags weg */}
                    <div className={detailFirmenwechsel ? 'opacity-40' : ''}>
                      <TagAuswahl
                        tags={tags}
                        gewaehlt={detailFirmenwechsel ? [] : detailForm.tag_ids}
                        onUmschalten={id => toggleFormTag(id, 'detail')}
                        gesperrt={detailFirmenwechsel}
                        txt={txt}
                      />
                    </div>
                    {detailFirmenwechsel
                      ? detailZielProjekt?.company_name
                        ? <p className="text-xs text-amber-700">{txt('Tags gelten pro Firma — beim Wechsel zu «{0}» fallen sie weg.', detailZielProjekt.company_name)}</p>
                        : <p className="text-xs text-amber-700">{txt('Tags gelten pro Firma — im eigenen Projekt fallen sie weg.')}</p>
                      : <p className="text-xs text-gray-500">{txt('Mehrfachauswahl möglich. Tags gelten für alle Projekte von {0}.', project.company?.name ?? txt('dieser Firma'))}</p>}
                  </div>
                )}
                {/* Umhängen — Unter-Tasks ziehen mit dem Mutter-Task mit
                    und lassen sich nicht einzeln verschieben */}
                {!detailTask.parent_task_id && detailMoveZiele.length > 1 && (
                  <div className="flex flex-col gap-1">
                    <label className="text-sm font-medium text-gray-700">{txt('Projekt')}</label>
                    <select
                      value={detailForm.project_id}
                      onChange={e => setDetailForm(f => ({ ...f, project_id: e.target.value }))}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md text-base sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
                    >
                      {detailMoveZiele.map(p => (
                        <option key={p.id} value={p.id}>
                          {istPersoenlich(p)
                            ? txt('Eigene Tasks')
                            : p.company_name ? `${p.company_name} — ${p.name}` : p.name}
                        </option>
                      ))}
                    </select>
                    {detailForm.project_id !== detailTask.project_id ? (
                      <p className="text-xs text-amber-700">
                        {txt(detailKinder.length > 0 ? 'Beim Speichern wird die Aufgabe umgehängt — die Unter-Tasks ziehen mit.' : 'Beim Speichern wird die Aufgabe umgehängt.')}
                        {' '}
                        {detailZielProjekt && istPersoenlich(detailZielProjekt)
                          ? txt('Im eigenen Projekt fällt sie dir selbst zu.')
                          : txt('Der Zuständige muss im Zielprojekt Mitglied sein.')}
                      </p>
                    ) : (
                      <p className="text-xs text-gray-500">{txt('Zum Umhängen ein anderes Projekt wählen (nur Projekte, in denen du Mitglied bist).')}</p>
                    )}
                  </div>
                )}
                {!istEigenesProjekt && !externSicht && !detailTask.parent_task_id &&
                  (darfAbschirmen || detailTask.vertraulich) &&
                  vertraulichSchalter(detailForm.vertraulich, an => setDetailForm(f => ({ ...f, vertraulich: an })), detailKinder.length > 0)}
              </>
            ) : (
              <div className="text-sm text-gray-700">
                <div className="font-semibold text-gray-800 text-base">{detailTask.titel}</div>
                {tagsVonTask(detailTask.tags, tags).length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 mt-1.5">
                    {tagsVonTask(detailTask.tags, tags).map(t => (
                      <TagChip key={t.id} name={t.name} farbe={t.farbe} />
                    ))}
                  </div>
                )}
                {detailTask.beschreibung && <TextMitLinks text={detailTask.beschreibung} className="mt-1 whitespace-pre-wrap" />}
                <div className="flex flex-wrap gap-4 mt-3 text-xs text-gray-500">
                  <span>{hatFaelligkeit(detailTask.due_date) ? <>{txt('Fällig:')} {formatDate(detailTask.due_date)}</> : txt('Ohne Fälligkeitsdatum')}</span>
                  <span>{txt('Zuständig: {0}', detailTask.assignee?.full_name ?? txt('Nicht zugewiesen'))}</span>
                  {detailTask.folder_id && (
                    <span>{txt('Ordner: {0}', folders.find(f => f.id === detailTask.folder_id)?.name ?? txt('Unbekannt'))}</span>
                  )}
                  {detailTask.closed_at && <span>{txt('Geschlossen: {0}', formatDate(detailTask.closed_at))}</span>}
                </div>
              </div>
            )}

            {/* Private Tags — auch an Aufgaben, die man nur lesen darf */}
            <PrivateTagWahl
              privat={privat}
              gewaehlt={privatVonTask(detailTask.id).map(t => t.id)}
              onUmschalten={id => void privat.umschalten(detailTask.id, id)}
              onVerwalten={() => setPrivatDialogOffen(true)}
              sofort
              txt={txt}
            />

            {/* Unter-Tasks (nur bei Mutter-Tasks) */}
            {!detailTask.parent_task_id && (detailKinder.length > 0 || (darfNotieren && detailTask.status === 'offen')) && (
              <div className="border-t border-gray-100 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <h4 className="text-sm font-semibold text-gray-700">
                    {txt('Unter-Tasks')}{detailKinder.length > 0 && txt(' ({0}/{1} erledigt)', detailKinder.length - detailOffeneKinder, detailKinder.length)}
                  </h4>
                  {darfNotieren && detailTask.status === 'offen' && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setSubtaskParent(detailTask)
                        setTaskForm(emptyTaskForm)
                        setDetailTask(null)
                        setError('')
                        setTaskModalOpen(true)
                      }}
                    >
                      <Plus size={14} /> {txt('Unter-Task anlegen')}
                    </Button>
                  )}
                </div>
                <div className="flex flex-col gap-1">
                  {detailKinder
                    .sort(nachFaelligkeit)
                    .map(kind => (
                      <button
                        key={kind.id}
                        type="button"
                        onClick={() => openDetail(kind)}
                        className="flex items-center justify-between gap-2 text-left text-sm bg-gray-50 hover:bg-gray-100 rounded-md px-3 py-2.5 transition-colors"
                      >
                        <span className={`min-w-0 flex-1 truncate ${kind.status === 'geschlossen' ? 'text-gray-400 line-through' : 'text-gray-800'}`}>
                          {kind.titel}
                        </span>
                        <span className="flex items-center gap-2 shrink-0 text-xs text-gray-500">
                          {hatFaelligkeit(kind.due_date) ? formatDate(kind.due_date) : txt('ohne Datum')}
                          {kind.status === 'geschlossen'
                            ? <CheckCircle2 size={14} className="text-green-600" />
                            : istUeberfaellig(kind)
                              ? <Badge variant="danger">{txt('Überfällig')}</Badge>
                              : null}
                        </span>
                      </button>
                    ))}
                </div>
              </div>
            )}

            {/* Notizen — chronologisch, mit Autor */}
            <div ref={notesRef} className="border-t border-gray-100 pt-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 mb-2">
                <h4 className="text-sm font-semibold text-gray-700">{txt('Notizen')}</h4>
                {(watchers.length > 0 || detailTask.assignee || detailErsteller) && (
                  <div className="flex flex-wrap items-center gap-1 text-xs text-gray-500">
                    <Bell size={12} />
                    <span className="mr-0.5">{txt('wird informiert:')}</span>
                    {detailTask.assignee && (
                      <span
                        className="inline-flex items-center gap-1 bg-gray-100 text-gray-600 rounded-full px-2 py-0.5"
                        title={txt('Der Verantwortliche wird bei jeder Notiz automatisch informiert')}
                      >
                        {txt('{0} (verantwortlich)', detailTask.assignee.full_name)}
                      </span>
                    )}
                    {detailErsteller && (
                      <span
                        className="inline-flex items-center gap-1 bg-gray-100 text-gray-600 rounded-full px-2 py-0.5"
                        title={txt('Der Ersteller der Aufgabe wird bei jeder Notiz automatisch informiert')}
                      >
                        {txt('{0} (Ersteller)', detailErsteller.full_name)}
                      </span>
                    )}
                    {watchers.filter(w => w.profile_id !== detailTask.assignee_id && w.profile_id !== detailTask.created_by).map(w => (
                      <span key={w.profile_id} className="inline-flex items-center gap-1 bg-[var(--pm-akzent-hell,#eaf2f8)] text-[var(--pm-akzent,#1a5276)] rounded-full pl-2 pr-1 py-0.5">
                        {w.profile?.full_name ?? txt('Unbekannt')}
                        {darfTasksBearbeiten && darfAbschirmen && (!externSicht || w.profile_id === userId) && (
                          <button
                            type="button"
                            title={txt('Nicht mehr informieren')}
                            onClick={() => handleRemoveWatcher(w.profile_id)}
                            className="hover:bg-[var(--pm-akzent-mittel,#d4e6f1)] rounded-full p-0.5"
                          >
                            <X size={11} />
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              {notesLoading && <p className="text-sm text-gray-400">{txt('Lade Notizen …')}</p>}
              {!notesLoading && notes.length === 0 && <p className="text-sm text-gray-400">{txt('Noch keine Notizen.')}</p>}
              <div className="flex flex-col gap-2">
                {notes.map(note => (
                  <div key={note.id} className="bg-gray-50 rounded-md px-3 py-2">
                    <div className="text-xs text-gray-500 mb-0.5">
                      <span className="font-medium text-gray-700">{note.author?.full_name ?? txt('Unbekannt')}</span>
                      {' — '}
                      {new Date(note.created_at).toLocaleString('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </div>
                    <TextMitLinks text={note.text} className="text-sm text-gray-800 whitespace-pre-wrap" />
                    {note.file_path && (
                      <button
                        type="button"
                        onClick={() => handleOpenAttachment(note)}
                        className="inline-flex items-center gap-1 mt-1.5 text-xs text-[var(--pm-akzent,#1a5276)] hover:underline"
                      >
                        <Paperclip size={12} />
                        {note.file_name ?? txt('Anhang')}
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {darfNotieren && (
                <div className="flex flex-col gap-2 mt-3">
                  <textarea
                    value={noteText}
                    onChange={e => setNoteText(e.target.value)}
                    // Strg/⌘ + Enter fügt an; Enter allein bleibt ein Zeilenumbruch
                    onKeyDown={e => {
                      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && notizAngefangen && noteSaving === '') {
                        e.preventDefault()
                        e.stopPropagation()
                        handleAddNote(false)
                      }
                    }}
                    rows={2}
                    placeholder={txt('Notiz hinzufügen …')}
                    className="w-full px-3 py-2 border border-gray-300 rounded-md text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
                  />
                  {notizAngefangen && detailTask.status === 'offen' && darfInhalt && (
                    <p className="text-xs text-gray-500">{txt('Wird auch mit «Speichern» angefügt.')}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 text-xs text-gray-600 border border-gray-300 rounded-md px-2.5 py-2.5 sm:py-1.5 cursor-pointer hover:bg-gray-50">
                      <Paperclip size={13} />
                      <span className="max-w-32 sm:max-w-40 truncate">{noteFile ? noteFile.name : txt('Datei anfügen')}</span>
                      <input
                        ref={fileInputRef}
                        type="file"
                        className="hidden"
                        onChange={e => {
                          const f = e.target.files?.[0] ?? null
                          if (f && f.size > MAX_UPLOAD_BYTES) {
                            setError(txt('Datei ist zu gross (max. 10 MB).'))
                            e.target.value = ''
                            return
                          }
                          setNoteFile(f)
                        }}
                      />
                    </label>
                    {noteFile && (
                      <button
                        type="button"
                        title={txt('Datei entfernen')}
                        onClick={() => { setNoteFile(null); if (fileInputRef.current) fileInputRef.current.value = '' }}
                        className="text-gray-400 hover:text-gray-600 p-2 -m-1"
                      >
                        <X size={14} />
                      </button>
                    )}
                    {/* Im eigenen Projekt gibt es niemanden zu
                        informieren — die Auswahl entfällt */}
                    {!istEigenesProjekt && (
                      <select
                        value={informId}
                        onChange={e => setInformId(e.target.value)}
                        className="min-w-0 flex-1 sm:flex-none text-base sm:text-xs border border-gray-300 rounded-md px-2 py-2 sm:py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
                        title={txt('Diese Person wird über die Notiz informiert und bleibt für künftige Notizen dieses Tasks gespeichert')}
                      >
                        <option value="">{txt('Person informieren …')}</option>
                        {memberOptions
                          // Externe holen nur interne Personen dazu
                          .filter(m => !(externSicht && m.extern) && m.id !== userId && m.id !== detailTask.assignee_id && m.id !== detailTask.created_by && !watchers.some(w => w.profile_id === m.id))
                          .map(m => <option key={m.id} value={m.id}>{personMitHerkunft(m, txt)}</option>)}
                      </select>
                    )}
                    {externHinweis(informId)}
                    {/* Auf dem Handy untereinander — wie in der
                        Modal-Fusszeile steht die weitergehende
                        Aktion zuletzt und damit unten */}
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto sm:ml-auto">
                      <Button
                        size="sm"
                        onClick={() => handleAddNote(false)}
                        loading={noteSaving === 'notiz'}
                        disabled={!notizAngefangen || noteSaving !== ''}
                        className="w-full sm:w-auto py-2.5 sm:py-1.5"
                      >
                        {txt('Anfügen')}
                      </Button>
                      {/* Schlussnotiz — der häufige Fall: die letzte
                          Notiz erledigt die Aufgabe gleich mit. Eine
                          einzige Mail meldet beides. */}
                      {detailTask.status === 'offen' && darfStatus && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => handleAddNote(true)}
                          loading={noteSaving === 'abschluss'}
                          disabled={!notizAngefangen || noteSaving !== '' || detailOffeneKinder > 0}
                          title={detailOffeneKinder > 0
                            ? txt('Erst möglich, wenn alle Unter-Tasks geschlossen sind ({0} offen)', detailOffeneKinder)
                            : txt('Notiz anfügen, alle Beteiligten informieren und die Aufgabe schliessen')}
                          className="w-full sm:w-auto py-2.5 sm:py-1.5 whitespace-nowrap"
                        >
                          <CheckCircle2 size={14} />{txt('Anfügen & schliessen')}
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Ordner verwalten — anlegen, umbenennen, sortieren, löschen.
          Löschen ist nur bei Ordnern ohne offene Aufgaben möglich
          (der DB-Trigger erzwingt das zusätzlich serverseitig). */}
      <Modal
        open={folderModalOpen}
        onClose={() => { setEditFolderId(null); setFolderError(''); setFolderModalOpen(false) }}
        title={txt('Ordner verwalten')}
        size="lg"
      >
        <p className="text-xs text-gray-500 mb-3">
          {txt('Ordner gliedern die Aufgaben dieses Projekts. Jede Aufgabe kann einem Ordner zugewiesen werden und erscheint dann in dessen Gruppe; Unter-Tasks folgen automatisch dem Ordner ihres Mutter-Tasks. In der Ansicht «Board» ist jeder Ordner eine Spalte; in Liste und Board lässt sich eine Aufgabe mit der Maus in einen anderen Ordner ziehen. Löschen ist erst möglich, wenn keine offenen Aufgaben mehr im Ordner liegen.')}
        </p>
        {folderError && <p className="text-sm text-red-600 mb-3">{folderError}</p>}

        <div className="border border-gray-200 rounded-md divide-y divide-gray-100 mb-5">
          {folders.length === 0 && (
            <p className="px-3 py-3 text-sm text-gray-400">{txt('Noch keine Ordner angelegt.')}</p>
          )}
          {folders.map((f, i) => {
            const offen = offeneImOrdner(f.id)
            const gesamt = gesamtImOrdner(f.id)
            return (
              <div key={f.id} className="px-3 py-2">
                {editFolderId === f.id ? (
                  <div className="flex flex-col gap-2">
                    <input
                      value={editFolderName}
                      onChange={e => setEditFolderName(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') handleRenameFolder(f.id) }}
                      autoFocus
                      maxLength={100}
                      className="min-w-0 flex-1 px-3 py-2 border border-gray-300 rounded-md text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
                    />
                    {renderOrdnerFarbwahl(editFolderFarbe, setEditFolderFarbe)}
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        onClick={() => handleRenameFolder(f.id)}
                        loading={folderBusyId === f.id}
                        disabled={!editFolderName.trim()}
                        className="flex-1 sm:flex-none py-2.5 sm:py-1.5 whitespace-nowrap"
                      >
                        {txt('Speichern')}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setEditFolderId(null)} className="flex-1 sm:flex-none py-2.5 sm:py-1.5 whitespace-nowrap">
                        {txt('Abbrechen')}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <Folder size={15} className={`shrink-0 ${ordnerFarbKlassen(f.farbe)?.symbol ?? 'text-[var(--pm-akzent,#1a5276)]'}`} />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm text-gray-800 truncate">{f.name}</div>
                      <div className="text-xs text-gray-400">
                        {txt('{0} offen', offen)}{gesamt > offen ? txt(' · {0} archiviert', gesamt - offen) : ''}
                      </div>
                    </div>
                    <div className="flex items-center shrink-0">
                      <button
                        title={txt('Nach oben')}
                        disabled={i === 0}
                        onClick={() => handleMoveFolder(i, -1)}
                        className="p-2.5 text-gray-400 hover:text-gray-700 disabled:opacity-25 disabled:hover:text-gray-400 transition-colors"
                      >
                        <ArrowUp size={15} />
                      </button>
                      <button
                        title={txt('Nach unten')}
                        disabled={i === folders.length - 1}
                        onClick={() => handleMoveFolder(i, 1)}
                        className="p-2.5 text-gray-400 hover:text-gray-700 disabled:opacity-25 disabled:hover:text-gray-400 transition-colors"
                      >
                        <ArrowDown size={15} />
                      </button>
                      <button
                        title={txt('Name und Farbe ändern')}
                        onClick={() => { setFolderError(''); setEditFolderId(f.id); setEditFolderName(f.name); setEditFolderFarbe(alsFarbe(f.farbe)) }}
                        className="p-2.5 text-gray-400 hover:text-[var(--pm-akzent,#1a5276)] transition-colors"
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        title={offen > 0 ? txt('Nicht möglich — {0} offene Aufgabe(n) im Ordner', offen) : txt('Ordner löschen')}
                        disabled={offen > 0 || folderBusyId === f.id}
                        onClick={() => handleDeleteFolder(f)}
                        className="p-2.5 text-gray-400 hover:text-red-600 disabled:opacity-25 disabled:hover:text-gray-400 transition-colors"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>

        <h4 className="text-sm font-semibold text-gray-700 mb-2">{txt('Neuer Ordner')}</h4>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            value={neuerFolderName}
            onChange={e => setNeuerFolderName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') handleCreateFolder() }}
            placeholder={txt('z. B. Konzept, Umsetzung, Abnahme')}
            maxLength={100}
            className="min-w-0 flex-1 px-3 py-2 border border-gray-300 rounded-md text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
          />
          <Button
            onClick={handleCreateFolder}
            loading={folderBusyId === 'neu'}
            disabled={!neuerFolderName.trim()}
            className="shrink-0 py-2.5 sm:py-2"
          >
            <Plus size={16} /> {txt('Anlegen')}
          </Button>
        </div>
        <div className="mt-2">{renderOrdnerFarbwahl(neuerFolderFarbe, setNeuerFolderFarbe)}</div>
      </Modal>

      {/* Tags verwalten (nur Verwalter) — Tags gehören zur FIRMA,
          nicht zum Projekt: Änderungen wirken in allen Projekten
          dieses Mandanten. */}
      <Modal
        open={tagModalOpen}
        onClose={() => { setEditTagId(null); setTagError(''); setTagModalOpen(false) }}
        title={txt('Tags — {0}', project.company?.name ?? txt('Firma'))}
        size="lg"
      >
        <p className="text-xs text-gray-500 mb-3">
          {txt('Tags werden pro Firma gepflegt und stehen in allen Projekten von {0} zur Verfügung. Eine Aufgabe kann beliebig viele Tags tragen; über die Tag-Leiste lässt sich die Aufgabenliste danach filtern. Löschen entfernt den Tag aus allen Aufgaben der Firma — die Aufgaben selbst bleiben bestehen.', project.company?.name ?? txt('dieser Firma'))}
        </p>
        {tagError && <p className="text-sm text-red-600 mb-3">{tagError}</p>}

        <div className="border border-gray-200 rounded-md divide-y divide-gray-100 mb-5">
          {tags.length === 0 && (
            <p className="px-3 py-3 text-sm text-gray-400">{txt('Noch keine Tags angelegt.')}</p>
          )}
          {tags.map((t, i) => (
            <div key={t.id} className="px-3 py-2">
              {editTagId === t.id ? (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <input
                      value={editTagName}
                      onChange={e => setEditTagName(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') handleSaveTag(t.id) }}
                      autoFocus
                      maxLength={60}
                      className="min-w-0 flex-1 px-3 py-2 border border-gray-300 rounded-md text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
                    />
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        onClick={() => handleSaveTag(t.id)}
                        loading={tagBusyId === t.id}
                        disabled={!editTagName.trim()}
                        className="flex-1 sm:flex-none py-2.5 sm:py-1.5 whitespace-nowrap"
                      >
                        {txt('Speichern')}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setEditTagId(null)} className="flex-1 sm:flex-none py-2.5 sm:py-1.5 whitespace-nowrap">
                        {txt('Abbrechen')}
                      </Button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {TAG_FARBEN.map(f => (
                      <button key={f} type="button" onClick={() => setEditTagFarbe(f)} title={farbLabels[f]}>
                        <TagChip
                          name={farbLabels[f]}
                          farbe={f}
                          aktiv={editTagFarbe === f}
                          className={editTagFarbe === f ? '' : TAG_CHIP_WAEHLBAR}
                        />
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <TagChip name={t.name} farbe={t.farbe} size="sm" />
                    <div className="text-xs text-gray-400 mt-1">
                      {txt(tagVerwendung(t.id) === 1 ? '{0} Aufgabe in diesem Projekt' : '{0} Aufgaben in diesem Projekt', tagVerwendung(t.id))}
                    </div>
                  </div>
                  <div className="flex items-center shrink-0">
                    <button
                      title={txt('Nach oben')}
                      disabled={i === 0}
                      onClick={() => handleMoveTag(i, -1)}
                      className="p-2.5 text-gray-400 hover:text-gray-700 disabled:opacity-25 disabled:hover:text-gray-400 transition-colors"
                    >
                      <ArrowUp size={15} />
                    </button>
                    <button
                      title={txt('Nach unten')}
                      disabled={i === tags.length - 1}
                      onClick={() => handleMoveTag(i, 1)}
                      className="p-2.5 text-gray-400 hover:text-gray-700 disabled:opacity-25 disabled:hover:text-gray-400 transition-colors"
                    >
                      <ArrowDown size={15} />
                    </button>
                    <button
                      title={txt('Umbenennen / Farbe ändern')}
                      onClick={() => {
                        setTagError('')
                        setEditTagId(t.id)
                        setEditTagName(t.name)
                        setEditTagFarbe((TAG_FARBEN as readonly string[]).includes(t.farbe) ? (t.farbe as TagFarbe) : 'grau')
                      }}
                      className="p-2.5 text-gray-400 hover:text-[var(--pm-akzent,#1a5276)] transition-colors"
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      title={txt('Tag löschen')}
                      disabled={tagBusyId === t.id}
                      onClick={() => handleDeleteTag(t)}
                      className="p-2.5 text-gray-400 hover:text-red-600 disabled:opacity-25 disabled:hover:text-gray-400 transition-colors"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>

        <h4 className="text-sm font-semibold text-gray-700 mb-2">{txt('Neuer Tag')}</h4>
        <div className="flex flex-col gap-2">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              value={neuerTagName}
              onChange={e => setNeuerTagName(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') handleCreateTag() }}
              placeholder={txt('z. B. Dringend, Marketing, Budget')}
              maxLength={60}
              className="min-w-0 flex-1 px-3 py-2 border border-gray-300 rounded-md text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
            />
            <Button
              onClick={handleCreateTag}
              loading={tagBusyId === 'neu'}
              disabled={!neuerTagName.trim()}
              className="shrink-0 py-2.5 sm:py-2"
            >
              <Plus size={16} /> {txt('Anlegen')}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {TAG_FARBEN.map(f => (
              <button key={f} type="button" onClick={() => setNeuerTagFarbe(f)} title={farbLabels[f]}>
                <TagChip
                  name={farbLabels[f]}
                  farbe={f}
                  aktiv={neuerTagFarbe === f}
                  className={neuerTagFarbe === f ? '' : TAG_CHIP_WAEHLBAR}
                />
              </button>
            ))}
          </div>
        </div>
      </Modal>

      {/* Mitglieder verwalten (nur Verwalter) — explizite Buttons
          statt Checkbox-Toggle, damit kein Klick versehentlich
          jemanden aus dem Projekt entfernt */}
      <Modal open={memberModalOpen} onClose={() => { setMemberError(''); setMemberFilter(leererPersonenFilter); setMemberModalOpen(false) }} title={txt('Projektmitglieder')} size="lg">
        <p className="text-xs text-gray-500 mb-3">
          {txt('Nur Mitglieder können Tasks zugewiesen bekommen. Zur Auswahl stehen Personen mit dem Recht «Projekt-Mgt verwenden» sowie Admins. Beim Zufügen oder Entfernen wird die Person per Mail informiert.')}
        </p>
        {memberError && <p className="text-sm text-red-600 mb-3">{memberError}</p>}

        <h4 className="text-sm font-semibold text-gray-700 mb-2">{txt('Mitglieder ({0})', members.length)}</h4>
        <div className="border border-gray-200 rounded-md divide-y divide-gray-100 mb-4">
          {members.length === 0 && <p className="px-3 py-2 text-sm text-gray-400">{txt('Noch keine Mitglieder.')}</p>}
          {members.map(m => (
            <div key={m.profile_id} className="flex items-center gap-2 px-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <div className="text-gray-800 truncate">{m.profile ? personMitHerkunft(m.profile, txt) : txt('Unbekannt')}</div>
                <div className="text-gray-400 text-xs truncate">{m.profile?.email}</div>
                {m.profile?.extern && (
                  <label className="mt-1 inline-flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!m.ganzes_projekt}
                      disabled={memberBusyId === m.profile_id}
                      onChange={e => handleMemberSicht(m.profile_id, e.target.checked)}
                      className="w-3.5 h-3.5 accent-[var(--pm-akzent,#1a5276)]"
                    />
                    {txt('Sieht das ganze Projekt, nicht nur eigene Aufgaben')}
                  </label>
                )}
              </div>
              <Button
                variant="ghost"
                size="sm"
                loading={memberBusyId === m.profile_id}
                onClick={() => handleRemoveMember(m.profile_id)}
                className="shrink-0 text-red-600 hover:bg-red-50"
              >
                <UserMinus size={14} /> {txt('Entfernen')}
              </Button>
            </div>
          ))}
        </div>

        {einladen && (
          <EinladenFormular<MemberRow>
            projectId={project.id}
            angebot={einladen}
            txt={txt}
            onEingeladen={member => setMembers(prev => [...prev.filter(m => m.profile_id !== member.profile_id), member])}
          />
        )}

        <h4 className="text-sm font-semibold text-gray-700 mb-2">{txt('Hinzufügen')}</h4>
        {kandidaten.length > 0 && (
          <PersonenFilter personen={kandidaten} firmen={companies} wert={memberFilter} onChange={setMemberFilter} txt={txt} />
        )}
        <div className="border border-gray-200 rounded-md max-h-64 overflow-y-auto divide-y divide-gray-100">
          {gefiltert.map(p => (
            <div key={p.id} className="flex items-center gap-2 px-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <div className="text-gray-800 truncate">{personMitHerkunft(p, txt)}</div>
                <div className="text-gray-400 text-xs truncate">{p.email}</div>
              </div>
              <Button
                variant="ghost"
                size="sm"
                loading={memberBusyId === p.id}
                onClick={() => handleAddMember(p.id)}
                className="shrink-0"
              >
                <UserPlus size={14} /> {txt('Hinzufügen')}
              </Button>
            </div>
          ))}
          {gefiltert.length === 0 && (
            <p className="px-3 py-2 text-sm text-gray-400">
              {kandidaten.length === 0 ? txt('Alle berechtigten Personen sind bereits Mitglied.') : txt('Keine Person gefunden.')}
            </p>
          )}
        </div>
      </Modal>

      {/* Dokument-Screening: Protokoll rein, Aktionsvorschlag raus,
          Mensch entscheidet. Dieselbe Zurückhaltung wie beim Import
          eine Stufe weiter — hier steht jede einzelne Aktion zur
          Bestätigung, nicht nur der Vorgang als Ganzes. */}
      {screening && (
        <ScreeningDialog
          open={screeningOpen}
          onClose={() => setScreeningOpen(false)}
          projekt={{ id: project.id, name: project.name }}
          mitglieder={memberOptions}
          ordner={folders}
          tags={tags}
          andereProjekte={moveProjekte.filter(p => p.id !== project.id)}
          screening={screening}
          sprache={sprache}
          userId={userId}
          txt={txt}
          onFertig={tasksNeuLaden}
        />
      )}

      {/* Aufgaben aus einer CSV-Datei übernehmen. Zwei Schritte mit
          Absicht: erst zeigen, was entstehen würde, dann schreiben —
          ein Import lässt sich nicht mit einem Klick rückgängig
          machen. */}
      <Modal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        title={txt('Aufgaben importieren')}
        size="lg"
        footer={
          <>
            <Button variant="ghost" onClick={() => setImportModalOpen(false)}>{txt('Abbrechen')}</Button>
            <Button onClick={handleImportAusfuehren} loading={importLaeuft} disabled={!importPlan}>
              {importPlan
                ? txt(importPlan.anzahl === 1 ? '{0} Aufgabe importieren' : '{0} Aufgaben importieren', importPlan.anzahl)
                : txt('Importieren')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {importFehler && <p className="text-sm text-red-600">{importFehler}</p>}

          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium text-gray-700">{txt('CSV-Datei')}</label>
            <input
              ref={importDateiRef}
              type="file"
              accept=".csv,text/csv"
              onChange={e => handleImportDatei(e.target.files?.[0] ?? null)}
              className="w-full text-sm text-gray-600 file:mr-3 file:py-2 file:px-3 file:rounded-md file:border file:border-gray-300 file:text-sm file:bg-white hover:file:bg-gray-50"
            />
            <p className="text-xs text-gray-500">
              {txt('Erwartet wird eine Todoist-Projektvorlage: dort im Projektmenü «Als Vorlage exportieren → CSV». Sektionen werden zu Ordnern, eingerückte Aufgaben zu Unter-Aufgaben.')}
            </p>
          </div>

          {importPlan && (
            <>
              <div className="rounded-md border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">
                <div className="font-medium text-gray-800 mb-1">{importDatei}</div>
                <ul className="list-disc list-inside space-y-0.5">
                  <li>{txt(importPlan.aufgaben.length === 1 ? '{0} Aufgabe' : '{0} Aufgaben', importPlan.aufgaben.length)}
                    {importPlan.anzahlUnterAufgaben > 0 && `, ${txt(importPlan.anzahlUnterAufgaben === 1 ? '{0} Unter-Aufgabe' : '{0} Unter-Aufgaben', importPlan.anzahlUnterAufgaben)}`}</li>
                  {importPlan.ordner.length > 0 && (
                    <li>{txt('Ordner')}: {importPlan.ordner.join(', ')}</li>
                  )}
                  {importPlan.ohneDatum > 0 && (
                    <li>{txt('{0} ohne Datum in der Datei', importPlan.ohneDatum)}</li>
                  )}
                </ul>
              </div>

              {importPlan.warnungen.length > 0 && (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 space-y-1">
                  {importPlan.warnungen.map((w, i) => <p key={i}>{w}</p>)}
                </div>
              )}

              {importPlan.ohneDatum > 0 && (
                <Input
                  label={txt('Fälligkeit für Aufgaben ohne Datum')}
                  helpText={txt('Leer lassen: diese Aufgaben entstehen ohne Fälligkeitsdatum und gelten als fällig.')}
                  className="text-base sm:text-sm"
                  type="date"
                  value={importErsatzDatum}
                  onChange={e => setImportErsatzDatum(e.target.value)}
                />
              )}

              {/* Vorschau: die ersten Aufgaben so, wie sie entstehen */}
              <div className="flex flex-col gap-1">
                <label className="text-sm font-medium text-gray-700">{txt('Vorschau')}</label>
                <div className="border border-gray-200 rounded-md max-h-64 overflow-y-auto divide-y divide-gray-100">
                  {importPlan.aufgaben.slice(0, 15).map((a, i) => (
                    <div key={i} className="px-3 py-2 text-sm">
                      <div className="flex items-start justify-between gap-3">
                        <span className="text-gray-800">{a.titel}</span>
                        <span className="text-xs text-gray-500 shrink-0">
                          {a.faellig ?? importErsatzDatum ? formatDate((a.faellig ?? importErsatzDatum) as string) : txt('Ohne Fälligkeitsdatum')}
                          {!a.faellig && importErsatzDatum && ' *'}
                        </span>
                      </div>
                      <div className="text-xs text-gray-500 mt-0.5 flex flex-wrap gap-x-3">
                        {a.ordner && <span className="inline-flex items-center gap-1"><Folder size={11} />{a.ordner}</span>}
                        <span>
                          {a.zustaendigId
                            ? memberOptions.find(m => m.id === a.zustaendigId)?.full_name
                            : txt('Nicht zugewiesen')}
                        </span>
                        {a.unterAufgaben.length > 0 && (
                          <span>{txt(a.unterAufgaben.length === 1 ? '{0} Unter-Aufgabe' : '{0} Unter-Aufgaben', a.unterAufgaben.length)}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                {importPlan.aufgaben.length > 15 && (
                  <p className="text-xs text-gray-500">{txt('… und {0} weitere.', importPlan.aufgaben.length - 15)}</p>
                )}
                {importPlan.ohneDatum > 0 && (
                  <p className="text-xs text-gray-500">{txt('* Ersatzfälligkeit, in der Datei stand kein Datum.')}</p>
                )}
              </div>

              <p className="text-xs text-gray-500">
                {txt('Der Import verschickt keine E-Mails — bei mehreren Aufgaben wäre das eine Lawine. Zuständige erfahren davon erst bei der nächsten Änderung.')}
              </p>
            </>
          )}
        </div>
      </Modal>

      {/* Projekt bearbeiten (nur Verwalter) */}
      <Modal
        open={projectModalOpen}
        onClose={() => setProjectModalOpen(false)}
        title={txt('Projekt bearbeiten')}
        footer={
          <>
            <Button
              variant="outline"
              onClick={async () => {
                const neu = project.status === 'aktiv' ? 'archiviert' : 'aktiv'
                const res = await aendern(`/api/aufgaben/projekte/${project.id}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ status: neu }),
                })
                if (res.ok) setProject(prev => ({ ...prev, status: neu }))
              }}
              // Erst ab sm nach links absetzen: im einspaltigen Raster der
              // Fusszeile würde ein automatischer Rand das Strecken aufheben
              // und die Schaltfläche bliebe als einzige schmal.
              className="sm:mr-auto"
            >
              {project.status === 'aktiv' ? txt('Projekt archivieren') : txt('Projekt reaktivieren')}
            </Button>
            <Button variant="ghost" onClick={() => setProjectModalOpen(false)}>{txt('Abbrechen')}</Button>
            <Button onClick={handleSaveProject} loading={loading}>{txt('Speichern')}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {error && <p className="text-sm text-red-600">{error}</p>}
          <Input
            label={txt('Projektname *')}
            className="text-base sm:text-sm"
            value={projectForm.name}
            onChange={e => setProjectForm(f => ({ ...f, name: e.target.value }))}
          />
          <div className="flex flex-col gap-1">
            <label className="text-sm font-medium text-gray-700">{txt('Beschreibung')}</label>
            <textarea
              value={projectForm.beschreibung}
              onChange={e => setProjectForm(f => ({ ...f, beschreibung: e.target.value }))}
              rows={3}
              className="w-full px-3 py-2 border border-gray-300 rounded-md text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
            />
          </div>
        </div>
      </Modal>
      {/* Private Tags pflegen — zuletzt, damit der Dialog über dem
          Aufgaben-Dialog liegt, aus dem er geöffnet wurde */}
      <PrivateTagsDialog
        privat={privat}
        open={privatDialogOffen}
        onClose={() => setPrivatDialogOffen(false)}
        onGeloescht={id => {
          setFilterTags(prev => new Set([...prev].filter(x => x !== id)))
          setNeuePrivate(prev => prev.filter(x => x !== id))
        }}
        farbLabels={farbLabels}
        txt={txt}
      />
    </div>
  )
}
