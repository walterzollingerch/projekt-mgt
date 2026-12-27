import type { Db, Result } from '../typen'
import { istTagFarbe, type TagFarbe } from './tags'
import { hostLesen, type HostPerson } from '../host'
import { machT } from '../texte'
import { hatFaelligkeit } from './faelligkeit'
import { istIntervall, naechsteFaelligkeit, WIEDERHOLUNGEN, type Wiederholung } from './wiederholung'
import { alsPosition, neuePositionen, MAX_GRUPPE } from './reihenfolge'
import {
  sendTaskAssignedMail,
  sendTaskUnassignedMail,
  sendTaskChangedMail,
  sendTaskClosedMail,
  sendTaskNoteMail,
  sendMemberAddedMail,
  sendMemberRemovedMail,
  formatDatum,
  type Aenderung,
  type MailAttachment,
} from '../mail/taskMail'

// ============================================================
// Fachlogik des Projekt-Mgt (Projekte, Ordner, Tasks, Notizen).
//
// Bewusst frei von HTTP und von Authentifizierung: die Funktionen
// bekommen einen Supabase-Client und die Profil-ID des Handelnden.
// Über die Web-App kommt ein Cookie-gebundener Client — dort ist die
// RLS die Zugriffskontrolle. Über den MCP-Server (externe
// Stakeholder) kommt ein Service-Role-Client; dort prüft
// `src/lib/mcp/guard.ts` die Rechte vorher explizit, weil die RLS
// für den Service-Role-Schlüssel nicht greift.
// ============================================================

// `Db` und `Result` liegen seit der Auslagerung in `../typen`. Sie
// werden hier weiterhin re-exportiert, damit die bestehenden Importe
// (MCP-Werkzeuge, API-Routen) unverändert bleiben.
export type { Db, Result }

// Fehler mit deutschem Text als Schlüssel; `antwort()` übersetzt ihn
// für die Route in die Sprache der fragenden Person. Werte, die im
// Satz stehen (Namen), kommen als `{0}` … dazu.
const deutsch = machT()
/** Markiert einen deutschen Text als Schlüssel fürs Wörterbuch, ohne ihn zu ändern */
const txt = (s: string) => s
type Fehler = { ok: false; status: number; error: string; schluessel: string; werte: (string | number)[] }
const fail = (status: number, schluessel: string, ...werte: (string | number)[]): Fehler =>
  ({ ok: false, status, error: deutsch(schluessel, ...werte), schluessel, werte })
const done = <T>(data: T): { ok: true; data: T } => ({ ok: true, data })

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

// Tags hängen über die Zuordnungstabelle an der Aufgabe; das Embed
// liefert sie in derselben Form, die auch die Seiten-Selects nutzen
export const TAG_EMBED = 'tags:task_tag_zuordnungen(tag:task_tags(id, name, farbe))'

// Personen immer über `mitarbeiter_verzeichnis`, nie über `profiles`:
// Die Gastgeber-App darf fremde Profilzeilen sperren (das Portal tut es
// seit dem 17.11.2026), dann kommt das Embed leer zurück — und ohne
// zuständige Person ging bis v1.32.0 still keine Mail an sie hinaus.
// `werkzeug/rechte-pruefen.sh` bricht ab, wenn es wieder vorkommt.
export const TASK_SELECT =
  `*, assignee:mitarbeiter_verzeichnis!tasks_assignee_id_fkey(id, full_name, email), project:projects(id, name, company_id), ${TAG_EMBED}`

// Resend-Limit ist 40 MB pro Mail — wir bleiben deutlich darunter
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024

const UNGUELTIGES_INTERVALL = txt('Der Rhythmus muss eine ganze Zahl von 1 bis 99 sein.')
const OHNE_DATUM_KEINE_WIEDERHOLUNG = txt(
  'Eine wiederkehrende Aufgabe braucht ein Fertigstellungsdatum — daraus wird der nächste Termin berechnet.')

// Eingabe des Fertigstellungsdatums lesen: ein ISO-Tag, `null` für
// «ohne Datum» (auch leer oder nicht angegeben) oder `undefined`
// bei ungültiger Eingabe.
function fertigstellungsdatum(wert: unknown): string | null | undefined {
  if (wert === undefined || wert === null || wert === '') return null
  return typeof wert === 'string' && DATE_RE.test(wert) ? wert : undefined
}

/** Name und Adresse nachschlagen — über die App (`host.personen`), sonst im Verzeichnis */
async function personenLaden(supabase: Db, ids: (string | null | undefined)[]): Promise<HostPerson[]> {
  const gesucht = [...new Set(ids.filter((id): id is string => !!id))]
  if (gesucht.length === 0) return []
  const { personen } = hostLesen()
  if (personen) {
    try {
      return await personen(gesucht)
    } catch (fehler) {
      console.error('Personen für Benachrichtigungen nicht ladbar, nehme das Verzeichnis:', fehler)
    }
  }
  const { data, error } = await supabase.from('mitarbeiter_verzeichnis').select('id, full_name, email').in('id', gesucht)
  if (error) console.error('Personen für Benachrichtigungen nicht ladbar:', error)
  return data ?? []
}

/**
 * Wer zu einer Aufgabe dieses Projekts eine Mail bekommt. Externe, die
 * nicht (mehr) Mitglied sind, fallen weg: Sie sehen die Aufgabe nicht,
 * also soll auch keine Mail Titel oder Notiz verraten.
 */
async function empfaengerLaden(supabase: Db, projectId: string, ids: (string | null | undefined)[]): Promise<HostPerson[]> {
  const personen = (await personenLaden(supabase, ids)).filter(p => !!p.email)
  const externe = personen.filter(p => p.extern).map(p => p.id)
  if (externe.length === 0) return personen
  const { data } = await supabase.from('project_members').select('profile_id').eq('project_id', projectId).in('profile_id', externe)
  const mitglied = new Set((data ?? []).map(m => m.profile_id))
  return personen.filter(p => !p.extern || mitglied.has(p.id))
}

interface Akteur {
  /** Anzeigename für den Mailtext */
  name: string
  /** Reply-To der Benachrichtigung — null, wenn das Profil fehlt */
  email: string | null
}

// Wer die Benachrichtigung auslöst: Name für den Text, Mail-Adresse
// als Reply-To, damit Antworten bei dieser Person landen und nicht im
// Sammelpostfach
async function akteurVon(supabase: Db, userId: string, fallback: string): Promise<Akteur> {
  const [data] = await personenLaden(supabase, [userId])
  return { name: data?.full_name ?? fallback, email: data?.email ?? null }
}

// ------------------------------------------------------------
// Projekte
// ------------------------------------------------------------

export interface CreateProjectInput {
  company_id?: unknown
  name?: unknown
  beschreibung?: unknown
  member_ids?: unknown
}

// Neues Projekt anlegen. Der Ersteller wird immer automatisch
// Mitglied — Nicht-Admins sehen nur Projekte, in denen sie Mitglied
// sind.
export async function createProject(supabase: Db, userId: string, input: CreateProjectInput) {
  const { company_id, name, beschreibung, member_ids } = input

  if (!company_id || typeof company_id !== 'string' || !UUID_RE.test(company_id))
    return fail(400, 'Ungültige Firmen-ID.')
  if (!name || typeof name !== 'string' || !name.trim() || name.length > 200)
    return fail(400, 'Ungültiger Projektname.')

  const { data: project, error } = await supabase
    .from('projects')
    .insert({
      company_id,
      name: name.trim(),
      beschreibung: typeof beschreibung === 'string' && beschreibung.trim() ? beschreibung.trim() : null,
      created_by: userId,
    })
    .select('*, company:companies(id, name)')
    .single()

  if (error || !project) {
    const status = error?.code === '42501' ? 403 : 500
    return fail(status, 'Projekt konnte nicht angelegt werden.')
  }

  const gewaehlte = Array.isArray(member_ids)
    ? member_ids.filter((id: unknown): id is string => typeof id === 'string' && UUID_RE.test(id))
    : []
  const rows = [...new Set([userId, ...gewaehlte])]
    .map(profile_id => ({ project_id: project.id, profile_id, added_by: userId }))
  const { error: memberError } = await supabase.from('project_members').insert(rows)
  if (memberError) {
    console.error('Projektmitglieder konnten nicht angelegt werden:', memberError)
  } else {
    // Info-Mail an alle zugefügten Personen ausser dem Ersteller.
    // Awaited — auf Vercel wird die Function nach der Response
    // eingefroren, nicht awaitete Promises laufen sonst nie.
    const empfaengerIds = rows.map(r => r.profile_id).filter(pid => pid !== userId)
    if (empfaengerIds.length > 0) {
      const [empfaenger, akteur] = await Promise.all([
        empfaengerLaden(supabase, project.id, empfaengerIds),
        akteurVon(supabase, userId, txt('Ein Projektverwalter')),
      ])
      await Promise.allSettled(empfaenger.map(p =>
        sendMemberAddedMail({
          to: p.email,
          empfaengerName: p.full_name,
          empfaengerId: p.id,
          projektName: project.name,
          geaendertVon: akteur.name,
          antwortAn: akteur.email,
          projektPath: `${hostLesen().basisPfad}/${project.id}`,
        })
      ))
    }
  }

  return done({ project })
}

export interface UpdateProjectInput {
  name?: unknown
  beschreibung?: unknown
  status?: unknown
}

// Projekt bearbeiten/archivieren
export async function updateProject(supabase: Db, projectId: string, input: UpdateProjectInput) {
  const payload: { name?: string; beschreibung?: string | null; status?: 'aktiv' | 'archiviert' } = {}

  if (typeof input.name === 'string') {
    if (!input.name.trim() || input.name.length > 200)
      return fail(400, 'Ungültiger Projektname.')
    payload.name = input.name.trim()
  }
  if ('beschreibung' in input) {
    payload.beschreibung =
      typeof input.beschreibung === 'string' && input.beschreibung.trim() ? input.beschreibung.trim() : null
  }
  if (input.status === 'aktiv' || input.status === 'archiviert') {
    payload.status = input.status
  }
  if (Object.keys(payload).length === 0) return fail(400, 'Keine Änderungen.')

  const { data: project, error } = await supabase
    .from('projects')
    .update(payload)
    .eq('id', projectId)
    .select('*, company:companies(id, name)')
    .single()

  if (error || !project) return fail(400, 'Projekt konnte nicht gespeichert werden.')
  return done({ project })
}

// Projekt löschen; Tasks und Notizen werden per ON DELETE CASCADE
// mitgelöscht
export async function deleteProject(supabase: Db, projectId: string) {
  const { error, count } = await supabase
    .from('projects')
    .delete({ count: 'exact' })
    .eq('id', projectId)

  if (error || !count) return fail(400, 'Projekt konnte nicht gelöscht werden.')
  return done({ success: true })
}

// ------------------------------------------------------------
// Projektmitglieder
// ------------------------------------------------------------

// Mitglied zufügen; informiert die betroffene Person per Mail
export async function addProjectMember(supabase: Db, userId: string, projectId: string, profileId: unknown) {
  if (!profileId || typeof profileId !== 'string' || !UUID_RE.test(profileId))
    return fail(400, 'Ungültige Profil-ID.')

  // Das Profil bewusst NICHT als Embed im selben Befehl: Die RLS auf
  // `profiles` zeigt Kolleg:innen über «teilt ein Projekt mit mir»,
  // und diese Prüfung sieht die eben eingefügte Mitgliedschaft noch
  // nicht. Wer mit der Person kein anderes Projekt teilt, bekäme
  // `profile: null` — in der Liste «Unbekannt» und keine Info-Mail.
  // Das Verzeichnis kennt alle Kolleg:innen.
  const { data: zeile, error } = await supabase
    .from('project_members')
    .insert({ project_id: projectId, profile_id: profileId, added_by: userId })
    .select('*')
    .single()

  const { data: profile } = zeile
    ? await supabase.from('mitarbeiter_verzeichnis').select('id, full_name, email').eq('id', profileId).maybeSingle()
    : { data: null }
  const member = zeile ? { ...zeile, profile } : null

  if (error || !member) {
    const msg = error?.code === '23505'
      ? txt('Person ist bereits Projektmitglied.')
      : txt('Mitglied konnte nicht zugefügt werden.')
    return fail(400, msg)
  }

  // Info-Mail an die zugefügte Person. Muss awaited werden — auf
  // Vercel wird die Function nach der Response eingefroren, nicht
  // awaitete Promises laufen sonst nie. Fehler fängt die
  // Mail-Funktion intern ab.
  if (member.profile && member.profile.id !== userId) {
    const [{ data: project }, akteur] = await Promise.all([
      supabase.from('projects').select('name').eq('id', projectId).single(),
      akteurVon(supabase, userId, txt('Ein Projektverwalter')),
    ])
    await sendMemberAddedMail({
      to: member.profile.email,
      empfaengerName: member.profile.full_name,
      empfaengerId: member.profile.id,
      projektName: project?.name ?? '',
      geaendertVon: akteur.name,
      antwortAn: akteur.email,
      projektPath: `${hostLesen().basisPfad}/${projectId}`,
    })
  }

  return done({ member })
}

/**
 * Schalter «sieht das ganze Projekt» eines externen Mitglieds
 * (sql/modul/18). Ob die handelnde Person das darf und ob das Mitglied
 * extern ist, prüft die Datenbankfunktion.
 */
export async function setMemberSicht(supabase: Db, projectId: string, profileId: unknown, ganzesProjekt: unknown) {
  if (!profileId || typeof profileId !== 'string' || !UUID_RE.test(profileId))
    return fail(400, 'Ungültige Profil-ID.')
  if (typeof ganzesProjekt !== 'boolean') return fail(400, 'Ungültiger Wert für «ganzes Projekt».')
  const { data, error } = await supabase.rpc('projektmitglied_sicht_setzen', {
    p_project_id: projectId,
    p_profil: profileId,
    p_ganzes_projekt: ganzesProjekt,
  })
  if (error || !data)
    return fail(error?.code === '42501' ? 403 : 400, 'Die Sicht des Mitglieds konnte nicht gespeichert werden.')
  return done({ ganzes_projekt: ganzesProjekt })
}

// Mitglied entfernen; informiert die betroffene Person per Mail.
// Offene Tasks der Person bleiben bestehen und können neu zugewiesen
// werden.
export async function removeProjectMember(supabase: Db, userId: string, projectId: string, profileId: unknown) {
  if (!profileId || typeof profileId !== 'string' || !UUID_RE.test(profileId))
    return fail(400, 'Ungültige Profil-ID.')

  // Profil vor dem Entfernen laden (danach ist es für den Aufrufer
  // je nach Rechten evtl. nicht mehr sichtbar)
  const { data: profile } = await supabase
    .from('mitarbeiter_verzeichnis')
    .select('id, full_name, email')
    .eq('id', profileId)
    .single()

  const { error, count } = await supabase
    .from('project_members')
    .delete({ count: 'exact' })
    .eq('project_id', projectId)
    .eq('profile_id', profileId)

  if (error || !count) return fail(400, 'Mitglied konnte nicht entfernt werden.')

  // Info-Mail an die entfernte Person (awaited — siehe oben)
  if (profile && profile.id !== userId) {
    const [{ data: project }, akteur] = await Promise.all([
      supabase.from('projects').select('name').eq('id', projectId).single(),
      akteurVon(supabase, userId, txt('Ein Projektverwalter')),
    ])
    await sendMemberRemovedMail({
      to: profile.email,
      empfaengerName: profile.full_name,
      empfaengerId: profile.id,
      projektName: project?.name ?? '',
      geaendertVon: akteur.name,
      antwortAn: akteur.email,
    })
  }

  return done({ success: true })
}

// ------------------------------------------------------------
// Ordner
// ------------------------------------------------------------

// Ordner in einem Projekt anlegen (neue Ordner hinten anhängen)
export async function createFolder(supabase: Db, userId: string, projectId: string, name: unknown, farbe?: unknown) {
  if (!name || typeof name !== 'string' || !name.trim() || name.length > 100)
    return fail(400, 'Ungültiger Ordnername.')
  // Farbe ist freiwillig (sql/modul/16); ohne Angabe bleibt der Ordner farblos
  if (farbe !== undefined && farbe !== null && farbe !== '' && !istTagFarbe(farbe))
    return fail(400, 'Ungültige Farbe.')

  const { data: letzter } = await supabase
    .from('project_folders')
    .select('position')
    .eq('project_id', projectId)
    .order('position', { ascending: false })
    .limit(1)
    .maybeSingle()

  const { data: folder, error } = await supabase
    .from('project_folders')
    .insert({
      project_id: projectId,
      name: name.trim(),
      farbe: istTagFarbe(farbe) ? farbe : null,
      position: (letzter?.position ?? -1) + 1,
      created_by: userId,
    })
    .select('id, project_id, name, farbe, position')
    .single()

  if (error || !folder) {
    const msg = error?.code === '23505'
      ? txt('Es gibt in diesem Projekt bereits einen Ordner mit diesem Namen.')
      : txt('Ordner konnte nicht angelegt werden.')
    return fail(400, msg)
  }
  return done({ folder })
}

export interface UpdateFolderInput {
  name?: unknown
  /** Eine der Tag-Farben; null oder '' nimmt die Farbe weg */
  farbe?: unknown
  position?: unknown
}

// Ordner umbenennen, umfärben oder verschieben
export async function updateFolder(supabase: Db, folderId: string, input: UpdateFolderInput) {
  const payload: { name?: string; farbe?: TagFarbe | null; position?: number } = {}
  if (input.farbe !== undefined) {
    if (input.farbe === null || input.farbe === '') payload.farbe = null
    else if (istTagFarbe(input.farbe)) payload.farbe = input.farbe
    else return fail(400, 'Ungültige Farbe.')
  }

  if (typeof input.name === 'string') {
    if (!input.name.trim() || input.name.length > 100)
      return fail(400, 'Ungültiger Ordnername.')
    payload.name = input.name.trim()
  }
  if (typeof input.position === 'number' && Number.isInteger(input.position) && input.position >= 0) {
    payload.position = input.position
  }
  if (Object.keys(payload).length === 0) return fail(400, 'Keine Änderungen.')

  const { data: folder, error } = await supabase
    .from('project_folders')
    .update(payload)
    .eq('id', folderId)
    .select('id, project_id, name, farbe, position')
    .single()

  if (error || !folder) {
    const msg = error?.code === '23505'
      ? txt('Es gibt in diesem Projekt bereits einen Ordner mit diesem Namen.')
      : txt('Ordner konnte nicht gespeichert werden.')
    return fail(400, msg)
  }
  return done({ folder })
}

// Ordner löschen. Der DB-Trigger lässt das nur zu, wenn keine
// offenen Aufgaben mehr zugewiesen sind; archivierte Aufgaben
// verlieren lediglich die Ordner-Zuordnung (ON DELETE SET NULL).
export async function deleteFolder(supabase: Db, folderId: string) {
  const { error, count } = await supabase
    .from('project_folders')
    .delete({ count: 'exact' })
    .eq('id', folderId)

  if (error || !count) {
    // Die Trigger-Meldung ist bereits deutsch formuliert
    const msg = error?.message.includes('offene Aufgabe')
      ? error.message.replace(/^.*?:\s*/, '')
      : txt('Ordner konnte nicht gelöscht werden.')
    return fail(400, msg)
  }
  return done({ success: true })
}

// ------------------------------------------------------------
// Tags (pro Mandant = Firma)
// ------------------------------------------------------------

interface TagRow {
  id: string
  company_id: string
  name: string
  farbe: string
  position: number
}

// Tag in einer Firma anlegen (neue Tags hinten anhängen)
export async function createTag(supabase: Db, userId: string, companyId: string, input: { name?: unknown; farbe?: unknown }) {
  if (!UUID_RE.test(companyId)) return fail(400, 'Ungültige Firmen-ID.')
  if (!input.name || typeof input.name !== 'string' || !input.name.trim() || input.name.length > 60)
    return fail(400, 'Ungültiger Tag-Name.')
  if (input.farbe !== undefined && !istTagFarbe(input.farbe))
    return fail(400, 'Ungültige Farbe.')

  const { data: letzter } = await supabase
    .from('task_tags')
    .select('position')
    .eq('company_id', companyId)
    .order('position', { ascending: false })
    .limit(1)
    .maybeSingle()

  const { data: tag, error } = await supabase
    .from('task_tags')
    .insert({
      company_id: companyId,
      name: input.name.trim(),
      farbe: (input.farbe as TagFarbe) ?? 'grau',
      position: (letzter?.position ?? -1) + 1,
      created_by: userId,
    })
    .select('id, company_id, name, farbe, position')
    .single()

  if (error || !tag) {
    const msg = error?.code === '23505'
      ? txt('Es gibt in dieser Firma bereits einen Tag mit diesem Namen.')
      : error?.code === '42501'
        ? txt('Keine Berechtigung, Tags dieser Firma zu pflegen.')
        : txt('Tag konnte nicht angelegt werden.')
    const status = error?.code === '42501' ? 403 : 400
    return fail(status, msg)
  }
  return done({ tag })
}

export interface UpdateTagInput {
  name?: unknown
  farbe?: unknown
  position?: unknown
}

// Tag umbenennen, umfärben oder verschieben
export async function updateTag(supabase: Db, tagId: string, input: UpdateTagInput) {
  const payload: { name?: string; farbe?: TagFarbe; position?: number } = {}

  if (typeof input.name === 'string') {
    if (!input.name.trim() || input.name.length > 60) return fail(400, 'Ungültiger Tag-Name.')
    payload.name = input.name.trim()
  }
  if (input.farbe !== undefined) {
    if (!istTagFarbe(input.farbe)) return fail(400, 'Ungültige Farbe.')
    payload.farbe = input.farbe
  }
  if (typeof input.position === 'number' && Number.isInteger(input.position) && input.position >= 0) {
    payload.position = input.position
  }
  if (Object.keys(payload).length === 0) return fail(400, 'Keine Änderungen.')

  const { data: tag, error } = await supabase
    .from('task_tags')
    .update(payload)
    .eq('id', tagId)
    .select('id, company_id, name, farbe, position')
    .single()

  if (error || !tag) {
    const msg = error?.code === '23505'
      ? txt('Es gibt in dieser Firma bereits einen Tag mit diesem Namen.')
      : txt('Tag konnte nicht gespeichert werden.')
    return fail(400, msg)
  }
  return done({ tag })
}

// Tag löschen — die Zuordnungen an den Aufgaben verschwinden mit
// (ON DELETE CASCADE), die Aufgaben selbst bleiben unberührt
export async function deleteTag(supabase: Db, tagId: string) {
  const { error, count } = await supabase
    .from('task_tags')
    .delete({ count: 'exact' })
    .eq('id', tagId)

  if (error || !count) return fail(400, 'Tag konnte nicht gelöscht werden.')
  return done({ success: true })
}

// Eingabe `tag_ids` prüfen: Liste eindeutiger UUIDs oder null bei
// ungültiger Eingabe
function tagIdListe(wert: unknown): string[] | null {
  if (!Array.isArray(wert)) return null
  const ids = wert.filter((id: unknown): id is string => typeof id === 'string' && UUID_RE.test(id))
  if (ids.length !== wert.length) return null
  return [...new Set(ids)]
}

// Prüft vor dem Speichern, ob alle Tags existieren und zur Firma des
// Projekts gehören — der DB-Trigger würde das sonst erst beim
// Schreiben mit einer technischen Meldung abfangen
async function pruefeTags(supabase: Db, projectId: string, tagIds: string[]): Promise<Result<TagRow[]>> {
  if (tagIds.length === 0) return done([])

  const { data: projekt } = await supabase
    .from('projects')
    .select('company_id')
    .eq('id', projectId)
    .single()
  if (!projekt) return fail(400, 'Projekt nicht gefunden.')
  // Das persönliche Projekt gehört zu keiner Firma — und Tags
  // gehören zu genau einer
  if (!projekt.company_id)
    return fail(400, 'Tags gehören zu einer Firma — im persönlichen Projekt «Eigene Tasks» gibt es keine.')

  const { data: tags } = await supabase
    .from('task_tags')
    .select('id, company_id, name, farbe, position')
    .in('id', tagIds)
    .order('position', { ascending: true })

  const gefunden = (tags ?? []) as TagRow[]
  if (gefunden.length !== tagIds.length)
    return fail(400, 'Mindestens ein Tag existiert nicht mehr.')
  if (gefunden.some(t => t.company_id !== projekt.company_id))
    return fail(400, 'Tags gelten pro Firma — mindestens ein Tag gehört zu einer anderen Firma als das Projekt.')

  return done(gefunden)
}

// Tags einer Aufgabe in der Form nachladen, die auch das Embed
// liefert (nach dem Schreiben, damit Trigger-Bereinigungen — etwa
// beim Umhängen in eine andere Firma — enthalten sind)
async function ladeTaskTags(supabase: Db, taskId: string) {
  const { data } = await supabase
    .from('task_tag_zuordnungen')
    .select('tag:task_tags(id, name, farbe, position)')
    .eq('task_id', taskId)

  return ((data ?? []) as unknown as { tag: { id: string; name: string; farbe: string; position: number } | null }[])
    .filter(z => !!z.tag)
    .sort((a, b) => (a.tag!.position - b.tag!.position) || a.tag!.name.localeCompare(b.tag!.name))
    .map(z => ({ tag: { id: z.tag!.id, name: z.tag!.name, farbe: z.tag!.farbe } }))
}

// Zuordnungen einer Aufgabe auf genau `tagIds` setzen
async function setzeTaskTags(supabase: Db, userId: string, taskId: string, tagIds: string[]): Promise<string | null> {
  const { data: bestehend } = await supabase
    .from('task_tag_zuordnungen')
    .select('tag_id')
    .eq('task_id', taskId)

  const alt = new Set((bestehend ?? []).map(z => z.tag_id))
  const neu = new Set(tagIds)
  const zuLoeschen = [...alt].filter(id => !neu.has(id))
  const zuSetzen = tagIds.filter(id => !alt.has(id))

  if (zuLoeschen.length > 0) {
    const { error } = await supabase
      .from('task_tag_zuordnungen')
      .delete()
      .eq('task_id', taskId)
      .in('tag_id', zuLoeschen)
    if (error) return 'Tags konnten nicht vollständig gespeichert werden.'
  }
  if (zuSetzen.length > 0) {
    const { error } = await supabase
      .from('task_tag_zuordnungen')
      .insert(zuSetzen.map(tag_id => ({ task_id: taskId, tag_id, created_by: userId })))
    if (error) return 'Tags konnten nicht vollständig gespeichert werden.'
  }
  return null
}

// ------------------------------------------------------------
// Tasks
// ------------------------------------------------------------

export interface CreateTaskInput {
  project_id?: unknown
  titel?: unknown
  beschreibung?: unknown
  assignee_id?: unknown
  due_date?: unknown
  wiederholung?: unknown
  /** Jede wievielte Woche usw. (sql/modul/21), 1 bis 99; ohne Angabe 1 */
  wiederholung_intervall?: unknown
  parent_task_id?: unknown
  folder_id?: unknown
  tag_ids?: unknown
  /** true = nur für Beteiligte sichtbar (sql/modul/13). Unter-Tasks
   *  übernehmen den Wert ihres Mutter-Tasks — hier ignoriert. */
  vertraulich?: unknown
}

/**
 * Unterdrückt die Benachrichtigungen einer einzelnen Aktion.
 *
 * Gedacht für Sammelvorgänge — das Dokument-Screening führt auf
 * einen Schlag ein Dutzend Aktionen aus, und ein Dutzend Einzelmails
 * an dieselben Leute ist keine Information mehr, sondern Lärm. Die
 * Person entscheidet das in der Vorschau; ohne die Option ändert
 * sich am bisherigen Verhalten nichts.
 */
export interface MailOptionen {
  ohneMail?: boolean
}

// Task anlegen (der DB-Trigger stellt sicher, dass der Zuständige
// Projektmitglied ist)
export async function createTask(
  supabase: Db,
  userId: string,
  input: CreateTaskInput,
  optionen: MailOptionen = {}
) {
  const { project_id, titel, beschreibung, assignee_id, due_date, wiederholung, parent_task_id, folder_id } = input

  if (!project_id || typeof project_id !== 'string' || !UUID_RE.test(project_id))
    return fail(400, 'Ungültige Projekt-ID.')
  if (!titel || typeof titel !== 'string' || !titel.trim() || titel.length > 300)
    return fail(400, 'Ungültiger Titel.')
  // Das Datum ist freiwillig (sql/modul/16): ohne Datum gilt die
  // Aufgabe als fällig — siehe ./faelligkeit
  const faellig = fertigstellungsdatum(due_date)
  if (faellig === undefined) return fail(400, 'Ungültiges Fertigstellungsdatum.')
  if (wiederholung && !parent_task_id && !faellig) return fail(400, OHNE_DATUM_KEINE_WIEDERHOLUNG)
  if (assignee_id && (typeof assignee_id !== 'string' || !UUID_RE.test(assignee_id)))
    return fail(400, 'Ungültiger Zuständiger.')
  if (wiederholung && !WIEDERHOLUNGEN.includes(wiederholung as Wiederholung))
    return fail(400, 'Ungültige Wiederholung.')
  const intervall = input.wiederholung_intervall ?? 1
  if (!istIntervall(intervall)) return fail(400, UNGUELTIGES_INTERVALL)
  if (parent_task_id && (typeof parent_task_id !== 'string' || !UUID_RE.test(parent_task_id)))
    return fail(400, 'Ungültiger Mutter-Task.')
  if (folder_id && (typeof folder_id !== 'string' || !UUID_RE.test(folder_id)))
    return fail(400, 'Ungültiger Ordner.')
  if (input.vertraulich !== undefined && input.vertraulich !== null && typeof input.vertraulich !== 'boolean')
    return fail(400, 'Ungültiger Wert für «vertraulich».')

  // Tags vorab prüfen — sie müssen zur Firma des Projekts gehören
  let tagIds: string[] = []
  if (input.tag_ids !== undefined && input.tag_ids !== null) {
    const liste = tagIdListe(input.tag_ids)
    if (!liste) return fail(400, 'Ungültige Tag-Auswahl.')
    const geprueft = await pruefeTags(supabase, project_id, liste)
    if (!geprueft.ok) return geprueft
    tagIds = geprueft.data.map(t => t.id)
  }

  const { data: task, error } = await supabase
    .from('tasks')
    .insert({
      project_id,
      titel: titel.trim(),
      beschreibung: typeof beschreibung === 'string' && beschreibung.trim() ? beschreibung.trim() : null,
      assignee_id: (assignee_id as string) || null,
      due_date: faellig,
      // Unter-Tasks wiederholen sich nicht — der Folge-Task eines
      // Mutter-Tasks entsteht ohne Unter-Tasks
      wiederholung: parent_task_id ? null : ((wiederholung as Wiederholung) || null),
      wiederholung_intervall: wiederholung && !parent_task_id ? intervall : 1,
      parent_task_id: (parent_task_id as string) || null,
      // Unter-Tasks übernehmen den Ordner des Mutter-Tasks (DB-Trigger)
      folder_id: parent_task_id ? null : ((folder_id as string) || null),
      // Unter-Tasks erben den Wert des Mutter-Tasks (DB-Trigger)
      vertraulich: input.vertraulich === true,
      created_by: userId,
    })
    .select(TASK_SELECT)
    .single()

  if (error || !task) {
    // Trigger-Meldungen (Mitgliedschaft, Hierarchie) sind bereits
    // deutsch formuliert — direkt durchreichen
    const msg = error?.message.includes('Mitglied')
      ? txt('Der Zuständige muss zuerst dem Projekt als Mitglied zugefügt werden.')
      : error && /Unter-Task|Mutter-Task|Ordner|Externe/.test(error.message)
        ? error.message.replace(/^.*?:\s*/, '')
        : txt('Task konnte nicht angelegt werden.')
    return fail(400, msg)
  }

  // Tags zuordnen (vorab geprüft; ein Fehler hier soll den bereits
  // angelegten Task nicht scheitern lassen)
  if (tagIds.length > 0) {
    const tagFehler = await setzeTaskTags(supabase, userId, task.id, tagIds)
    if (tagFehler) console.error('Tags konnten nicht gesetzt werden:', task.id)
    task.tags = await ladeTaskTags(supabase, task.id)
  }

  // Zuweisungs-Mail. Awaited — auf Vercel wird die Function nach der
  // Response eingefroren, nicht awaitete Promises laufen sonst nie.
  // Fehler fängt die Mail-Funktion intern ab.
  const [zustaendig] = !optionen.ohneMail && task.assignee_id !== userId
    ? await empfaengerLaden(supabase, task.project_id, [task.assignee_id])
    : []
  if (zustaendig) {
    const akteur = await akteurVon(supabase, userId, txt('Ein Teammitglied'))
    await sendTaskAssignedMail({
      to: zustaendig.email,
      empfaengerName: zustaendig.full_name,
      empfaengerId: zustaendig.id,
      taskTitel: task.titel,
      projektName: task.project?.name ?? '',
      dueDate: task.due_date,
      zugewiesenVon: akteur.name,
      antwortAn: akteur.email,
      taskPath: `${hostLesen().basisPfad}/${task.project_id}?task=${task.id}`,
      vertraulich: task.vertraulich,
    })
  }

  return done({ task })
}

export interface UpdateTaskInput {
  titel?: unknown
  beschreibung?: unknown
  assignee_id?: unknown
  due_date?: unknown
  wiederholung?: unknown
  /** Jede wievielte Woche usw. (sql/modul/21), 1 bis 99; ohne Angabe 1 */
  wiederholung_intervall?: unknown
  folder_id?: unknown
  project_id?: unknown
  tag_ids?: unknown
  /** Nur bei Mutter-Tasks wirksam; die Unter-Tasks ziehen nach (DB-Trigger) */
  vertraulich?: unknown
  /** Eigene Reihenfolge (sql/modul/17): die neue Position direkt,
   *  null = nicht mehr eingeordnet. Für MCP und den Abgleich. */
  position?: unknown
  /** Eigene Reihenfolge, wie die Oberfläche sie schickt: die IDs der
   *  ganzen Gruppe in der NEUEN Reihenfolge, diese Aufgabe
   *  eingeschlossen. Der Server rechnet daraus die Positionen
   *  (`neuePositionen`) — meist ändert sich nur diese eine Zeile. */
  reihenfolge?: unknown
  action?: unknown
}

// Task bearbeiten, schliessen (= archivieren) oder reaktivieren.
// Mails: neuer/bisheriger Verantwortlicher bei Zuweisungswechsel;
// Verantwortlicher bei Änderungen an Titel, Fälligkeit oder Status.
//
// `ohneAbschlussMail` unterdrückt allein die «Aufgabe geschlossen»-Mail.
// Genutzt von `addTaskNote` bei einer Schlussnotiz: dort meldet die
// Notiz-Mail den Abschluss gleich mit. Alle übrigen Mails (Folge-Task
// einer Wiederholung, Zuweisungswechsel) laufen unverändert weiter.
// `ohneMail` unterdrückt dagegen ALLE Benachrichtigungen dieser
// Änderung — siehe `MailOptionen`.
export async function updateTask(
  supabase: Db,
  userId: string,
  id: string,
  input: UpdateTaskInput,
  optionen: MailOptionen & { ohneAbschlussMail?: boolean } = {}
) {
  // Bisherigen Stand laden (für Änderungs-Diff, Umhängen und Mails)
  const { data: current } = await supabase
    .from('tasks')
    .select('id, titel, due_date, wiederholung, wiederholung_intervall, assignee_id, status, project_id, parent_task_id, vertraulich')
    .eq('id', id)
    .single()
  if (!current) return fail(404, 'Task nicht gefunden.')

  const payload: {
    titel?: string
    beschreibung?: string | null
    assignee_id?: string | null
    due_date?: string | null
    wiederholung?: Wiederholung | null
    wiederholung_intervall?: number
    folder_id?: string | null
    project_id?: string
    vertraulich?: boolean
    position?: number | null
    status?: 'offen' | 'geschlossen'
    closed_at?: string | null
    closed_by?: string | null
  } = {}

  if (typeof input.titel === 'string') {
    if (!input.titel.trim() || input.titel.length > 300) return fail(400, 'Ungültiger Titel.')
    payload.titel = input.titel.trim()
  }
  if ('beschreibung' in input) {
    payload.beschreibung =
      typeof input.beschreibung === 'string' && input.beschreibung.trim() ? input.beschreibung.trim() : null
  }
  if ('assignee_id' in input) {
    if (input.assignee_id !== null && (typeof input.assignee_id !== 'string' || !UUID_RE.test(input.assignee_id)))
      return fail(400, 'Ungültiger Zuständiger.')
    payload.assignee_id = input.assignee_id as string | null
  }
  // Fälligkeit: nicht mitgeschickt = unverändert, null oder '' =
  // Datum wegnehmen (sql/modul/16)
  if (input.due_date !== undefined) {
    const faellig = fertigstellungsdatum(input.due_date)
    if (faellig === undefined) return fail(400, 'Ungültiges Fertigstellungsdatum.')
    payload.due_date = faellig
  }
  if ('wiederholung' in input) {
    if (input.wiederholung !== null && !WIEDERHOLUNGEN.includes(input.wiederholung as Wiederholung))
      return fail(400, 'Ungültige Wiederholung.')
    payload.wiederholung = input.wiederholung as Wiederholung | null
    // Andere Regel ohne Intervall: «alle 3 Wochen» → «monatlich» heisst
    // jeden Monat, nicht alle 3 Monate
    if (payload.wiederholung !== current.wiederholung) payload.wiederholung_intervall = 1
  }
  if (input.wiederholung_intervall !== undefined && input.wiederholung_intervall !== null) {
    if (!istIntervall(input.wiederholung_intervall)) return fail(400, UNGUELTIGES_INTERVALL)
    const regel = 'wiederholung' in payload ? payload.wiederholung : current.wiederholung
    payload.wiederholung_intervall = regel ? input.wiederholung_intervall : 1
  }
  // Der Folge-Task einer Wiederholung wird aus der Fälligkeit
  // berechnet — beides zusammen betrachten, egal welches der beiden
  // Felder diese Änderung anfasst
  {
    const regel = 'wiederholung' in payload ? payload.wiederholung : current.wiederholung
    const datum = 'due_date' in payload ? payload.due_date : current.due_date
    if (regel && !datum) return fail(400, OHNE_DATUM_KEINE_WIEDERHOLUNG)
  }
  // Ordner-Zuweisung. Unter-Tasks liegen immer im Ordner ihres
  // Mutter-Tasks — der DB-Trigger führt das nach, das Feld wird hier
  // gar nicht erst übernommen.
  if ('folder_id' in input && !current.parent_task_id) {
    if (input.folder_id !== null && (typeof input.folder_id !== 'string' || !UUID_RE.test(input.folder_id)))
      return fail(400, 'Ungültiger Ordner.')
    payload.folder_id = input.folder_id as string | null
  }
  // Vertraulichkeit. Unter-Tasks folgen ihrem Mutter-Task — der
  // DB-Trigger würde einen abweichenden Wert ohnehin überschreiben.
  if (input.vertraulich !== undefined && input.vertraulich !== null) {
    if (typeof input.vertraulich !== 'boolean') return fail(400, 'Ungültiger Wert für «vertraulich».')
    if (!current.parent_task_id && input.vertraulich !== current.vertraulich)
      payload.vertraulich = input.vertraulich
  }
  // Umhängen in ein anderes Projekt. Über die Web-App verlangt die
  // RLS Mitgliedschaft in beiden Projekten (bzw. Admin-Rolle), über
  // MCP prüft das der Guard.
  const zielProjekt = typeof input.project_id === 'string' && input.project_id !== current.project_id
    ? input.project_id
    : null
  if (zielProjekt) {
    if (!UUID_RE.test(zielProjekt)) return fail(400, 'Ungültiges Zielprojekt.')
    if (current.parent_task_id)
      return fail(400, 'Unter-Tasks können nicht einzeln umgehängt werden — hänge den Mutter-Task um, die Unter-Tasks ziehen mit.')
    payload.project_id = zielProjekt
    // Ordner gehören zu genau einem Projekt — die Zuordnung fällt
    // beim Umhängen weg (die Unter-Tasks zieht der DB-Trigger nach)
    payload.folder_id = null
  }

  // Eigene Reihenfolge (sql/modul/17). Verschieben verschickt keine
  // Mail und ändert keinen anderen Wert der Aufgabe.
  if ('position' in input) {
    if (input.position !== null && alsPosition(input.position) === null) return fail(400, 'Ungültige Position.')
    payload.position = input.position as number | null
  }
  // Positionen der übrigen Aufgaben der Gruppe, falls sie neu
  // durchnummeriert werden muss — geschrieben nach der Aufgabe selbst
  let weiterePositionen = new Map<string, number>()
  if (input.reihenfolge !== undefined && input.reihenfolge !== null) {
    if (zielProjekt) return fail(400, 'Ungültige Reihenfolge.')
    const liste = tagIdListe(input.reihenfolge)
    if (!liste || !liste.includes(id) || liste.length > MAX_GRUPPE) return fail(400, 'Ungültige Reihenfolge.')
    const { data: gruppe, error: gruppeFehler } = await supabase
      .from('tasks')
      .select('id, position, project_id, parent_task_id')
      .in('id', liste)
    if (gruppeFehler || !gruppe) return fail(400, 'Ungültige Reihenfolge.')
    // Nur Geschwister zählen: dasselbe Projekt, derselbe Mutter-Task.
    // Was die Person nicht sieht (vertraulich), fehlt in `gruppe` und
    // bleibt, wo es ist.
    const bekannt = new Map(gruppe.map(g => [g.id as string, g]))
    const geschwister = liste.filter(x => {
      const g = bekannt.get(x)
      return !!g && g.project_id === current.project_id && (g.parent_task_id ?? null) === (current.parent_task_id ?? null)
    })
    if (!geschwister.includes(id)) return fail(400, 'Ungültige Reihenfolge.')
    weiterePositionen = neuePositionen(geschwister.map(x => ({ id: x, position: bekannt.get(x)?.position as number | null })), id)
    if (weiterePositionen.has(id)) payload.position = weiterePositionen.get(id) as number
    weiterePositionen.delete(id)
  }

  if (input.action === 'schliessen') {
    payload.status = 'geschlossen'
    payload.closed_at = new Date().toISOString()
    payload.closed_by = userId
  } else if (input.action === 'reaktivieren') {
    payload.status = 'offen'
    payload.closed_at = null
    payload.closed_by = null
  }

  // Tags: null = nicht mitgeschickt (bleiben unverändert), sonst die
  // neue Menge. Geprüft wird gegen die Firma des Zielprojekts.
  let tagIds: string[] | null = null
  if (input.tag_ids !== undefined && input.tag_ids !== null) {
    const liste = tagIdListe(input.tag_ids)
    if (!liste) return fail(400, 'Ungültige Tag-Auswahl.')
    const geprueft = await pruefeTags(supabase, zielProjekt ?? current.project_id, liste)
    if (!geprueft.ok) return geprueft
    tagIds = geprueft.data.map(t => t.id)
  }

  // Eine Reihenfolge, die schon so steht, ist keine Fehleingabe —
  // die Aufgabe wurde an ihren alten Platz zurückgelegt
  const nurReihenfolge = input.reihenfolge !== undefined && input.reihenfolge !== null
  if (Object.keys(payload).length === 0 && tagIds === null && !nurReihenfolge && weiterePositionen.size === 0)
    return fail(400, 'Keine Änderungen.')

  // Beim Umhängen ziehen die Unter-Tasks mit. Alle betroffenen
  // Zuständigen müssen im Zielprojekt Mitglied sein (DB-Trigger) —
  // vorab prüfen, um eine verständliche Meldung zu liefern.
  let kinder: { id: string; assignee_id: string | null }[] = []
  if (zielProjekt) {
    const { data: kinderData } = await supabase
      .from('tasks')
      .select('id, assignee_id')
      .eq('parent_task_id', id)
    kinder = kinderData ?? []

    // Zielprojekt ist ein persönliches: dort ist alles der Person
    // selbst zugewiesen (DB-Trigger), die Mitgliederprüfung unten
    // entfällt deshalb. Fremde persönliche Projekte sind tabu.
    const { data: ziel } = await supabase
      .from('projects')
      .select('persoenlich_fuer')
      .eq('id', zielProjekt)
      .single()
    if (ziel?.persoenlich_fuer && ziel.persoenlich_fuer !== userId)
      return fail(403, 'In das persönliche Projekt einer anderen Person kann nichts umgehängt werden.')

    const betroffene = ziel?.persoenlich_fuer ? [] : [...new Set(
      [('assignee_id' in payload ? payload.assignee_id : current.assignee_id), ...kinder.map(k => k.assignee_id)]
        .filter((a): a is string => !!a)
    )]
    if (betroffene.length > 0) {
      const { data: mitglieder } = await supabase
        .from('project_members')
        .select('profile_id')
        .eq('project_id', zielProjekt)
        .in('profile_id', betroffene)
      const istMitglied = new Set((mitglieder ?? []).map(m => m.profile_id))
      const fehlende = betroffene.filter(a => !istMitglied.has(a))
      if (fehlende.length > 0) {
        const { data: namen } = await supabase.from('mitarbeiter_verzeichnis').select('full_name').in('id', fehlende)
        const liste = (namen ?? []).map(n => n.full_name).join(', ')
        return fail(400, fehlende.length === 1
          ? 'Umhängen nicht möglich: {0} ist nicht Mitglied des Zielprojekts. Zuerst dort als Mitglied zufügen oder die Zuständigkeit ändern.'
          : 'Umhängen nicht möglich: {0} sind nicht Mitglied des Zielprojekts. Zuerst dort als Mitglied zufügen oder die Zuständigkeit ändern.', liste)
      }
    }
  }

  // Ohne Umhängen werden die Tags VOR der Zeile gesetzt: Wer eine
  // vertrauliche Aufgabe abgibt, ist danach womöglich nicht mehr
  // beteiligt und dürfte ihre Tags dann nicht mehr ändern (RLS über
  // is_member_of_task). Beim Umhängen bleibt es bei «danach» — dort
  // prüft der Tag-Trigger gegen die Firma des neuen Projekts.
  const tagsVorher = !!tagIds && !zielProjekt
  if (tagsVorher && tagIds) {
    const tagFehler = await setzeTaskTags(supabase, userId, id, tagIds)
    if (tagFehler) console.error('Tags konnten nicht gesetzt werden:', id)
  }

  // Werden nur Tags geändert, bleibt die Task-Zeile unangetastet —
  // ein UPDATE ohne Spalten lehnt PostgREST ab
  const { data: task, error } = Object.keys(payload).length > 0
    ? await supabase
        .from('tasks')
        .update(payload)
        .eq('id', id)
        .select(TASK_SELECT)
        .single()
    : await supabase
        .from('tasks')
        .select(TASK_SELECT)
        .eq('id', id)
        .single()

  if (error || !task) {
    // Trigger-Meldungen (Mitgliedschaft, Hierarchie, Schutz der
    // Urheberschaft und des Abschirmens) sind bereits deutsch
    // formuliert — direkt durchreichen
    const msg = error?.message.includes('Mitglied zugefügt') || error?.message.includes('Mitglied werden')
      ? txt('Der Zuständige muss zuerst dem Projekt als Mitglied zugefügt werden.')
      : error && /Unter-Task|Mutter-Task|Ordner|Beteiligte|erstellt hat|Externe/.test(error.message)
        ? error.message.replace(/^.*?:\s*/, '')
        : txt('Task konnte nicht gespeichert werden.')
    return fail(400, msg)
  }

  // Übrige Aufgaben der Gruppe neu nummeriert (nur wenn die Mitte
  // zwischen den Nachbarn nicht ging). Ein Fehler hier lässt die
  // Reihenfolge unvollständig, aber nichts kaputt — die Oberfläche
  // übernimmt die Positionen aus der Antwort.
  const positionen: Record<string, number> = {}
  if (typeof task.position === 'number') positionen[id] = task.position
  if (weiterePositionen.size > 0) {
    const ergebnisse = await Promise.all([...weiterePositionen].map(async ([tid, pos]) => {
      const { error: posFehler } = await supabase.from('tasks').update({ position: pos }).eq('id', tid)
      if (!posFehler) positionen[tid] = pos
      return posFehler
    }))
    if (ergebnisse.some(e => e)) console.error('Reihenfolge nicht vollständig gespeichert:', id)
  }

  // Vertrauliche Aufgabe abgegeben: wer weder erstellt hat noch
  // beobachtet, sieht sie ab jetzt nicht mehr. Die Oberfläche nimmt
  // sie dann aus der Liste. Über MCP (Service Role) ist das immer
  // false — dort prüft der Guard beim nächsten Zugriff.
  let zugriffEntfallen = false
  if (task.vertraulich) {
    const { data: nochSichtbar } = await supabase.from('tasks').select('id').eq('id', id).maybeSingle()
    zugriffEntfallen = !nochSichtbar
  }

  // Umhängen: Unter-Tasks nachziehen (erst nach dem Mutter-Task —
  // der Hierarchie-Trigger prüft gegen dessen Projekt) und Beobachter
  // entfernen, die im Zielprojekt nicht Mitglied sind
  if (zielProjekt) {
    if (kinder.length > 0) {
      const { error: kinderError } = await supabase
        .from('tasks')
        .update({ project_id: zielProjekt })
        .eq('parent_task_id', id)
      if (kinderError) console.error('Unter-Tasks konnten nicht umgehängt werden:', kinderError)
    }

    const taskIds = [id, ...kinder.map(k => k.id)]
    const { data: watcher } = await supabase
      .from('task_watchers')
      .select('id, profile_id')
      .in('task_id', taskIds)
    if (watcher && watcher.length > 0) {
      const { data: mitglieder } = await supabase
        .from('project_members')
        .select('profile_id')
        .eq('project_id', zielProjekt)
        .in('profile_id', [...new Set(watcher.map(w => w.profile_id))])
      const istMitglied = new Set((mitglieder ?? []).map(m => m.profile_id))
      const zuEntfernen = watcher.filter(w => !istMitglied.has(w.profile_id)).map(w => w.id)
      if (zuEntfernen.length > 0) {
        await supabase.from('task_watchers').delete().in('id', zuEntfernen)
      }
    }
  }

  // Tags setzen. Beim Umhängen in eine andere Firma räumt zusätzlich
  // ein DB-Trigger die dort ungültigen Zuordnungen weg — deshalb die
  // Tags danach frisch laden statt aus dem Select oben zu übernehmen.
  if (tagIds && !tagsVorher) {
    const tagFehler = await setzeTaskTags(supabase, userId, id, tagIds)
    if (tagFehler) console.error('Tags konnten nicht gesetzt werden:', id)
  }
  if ((tagIds || zielProjekt) && !zugriffEntfallen) {
    task.tags = await ladeTaskTags(supabase, id)
  }

  const taskPath = `${hostLesen().basisPfad}/${task.project_id}?task=${task.id}`
  const projektName = task.project?.name ?? ''
  const assigneeChanged = 'assignee_id' in payload && payload.assignee_id !== current.assignee_id

  // Schliessen wird separat an Ersteller und Zuständige(n) gemeldet
  const wurdeGeschlossen = payload.status === 'geschlossen' && current.status !== 'geschlossen'

  // Wiederkehrender Task: beim Schliessen den Folge-Task gemäss
  // Regel erstellen (gleicher Titel/Beschreibung/Zuständiger)
  let folgeTask = null
  if (wurdeGeschlossen && task.wiederholung && hatFaelligkeit(task.due_date)) {
    const { data: neu, error: folgeError } = await supabase
      .from('tasks')
      .insert({
        project_id: task.project_id,
        titel: task.titel,
        beschreibung: task.beschreibung,
        assignee_id: task.assignee_id,
        due_date: naechsteFaelligkeit(task.due_date, task.wiederholung as Wiederholung, task.wiederholung_intervall),
        wiederholung: task.wiederholung,
        wiederholung_intervall: task.wiederholung_intervall,
        // Der Folge-Task bleibt im gleichen Ordner — und an derselben
        // Stelle der eigenen Reihenfolge
        folder_id: task.folder_id,
        position: typeof task.position === 'number' ? task.position : null,
        vertraulich: task.vertraulich,
        created_by: userId,
      })
      .select(TASK_SELECT)
      .single()
    if (folgeError) {
      console.error('Folge-Task konnte nicht erstellt werden:', folgeError)
    } else {
      folgeTask = neu
      // Vertraulicher Folge-Task: Ersteller ist, wer geschlossen hat.
      // Damit der Kreis der Beteiligten derselbe bleibt, werden die
      // Beobachter übernommen und wer den Vorgänger erstellt hat als
      // Beobachter ergänzt — sonst ginge dieser Person der Zugriff verloren.
      if (task.vertraulich && neu) {
        const { data: bisher } = await supabase.from('task_watchers').select('profile_id').eq('task_id', id)
        const beobachter = [...new Set([
          ...(bisher ?? []).map(w => w.profile_id),
          ...(task.created_by ? [task.created_by] : []),
        ])].filter(pid => pid !== userId && pid !== neu.assignee_id)
        if (beobachter.length > 0) {
          const { error: watcherError } = await supabase
            .from('task_watchers')
            .upsert(
              beobachter.map(profile_id => ({ task_id: neu.id, profile_id, added_by: userId })),
              { onConflict: 'task_id,profile_id', ignoreDuplicates: true }
            )
          if (watcherError) console.error('Beobachter des Folge-Tasks nicht übernommen:', watcherError)
        }
      }
      // Der Folge-Task erbt die Tags des geschlossenen Tasks
      const geerbt = (task.tags ?? []).map(z => z.tag?.id).filter((tid): tid is string => !!tid)
      if (geerbt.length > 0 && folgeTask) {
        await setzeTaskTags(supabase, userId, folgeTask.id, geerbt)
        folgeTask.tags = await ladeTaskTags(supabase, folgeTask.id)
      }
      // Private Tags aller Personen gehen mit (sql/modul/20). Wer schliesst,
      // sieht die der anderen nicht, darum kopiert sie die Datenbank. Ein
      // Fehler (auch: Migration fehlt noch) hält das Schliessen nicht auf.
      const { error: privatFehler } = await supabase.rpc('private_tags_an_folgetask', { p_von: id, p_nach: neu.id })
      if (privatFehler) console.error('Private Tags des Folge-Tasks nicht übernommen:', privatFehler.message)
    }
  }

  // Inhaltliche Änderungen für die Info-Mail an den Verantwortlichen
  // — als Funktionen, die Zeile entsteht in der Sprache der Empfängerin
  const aenderungen: Aenderung[] = []
  if (payload.titel && payload.titel !== current.titel) {
    const [alt, neu] = [current.titel, payload.titel]
    aenderungen.push(({ t: txt }) => txt('Titel: «{0}» → «{1}»', alt, neu))
  }
  if ('due_date' in payload && payload.due_date !== current.due_date) {
    const [alt, neu] = [current.due_date, payload.due_date as string | null]
    aenderungen.push(sp => {
      const txt = sp.t
      return txt('Fälligkeit: {0} → {1}', formatDatum(alt, sp), formatDatum(neu, sp))
    })
  }
  if (payload.status === 'offen' && current.status !== 'offen')
    aenderungen.push(({ t: txt }) => txt('Status: reaktiviert (offen)'))
  if (zielProjekt)
    aenderungen.push(({ t: txt }) => txt('Projekt gewechselt — die Aufgabe liegt jetzt im Projekt «{0}»', projektName))
  if (payload.vertraulich === true)
    aenderungen.push(({ t: txt }) => txt('Vertraulich: nur noch für Beteiligte sichtbar'))
  if (payload.vertraulich === false)
    aenderungen.push(({ t: txt }) => txt('Nicht mehr vertraulich: für alle Projektmitglieder sichtbar'))

  // Awaited — auf Vercel wird die Function nach der Response
  // eingefroren, nicht awaitete Promises laufen sonst nie. Fehler
  // fängt die Mail-Funktion intern ab.
  if (wurdeGeschlossen && !optionen.ohneMail) {
    const akteur = await akteurVon(supabase, userId, txt('Ein Teammitglied'))

    // Nur Ersteller und Zuständige(r) werden informiert — wer selbst
    // schliesst, erhält keine Mail. Bei einer Schlussnotiz entfällt
    // diese Mail: dort meldet die Notiz-Mail den Abschluss mit.
    if (!optionen.ohneAbschlussMail) {
      const empfaengerIds = [...new Set(
        [task.created_by, task.assignee_id].filter(
          (pid): pid is string => !!pid && pid !== userId
        )
      )]
      const empfaenger = await empfaengerLaden(supabase, task.project_id, empfaengerIds)
      await Promise.allSettled(empfaenger.map(p =>
        sendTaskClosedMail({
          to: p.email,
          empfaengerName: p.full_name,
          empfaengerId: p.id,
          taskTitel: task.titel,
          projektName,
          geschlossenVon: akteur.name,
          antwortAn: akteur.email,
          taskPath,
          vertraulich: task.vertraulich,
        })
      ))
    }

    // Folge-Task eines wiederkehrenden Tasks: Verantwortlichen
    // über die neue Aufgabe informieren
    const [folgeZustaendig] = folgeTask && folgeTask.assignee_id !== userId
      ? await empfaengerLaden(supabase, folgeTask.project_id, [folgeTask.assignee_id])
      : []
    if (folgeTask && folgeZustaendig) {
      await sendTaskAssignedMail({
        to: folgeZustaendig.email,
        empfaengerName: folgeZustaendig.full_name,
        empfaengerId: folgeZustaendig.id,
        taskTitel: folgeTask.titel,
        projektName,
        dueDate: folgeTask.due_date,
        zugewiesenVon: akteur.name,
        antwortAn: akteur.email,
        taskPath: `${hostLesen().basisPfad}/${folgeTask.project_id}?task=${folgeTask.id}`,
        vertraulich: folgeTask.vertraulich,
      })
    }
  }

  if (!optionen.ohneMail && (assigneeChanged || aenderungen.length > 0)) {
    const akteur = await akteurVon(supabase, userId, txt('Ein Teammitglied'))
    // Beim Umhängen zählt für die bisherige Person das alte Projekt
    const [[neuZustaendig], [oldAssignee]] = await Promise.all([
      task.assignee_id !== userId ? empfaengerLaden(supabase, task.project_id, [task.assignee_id]) : [],
      assigneeChanged && current.assignee_id !== userId
        ? empfaengerLaden(supabase, current.project_id, [current.assignee_id])
        : [],
    ])

    if (assigneeChanged) {
      // Neuer Verantwortlicher erhält die Zuweisungs-Mail …
      if (neuZustaendig) {
        await sendTaskAssignedMail({
          to: neuZustaendig.email,
          empfaengerName: neuZustaendig.full_name,
          empfaengerId: neuZustaendig.id,
          taskTitel: task.titel,
          projektName,
          dueDate: task.due_date,
          zugewiesenVon: akteur.name,
          antwortAn: akteur.email,
          taskPath,
          vertraulich: task.vertraulich,
        })
      }
      // … der bisherige die Abgabe-Mail
      if (oldAssignee) {
        await sendTaskUnassignedMail({
          to: oldAssignee.email,
          empfaengerName: oldAssignee.full_name,
          empfaengerId: oldAssignee.id,
          taskTitel: task.titel,
          projektName,
          geaendertVon: akteur.name,
          antwortAn: akteur.email,
          vertraulich: task.vertraulich,
        })
      }
    } else if (aenderungen.length > 0 && neuZustaendig) {
      // Verantwortlicher bleibt gleich → Änderungs-Mail
      await sendTaskChangedMail({
        to: neuZustaendig.email,
        empfaengerName: neuZustaendig.full_name,
        empfaengerId: neuZustaendig.id,
        taskTitel: current.titel,
        projektName,
        aenderungen,
        geaendertVon: akteur.name,
        antwortAn: akteur.email,
        taskPath,
        vertraulich: task.vertraulich,
      })
    }
  }

  return done({ task, folgeTask, zugriffEntfallen, positionen })
}

// Task löschen
export async function deleteTask(supabase: Db, id: string) {
  const { error, count } = await supabase
    .from('tasks')
    .delete({ count: 'exact' })
    .eq('id', id)

  if (error || !count) return fail(400, 'Task konnte nicht gelöscht werden.')
  return done({ success: true })
}

// ------------------------------------------------------------
// Notizen
// ------------------------------------------------------------

export interface AddNoteInput {
  text?: unknown
  file_path?: unknown
  file_name?: unknown
  inform_profile_id?: unknown
  schliessen?: unknown
}

// Notiz anfügen (Notizen sind unveränderlich). Optional: Datei-Anhang
// (bereits in den Storage hochgeladen) und eine zusätzlich zu
// informierende Person — sie wird als Beobachter gespeichert und ab
// sofort bei jeder neuen Notiz informiert.
//
// `schliessen: true` macht daraus eine Schlussnotiz: der Task wird
// unmittelbar danach geschlossen und archiviert, und alle Beteiligten
// erhalten eine einzige Mail, die Notiz und Abschluss zusammen meldet.
export async function addTaskNote(
  supabase: Db,
  userId: string,
  id: string,
  input: AddNoteInput,
  optionen: MailOptionen = {}
) {
  const { text, file_path, file_name, inform_profile_id, schliessen } = input

  if (!text || typeof text !== 'string' || !text.trim() || text.length > 5000)
    return fail(400, 'Ungültiger Notiztext.')
  if (file_path && (typeof file_path !== 'string' || !file_path.startsWith(`${id}/`)))
    return fail(400, 'Ungültiger Dateipfad.')
  if (file_path && (!file_name || typeof file_name !== 'string'))
    return fail(400, 'Dateiname fehlt.')
  if (inform_profile_id && (typeof inform_profile_id !== 'string' || !UUID_RE.test(inform_profile_id)))
    return fail(400, 'Ungültige Person.')
  if (schliessen !== undefined && schliessen !== null && typeof schliessen !== 'boolean')
    return fail(400, 'Ungültiger Wert für «schliessen».')

  const { data: note, error } = await supabase
    .from('task_notes')
    .insert({
      task_id: id,
      author_id: userId,
      text: text.trim(),
      file_path: (file_path as string) || null,
      file_name: file_path ? (file_name as string) : null,
    })
    .select('*, author:mitarbeiter_verzeichnis!task_notes_author_id_fkey(id, full_name)')
    .single()

  if (error || !note) return fail(400, 'Notiz konnte nicht gespeichert werden.')

  // Zusätzliche Person als Beobachter speichern (bleibt dauerhaft;
  // Duplikate ignorieren). Der DB-Trigger prüft die Projektmitgliedschaft.
  let watcherFehler: string | null = null
  if (inform_profile_id) {
    const { error: watcherError } = await supabase
      .from('task_watchers')
      .upsert(
        { task_id: id, profile_id: inform_profile_id as string, added_by: userId },
        { onConflict: 'task_id,profile_id', ignoreDuplicates: true }
      )
    if (watcherError) {
      watcherFehler = watcherError.message.includes('Mitglied')
        ? 'Die zu informierende Person muss Mitglied des Projekts sein.'
        : 'Person konnte nicht als Beobachter gespeichert werden.'
    }
  }

  // Schlussnotiz: erst schliessen, dann die Mail — sie soll den
  // Abschluss bereits melden können. Die «Aufgabe geschlossen»-Mail
  // von updateTask entfällt deshalb (sonst zwei Mails für dieselbe
  // Sache). Scheitert das Schliessen (z. B. offene Unter-Tasks), bleibt
  // die Notiz gespeichert — Notizen sind unveränderlich — und der
  // Grund geht als `abschlussFehler` zurück.
  let geschlossenerTask: Record<string, unknown> | null = null
  let folgeTask: Record<string, unknown> | null = null
  let abschlussFehler: string | null = null
  if (schliessen) {
    const ergebnis = await updateTask(
      supabase,
      userId,
      id,
      { action: 'schliessen' },
      { ohneAbschlussMail: true, ohneMail: optionen.ohneMail }
    )
    if (ergebnis.ok) {
      geschlossenerTask = ergebnis.data.task as Record<string, unknown>
      folgeTask = (ergebnis.data.folgeTask ?? null) as Record<string, unknown> | null
    } else {
      abschlussFehler = ergebnis.error
    }
  }

  // Ohne Benachrichtigung ist hier Schluss — alles Folgende dient
  // ausschliesslich dem Mailversand, samt seiner drei Abfragen.
  if (optionen.ohneMail) {
    return done({ note, watcherFehler, task: geschlossenerTask, folgeTask, abschlussFehler })
  }

  // Task-Kontext, Verantwortlichen und Beobachter für die Mails laden
  const [{ data: task }, { data: watchers }, akteur] = await Promise.all([
    supabase
      .from('tasks')
      .select('id, titel, project_id, vertraulich, assignee_id, created_by, project:projects(name)')
      .eq('id', id)
      .single(),
    supabase
      .from('task_watchers')
      .select('profile_id')
      .eq('task_id', id),
    akteurVon(supabase, userId, txt('Ein Teammitglied')),
  ])

  // Der Verantwortliche und der Ersteller der Aufgabe werden bei jeder
  // Notiz informiert, dazu die Beobachter; der Autor der Notiz nie
  const empfaenger = task
    ? await empfaengerLaden(
        supabase,
        task.project_id,
        [task.assignee_id, task.created_by, ...(watchers ?? []).map(w => w.profile_id)].filter(pid => pid !== userId)
      )
    : []

  if (task && empfaenger.length > 0) {
    // Datei-Anhang aus dem Storage laden (falls vorhanden und nicht zu gross)
    let attachments: MailAttachment[] | undefined
    if (note.file_path && note.file_name) {
      const { data: blob } = await supabase.storage.from('task-attachments').download(note.file_path)
      if (blob && blob.size <= MAX_ATTACHMENT_BYTES) {
        attachments = [{
          filename: note.file_name,
          content: Buffer.from(await blob.arrayBuffer()).toString('base64'),
        }]
      }
    }

    // Awaited — auf Vercel wird die Function nach der Response
    // eingefroren. Fehler fängt die Mail-Funktion ab; allSettled sorgt
    // zusätzlich dafür, dass ein einzelner Ausfall den Versand an die
    // übrigen Empfänger nicht mitreisst.
    await Promise.allSettled(empfaenger.map(p =>
      sendTaskNoteMail({
        to: p.email,
        empfaengerName: p.full_name,
        empfaengerId: p.id,
        taskTitel: task.titel,
        projektName: task.project?.name ?? '',
        notizText: note.text,
        autor: akteur.name,
        antwortAn: akteur.email,
        taskPath: `${hostLesen().basisPfad}/${task.project_id}?task=${task.id}`,
        attachments,
        abschluss: !!geschlossenerTask,
        vertraulich: task.vertraulich,
      })
    ))
  }

  return done({ note, watcherFehler, task: geschlossenerTask, folgeTask, abschlussFehler })
}
