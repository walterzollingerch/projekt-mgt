-- ============================================================
-- Private Tags (v1.38.0)
--
-- Neben den Firmen-Tags (07) kann jede Person eigene Tags führen und an
-- jede Aufgabe hängen, die sie sieht, auch in «Eigene Tasks». Sehen und
-- danach filtern kann nur sie selbst.
--
--  - Bewusst KEINE Ausnahme für Admins und Projektverwalter: Alle
--    Policies fragen einzig nach der eigenen Person.
--  - Eigene Tabellen statt einer Spalte an task_tags: Dort lesen alle
--    Projektmitglieder mit, und Abgleiche spiegeln jene Tabellen.
--  - Kein Echtzeit-Signal (19): Wer etwas privat markiert, soll andere
--    nicht einmal merken lassen, DASS sich etwas tut.
--  - Wandert die Aufgabe in ein anderes Projekt oder eine andere Firma,
--    bleiben die privaten Tags daran.
--
-- Geschrieben wird direkt mit dem Client der Person, wie bei der
-- Tagesmail (12). Setzt 01 bis 18 voraus.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.task_tags_privat (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  name       TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  farbe      TEXT NOT NULL DEFAULT 'grau'
             CHECK (farbe IN ('grau', 'blau', 'gruen', 'gelb', 'orange', 'rot', 'violett', 'tuerkis')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Ziel des zusammengesetzten Fremdschlüssels unten
  UNIQUE (id, profile_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_task_tags_privat_name
  ON public.task_tags_privat (profile_id, lower(btrim(name)));

COMMENT ON TABLE public.task_tags_privat IS
  'Private Tags einer Person im Projekt-Mgt. Nur für sie selbst sichtbar, auch nicht für Admins.';

-- profile_id steht auch hier, damit jede Policy ohne Umweg prüft. Der
-- zusammengesetzte Schlüssel sorgt dafür, dass der Tag derselben Person gehört.
CREATE TABLE IF NOT EXISTS public.task_tags_privat_zuordnungen (
  task_id    UUID NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  tag_id     UUID NOT NULL,
  profile_id UUID NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tag_id, task_id),
  CONSTRAINT task_tags_privat_zuordnungen_tag_fkey
    FOREIGN KEY (tag_id, profile_id) REFERENCES public.task_tags_privat (id, profile_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_task_tags_privat_zuordnungen_task
  ON public.task_tags_privat_zuordnungen (task_id);
CREATE INDEX IF NOT EXISTS idx_task_tags_privat_zuordnungen_person
  ON public.task_tags_privat_zuordnungen (profile_id);

COMMENT ON TABLE public.task_tags_privat_zuordnungen IS
  'Private Tags an Aufgaben. Nur für die Person selbst sichtbar, auch nicht für Admins.';

-- ── Zeilenregeln ────────────────────────────────────────────
ALTER TABLE public.task_tags_privat ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_tags_privat_zuordnungen ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "task_tags_privat_eigene" ON public.task_tags_privat;
CREATE POLICY "task_tags_privat_eigene" ON public.task_tags_privat
  FOR ALL TO authenticated
  USING (profile_id = (SELECT auth.uid()) AND (SELECT public.ist_konto_aktiv(auth.uid())))
  WITH CHECK (profile_id = (SELECT auth.uid()) AND (SELECT public.ist_konto_aktiv(auth.uid())));

DROP POLICY IF EXISTS "task_tags_privat_zuordnungen_lesen" ON public.task_tags_privat_zuordnungen;
CREATE POLICY "task_tags_privat_zuordnungen_lesen" ON public.task_tags_privat_zuordnungen
  FOR SELECT TO authenticated
  USING (profile_id = (SELECT auth.uid()) AND (SELECT public.ist_konto_aktiv(auth.uid())));

DROP POLICY IF EXISTS "task_tags_privat_zuordnungen_entfernen" ON public.task_tags_privat_zuordnungen;
CREATE POLICY "task_tags_privat_zuordnungen_entfernen" ON public.task_tags_privat_zuordnungen
  FOR DELETE TO authenticated
  USING (profile_id = (SELECT auth.uid()) AND (SELECT public.ist_konto_aktiv(auth.uid())));

-- Nur an Aufgaben, die die Person sieht: Die Unterabfrage läuft mit ihren
-- Rechten, also durch die Zeilenregeln von tasks.
DROP POLICY IF EXISTS "task_tags_privat_zuordnungen_setzen" ON public.task_tags_privat_zuordnungen;
CREATE POLICY "task_tags_privat_zuordnungen_setzen" ON public.task_tags_privat_zuordnungen
  FOR INSERT TO authenticated
  WITH CHECK (
    profile_id = (SELECT auth.uid())
    AND (SELECT public.ist_konto_aktiv(auth.uid()))
    AND EXISTS (SELECT 1 FROM public.tasks t WHERE t.id = task_id)
  );

-- ── Tabellenrechte ──────────────────────────────────────────
REVOKE ALL ON public.task_tags_privat FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.task_tags_privat TO authenticated;
GRANT INSERT (name, farbe), UPDATE (name, farbe) ON public.task_tags_privat TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.task_tags_privat TO service_role;

REVOKE ALL ON public.task_tags_privat_zuordnungen FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.task_tags_privat_zuordnungen TO authenticated;
GRANT INSERT (task_id, tag_id) ON public.task_tags_privat_zuordnungen TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.task_tags_privat_zuordnungen TO service_role;

-- ── Wiederkehrende Aufgaben ─────────────────────────────────
-- Wer eine solche Aufgabe schliesst, legt die nächste an, sieht aber die
-- privaten Tags der anderen nicht und könnte sie nicht mitnehmen. Darum
-- läuft das Kopieren hier. Es verrät nichts: Die Funktion gibt nichts
-- zurück, und jede Person sieht weiter nur die eigenen.
CREATE OR REPLACE FUNCTION public.private_tags_an_folgetask(p_von UUID, p_nach UUID)
RETURNS VOID LANGUAGE sql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  INSERT INTO public.task_tags_privat_zuordnungen (task_id, tag_id, profile_id)
  SELECT neu.id, z.tag_id, z.profile_id
    FROM public.tasks alt
    JOIN public.tasks neu ON neu.id = p_nach
     AND neu.project_id = alt.project_id
     AND neu.titel = alt.titel
     AND neu.status = 'offen'
    JOIN public.task_tags_privat_zuordnungen z ON z.task_id = alt.id
   WHERE alt.id = p_von
     AND alt.status = 'geschlossen'
     AND alt.wiederholung IS NOT NULL
     -- Nur wer den Folge-Task selbst angelegt hat; ohne Person nur der
     -- Server (anon hat kein EXECUTE)
     AND (auth.uid() IS NULL OR (neu.created_by = auth.uid() AND public.ist_konto_aktiv(auth.uid())))
  ON CONFLICT DO NOTHING;
$$;
REVOKE ALL ON FUNCTION public.private_tags_an_folgetask(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.private_tags_an_folgetask(UUID, UUID) TO authenticated, service_role;

-- ── Verifikation ────────────────────────────────────────────
SELECT 'anon hat ein Recht auf den privaten Tags (muss 0 sein)' AS pruefung, count(*)::text AS ist, '0' AS muss
  FROM information_schema.role_table_grants
 WHERE table_schema = 'public' AND table_name LIKE 'task_tags_privat%' AND grantee IN ('anon', 'PUBLIC')
UNION ALL
SELECT 'authenticated darf TRUNCATE (muss 0 sein)', count(*)::text, '0'
  FROM information_schema.role_table_grants
 WHERE table_schema = 'public' AND table_name LIKE 'task_tags_privat%' AND grantee = 'authenticated' AND privilege_type = 'TRUNCATE'
UNION ALL
SELECT 'Tabellen mit Zeilenregeln (muss 2 sein)', count(*)::text, '2'
  FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname IN ('task_tags_privat', 'task_tags_privat_zuordnungen') AND relrowsecurity
UNION ALL
SELECT 'anon darf private_tags_an_folgetask ausfuehren (muss false sein)',
       has_function_privilege('anon', 'public.private_tags_an_folgetask(uuid,uuid)', 'EXECUTE')::text, 'false';
