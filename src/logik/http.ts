import { NextResponse } from 'next/server'
import { anfrageSprache, tFuer } from '../host'
import type { Result } from './service'

// Ergebnis der Fachfunktionen (src/lib/aufgaben/service.ts) in eine
// HTTP-Antwort übersetzen — die Fachlogik kennt kein HTTP, damit sie
// auch der MCP-Server verwenden kann.
//
// Fehlermeldungen gehen in der Sprache der fragenden Person
// (`host.anfrageSprache`); gefragt wird nur im Fehlerfall. Der MCP-
// Server liest `error` direkt und bleibt deutsch.
export async function antwort<T>(result: Result<T>): Promise<NextResponse> {
  if (result.ok) return NextResponse.json(result.data)
  return NextResponse.json({ error: await fehlerText(result) }, { status: result.status })
}

/** Fehlertext eines Ergebnisses in der Sprache der fragenden Person */
export async function fehlerText(result: Extract<Result<unknown>, { ok: false }>): Promise<string> {
  if (!result.schluessel) return result.error
  return tFuer(await anfrageSprache())(result.schluessel, ...(result.werte ?? []))
}

/** Feste Fehlermeldung einer Route, übersetzt wie `antwort()` */
export async function fehlerAntwort(status: number, deutsch: string, ...werte: (string | number)[]): Promise<NextResponse> {
  return NextResponse.json({ error: tFuer(await anfrageSprache())(deutsch, ...werte) }, { status })
}
