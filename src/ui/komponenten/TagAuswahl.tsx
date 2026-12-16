'use client'
import { useEffect, useRef, useState } from 'react'
import { Check, Plus, X } from 'lucide-react'
import TagChip from './TagChip'
import type { T } from '../texte'
import type { TagRow } from '../../logik/tags'

// Ab so vielen Tags bekommt die Liste ein Suchfeld
const SUCHE_AB = 8

interface TagAuswahlProps {
  tags: TagRow[]
  gewaehlt: string[]
  onUmschalten: (tagId: string) => void
  gesperrt?: boolean
  txt: T
}

/**
 * Tags einer Aufgabe wählen, ohne dass alle Tags der Firma als Chips im
 * Dialog stehen: Gezeigt werden nur die gewählten (mit × zum
 * Entfernen), die übrigen stecken hinter «Tag hinzufügen» in einer
 * aufklappbaren Liste. Bei vielen Tags mit Suchfeld; Enter dort wählt
 * den ersten Treffer, statt den Dialog zu speichern.
 */
export default function TagAuswahl({ tags, gewaehlt, onUmschalten, gesperrt = false, txt }: TagAuswahlProps) {
  const [offen, setOffen] = useState(false)
  const [suche, setSuche] = useState('')
  const rahmenRef = useRef<HTMLDivElement>(null)

  // Klick ausserhalb schliesst die Liste
  useEffect(() => {
    if (!offen) return
    const weg = (e: MouseEvent) => {
      if (rahmenRef.current && !rahmenRef.current.contains(e.target as Node)) setOffen(false)
    }
    document.addEventListener('mousedown', weg)
    return () => document.removeEventListener('mousedown', weg)
  }, [offen])

  const gewaehlteTags = tags.filter(t => gewaehlt.includes(t.id))
  const q = suche.trim().toLowerCase()
  const treffer = q ? tags.filter(t => t.name.toLowerCase().includes(q)) : tags

  const schliessen = () => { setOffen(false); setSuche('') }

  return (
    <div
      ref={rahmenRef}
      className="relative flex flex-wrap items-center gap-1.5"
      onKeyDown={e => {
        // Escape schliesst nur die Liste, nicht den ganzen Dialog
        if (e.key === 'Escape' && offen) {
          e.stopPropagation()
          e.nativeEvent.stopImmediatePropagation()
          schliessen()
        }
      }}
    >
      {gewaehlteTags.map(t => (
        <TagChip key={t.id} name={t.name} farbe={t.farbe} aktiv size="sm">
          {!gesperrt && (
            <button
              type="button"
              onClick={() => onUmschalten(t.id)}
              title={txt('Tag entfernen')}
              className="-mr-1 rounded-full p-0.5 hover:bg-black/10"
            >
              <X size={12} />
            </button>
          )}
        </TagChip>
      ))}
      {!gesperrt && (
        <button
          type="button"
          onClick={() => (offen ? schliessen() : setOffen(true))}
          aria-expanded={offen}
          className="inline-flex items-center gap-1 rounded-full border border-dashed border-gray-300 px-2.5 py-1 text-sm text-gray-600 hover:border-gray-400 hover:bg-gray-50"
        >
          <Plus size={13} />
          {gewaehlteTags.length === 0 ? txt('Tag hinzufügen') : txt('Tags ändern')}
        </button>
      )}
      {offen && (
        <div className="absolute left-0 top-full z-10 mt-1 w-64 max-w-[calc(100vw-3rem)] rounded-md border border-gray-200 bg-white shadow-lg">
          {tags.length >= SUCHE_AB && (
            <div className="border-b border-gray-100 p-2">
              <input
                autoFocus
                value={suche}
                onChange={e => setSuche(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    e.stopPropagation()
                    if (treffer[0]) { onUmschalten(treffer[0].id); setSuche('') }
                  }
                }}
                placeholder={txt('Tag suchen …')}
                className="w-full rounded-md border border-gray-300 px-2 py-1.5 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
              />
            </div>
          )}
          <ul className="max-h-60 overflow-y-auto py-1">
            {treffer.length === 0 && <li className="px-3 py-2 text-sm text-gray-400">{txt('Kein Tag gefunden.')}</li>}
            {treffer.map(t => {
              const istGewaehlt = gewaehlt.includes(t.id)
              return (
                <li key={t.id}>
                  <button
                    type="button"
                    onClick={() => onUmschalten(t.id)}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-gray-50"
                  >
                    <span className="flex w-4 shrink-0 justify-center text-[var(--pm-akzent,#1a5276)]">
                      {istGewaehlt && <Check size={14} />}
                    </span>
                    <TagChip name={t.name} farbe={t.farbe} aktiv={istGewaehlt} />
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}
