import { useEffect, useRef } from 'react'
import { createClient } from './supabaseBrowser'

// ============================================================
// Sagt der Oberfläche, wann sie ihre Daten neu laden soll.
//
//   · Mit `projektId`: Signal der Datenbank (sql/modul/19) über den
//     privaten Realtime-Kanal des Projekts. Es trägt keine Inhalte.
//   · Beim Zurückkommen in den Tab, denn im Hintergrund wird nicht
//     geladen, und Browser kappen dort oft die Verbindung.
//   · Ohne Verbindung alle `sekunden`, solange der Tab sichtbar ist.
//     Das gilt auch, wo sql/modul/19 noch fehlt.
//
// `projekt` ist true, wenn auch Projekt und Mitglieder neu zu laden sind.
// ============================================================

// Mehrere Signale kurz hintereinander ergeben ein Laden: Eine Notiz mit
// Datei und Abschluss schreibt in mehrere Tabellen
const SAMMELN_MS = 250

export function useAktualisierung(
  neuLaden: (was: { projekt: boolean }) => void,
  { projektId = null, sekunden }: { projektId?: string | null; sekunden: number }
) {
  const rufe = useRef(neuLaden)
  useEffect(() => { rufe.current = neuLaden })

  useEffect(() => {
    let beendet = false
    let verbunden = false
    let projektFaellig = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const melde = (projekt: boolean) => {
      projektFaellig = projektFaellig || projekt
      // Im Hintergrund nichts laden: Beim Zurückkommen kommt ohnehin alles
      if (document.visibilityState !== 'visible' || timer) return
      timer = setTimeout(() => {
        timer = undefined
        const was = { projekt: projektFaellig }
        projektFaellig = false
        rufe.current(was)
      }, SAMMELN_MS)
    }

    const sichtbar = () => { if (document.visibilityState === 'visible') melde(true) }
    document.addEventListener('visibilitychange', sichtbar)
    const takt = setInterval(() => {
      if (!verbunden && document.visibilityState === 'visible') melde(!projektId)
    }, sekunden * 1000)

    const supabase = createClient()
    let kanal: ReturnType<typeof supabase.channel> | undefined
    if (projektId) {
      void (async () => {
        // Private Kanäle prüfen das Token der Person, nicht den Anon-Key
        await supabase.realtime.setAuth()
        if (beendet) return
        kanal = supabase
          .channel(`projekt-mgt:${projektId}`, { config: { private: true } })
          .on('broadcast', { event: 'aufgaben' }, () => melde(false))
          .on('broadcast', { event: 'projekt' }, () => melde(true))
          .subscribe(status => {
            if (beendet) return
            const neu = status === 'SUBSCRIBED'
            // Was zwischen Laden der Seite (oder Abbruch) und Verbinden
            // geschah, hat kein Signal erreicht
            if (neu && !verbunden) melde(false)
            verbunden = neu
          })
      })().catch(() => { /* dann bleibt das regelmässige Nachfragen */ })
    }

    return () => {
      beendet = true
      document.removeEventListener('visibilitychange', sichtbar)
      clearInterval(takt)
      if (timer) clearTimeout(timer)
      if (kanal) void supabase.removeChannel(kanal)
    }
  }, [projektId, sekunden])
}
