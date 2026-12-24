'use client'
import { useEffect, useRef, useState } from 'react'

// Seitlich scrollbarer Rahmen der Boards. Der eigene Scrollbalken des
// Bereichs läge unter der längsten Spalte — bei vielen Aufgaben weit
// ausserhalb des Bildschirms. Darum ist er ausgeblendet, und ein zweiter
// Balken klebt am unteren Bildrand, solange das Board im Bild ist; beide
// halten sich gegenseitig auf derselben Stelle. Passt alles in die
// Breite, erscheint kein Balken. Auf Touch-Geräten wischt man direkt im
// Board, dort bleibt er weg.
//
// Der negative Rand lässt die Reihe auf dem Handy bis an den
// Bildschirmrand laufen, damit die nächste Spalte anschneidet und als
// «da kommt noch mehr» sichtbar ist.
// Scrollt nicht das Fenster, sondern ein Bereich der App (Zermatt: das
// <main> des Arbeitsbereichs), rechnet der Browser für «sticky» dessen
// Innenabstand ab: Der Balken schwebte um diesen Abstand über dem Rand.
function innenabstandUnten(el: HTMLElement): number {
  for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
    const stil = getComputedStyle(e)
    if (/auto|scroll/.test(stil.overflowY)) return parseFloat(stil.paddingBottom) || 0
  }
  return 0
}

export default function BoardRahmen({ children }: { children: React.ReactNode }) {
  const boardRef = useRef<HTMLDivElement>(null)
  const inhaltRef = useRef<HTMLDivElement>(null)
  const balkenRef = useRef<HTMLDivElement>(null)
  // Breite des ganzen Boards; 0 = es passt, kein Balken nötig
  const [breite, setBreite] = useState(0)
  const [abstand, setAbstand] = useState(0)

  useEffect(() => {
    const board = boardRef.current
    const inhalt = inhaltRef.current
    if (!board || !inhalt) return
    const messen = () => {
      setBreite(board.scrollWidth > board.clientWidth ? board.scrollWidth : 0)
      setAbstand(innenabstandUnten(board))
    }
    messen()
    const beobachter = new ResizeObserver(messen)
    beobachter.observe(board)
    beobachter.observe(inhalt)
    return () => beobachter.disconnect()
  }, [])

  // Erscheint der Balken erst, wenn das Board schon verschoben ist
  useEffect(() => {
    if (breite && boardRef.current && balkenRef.current) balkenRef.current.scrollLeft = boardRef.current.scrollLeft
  }, [breite])

  // Wer selbst gesetzt wurde, meldet danach auch ein Scroll-Ereignis.
  // Dieses Echo überspringen: Bei schnellem Schieben käme es verspätet
  // und zöge die andere Seite auf die alte Stelle zurück.
  const echo = useRef<{ el: HTMLDivElement; stelle: number } | null>(null)
  const angleichen = (von: HTMLDivElement | null, nach: HTMLDivElement | null) => {
    if (!von || !nach) return
    const e = echo.current
    if (e?.el === von) {
      echo.current = null
      if (e.stelle === von.scrollLeft) return
    }
    if (nach.scrollLeft === von.scrollLeft) return
    nach.scrollLeft = von.scrollLeft
    echo.current = { el: nach, stelle: nach.scrollLeft }
  }

  return (
    <div>
      <div
        ref={boardRef}
        onScroll={() => angleichen(boardRef.current, balkenRef.current)}
        className="-mx-4 px-4 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <div ref={inhaltRef} className="min-w-max">{children}</div>
      </div>
      {breite > 0 && (
        // Eigene Farben statt des Systembalkens: macOS blendet diesen aus,
        // solange niemand scrollt — dann sähe man ihn gerade nicht. Mit
        // «!», weil die Apps eigene ::-webkit-scrollbar-Regeln setzen.
        <div
          ref={balkenRef}
          aria-hidden="true"
          tabIndex={-1}
          style={{ bottom: -abstand }}
          onScroll={() => angleichen(balkenRef.current, boardRef.current)}
          className="sticky z-10 -mx-4 overflow-x-scroll overflow-y-hidden bg-white/90 border-t border-gray-200 [@media(pointer:coarse)]:hidden [&::-webkit-scrollbar]:h-3.5! [&::-webkit-scrollbar-thumb]:rounded-full! [&::-webkit-scrollbar-thumb]:border-[3px]! [&::-webkit-scrollbar-thumb]:border-solid! [&::-webkit-scrollbar-thumb]:border-transparent! [&::-webkit-scrollbar-thumb]:bg-gray-400! [&::-webkit-scrollbar-thumb]:bg-clip-padding!"
        >
          <div style={{ width: breite }} className="h-px" />
        </div>
      )}
    </div>
  )
}
