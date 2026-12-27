-- ============================================================
-- Freier Rhythmus für wiederkehrende Tasks (Projekt-Mgt, v1.40.0)
--
-- `wiederholung` nennt weiter die Einheit (Woche, Monat, Jahr),
-- `wiederholung_intervall` sagt, jede wievielte: 1 = jede Woche,
-- 3 = alle 3 Wochen. Bestehende Aufgaben behalten mit 1 ihren
-- Rhythmus. Rein additiv, vor dem Code einspielen; mehrfach
-- ausführbar.
--
-- Rechte und RLS: Die Spalte erbt die Tabellenrechte von `tasks`.
-- Externe dürfen sie an fremden Aufgaben nicht ändern, weil
-- task_extern_schutz() (18) alles ausser dem Status vergleicht.
-- Setzt 03_wiederholung.sql voraus.
-- ============================================================

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS wiederholung_intervall SMALLINT NOT NULL DEFAULT 1;

ALTER TABLE public.tasks DROP CONSTRAINT IF EXISTS tasks_wiederholung_intervall_check;
ALTER TABLE public.tasks ADD CONSTRAINT tasks_wiederholung_intervall_check
  CHECK (wiederholung_intervall BETWEEN 1 AND 99);

COMMENT ON COLUMN public.tasks.wiederholung_intervall IS
  'Jede wievielte Woche / jeder wievielte Monat / jedes wievielte Jahr (Einheit in wiederholung). 1 = jede(r).';
