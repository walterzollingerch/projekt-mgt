import type { KeyboardEvent } from 'react'

// Enter in einem Eingabefeld eines Dialogs speichert ihn. In einem
// mehrzeiligen Feld bleibt Enter ein Zeilenumbruch, dort speichert
// Strg/⌘ + Enter. Auswahllisten, Datei- und Häkchenfelder bleiben, wie
// sie sind; während der Eingabe mit einer Eingabehilfe (IME) nie.
const EINGABE_OHNE_ENTER = new Set(['checkbox', 'radio', 'file', 'button', 'submit', 'reset'])
export function enterSpeichert(speichern: () => void, gesperrt: boolean) {
  return (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || gesperrt || e.defaultPrevented) return
    const el = e.target as HTMLElement
    const mehrzeilig = el.tagName === 'TEXTAREA'
    const einzeilig = el.tagName === 'INPUT' && !EINGABE_OHNE_ENTER.has((el as HTMLInputElement).type)
    if (einzeilig || (mehrzeilig && (e.metaKey || e.ctrlKey))) {
      e.preventDefault()
      speichern()
    }
  }
}
