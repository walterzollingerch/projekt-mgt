'use client'
import { useEffect, useState } from 'react'
import { Lock, Pencil, Trash2 } from 'lucide-react'
import Button from './Button'
import Modal from './Modal'
import TagAuswahl from './TagAuswahl'
import TagChip from './TagChip'
import type { T } from '../texte'
import type { PrivateTags, PrivaterTag } from '../usePrivateTags'
import { TAG_CHIP_WAEHLBAR, TAG_FARBEN, istTagFarbe, type TagFarbe } from '../../logik/tags'

// Oberfläche der privaten Tags (sql/modul/20), gemeinsam für Übersicht und
// Projekt. Überall mit Schloss und gestricheltem Rand, damit niemand sie
// für Firmen-Tags hält, die alle sehen.

/** Chips an einer Aufgabe */
export function PrivateTagChips({ tags, size }: { tags: PrivaterTag[]; size?: 'xs' | 'sm' }) {
  return tags.map(t => <TagChip key={t.id} name={t.name} farbe={t.farbe} size={size} privat />)
}

/** «Meine Tags» in der Filterleiste; ohne eigene Tags nichts */
export function PrivateTagFilter({ privat, gewaehlt, onUmschalten, onVerwalten, txt }: {
  privat: PrivateTags
  gewaehlt: Set<string>
  onUmschalten: (tagId: string) => void
  onVerwalten: () => void
  txt: T
}) {
  if (privat.tags.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="inline-flex items-center gap-1 text-xs text-gray-500 mr-0.5" title={txt('Nur für dich sichtbar')}>
        <Lock size={12} /> {txt('Meine Tags:')}
      </span>
      {privat.tags.map(t => {
        const aktiv = gewaehlt.has(t.id)
        return (
          <button key={t.id} type="button" onClick={() => onUmschalten(t.id)} aria-pressed={aktiv} title={aktiv ? txt('Filter entfernen') : txt('Nach diesem Tag filtern')}>
            <TagChip name={t.name} farbe={t.farbe} aktiv={aktiv} privat className={aktiv ? '' : TAG_CHIP_WAEHLBAR} />
          </button>
        )
      })}
      <button type="button" onClick={onVerwalten} title={txt('Meine Tags verwalten')} aria-label={txt('Meine Tags verwalten')} className="p-1 text-gray-400 hover:text-gray-700">
        <Pencil size={13} />
      </button>
    </div>
  )
}

/** Feld «Meine Tags» in den Aufgaben-Dialogen */
export function PrivateTagWahl({ privat, gewaehlt, onUmschalten, onVerwalten, sofort = false, txt }: {
  privat: PrivateTags
  gewaehlt: string[]
  onUmschalten: (tagId: string) => void
  onVerwalten: () => void
  /** Die Wahl gilt ohne «Speichern» */
  sofort?: boolean
  txt: T
}) {
  if (!privat.verfuegbar) return null
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1 text-sm font-medium text-gray-700">
        <Lock size={13} className="text-gray-400" /> {txt('Meine Tags')}
      </div>
      <TagAuswahl
        tags={privat.tags}
        gewaehlt={gewaehlt}
        onUmschalten={onUmschalten}
        onAnlegen={privat.anlegen}
        onVerwalten={privat.tags.length > 0 ? onVerwalten : undefined}
        privat
        txt={txt}
      />
      {privat.fehler && <p role="alert" className="text-xs text-red-600">{privat.fehler}</p>}
      <p className="text-xs text-gray-500">
        {sofort ? txt('Nur für dich sichtbar. Gilt sofort, ohne Speichern.') : txt('Nur für dich sichtbar.')}
      </p>
    </div>
  )
}

/** Private Tags umbenennen, färben, löschen und anlegen */
export function PrivateTagsDialog({ privat, open, onClose, onGeloescht, farbLabels, txt }: {
  privat: PrivateTags
  open: boolean
  onClose: () => void
  onGeloescht: (tagId: string) => void
  farbLabels: Record<TagFarbe, string>
  txt: T
}) {
  // 'neu' = Eingabe für einen neuen Tag, sonst die ID des bearbeiteten
  const [bearbeitet, setBearbeitet] = useState('')
  const [name, setName] = useState('')
  const [farbe, setFarbe] = useState<TagFarbe>('blau')
  const [laeuft, setLaeuft] = useState(false)

  const zu = () => { setBearbeitet(''); privat.fehlerWeg(); onClose() }

  // Der Dialog kann über einem Aufgaben-Dialog stehen. Escape soll nur ihn
  // schliessen, darum vor dessen Listener am document abfangen.
  useEffect(() => {
    if (!open) return
    const taste = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      zu()
    }
    window.addEventListener('keydown', taste, true)
    return () => window.removeEventListener('keydown', taste, true)
  })

  const oeffne = (id: string, tag?: PrivaterTag) => {
    privat.fehlerWeg()
    setBearbeitet(id)
    setName(tag?.name ?? '')
    setFarbe(istTagFarbe(tag?.farbe) ? tag.farbe : 'blau')
  }
  const speichere = async () => {
    if (!name.trim() || laeuft) return
    setLaeuft(true)
    const ok = bearbeitet === 'neu' ? !!(await privat.anlegen(name, farbe)) : await privat.aendern(bearbeitet, name, farbe)
    setLaeuft(false)
    if (ok) setBearbeitet('')
  }
  const loesche = async (tag: PrivaterTag) => {
    const n = privat.verwendung(tag.id)
    if (!confirm(txt(n === 1
      ? 'Tag «{0}» löschen? Er wird von {1} Aufgabe entfernt. Die Aufgabe selbst bleibt.'
      : 'Tag «{0}» löschen? Er wird von {1} Aufgaben entfernt. Die Aufgaben selbst bleiben.', tag.name, n))) return
    setLaeuft(true)
    const ok = await privat.loeschen(tag.id)
    setLaeuft(false)
    if (ok) onGeloescht(tag.id)
  }

  const formular = (
    <div className="flex flex-col gap-2 px-3 py-3">
      <input
        value={name}
        onChange={e => setName(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void speichere() } }}
        autoFocus
        maxLength={60}
        placeholder={txt('Name des Tags')}
        aria-label={txt('Name des Tags')}
        className="w-full px-3 py-2 border border-gray-300 rounded-md text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
      />
      <div className="flex flex-wrap items-center gap-1.5">
        {TAG_FARBEN.map(f => (
          <button key={f} type="button" onClick={() => setFarbe(f)} aria-pressed={farbe === f} title={farbLabels[f]}>
            <TagChip name={farbLabels[f]} farbe={f} aktiv={farbe === f} className={farbe === f ? '' : TAG_CHIP_WAEHLBAR} />
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <Button size="sm" onClick={() => void speichere()} loading={laeuft} disabled={!name.trim()}>{txt('Speichern')}</Button>
        <Button size="sm" variant="ghost" onClick={() => setBearbeitet('')}>{txt('Abbrechen')}</Button>
      </div>
    </div>
  )

  return (
    <Modal open={open} onClose={zu} title={txt('Meine Tags')} size="lg">
      <p className="text-xs text-gray-500 mb-3">
        {txt('Diese Tags siehst nur du, auch Admins und die Projektverwaltung sehen sie nicht. Du kannst sie an jede Aufgabe hängen und in allen Projekten danach filtern.')}
      </p>
      {privat.fehler && <p role="alert" className="text-sm text-red-600 mb-3">{privat.fehler}</p>}
      <div className="border border-gray-200 rounded-md divide-y divide-gray-100 mb-3">
        {privat.tags.length === 0 && bearbeitet !== 'neu' && <p className="px-3 py-3 text-sm text-gray-400">{txt('Noch keine Tags angelegt.')}</p>}
        {privat.tags.map(t => bearbeitet === t.id ? <div key={t.id}>{formular}</div> : (
          <div key={t.id} className="flex items-center gap-2 px-3 py-2">
            <div className="min-w-0 flex-1">
              <TagChip name={t.name} farbe={t.farbe} size="sm" privat />
              <div className="text-xs text-gray-400 mt-1">
                {txt(privat.verwendung(t.id) === 1 ? '{0} Aufgabe' : '{0} Aufgaben', privat.verwendung(t.id))}
              </div>
            </div>
            <button type="button" title={txt('Umbenennen / Farbe ändern')} aria-label={txt('Umbenennen / Farbe ändern')} onClick={() => oeffne(t.id, t)} className="p-2.5 text-gray-400 hover:text-[var(--pm-akzent,#1a5276)]">
              <Pencil size={15} />
            </button>
            <button type="button" title={txt('Tag löschen')} aria-label={txt('Tag löschen')} disabled={laeuft} onClick={() => void loesche(t)} className="p-2.5 text-gray-400 hover:text-red-600 disabled:opacity-25">
              <Trash2 size={15} />
            </button>
          </div>
        ))}
        {bearbeitet === 'neu' && formular}
      </div>
      {bearbeitet !== 'neu' && <Button variant="outline" size="sm" onClick={() => oeffne('neu')}>{txt('Neuer Tag')}</Button>}
    </Modal>
  )
}
