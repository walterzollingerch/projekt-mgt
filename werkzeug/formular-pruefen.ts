// Prüft src/logik/abgleich.ts: npm run formular-pruefen
import assert from 'node:assert/strict'
import { fuehreZusammen } from '../src/logik/abgleich'

const basis = { titel: 'A', text: '', tags: ['1', '2'], geheim: false }

// Nicht angefasst: zieht nach
assert.deepEqual(fuehreZusammen(basis, basis, { ...basis, titel: 'B', geheim: true }),
  { form: { ...basis, titel: 'B', geheim: true }, konflikte: [] })
// Nur hier geändert: bleibt
assert.deepEqual(fuehreZusammen(basis, { ...basis, titel: 'meins' }, { ...basis, text: 'neu' }),
  { form: { ...basis, titel: 'meins', text: 'neu' }, konflikte: [] })
// Beide geändert: Eingabe bleibt und wird gemeldet
assert.deepEqual(fuehreZusammen(basis, { ...basis, titel: 'meins' }, { ...basis, titel: 'fremd' }),
  { form: { ...basis, titel: 'meins' }, konflikte: ['titel'] })
// Beide gleich geändert: kein Konflikt
assert.deepEqual(fuehreZusammen(basis, { ...basis, titel: 'B' }, { ...basis, titel: 'B' }).konflikte, [])
// Tags in anderer Reihenfolge sind dieselben
assert.deepEqual(fuehreZusammen(basis, { ...basis, tags: ['3'] }, { ...basis, tags: ['2', '1'] }),
  { form: { ...basis, tags: ['3'] }, konflikte: [] })
console.log('Formular-Abgleich: ok')
