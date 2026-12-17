-- ============================================================
-- Migration: Eigene Reihenfolge der Aufgaben (Projekt-Mgt)
--
-- Wunsch des ZU-Teams (Dezember 2026): Aufgaben und Unter-Aufgaben
-- von Hand ordnen, statt nur nach Datum oder Tags.
--
-- `tasks.position` hält den Platz einer Aufgabe in ihrer Gruppe:
-- Mutter-Aufgaben im selben Ordner (oder ohne Ordner),
-- Unter-Aufgaben beim selben Mutter-Task. Die Reihenfolge gilt für
-- das ganze Projekt, alle sehen dieselbe. Ob jemand nach ihr
-- sortiert, nach Datum oder nach Tags, bleibt eine persönliche
-- Einstellung im Browser.
--
-- NULL = noch nie von Hand eingeordnet. Solche Aufgaben stehen
-- hinter den eingeordneten, untereinander nach Fälligkeit. Neue
-- Aufgaben landen so am Ende ihrer Gruppe, und bestehende Projekte
-- sehen unverändert aus, bis jemand die erste Aufgabe verschiebt.
--
-- Eine Kommazahl, damit ein Verschieben meist nur EINE Zeile
-- ändert: Die Aufgabe bekommt die Mitte zwischen ihren neuen
-- Nachbarn. Neu durchnummeriert wird nur, wenn dort noch Aufgaben
-- ohne Position stehen oder die Lücke zu klein wird. Die Regel
-- steht in `src/logik/reihenfolge.ts`.
--
-- Keine neuen Funktionen, keine neuen Tabellen, keine neuen
-- Policies: Verschieben ist ein UPDATE auf `tasks` und darf, wer die
-- Aufgabe bearbeiten darf. Die Rechte von `authenticated` gelten in
-- beiden Datenbanken für die ganze Tabelle und damit auch für die
-- neue Spalte. Verschieben verschickt keine Mail.
--
-- Setzt 01_task_tracker.sql, 05_unter_tasks.sql und 06_ordner.sql
-- voraus.
-- ============================================================

ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS position DOUBLE PRECISION;

-- Nur endliche Zahlen: ±Infinity liesse sich nicht sinnvoll einordnen.
-- NaN fällt mit heraus, weil Postgres es grösser als Infinity
-- einordnet (und, anders als IEEE, gleich sich selbst).
ALTER TABLE public.tasks DROP CONSTRAINT IF EXISTS tasks_position_endlich;
ALTER TABLE public.tasks ADD CONSTRAINT tasks_position_endlich
  CHECK (position IS NULL OR (position > '-Infinity'::float8 AND position < 'Infinity'::float8));

COMMENT ON COLUMN public.tasks.position IS
  'Eigene Reihenfolge in der Gruppe (Ordner bzw. Mutter-Task); NULL = nicht eingeordnet, steht hinter den eingeordneten. Projekt-Mgt sql/modul/17.';
