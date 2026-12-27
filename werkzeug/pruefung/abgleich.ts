// ============================================================
// Prüfung der Abgleich-Werkzeuge des MCP-Servers (gestartet von
// `npm run abgleich-pruefen` über werkzeug/kontingent-pruefen.sh —
// nicht direkt aufrufen).
//
// Geprüft wird, was eine zweite Installation des Moduls braucht,
// um Projekte zu spiegeln (v1.25.0):
//
//   • list_tasks: erstellt_von / erstellt_am / geaendert_am,
//     Blättern mit offset, Filter geaendert_seit
//   • list_notes: Notizen eines Projekts, «seit», Blättern,
//     vertrauliche Aufgaben nur für Beteiligte
//   • ohne_mail: nur für Administratoren, und dann geht wirklich
//     keine Mail hinaus
//   • im_namen_von (v1.26.0): nur für Administratoren, nur für
//     nicht gesperrte Mitglieder des Projekts
//
// Die Werkzeuge laufen direkt (TOOLS[…].handler) über supabase-js
// → Hülle → PostgREST → Postgres, also durch dieselbe Fachlogik
// und dieselben Trigger wie in der Produktion. Mails gehen an eine
// Attrappe: `fetch` nach api.resend.com wird gezählt statt gesendet.
// ============================================================

import { createServer, type IncomingMessage } from 'node:http'
import { execFileSync } from 'node:child_process'

const POSTGREST_URL = process.env.POSTGREST_URL ?? 'http://127.0.0.1:54331'
const DB_CONTAINER = process.env.DB_CONTAINER ?? 'projekt-mgt-kontingent-db'
const HUELLE_PORT = Number(process.env.HUELLE_PORT ?? 54332)

process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${HUELLE_PORT}`
process.env.SUPABASE_SERVICE_ROLE_KEY = 'pruefung-ohne-bedeutung'
process.env.RESEND_API_KEY = 're_pruefung_ohne_bedeutung'

// Mail-Attrappe: zählt, was das Modul an Resend schicken würde
let mails = 0
const echtesFetch = globalThis.fetch
globalThis.fetch = (async (ziel: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = typeof ziel === 'string' ? ziel : ziel instanceof URL ? ziel.href : ziel.url
  if (url.includes('api.resend.com')) {
    mails++
    return new Response(JSON.stringify({ id: 'pruefung' }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return echtesFetch(ziel, init)
}) as typeof fetch

const { serviceClient } = await import('../../src/mcp/index')
const { TOOLS } = await import('../../src/mcp/tools')
const { projektMgtKonfigurieren } = await import('../../src/host')

projektMgtKonfigurieren({
  appUrl: 'http://pruefung.invalid',
  basisPfad: '/aufgaben',
  marke: { titel: 'Prüfung', absender: 'Prüfung', mailVonName: 'Prüfung', mailVonAdresse: 'pruefung@pruefung.invalid' },
} as never)

const PROFIL_A = 'bbbbbbbb-0000-4000-8000-000000000001'
const PROFIL_B = 'bbbbbbbb-0000-4000-8000-000000000002'
const PROJEKT = 'cccccccc-0000-4000-8000-000000000001'

function sql(befehl: string): string {
  return execFileSync(
    'docker',
    ['exec', '-i', DB_CONTAINER, 'psql', '-v', 'ON_ERROR_STOP=1', '-At', '-U', 'postgres', '-d', 'pruefung', '-c', befehl],
    { encoding: 'utf8' }
  ).trim()
}

// ── Hülle vor PostgREST (wie in kontingent.ts) ──────────────

const ROH = ['host', 'connection', 'content-length', 'apikey', 'authorization', 'accept-encoding']
function koerperLesen(req: IncomingMessage): Promise<Buffer> {
  return new Promise((loese, scheitere) => {
    const teile: Buffer[] = []
    req.on('data', t => teile.push(t as Buffer))
    req.on('end', () => loese(Buffer.concat(teile)))
    req.on('error', scheitere)
  })
}
const huelle = createServer(async (req, res) => {
  try {
    const pfad = (req.url ?? '/').replace(/^\/rest\/v1/, '')
    const kopf: Record<string, string> = {}
    for (const [k, v] of Object.entries(req.headers))
      if (!ROH.includes(k) && typeof v === 'string') kopf[k] = v
    const leer = req.method === 'GET' || req.method === 'HEAD'
    const antwort = await echtesFetch(POSTGREST_URL + pfad, { method: req.method, headers: kopf, body: leer ? undefined : await koerperLesen(req) })
    const aus: Record<string, string> = {}
    antwort.headers.forEach((wert, name) => {
      if (!['content-encoding', 'transfer-encoding', 'connection', 'content-length'].includes(name)) aus[name] = wert
    })
    res.writeHead(antwort.status, aus)
    res.end(Buffer.from(await antwort.arrayBuffer()))
  } catch (e) {
    res.writeHead(502, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ message: String(e) }))
  }
})
await new Promise<void>(fertig => huelle.listen(HUELLE_PORT, '127.0.0.1', fertig))

// ── Werkzeuge aufrufen ──────────────────────────────────────

const supabase = serviceClient()
type Erg = Record<string, any>
async function ruf(profilId: string, name: string, args: Record<string, unknown>): Promise<Erg> {
  const { data: profile } = await supabase.from('profiles').select('*').eq('id', profilId).single()
  const tool = TOOLS.find(t => t.name === name)
  if (!tool || !profile) throw new Error(`Werkzeug oder Profil fehlt: ${name}`)
  try {
    return (await tool.handler({ supabase, identitaet: { profile, tokenId: 'pruefung', tokenName: 'pruefung' } as never }, args)) as Erg
  } catch (e) {
    return { FEHLER: e instanceof Error ? e.message : String(e) }
  }
}

let fehler = 0
function pruefe(was: string, ok: boolean, detail?: unknown) {
  if (!ok) fehler++
  console.log(`${ok ? '✔' : '✘'} ${was}${ok || detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`)
}
const warte = (ms: number) => new Promise(f => setTimeout(f, ms))

try {
  // Sieben Aufgaben von A, zuständig B
  const ids: string[] = []
  for (let i = 1; i <= 7; i++) {
    const r = await ruf(PROFIL_A, 'create_task', { project_id: PROJEKT, titel: `Aufgabe ${i}`, faellig_am: `2027-01-0${i}`, assignee_id: PROFIL_B })
    ids.push(r.angelegt?.id)
  }
  pruefe('create_task ohne ohne_mail verschickt Mails', mails === 7, mails)

  // 1. Felder
  const alle = await ruf(PROFIL_A, 'list_tasks', { project_id: PROJEKT, status: 'alle' })
  const erste = alle.aufgaben?.[0]
  pruefe('list_tasks liefert erstellt_von, erstellt_am, geaendert_am', !!erste?.erstellt_am && !!erste?.geaendert_am && erste?.erstellt_von?.id === PROFIL_A && erste?.erstellt_von?.name === 'Person A', erste)
  pruefe('ohne Blättern: weitere = false', alle.anzahl === 7 && alle.weitere === false, alle.anzahl)

  // 2. Blättern
  const gesehen: string[] = []
  let offset: number | undefined = 0
  let seiten = 0
  while (offset !== undefined && seiten < 10) {
    const s: Erg = await ruf(PROFIL_A, 'list_tasks', { project_id: PROJEKT, status: 'alle', limit: 3, offset })
    gesehen.push(...s.aufgaben.map((a: Erg) => a.id))
    offset = s.weitere ? s.naechster_offset : undefined
    seiten++
  }
  pruefe('Blättern mit limit 3: drei Seiten, alle sieben genau einmal', seiten === 3 && gesehen.length === 7 && new Set(gesehen).size === 7, { seiten, gesehen: gesehen.length })
  pruefe('offset negativ wird abgelehnt', !!(await ruf(PROFIL_A, 'list_tasks', { offset: -1 })).FEHLER)

  // 3. geaendert_seit
  await warte(1100)
  const marke = new Date().toISOString()
  await warte(1100)
  await ruf(PROFIL_A, 'update_task', { task_id: ids[4], titel: 'Aufgabe 5 neu' })
  await warte(50)
  await ruf(PROFIL_A, 'close_task', { task_id: ids[1] })
  const seit = await ruf(PROFIL_A, 'list_tasks', { project_id: PROJEKT, status: 'alle', geaendert_seit: marke })
  pruefe('geaendert_seit: genau die zwei geänderten, älteste Änderung zuerst', JSON.stringify(seit.aufgaben?.map((a: Erg) => a.id)) === JSON.stringify([ids[4], ids[1]]), seit.aufgaben?.map((a: Erg) => a.titel))
  pruefe('geaendert_seit ohne status "alle" zeigt nur die offene', (await ruf(PROFIL_A, 'list_tasks', { project_id: PROJEKT, geaendert_seit: marke })).anzahl === 1)
  pruefe('geaendert_seit in der Zukunft: nichts', (await ruf(PROFIL_A, 'list_tasks', { project_id: PROJEKT, status: 'alle', geaendert_seit: '2099-01-01T00:00:00Z' })).anzahl === 0)
  pruefe('geaendert_seit ungültig wird abgelehnt', !!(await ruf(PROFIL_A, 'list_tasks', { geaendert_seit: 'gestern' })).FEHLER)

  // 4. Notizen
  for (let i = 1; i <= 5; i++) { await ruf(PROFIL_A, 'add_note', { task_id: ids[i % 3], text: `Notiz ${i}` }); await warte(20) }
  await warte(1100)
  const notizMarke = new Date().toISOString()
  await warte(1100)
  await ruf(PROFIL_B, 'add_note', { task_id: ids[0], text: 'Notiz neu' })
  const notizen = await ruf(PROFIL_A, 'list_notes', { project_id: PROJEKT })
  pruefe('list_notes: alle sechs, chronologisch, mit task_id und autor_id',
    notizen.anzahl === 6 && notizen.weitere === false && notizen.notizen[0].text === 'Notiz 1' && notizen.notizen[5].autor_id === PROFIL_B && notizen.notizen[5].task_id === ids[0], notizen.notizen?.map((n: Erg) => n.text))
  const neu = await ruf(PROFIL_A, 'list_notes', { project_id: PROJEKT, seit: notizMarke })
  pruefe('list_notes seit: nur die neue', neu.anzahl === 1 && neu.notizen[0].text === 'Notiz neu', neu.notizen)
  const n1 = await ruf(PROFIL_A, 'list_notes', { project_id: PROJEKT, limit: 4 })
  const n2 = await ruf(PROFIL_A, 'list_notes', { project_id: PROJEKT, limit: 4, offset: n1.naechster_offset })
  pruefe('list_notes blättert: 4 + 2, ohne Überschneidung', n1.anzahl === 4 && n1.weitere === true && n2.anzahl === 2 && n2.weitere === false && !n1.notizen.some((a: Erg) => n2.notizen.some((b: Erg) => b.id === a.id)), { n1: n1.anzahl, n2: n2.anzahl })
  const detail = await ruf(PROFIL_A, 'get_task', { task_id: ids[0] })
  pruefe('get_task nennt autor_id je Notiz', detail.notizen?.every((n: Erg) => !!n.autor_id), detail.notizen)

  // Vertraulich: A erstellt und ist zuständig → B ist nicht beteiligt und darf die Notiz nicht sehen
  const geheim = await ruf(PROFIL_A, 'create_task', { project_id: PROJEKT, titel: 'Vertraulich', assignee_id: PROFIL_A, vertraulich: true })
  await ruf(PROFIL_A, 'add_note', { task_id: geheim.angelegt.id, text: 'geheime Notiz' })
  const fuerB = await ruf(PROFIL_B, 'list_notes', { project_id: PROJEKT })
  const fuerA = await ruf(PROFIL_A, 'list_notes', { project_id: PROJEKT })
  pruefe('list_notes zeigt Notizen vertraulicher Aufgaben nur Beteiligten', fuerA.anzahl === 7 && fuerB.anzahl === 6 && !fuerB.notizen.some((n: Erg) => n.text === 'geheime Notiz'), { a: fuerA.anzahl, b: fuerB.anzahl })

  // 5. ohne_mail
  const abgelehnt = await ruf(PROFIL_A, 'update_task', { task_id: ids[2], titel: 'still', ohne_mail: true })
  pruefe('ohne_mail als Nicht-Admin wird abgelehnt, nichts geändert', /Administratoren/.test(abgelehnt.FEHLER ?? '') && sql(`SELECT titel FROM tasks WHERE id = '${ids[2]}'`) === 'Aufgabe 3', abgelehnt)
  pruefe('ohne_mail: kein Boolean wird abgelehnt', !!(await ruf(PROFIL_A, 'close_task', { task_id: ids[2], ohne_mail: 'ja' })).FEHLER)

  sql(`UPDATE profiles SET role = 'admin' WHERE id = '${PROFIL_A}'`)
  mails = 0
  await ruf(PROFIL_A, 'update_task', { task_id: ids[2], titel: 'Aufgabe 3 laut', faellig_am: '2027-02-01' })
  pruefe('Gegenprobe: dieselbe Änderung ohne ohne_mail verschickt eine Mail', mails > 0, mails)
  mails = 0
  const still = [
    await ruf(PROFIL_A, 'create_task', { project_id: PROJEKT, titel: 'Still angelegt', assignee_id: PROFIL_B, ohne_mail: true }),
    await ruf(PROFIL_A, 'update_task', { task_id: ids[2], titel: 'Aufgabe 3 still', faellig_am: '2027-03-01', ohne_mail: true }),
    await ruf(PROFIL_A, 'add_note', { task_id: ids[2], text: 'stille Notiz', ohne_mail: true }),
    await ruf(PROFIL_A, 'close_task', { task_id: ids[2], ohne_mail: true }),
    await ruf(PROFIL_A, 'reopen_task', { task_id: ids[2], ohne_mail: true }),
    await ruf(PROFIL_A, 'add_note', { task_id: ids[3], text: 'stille Schlussnotiz', schliessen: true, ohne_mail: true }),
  ]
  pruefe('ohne_mail als Admin: sechs Schreibungen gelingen', still.every(r => !r.FEHLER), still.map(r => r.FEHLER))
  pruefe('ohne_mail als Admin: keine einzige Mail', mails === 0, mails)
  pruefe('… und die Änderungen stehen in der Datenbank',
    sql(`SELECT titel || '/' || status FROM tasks WHERE id = '${ids[2]}'`) === 'Aufgabe 3 still/offen' && sql(`SELECT status FROM tasks WHERE id = '${ids[3]}'`) === 'geschlossen')

  // 5b. im_namen_von (A ist hier Administrator, B gewöhnliches Mitglied)
  const anmassung = await ruf(PROFIL_B, 'add_note', { task_id: ids[0], text: 'angeblich von A', im_namen_von: PROFIL_A })
  pruefe('im_namen_von als Nicht-Admin wird abgelehnt, nichts geschrieben', /Administratoren/.test(anmassung.FEHLER ?? '') && sql(`SELECT count(*) FROM task_notes WHERE text = 'angeblich von A'`) === '0', anmassung)
  pruefe('im_namen_von: keine UUID wird abgelehnt', !!(await ruf(PROFIL_A, 'close_task', { task_id: ids[0], im_namen_von: 'Person B' })).FEHLER)
  pruefe('im_namen_von: unbekannte Person wird abgelehnt', /gibt es nicht/.test((await ruf(PROFIL_A, 'close_task', { task_id: ids[0], im_namen_von: 'bbbbbbbb-0000-4000-8000-00000000ffff' })).FEHLER ?? ''))
  mails = 0
  const fuerBAngelegt = await ruf(PROFIL_A, 'create_task', { project_id: PROJEKT, titel: 'Von B, über A', assignee_id: PROFIL_A, im_namen_von: PROFIL_B, ohne_mail: true })
  pruefe('im_namen_von: create_task nennt B als Urheberin', fuerBAngelegt.angelegt?.erstellt_von?.id === PROFIL_B, fuerBAngelegt)
  const vonB = fuerBAngelegt.angelegt?.id
  await ruf(PROFIL_A, 'add_note', { task_id: vonB, text: 'Notiz von B', im_namen_von: PROFIL_B, ohne_mail: true })
  pruefe('im_namen_von: add_note schreibt B als Autorin', sql(`SELECT author_id FROM task_notes WHERE text = 'Notiz von B'`) === PROFIL_B)
  const geaendertFuerB = await ruf(PROFIL_A, 'update_task', { task_id: vonB, titel: 'Von B geändert', im_namen_von: PROFIL_B, ohne_mail: true })
  pruefe('im_namen_von: update_task gelingt', geaendertFuerB.gespeichert?.titel === 'Von B geändert', geaendertFuerB)
  await ruf(PROFIL_A, 'close_task', { task_id: vonB, im_namen_von: PROFIL_B, ohne_mail: true })
  pruefe('im_namen_von: close_task schreibt B als Schliessende', sql(`SELECT status || '/' || closed_by FROM tasks WHERE id = '${vonB}'`) === `geschlossen/${PROFIL_B}`)
  pruefe('im_namen_von: reopen_task gelingt', !(await ruf(PROFIL_A, 'reopen_task', { task_id: vonB, im_namen_von: PROFIL_B, ohne_mail: true })).FEHLER)
  pruefe('im_namen_von mit ohne_mail: keine Mail', mails === 0, mails)
  await ruf(PROFIL_A, 'add_note', { task_id: vonB, text: 'laute Notiz von B', im_namen_von: PROFIL_B })
  pruefe('im_namen_von ohne ohne_mail: A (zuständig) bekommt die Mail, als käme sie von B', mails === 1, mails)
  sql(`UPDATE profiles SET is_blocked = true WHERE id = '${PROFIL_B}'`)
  pruefe('im_namen_von: gesperrte Person wird abgelehnt', /gesperrt/.test((await ruf(PROFIL_A, 'add_note', { task_id: vonB, text: 'x', im_namen_von: PROFIL_B })).FEHLER ?? ''))
  sql(`UPDATE profiles SET is_blocked = false WHERE id = '${PROFIL_B}'`)

  // 5c. Wiederholung mit freiem Rhythmus (sql/modul/21)
  const serie = await ruf(PROFIL_A, 'create_task', { project_id: PROJEKT, titel: 'Serie', faellig_am: '2099-01-05', wiederholung: 'woechentlich', wiederholung_intervall: 3, ohne_mail: true })
  pruefe('create_task mit Intervall 3', serie.angelegt?.wiederholung === 'woechentlich' && serie.angelegt?.wiederholung_intervall === 3, serie)
  await ruf(PROFIL_A, 'close_task', { task_id: serie.angelegt.id, ohne_mail: true })
  const folge = sql(`SELECT id FROM tasks WHERE titel = 'Serie' AND status = 'offen'`)
  const stand = (id: string) => sql(`SELECT due_date || ' ' || coalesce(wiederholung, '-') || ' ' || wiederholung_intervall FROM tasks WHERE id = '${id}'`)
  pruefe('Folge-Task drei Wochen später, mit demselben Rhythmus', stand(folge) === '2099-01-26 woechentlich 3', stand(folge))
  await ruf(PROFIL_A, 'update_task', { task_id: folge, titel: 'Serie', wiederholung: 'woechentlich', ohne_mail: true })
  pruefe('gleiche Regel ohne Intervall lässt den Rhythmus stehen', stand(folge) === '2099-01-26 woechentlich 3', stand(folge))
  await ruf(PROFIL_A, 'update_task', { task_id: folge, wiederholung: 'monatlich', ohne_mail: true })
  pruefe('andere Regel ohne Intervall heisst jeden Monat', stand(folge) === '2099-01-26 monatlich 1', stand(folge))
  await ruf(PROFIL_A, 'update_task', { task_id: folge, wiederholung_intervall: 2, ohne_mail: true })
  pruefe('Intervall allein ändern', stand(folge) === '2099-01-26 monatlich 2', stand(folge))
  for (const falsch of [0, 100, 1.5, '2'])
    pruefe(`Intervall ${JSON.stringify(falsch)} wird abgelehnt`, !!(await ruf(PROFIL_A, 'update_task', { task_id: folge, wiederholung_intervall: falsch, ohne_mail: true })).FEHLER)
  await ruf(PROFIL_A, 'update_task', { task_id: folge, wiederholung: null, ohne_mail: true })
  pruefe('Wiederholung entfernen setzt das Intervall zurück', stand(folge) === '2099-01-26 - 1', stand(folge))

  // 6. Ohne Mitgliedschaft kein Blick in die Notizen des Projekts (zuletzt, weil es B aus dem Projekt nimmt)
  sql(`UPDATE tasks SET assignee_id = '${PROFIL_A}' WHERE assignee_id = '${PROFIL_B}'`)
  sql(`DELETE FROM task_watchers WHERE profile_id = '${PROFIL_B}'`)
  sql(`DELETE FROM project_members WHERE project_id = '${PROJEKT}' AND profile_id = '${PROFIL_B}'`)
  const fremd = await ruf(PROFIL_B, 'list_notes', { project_id: PROJEKT })
  pruefe('list_notes ohne Zugriff auf das Projekt wird abgelehnt', !!fremd.FEHLER && !fremd.notizen, fremd.anzahl)
  pruefe('im_namen_von: wer nicht Mitglied des Projekts ist, wird abgelehnt', /nicht Mitglied/.test((await ruf(PROFIL_A, 'add_note', { task_id: ids[0], text: 'x', im_namen_von: PROFIL_B })).FEHLER ?? ''))
} finally {
  huelle.close()
}

console.log(fehler === 0 ? '\n✔ Abgleich-Werkzeuge: alles in Ordnung' : `\n✘ ${fehler} Prüfung(en) gescheitert`)
process.exit(fehler === 0 ? 0 : 1)
