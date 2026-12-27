'use client'

import { useId } from 'react'
import { MAX_INTERVALL, wiederholungAusWert, type Wiederholung } from '../../logik/wiederholung'
import type { T } from '../texte'

/** Kurz, für die Zeile in der Liste: «wöchentlich», «alle 3 Wochen» */
export function wiederholungKurz(txt: T, regel: Wiederholung, intervall?: number | null): string {
  const n = intervall ?? 1
  if (n > 1) {
    if (regel === 'woechentlich') return txt('alle {0} Wochen', n)
    if (regel === 'monatlich') return txt('alle {0} Monate', n)
    return txt('alle {0} Jahre', n)
  }
  return regel === 'woechentlich' ? txt('wöchentlich') : regel === 'monatlich' ? txt('monatlich') : txt('jährlich')
}

/** Ausgeschrieben, für Tooltip und Konflikt-Hinweis */
export function wiederholungLang(txt: T, regel: Wiederholung, intervall?: number | null): string {
  const n = intervall ?? 1
  if (n > 1) {
    if (regel === 'woechentlich') return txt('Alle {0} Wochen am gleichen Tag', n)
    if (regel === 'monatlich') return txt('Alle {0} Monate am gleichen Tag', n)
    return txt('Alle {0} Jahre am gleichen Tag', n)
  }
  return regel === 'woechentlich' ? txt('Jede Woche am gleichen Tag')
    : regel === 'monatlich' ? txt('Jeden Monat am gleichen Tag') : txt('Jedes Jahr am gleichen Tag')
}

const FELD = 'px-3 py-2 border border-gray-300 rounded-md text-base sm:text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]'

/**
 * Auswahl der Wiederholung. `wert` ist der Formularwert aus
 * ../../logik/wiederholung ('' | 'woechentlich' | 'woechentlich:3').
 */
export default function WiederholungFeld({ wert, onChange, txt }: { wert: string; onChange: (wert: string) => void; txt: T }) {
  const { regel, eigen, intervall } = wiederholungAusWert(wert)
  const id = useId()
  const zahl = eigen ? wert.split(':')[1] : ''
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-gray-700">{txt('Wiederholung')}</label>
      <select
        id={id}
        value={eigen ? 'eigen' : wert}
        onChange={e => onChange(e.target.value === 'eigen' ? `${regel ?? 'woechentlich'}:2` : e.target.value)}
        className={`w-full ${FELD}`}
      >
        <option value="">{txt('Keine')}</option>
        <option value="woechentlich">{txt('Jede Woche am gleichen Tag')}</option>
        <option value="monatlich">{txt('Jeden Monat am gleichen Tag')}</option>
        <option value="jaehrlich">{txt('Jedes Jahr am gleichen Tag')}</option>
        <option value="eigen">{txt('Eigener Rhythmus …')}</option>
      </select>
      {eigen && (
        <div className="flex items-center gap-2 mt-1">
          <span className="text-sm text-gray-700">{txt('Alle')}</span>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_INTERVALL}
            step={1}
            value={zahl}
            onChange={e => onChange(`${regel}:${e.target.value}`)}
            aria-label={txt('Anzahl')}
            aria-invalid={intervall === null}
            className={`w-20 ${FELD}`}
          />
          <select
            value={regel ?? 'woechentlich'}
            onChange={e => onChange(`${e.target.value}:${zahl}`)}
            aria-label={txt('Einheit')}
            className={`flex-1 min-w-0 ${FELD}`}
          >
            <option value="woechentlich">{txt('Wochen')}</option>
            <option value="monatlich">{txt('Monate')}</option>
            <option value="jaehrlich">{txt('Jahre')}</option>
          </select>
        </div>
      )}
      <p className="text-xs text-gray-500">{txt('Beim Schliessen wird automatisch der Folge-Task mit der nächsten Fälligkeit erstellt.')}</p>
    </div>
  )
}
