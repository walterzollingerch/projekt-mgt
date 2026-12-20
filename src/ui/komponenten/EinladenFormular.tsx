'use client'
import { useState, type FormEvent } from 'react'
import { Mail } from 'lucide-react'
import Button from './Button'
import Input from './Input'
import type { T } from '../texte'

// ============================================================
// Externe Person in ein Projekt einladen (seit v1.34.0).
//
// Das Modul zeigt nur das Formular. Das Konto legt die App an: Sie
// kennt ihre Anmeldung, ihre Mails und wer einladen darf. Ohne die
// Prop `einladen` erscheint nichts (README, «Externe einladen»).
// ============================================================

export interface EinladenAngebot {
  /** Route der App, nimmt `EinladenEingabe` als POST an */
  url: string
  /** Vorgeschlagenes Ablaufdatum, JJJJ-MM-TT */
  bisVorgabe: string
  /** Erster und letzter erlaubter Tag, JJJJ-MM-TT */
  bisFruehestens: string
  bisHoechstens: string
  /** Sprachen der Einladung; der erste Eintrag ist vorgewählt */
  sprachen: { wert: string; label: string }[]
}

/** Was die Route der App bekommt */
export interface EinladenEingabe {
  project_id: string
  email: string
  full_name: string
  arbeitet_fuer: string
  bis: string
  sprache: string
}

/** Was sie bei Erfolg antwortet. `member` fehlt, wenn nur die Mail nochmals ging. */
export interface EinladenAntwort<M> {
  member?: M
  erneut?: boolean
  /** false = Konto angelegt, aber die Mail ging nicht hinaus */
  mail: boolean
}

interface Props<M> {
  projectId: string
  angebot: EinladenAngebot
  txt: T
  onEingeladen: (member: M) => void
}

export default function EinladenFormular<M>({ projectId, angebot, txt, onEingeladen }: Props<M>) {
  const leer = { email: '', full_name: '', arbeitet_fuer: '', bis: angebot.bisVorgabe, sprache: angebot.sprachen[0]?.wert ?? 'de' }
  const [offen, setOffen] = useState(false)
  const [form, setForm] = useState(leer)
  const [busy, setBusy] = useState(false)
  const [fehler, setFehler] = useState('')
  const [erfolg, setErfolg] = useState('')

  const senden = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    setFehler('')
    setErfolg('')
    setBusy(true)
    const eingabe: EinladenEingabe = { project_id: projectId, ...form, email: form.email.trim(), full_name: form.full_name.trim(), arbeitet_fuer: form.arbeitet_fuer.trim() }
    try {
      const res = await fetch(angebot.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(eingabe),
      })
      const antwort = await res.json().catch(() => ({}))
      if (!res.ok) {
        setFehler(antwort.error || txt('Die Einladung konnte nicht verschickt werden.'))
        return
      }
      const { member, erneut, mail } = antwort as EinladenAntwort<M>
      if (member) onEingeladen(member)
      if (!mail) {
        // Die Angaben bleiben stehen: nochmals senden genügt
        setFehler(txt('{0} ist im Projekt, aber die Mail ging nicht hinaus. Bitte nochmals auf «Einladung senden» klicken.', eingabe.full_name))
        return
      }
      setErfolg(erneut
        ? txt('Die Einladung an {0} wurde nochmals verschickt.', eingabe.email)
        : txt('{0} ist eingeladen und im Projekt.', eingabe.full_name))
      setForm(leer)
      setOffen(false)
    } catch {
      setFehler(txt('Die Einladung konnte nicht verschickt werden.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mb-4">
      {erfolg && <p role="status" className="text-sm text-green-700 mb-2">{erfolg}</p>}
      {!offen ? (
        <Button variant="secondary" size="sm" onClick={() => { setErfolg(''); setOffen(true) }}>
          <Mail size={14} /> {txt('Externe Person einladen')}
        </Button>
      ) : (
        <form onSubmit={senden} className="border border-gray-200 rounded-md p-3 space-y-3">
          <div>
            <h4 className="text-sm font-semibold text-gray-700">{txt('Externe Person einladen')}</h4>
            <p className="text-xs text-gray-500 mt-1">
              {txt('Die Person bekommt ein eigenes Konto und sieht nur ihre eigenen Aufgaben. Du bist ihre Ansprechperson. Hat sie die erste Einladung verpasst, dieselbe Adresse nochmals einladen.')}
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input id="einladen-name" label={txt('Vor- und Nachname')} required minLength={2} maxLength={100} value={form.full_name} onChange={e => setForm(f => ({ ...f, full_name: e.target.value }))} />
            <Input id="einladen-mail" label={txt('E-Mail')} type="email" required value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />
            <Input id="einladen-firma" label={txt('Arbeitet für')} placeholder={txt('Firma, leer bei Freelancern')} maxLength={120} value={form.arbeitet_fuer} onChange={e => setForm(f => ({ ...f, arbeitet_fuer: e.target.value }))} />
            <Input id="einladen-bis" label={txt('Zugang bis')} type="date" required min={angebot.bisFruehestens} max={angebot.bisHoechstens} value={form.bis} onChange={e => setForm(f => ({ ...f, bis: e.target.value }))} />
            {angebot.sprachen.length > 1 && (
              <div className="flex flex-col gap-1">
                <label htmlFor="einladen-sprache" className="text-sm font-medium text-gray-700">{txt('Sprache der Einladung')}</label>
                <select
                  id="einladen-sprache"
                  value={form.sprache}
                  onChange={e => setForm(f => ({ ...f, sprache: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[var(--pm-akzent,#1a5276)]"
                >
                  {angebot.sprachen.map(s => <option key={s.wert} value={s.wert}>{s.label}</option>)}
                </select>
              </div>
            )}
          </div>
          {fehler && <p role="alert" className="text-sm text-red-600">{fehler}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => { setFehler(''); setOffen(false) }}>{txt('Abbrechen')}</Button>
            <Button type="submit" size="sm" loading={busy}>{txt('Einladung senden')}</Button>
          </div>
        </form>
      )}
    </div>
  )
}
