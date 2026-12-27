// Prüft src/logik/wiederholung.ts: npm run wiederholung-pruefen
import assert from 'node:assert/strict'
import { naechsteFaelligkeit, wiederholungAlsWert, wiederholungAusWert } from '../src/logik/wiederholung'

// Weit in der Zukunft: genau ein Schritt, unabhängig vom heutigen Tag
assert.equal(naechsteFaelligkeit('2099-01-05', 'woechentlich'), '2099-01-12')
assert.equal(naechsteFaelligkeit('2099-01-05', 'woechentlich', 3), '2099-01-26')
assert.equal(naechsteFaelligkeit('2099-01-31', 'monatlich'), '2099-02-28')
assert.equal(naechsteFaelligkeit('2099-01-31', 'monatlich', 2), '2099-03-31')
assert.equal(naechsteFaelligkeit('2099-11-30', 'monatlich', 3), '2100-02-28')
assert.equal(naechsteFaelligkeit('2096-02-29', 'jaehrlich', 2), '2098-02-28')
// Über die Zeitumstellung (letzter Sonntag im März)
assert.equal(naechsteFaelligkeit('2099-03-23', 'woechentlich', 2), '2099-04-06')
// Ungültiges Intervall darf nicht endlos laufen
assert.equal(naechsteFaelligkeit('2099-01-05', 'woechentlich', 0), '2099-01-12')

// Verspätet geschlossen: in der Zukunft, aber im Takt
{
  const start = '2020-01-06'
  const neu = naechsteFaelligkeit(start, 'woechentlich', 3)
  const tage = Math.round((Date.parse(neu) - Date.parse(start)) / 86400000)
  assert.equal(tage % 21, 0)
  const bis = (Date.parse(neu) - Date.now()) / 86400000
  assert.ok(bis > -1 && bis <= 21, neu)
}

// Formularwert
assert.equal(wiederholungAlsWert(null, 1), '')
assert.equal(wiederholungAlsWert('monatlich', 1), 'monatlich')
assert.equal(wiederholungAlsWert('monatlich', undefined), 'monatlich')
assert.equal(wiederholungAlsWert('monatlich', 4), 'monatlich:4')
assert.deepEqual(wiederholungAusWert(''), { regel: null, intervall: 1, eigen: false })
assert.deepEqual(wiederholungAusWert('monatlich:4'), { regel: 'monatlich', intervall: 4, eigen: true })
for (const falsch of ['', '0', '100', '1.5', '-2']) assert.equal(wiederholungAusWert(`woechentlich:${falsch}`).intervall, null)
console.log('Wiederholung: ok')
