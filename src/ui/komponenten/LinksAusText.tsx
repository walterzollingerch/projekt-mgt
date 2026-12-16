import { ExternalLink } from 'lucide-react'
import { splitLinks } from '../../hilfen'

/**
 * Die Links aus einem Freitext, der gerade in einem Textfeld bearbeitet
 * wird. Im Textfeld selbst ist nichts klickbar; damit ein eingefügter
 * Link trotzdem mit einem Klick aufgeht, stehen die erkannten
 * http(s)-Adressen darunter. Ohne Link erscheint nichts.
 */
export default function LinksAusText({ text }: { text: string }) {
  const links = [...new Set(splitLinks(text).filter(s => s.typ === 'link').map(s => s.wert))]
  if (links.length === 0) return null
  return (
    <ul className="flex flex-col gap-0.5">
      {links.map(url => (
        <li key={url} className="min-w-0">
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 max-w-full text-xs text-[var(--pm-akzent,#1a5276)] hover:underline"
          >
            <ExternalLink size={12} className="shrink-0" />
            <span className="truncate">{url}</span>
          </a>
        </li>
      ))}
    </ul>
  )
}
