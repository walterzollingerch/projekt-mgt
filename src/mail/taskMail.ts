import { Resend } from 'resend'
import { escapeHtml, escapeHtmlMitLinks } from '../hilfen'
import { hostLesen, localeFuer, spracheVon, tFuer } from '../host'
import { hatFaelligkeit, istUeberfaelligAm } from '../logik/faelligkeit'
import { machT, type T } from '../texte'

// ============================================================
// Sprache: Jede Mail entsteht in der Sprache ihrer Empfängerin
// (`empfaengerId` → `host.sprachen`, seit v1.30.0). Ohne ID oder ohne
// Eintrag geht sie deutsch. Übersetzt werden die Sätze der Mail;
// Titel, Projektnamen und Notiztexte bleiben, wie sie eingegeben
// wurden.
// ============================================================

/** Was eine Mail zum Übersetzen braucht */
export interface Sprachkontext {
  t: T
  /** Region fürs Datum, z.B. `de-CH` */
  locale: string
}

const DEUTSCH: Sprachkontext = { t: machT(), locale: 'de-CH' }

async function sprachkontext(empfaengerId?: string | null): Promise<Sprachkontext> {
  const sprache = await spracheVon(empfaengerId)
  return sprache ? { t: tFuer(sprache), locale: localeFuer(sprache) } : { ...DEUTSCH, t: tFuer() }
}

// Datum formatieren (due_date kommt als YYYY-MM-DD). Ohne Datum steht
// der Hinweis — seit sql/modul/16 ist die Fälligkeit freiwillig.
function formatDatum(dateStr: string | null | undefined, { t: txt, locale }: Sprachkontext = DEUTSCH): string {
  if (!hatFaelligkeit(dateStr)) return txt('Ohne Fälligkeitsdatum').toLowerCase()
  return new Date(`${dateStr.slice(0, 10)}T00:00:00`).toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' })
}

/** Setzt bereits fertiges HTML an `{0}`, `{1}` … eines übersetzten Satzes (`txt()` ohne Werte) */
function htmlSatz(satz: string, ...html: string[]): string {
  return escapeHtml(satz).replace(/\{(\d+)\}/g, (_, i) => html[Number(i)] ?? '')
}

export interface MailAttachment {
  filename: string
  /** Dateiinhalt Base64-codiert (Resend-Format) */
  content: string
}

interface PortalMailParams {
  to: string
  empfaengerName: string
  /** Sprache der Empfängerin */
  sprache: Sprachkontext
  subject: string
  intro: string
  buttonLabel?: string
  buttonPath?: string
  attachments?: MailAttachment[]
  /**
   * Adresse der Person, die die Benachrichtigung ausgelöst hat.
   * Landet als Reply-To in der Mail, damit eine Antwort bei ihr
   * ankommt und nicht im Sammelpostfach (RESEND_REPLY_TO).
   */
  antwortAn?: string | null
  /** Zusätzlicher Inhalt nach dem Einleitungstext (bereits escaptes HTML) */
  inhaltHtml?: string
  /** Dasselbe für die Textfassung */
  inhaltText?: string
  /** Kleingedrucktes über der Grussformel (bereits escaptes HTML) */
  fussHtml?: string
  /**
   * Die Aufgabe ist vertraulich (sql/modul/13): Betreff mit Vermerk
   * und ein Hinweis, dass nur Beteiligte sie sehen.
   */
  vertraulich?: boolean
}

const VERTRAULICH_HINWEIS = (txt: T) =>
  txt('Diese Aufgabe ist vertraulich: Im Portal sehen sie nur die zuständige Person, wer sie erstellt hat und wer bei Notizen informiert wird. Bitte nicht weiterleiten.')

// Versendet Benachrichtigungen für das Projekt-Mgt-Modul. Ohne
// RESEND_API_KEY wird still übersprungen (der Workflow darf nicht
// an fehlender Mail scheitern).
//
// Diese Hülle fängt ab, was der Versand werfen kann: Resend liefert
// Fehler der API zwar als error-Objekt zurück, wirft aber bei
// Netzwerkproblemen, Timeouts und Rate-Limits. Ein solcher Fehler darf
// den Aufrufer nie erreichen — die Mail geht dem Schreibvorgang in der
// Datenbank zeitlich nach, der Datensatz ist also längst gespeichert.
// Käme der Fehler durch, meldete das Portal «Unerwarteter Fehler»,
// obwohl gespeichert wurde; der Client (MCP-Agent oder UI) wiederholte
// den Aufruf und erzeugte doppelte Aufgaben und doppelte Notizen —
// Notizen sind unveränderlich und lassen sich nicht mehr entfernen.
async function sendProjektMgtMail(params: PortalMailParams): Promise<boolean> {
  // Die App führt ihre eigene Benachrichtigung (host.mails = false):
  // still nichts senden, ohne Eintrag im Fehlerprotokoll.
  if (hostLesen().mails === false) return false
  try {
    return await sendeUeberResend(params)
  } catch (fehler) {
    console.error('Projekt-Mgt-Mail fehlgeschlagen (Ausnahme):', fehler)
    return false
  }
}

async function sendeUeberResend({ to, empfaengerName, sprache: { t: txt }, subject: betreff, intro, buttonLabel, buttonPath, attachments, antwortAn, inhaltHtml, inhaltText: inhalt, fussHtml: fuss, vertraulich }: PortalMailParams): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    // Ohne Key wird still übersprungen (der Workflow darf nicht an
    // fehlender Mail scheitern) — aber im Log sichtbar, sonst sucht
    // man den fehlenden Versand vergeblich in Resend
    console.error('Projekt-Mgt-Mail übersprungen: RESEND_API_KEY ist nicht gesetzt.')
    return false
  }

  const subject = vertraulich ? txt('[Vertraulich] {0}', betreff) : betreff
  const fussHtml = vertraulich
    ? `<strong>${escapeHtml(VERTRAULICH_HINWEIS(txt))}</strong>${fuss ? `<br/><br/>${fuss}` : ''}`
    : fuss
  const inhaltText = vertraulich
    ? `${inhalt ? `${inhalt}\n\n` : ''}${VERTRAULICH_HINWEIS(txt)}`
    : inhalt

  const resend = new Resend(apiKey)
  const { appUrl, marke } = hostLesen()
  const fromName = marke.mailVonName
  const fromEmail = marke.mailVonAdresse
  const link = buttonPath ? `${appUrl}${buttonPath}` : null

  // Antworten sollen bei der auslösenden Person landen; nur wenn die
  // nicht bekannt ist, greift das Sammelpostfach aus der Env
  const replyTo = antwortAn?.trim() || process.env.RESEND_REPLY_TO

  const { error } = await resend.emails.send({
    from: `${fromName} <${fromEmail}>`,
    ...(replyTo ? { replyTo } : {}),
    ...(attachments && attachments.length > 0 ? { attachments } : {}),
    to,
    subject,
    text: `${txt('Hallo {0},', empfaengerName)}\n\n${intro}\n${inhaltText ? `\n${inhaltText}\n` : ''}${link && buttonLabel ? `\n${buttonLabel}: ${link}\n` : ''}\n${txt('Freundliche Grüsse')}\n${marke.absender}`,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;">
        <div style="background:#1a5276;padding:24px 32px;border-radius:8px 8px 0 0;">
          <h1 style="color:#fff;margin:0;font-size:18px;">${escapeHtml(marke.titel)}</h1>
        </div>
        <div style="background:#fff;padding:32px;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 8px 8px;">
          <p style="color:#374151;font-size:15px;">${htmlSatz(txt('Hallo {0},'), `<strong>${escapeHtml(empfaengerName)}</strong>`)}</p>
          <p style="color:#374151;font-size:15px;white-space:pre-line;">${escapeHtmlMitLinks(intro)}</p>
          ${inhaltHtml ?? ''}
          ${link && buttonLabel ? `
          <div style="margin:24px 0;">
            <a href="${link}"
               style="background:#1a5276;color:#fff;padding:12px 24px;border-radius:6px;text-decoration:none;font-size:14px;font-weight:bold;">
              ${escapeHtml(buttonLabel)}
            </a>
          </div>` : ''}
          <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0;" />
          ${fussHtml ? `<p style="color:#9ca3af;font-size:12px;margin:0 0 12px;">${fussHtml}</p>` : ''}
          <p style="color:#9ca3af;font-size:13px;margin:0;">${escapeHtml(txt('Freundliche Grüsse'))}<br/>${escapeHtml(marke.absender)}</p>
        </div>
      </div>`,
  })

  if (error) {
    console.error('Projekt-Mgt-Mail fehlgeschlagen:', error)
    return false
  }
  return true
}

// --- Task-Verantwortung ---

/** Was jede Benachrichtigung über die Empfängerin wissen muss */
interface Empfaengerin {
  to: string
  empfaengerName: string
  /** Profil-ID — bestimmt die Sprache der Mail; ohne ID deutsch */
  empfaengerId?: string | null
  antwortAn?: string | null
}

/**
 * Name der auslösenden Person. Fehlt er, steht ein deutscher
 * Platzhalter da (`akteurVon` im Service: «Ein Teammitglied») — den
 * übersetzt das Wörterbuch, echte Namen kennt es nicht.
 */
const wer = (txt: T, name: string) => txt(name)

interface TaskAssignedMailParams extends Empfaengerin {
  taskTitel: string
  projektName: string
  dueDate: string | null
  zugewiesenVon: string
  taskPath: string
  vertraulich?: boolean
}

// Neuer Verantwortlicher: Task wurde dir zugewiesen
export async function sendTaskAssignedMail({ to, empfaengerName, empfaengerId, taskTitel, projektName, dueDate, zugewiesenVon, taskPath, antwortAn, vertraulich }: TaskAssignedMailParams): Promise<boolean> {
  const sprache = await sprachkontext(empfaengerId)
  const { t: txt } = sprache
  const mitDatum = hatFaelligkeit(dueDate)
  const datum = formatDatum(dueDate, sprache)
  return sendProjektMgtMail({
    to,
    empfaengerName,
    sprache,
    subject: mitDatum ? txt('Neue Aufgabe: {0} (fällig {1})', taskTitel, datum) : txt('Neue Aufgabe: {0} ({1})', taskTitel, datum),
    intro: mitDatum
      ? txt('{0} hat dir im Projekt «{1}» eine Aufgabe zugewiesen: «{2}» — fällig am {3}.', wer(txt, zugewiesenVon), projektName, taskTitel, datum)
      : txt('{0} hat dir im Projekt «{1}» eine Aufgabe zugewiesen: «{2}» — {3}.', wer(txt, zugewiesenVon), projektName, taskTitel, datum),
    buttonLabel: txt('Aufgabe öffnen'),
    buttonPath: taskPath,
    antwortAn,
    vertraulich,
  })
}

// Bisheriger Verantwortlicher: Verantwortung wurde entzogen
export async function sendTaskUnassignedMail({ to, empfaengerName, empfaengerId, taskTitel, projektName, geaendertVon, antwortAn, vertraulich }: Empfaengerin & { taskTitel: string; projektName: string; geaendertVon: string; vertraulich?: boolean }): Promise<boolean> {
  const sprache = await sprachkontext(empfaengerId)
  const { t: txt } = sprache
  return sendProjektMgtMail({
    to,
    empfaengerName,
    sprache,
    subject: txt('Aufgabe abgegeben: {0}', taskTitel),
    intro: txt('{0} hat die Verantwortung für die Aufgabe «{1}» im Projekt «{2}» neu vergeben. Du bist nicht mehr zuständig.', wer(txt, geaendertVon), taskTitel, projektName),
    antwortAn,
    vertraulich,
  })
}

/**
 * Eine Zeile der Änderungs-Mail. Als Funktion, weil sie erst in der
 * Sprache der Empfängerin entsteht — gebaut wird die Liste im Service,
 * bevor feststeht, wer die Mail bekommt.
 */
export type Aenderung = (sprache: Sprachkontext) => string

// Verantwortlicher: Titel, Fälligkeit oder Status wurden geändert
export async function sendTaskChangedMail({ to, empfaengerName, empfaengerId, taskTitel, projektName, aenderungen, geaendertVon, taskPath, antwortAn, vertraulich }: Empfaengerin & { taskTitel: string; projektName: string; aenderungen: Aenderung[]; geaendertVon: string; taskPath: string; vertraulich?: boolean }): Promise<boolean> {
  const sprache = await sprachkontext(empfaengerId)
  const { t: txt } = sprache
  const liste = aenderungen.map(a => `• ${a(sprache)}`).join('\n')
  return sendProjektMgtMail({
    to,
    empfaengerName,
    sprache,
    subject: txt('Aufgabe geändert: {0}', taskTitel),
    intro: `${txt('{0} hat deine Aufgabe «{1}» im Projekt «{2}» geändert:', wer(txt, geaendertVon), taskTitel, projektName)}\n${liste}`,
    buttonLabel: txt('Aufgabe öffnen'),
    buttonPath: taskPath,
    antwortAn,
    vertraulich,
  })
}

// Ersteller + Zuständige(r): Aufgabe wurde geschlossen und archiviert
export async function sendTaskClosedMail({ to, empfaengerName, empfaengerId, taskTitel, projektName, geschlossenVon, taskPath, antwortAn, vertraulich }: Empfaengerin & { taskTitel: string; projektName: string; geschlossenVon: string; taskPath: string; vertraulich?: boolean }): Promise<boolean> {
  const sprache = await sprachkontext(empfaengerId)
  const { t: txt } = sprache
  return sendProjektMgtMail({
    to,
    empfaengerName,
    sprache,
    subject: txt('Aufgabe geschlossen: {0}', taskTitel),
    intro: txt('{0} hat die Aufgabe «{1}» im Projekt «{2}» geschlossen und archiviert.', wer(txt, geschlossenVon), taskTitel, projektName),
    buttonLabel: txt('Aufgabe öffnen'),
    buttonPath: taskPath,
    antwortAn,
    vertraulich,
  })
}

// Beobachter: neue Notiz im Task (Datei-Anhang wird mitversendet).
// Ist die Notiz eine Schlussnotiz, meldet dieselbe Mail zugleich den
// Abschluss — sonst bekämen Ersteller und Zuständige(r) zwei Mails,
// die dasselbe erzählen.
export async function sendTaskNoteMail({ to, empfaengerName, empfaengerId, taskTitel, projektName, notizText, autor, taskPath, attachments, antwortAn, abschluss, vertraulich }: Empfaengerin & { taskTitel: string; projektName: string; notizText: string; autor: string; taskPath: string; attachments?: MailAttachment[]; abschluss?: boolean; vertraulich?: boolean }): Promise<boolean> {
  const sprache = await sprachkontext(empfaengerId)
  const { t: txt } = sprache
  const dateien = (attachments ?? []).map(a => a.filename).join(', ')
  const anhang = dateien ? `\n\n${txt('Datei im Anhang: {0}', dateien)}` : ''
  return sendProjektMgtMail({
    to,
    empfaengerName,
    sprache,
    subject: abschluss ? txt('Aufgabe geschlossen: {0}', taskTitel) : txt('Neue Notiz: {0}', taskTitel),
    intro: abschluss
      ? `${txt('{0} hat die Aufgabe «{1}» im Projekt «{2}» mit einer Schlussnotiz geschlossen und archiviert:', wer(txt, autor), taskTitel, projektName)}\n\n${txt('«{0}»', notizText)}${anhang}`
      : `${txt('{0} hat der Aufgabe «{1}» im Projekt «{2}» eine Notiz angefügt:', wer(txt, autor), taskTitel, projektName)}\n\n${txt('«{0}»', notizText)}${anhang}`,
    buttonLabel: txt('Aufgabe öffnen'),
    buttonPath: taskPath,
    attachments,
    antwortAn,
    vertraulich,
  })
}

// --- Projektmitgliedschaft ---

export async function sendMemberAddedMail({ to, empfaengerName, empfaengerId, projektName, geaendertVon, projektPath, antwortAn }: Empfaengerin & { projektName: string; geaendertVon: string; projektPath: string }): Promise<boolean> {
  const sprache = await sprachkontext(empfaengerId)
  const { t: txt } = sprache
  return sendProjektMgtMail({
    to,
    empfaengerName,
    sprache,
    subject: txt('Projekt «{0}»: du bist jetzt Mitglied', projektName),
    intro: txt('{0} hat dich dem Projekt «{1}» als Mitglied zugefügt. Du kannst jetzt Tasks sehen, anlegen und zugewiesen bekommen.', wer(txt, geaendertVon), projektName),
    buttonLabel: txt('Projekt öffnen'),
    buttonPath: projektPath,
    antwortAn,
  })
}

export async function sendMemberRemovedMail({ to, empfaengerName, empfaengerId, projektName, geaendertVon, antwortAn }: Empfaengerin & { projektName: string; geaendertVon: string }): Promise<boolean> {
  const sprache = await sprachkontext(empfaengerId)
  const { t: txt } = sprache
  return sendProjektMgtMail({
    to,
    empfaengerName,
    sprache,
    subject: txt('Projekt «{0}»: Mitgliedschaft beendet', projektName),
    intro: txt('{0} hat dich aus dem Projekt «{1}» entfernt. Du hast keinen Zugriff mehr auf dessen Tasks.', wer(txt, geaendertVon), projektName),
    antwortAn,
  })
}

// --- Tägliche Aufgaben-Mail ---

export interface TagesmailTask {
  id: string
  titel: string
  /** null = ohne Fälligkeitsdatum (sql/modul/16) */
  due_date: string | null
  project_id: string
  projektName: string
  firmaName: string | null
  istUnterTask: boolean
}

/** Mehr Zeilen machen die Mail unlesbar — der Rest steht im Portal */
const TAGESMAIL_MAX_WEITERE = 100

function datumMitTag(iso: string | null, { t: txt, locale }: Sprachkontext): string {
  if (!hatFaelligkeit(iso)) return txt('Ohne Fälligkeitsdatum')
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`)
  // «Mo 07.12.2026» bzw. «Mon 07.12.2026»: Wochentag ohne Punkt
  const tag = d.toLocaleDateString(locale, { weekday: 'short', timeZone: 'UTC' }).replace(/\.$/, '')
  const datum = d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' })
  return `${tag} ${datum}`
}

function tagesmailTabelle(tasks: TagesmailTask[], stichtag: string, basis: string, sprache: Sprachkontext): string {
  const { t: txt } = sprache
  const zeilen = tasks.map(task => {
    const ueberfaellig = istUeberfaelligAm(task.due_date, stichtag)
    const heute = task.due_date === stichtag
    const datumFarbe = ueberfaellig ? '#b91c1c' : heute ? '#b45309' : '#374151'
    const vermerk = ueberfaellig ? ` · ${txt('überfällig')}` : heute ? ` · ${txt('heute')}` : ''
    const projekt = task.firmaName ? `${task.projektName} · ${task.firmaName}` : task.projektName
    const link = `${basis}/${task.project_id}?task=${task.id}`
    return `
      <tr>
        <td style="padding:8px 10px 8px 0;border-bottom:1px solid #f3f4f6;white-space:nowrap;vertical-align:top;color:${datumFarbe};font-size:13px;${ueberfaellig || heute ? 'font-weight:bold;' : ''}">${escapeHtml(datumMitTag(task.due_date, sprache))}${escapeHtml(vermerk)}</td>
        <td style="padding:8px 0;border-bottom:1px solid #f3f4f6;vertical-align:top;font-size:14px;">
          <a href="${link}" style="color:#1a5276;text-decoration:none;font-weight:bold;">${task.istUnterTask ? '↳ ' : ''}${escapeHtml(task.titel)}</a>
          <div style="color:#6b7280;font-size:12px;margin-top:2px;">${escapeHtml(projekt)}</div>
        </td>
      </tr>`
  }).join('')
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:0 0 8px;">${zeilen}</table>`
}

function tagesmailText(tasks: TagesmailTask[], stichtag: string, sprache: Sprachkontext): string {
  const { t: txt } = sprache
  return tasks.map(task => {
    const vermerk = istUeberfaelligAm(task.due_date, stichtag) ? ` (${txt('überfällig')})` : task.due_date === stichtag ? ` (${txt('heute')})` : ''
    return `• ${datumMitTag(task.due_date, sprache)}${vermerk} — ${task.titel} [${task.projektName}]`
  }).join('\n')
}

// Abonnent:in: Übersicht der eigenen offenen Aufgaben, zuerst die bald
// fälligen. Aufgaben ohne Fälligkeitsdatum gelten als fällig und
// stehen als eigene Gruppe direkt darunter — nicht unter «weitere»,
// wo sie hinter allen Terminen verschwänden.
export async function sendTagesmail({ to, empfaengerName, empfaengerId, stichtag, grenze, arbeitstage, baldFaellig, ohneDatum = [], weitere }: {
  to: string
  empfaengerName: string
  /** Profil-ID — bestimmt die Sprache der Mail */
  empfaengerId?: string | null
  stichtag: string
  grenze: string
  arbeitstage: number
  baldFaellig: TagesmailTask[]
  ohneDatum?: TagesmailTask[]
  weitere: TagesmailTask[]
}): Promise<boolean> {
  const sprache = await sprachkontext(empfaengerId)
  const { t: txt } = sprache
  const { appUrl, basisPfad } = hostLesen()
  const basis = `${appUrl}${basisPfad}`
  const total = baldFaellig.length + ohneDatum.length + weitere.length
  const ueberfaellig = baldFaellig.filter(task => istUeberfaelligAm(task.due_date, stichtag)).length
  const gezeigt = weitere.slice(0, TAGESMAIL_MAX_WEITERE)
  const rest = weitere.length - gezeigt.length

  const h2 = (text: string) =>
    `<h2 style="color:#1a5276;font-size:15px;margin:24px 0 6px;">${escapeHtml(text)}</h2>`
  const titelBald = txt('Überfällig und fällig in den nächsten {0} Arbeitstagen (bis {1})', arbeitstage, datumMitTag(grenze, sprache))
  const titelWeitere = baldFaellig.length + ohneDatum.length > 0 ? txt('Weitere offene Aufgaben') : txt('Deine offenen Aufgaben')
  const titelOhne = txt('Ohne Fälligkeitsdatum')
  const nichts = txt('Nichts fällig in diesem Zeitraum.')
  const restSatz = txt('… und {0} weitere im Portal.', rest)

  const inhaltHtml = [
    h2(`${titelBald} — ${baldFaellig.length}`),
    baldFaellig.length > 0
      ? tagesmailTabelle(baldFaellig, stichtag, basis, sprache)
      : `<p style="color:#6b7280;font-size:14px;margin:0;">${escapeHtml(nichts)}</p>`,
    ohneDatum.length > 0 ? h2(`${titelOhne} — ${ohneDatum.length}`) : '',
    ohneDatum.length > 0 ? tagesmailTabelle(ohneDatum, stichtag, basis, sprache) : '',
    weitere.length > 0 ? h2(`${titelWeitere} — ${weitere.length}`) : '',
    weitere.length > 0 ? tagesmailTabelle(gezeigt, stichtag, basis, sprache) : '',
    rest > 0 ? `<p style="color:#6b7280;font-size:13px;margin:4px 0 0;">${escapeHtml(restSatz)}</p>` : '',
  ].join('')

  const inhaltText = [
    `${titelBald}:`,
    baldFaellig.length > 0 ? tagesmailText(baldFaellig, stichtag, sprache) : nichts,
    ...(ohneDatum.length > 0 ? ['', `${titelOhne}:`, tagesmailText(ohneDatum, stichtag, sprache)] : []),
    ...(weitere.length > 0 ? ['', `${titelWeitere}:`, tagesmailText(gezeigt, stichtag, sprache)] : []),
    ...(rest > 0 ? [restSatz] : []),
  ].join('\n')

  const bald = baldFaellig.length - ueberfaellig
  const zusammenfassung = [
    ueberfaellig > 0 ? txt('{0} überfällig', ueberfaellig) : '',
    bald > 0 ? txt('{0} bald fällig', bald) : '',
    ohneDatum.length > 0 ? txt('{0} ohne Datum', ohneDatum.length) : '',
    txt('{0} offen', total),
  ].filter(Boolean).join(', ')

  const intro = total === 1
    ? txt('Du hast eine offene Aufgabe.')
    : ueberfaellig === 0
      ? txt('Du hast {0} offene Aufgaben.', total)
      : ueberfaellig === 1
        ? txt('Du hast {0} offene Aufgaben, eine davon ist überfällig.', total)
        : txt('Du hast {0} offene Aufgaben, {1} davon sind überfällig.', total, ueberfaellig)

  return sendProjektMgtMail({
    to,
    empfaengerName,
    sprache,
    subject: txt('Deine Aufgaben am {0}: {1}', datumMitTag(stichtag, sprache), zusammenfassung),
    intro,
    inhaltHtml,
    inhaltText,
    buttonLabel: txt('Fällige Aufgaben öffnen'),
    buttonPath: `${basisPfad}?tab=faellig&meine=1`,
    fussHtml: htmlSatz(
      txt('Du bekommst diese Mail an jedem Arbeitstag, weil du sie im {0} abonniert hast. Abbestellen: dort das Häkchen «Tägliche Mail» entfernen.'),
      `<a href="${basis}" style="color:#9ca3af;">${escapeHtml(txt('Projekt-Mgt'))}</a>`,
    ),
  })
}

export { formatDatum }
