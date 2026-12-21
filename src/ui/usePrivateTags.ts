import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createClient } from './supabaseBrowser'
import { TAG_FARBEN, type TagFarbe } from '../logik/tags'
import type { T } from './texte'

// ============================================================
// Private Tags der angemeldeten Person (sql/modul/20): nur für sie
// sichtbar, an jeder Aufgabe, die sie sieht.
//
// Gelesen und geschrieben wird direkt mit dem Client der Person, wie bei
// der Tagesmail: Die Zeilenregeln lassen nur die eigenen Zeilen zu, und
// eine Route müsste jede App sonst zusätzlich anlegen. Fehlen die
// Tabellen noch, bleibt `verfuegbar` false und die Oberfläche zeigt nichts.
// ============================================================

export interface PrivaterTag { id: string; name: string; farbe: string }

export interface PrivateTags {
  verfuegbar: boolean
  tags: PrivaterTag[]
  vonTask: (taskId: string) => PrivaterTag[]
  /** An wie vielen Aufgaben der Tag hängt */
  verwendung: (tagId: string) => number
  umschalten: (taskId: string, tagId: string) => Promise<void>
  /** Mehrere Tags an eine frisch angelegte Aufgabe hängen */
  anhaengen: (taskId: string, tagIds: string[]) => Promise<void>
  /** Liefert die ID des neuen Tags, bei einem Fehler null (Text in `fehler`) */
  anlegen: (name: string, farbe?: TagFarbe) => Promise<string | null>
  aendern: (tagId: string, name: string, farbe: TagFarbe) => Promise<boolean>
  loeschen: (tagId: string) => Promise<boolean>
  neuLaden: () => void
  fehler: string
  fehlerWeg: () => void
}

type Zuordnung = { task_id: string; tag_id: string }

const nachName = (a: PrivaterTag, b: PrivaterTag) => a.name.localeCompare(b.name)
// PostgREST liefert höchstens so viele Zeilen auf einmal
const SEITE = 1000

export function usePrivateTags(txt: T): PrivateTags {
  const supabase = useMemo(() => createClient(), [])
  const [verfuegbar, setVerfuegbar] = useState(false)
  const [tags, setTags] = useState<PrivaterTag[]>([])
  const [zuordnungen, setZuordnungen] = useState<Zuordnung[]>([])
  const [fehler, setFehler] = useState('')
  // Zählt jedes eigene Schreiben, vorher und nachher: Ein Laden, das
  // währenddessen unterwegs war, brächte einen alten Stand zurück
  const schreibstand = useRef(0)

  const laden = useCallback(async () => {
    const stand = schreibstand.current
    const { data: meine, error } = await supabase.from('task_tags_privat').select('id, name, farbe')
    if (error) return
    const alle: Zuordnung[] = []
    for (let von = 0; (meine ?? []).length > 0; von += SEITE) {
      const { data, error: f } = await supabase
        .from('task_tags_privat_zuordnungen')
        .select('task_id, tag_id')
        .order('tag_id')
        .order('task_id')
        .range(von, von + SEITE - 1)
      if (f) return
      alle.push(...(data ?? []))
      if ((data ?? []).length < SEITE) break
    }
    if (stand !== schreibstand.current) return
    setTags([...(meine ?? [])].sort(nachName))
    setZuordnungen(alle)
    setVerfuegbar(true)
  }, [supabase])

  const neuLaden = useCallback(() => { void laden() }, [laden])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- gesetzt wird erst nach der Antwort
  useEffect(() => { void laden() }, [laden])

  const proTask = useMemo(() => {
    const nachId = new Map(tags.map(t => [t.id, t]))
    const karte = new Map<string, PrivaterTag[]>()
    for (const z of zuordnungen) {
      const tag = nachId.get(z.tag_id)
      if (tag) karte.set(z.task_id, [...(karte.get(z.task_id) ?? []), tag])
    }
    karte.forEach(liste => liste.sort(nachName))
    return karte
  }, [tags, zuordnungen])
  const vonTask = useCallback((taskId: string) => proTask.get(taskId) ?? [], [proTask])

  // Ein Schreibvorgang; `ok` ist false bei jedem Fehler, auch ohne Netz
  const schreibe = async <R extends { error: { code?: string } | null }>(was: () => PromiseLike<R>, meldung: string): Promise<R | null> => {
    setFehler('')
    schreibstand.current++
    try {
      const antwort = await was()
      if (!antwort.error) return antwort
      setFehler(antwort.error.code === '23505' ? txt('Du hast bereits einen Tag mit diesem Namen.') : meldung)
    } catch {
      setFehler(meldung)
    } finally {
      schreibstand.current++
    }
    return null
  }

  const ohne = (liste: Zuordnung[], taskId: string, tagIds: string[]) =>
    liste.filter(z => !(z.task_id === taskId && tagIds.includes(z.tag_id)))

  const anhaengen = async (taskId: string, tagIds: string[]) => {
    if (tagIds.length === 0) return
    const zeilen = tagIds.map(tag_id => ({ task_id: taskId, tag_id }))
    setZuordnungen(prev => [...ohne(prev, taskId, tagIds), ...zeilen])
    const ok = await schreibe(() => supabase.from('task_tags_privat_zuordnungen').insert(zeilen), txt('Der Tag konnte nicht gesetzt werden.'))
    // Doppelt gesetzt (zweiter Tab) ist kein Fehler, neu laden klärt beides
    if (!ok) void laden()
  }

  const umschalten = async (taskId: string, tagId: string) => {
    if (!vonTask(taskId).some(t => t.id === tagId)) return anhaengen(taskId, [tagId])
    setZuordnungen(prev => ohne(prev, taskId, [tagId]))
    const ok = await schreibe(
      () => supabase.from('task_tags_privat_zuordnungen').delete().eq('task_id', taskId).eq('tag_id', tagId),
      txt('Der Tag konnte nicht entfernt werden.')
    )
    if (!ok) void laden()
  }

  const anlegen = async (name: string, farbe?: TagFarbe) => {
    const antwort = await schreibe(
      () => supabase
        .from('task_tags_privat')
        // Ohne Wahl der Reihe nach eine andere Farbe, damit sich neue Tags unterscheiden
        .insert({ name: name.trim().slice(0, 60), farbe: farbe ?? TAG_FARBEN[(tags.length + 1) % TAG_FARBEN.length] })
        .select('id, name, farbe')
        .single(),
      txt('Tag konnte nicht angelegt werden.')
    )
    const neu = antwort?.data
    if (!neu) return null
    setTags(prev => [...prev.filter(t => t.id !== neu.id), neu].sort(nachName))
    return neu.id
  }

  const aendern = async (tagId: string, name: string, farbe: TagFarbe) => {
    const neu = { name: name.trim().slice(0, 60), farbe }
    const ok = await schreibe(() => supabase.from('task_tags_privat').update(neu).eq('id', tagId), txt('Tag konnte nicht gespeichert werden.'))
    if (ok) setTags(prev => prev.map(t => (t.id === tagId ? { ...t, ...neu } : t)).sort(nachName))
    return !!ok
  }

  const loeschen = async (tagId: string) => {
    const ok = await schreibe(() => supabase.from('task_tags_privat').delete().eq('id', tagId), txt('Tag konnte nicht gelöscht werden.'))
    if (!ok) return false
    setTags(prev => prev.filter(t => t.id !== tagId))
    setZuordnungen(prev => prev.filter(z => z.tag_id !== tagId))
    return true
  }

  return {
    verfuegbar, tags, vonTask,
    verwendung: tagId => zuordnungen.filter(z => z.tag_id === tagId).length,
    umschalten, anhaengen, anlegen, aendern, loeschen, neuLaden,
    fehler, fehlerWeg: () => setFehler(''),
  }
}
