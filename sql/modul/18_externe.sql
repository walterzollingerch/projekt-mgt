-- ============================================================
-- Externe Mitarbeitende im Projekt-Mgt (v1.33.0)
--
-- Ein externes Konto (Lieferant, Freelancerin) ist Projektmitglied wie
-- alle anderen, sieht aber nur die EIGENEN Aufgaben: zuständig, selbst
-- erstellt oder als Beobachter eingetragen, dazu die Unter-Tasks eigener
-- Mutter-Tasks. Pro Mitgliedschaft lässt sich «sieht das ganze Projekt»
-- einschalten; auch dann bleibt fremdes Bearbeiten zu.
--
-- Wer extern ist, weiss nur die Gastgeber-App. Drei Funktionen gehören ihr:
--
--   ist_extern(p_profil)             true = externes Konto
--   ist_konto_aktiv(p_profil)        weder gesperrt noch abgelaufen
--   extern_verantwortlich(p_profil)  interne Ansprechperson oder NULL
--
-- Fehlen sie, legt diese Migration Vorgaben an (niemand ist extern,
-- aktiv = nicht gesperrt): Eine App ohne Externe merkt nichts. Eine App
-- mit Externen ersetzt sie mit CREATE OR REPLACE.
--
-- Für interne Personen ändert sich keine Regel.
-- ============================================================

-- ── 1) Vorgaben für die Gastgeber-App ───────────────────────
DO $$
BEGIN
  IF to_regprocedure('public.ist_extern(uuid)') IS NULL THEN
    CREATE FUNCTION public.ist_extern(p_profil UUID) RETURNS BOOLEAN
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
    AS 'SELECT false';
  END IF;
  IF to_regprocedure('public.ist_konto_aktiv(uuid)') IS NULL THEN
    CREATE FUNCTION public.ist_konto_aktiv(p_profil UUID) RETURNS BOOLEAN
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
    AS 'SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_profil AND NOT is_blocked)';
  END IF;
  IF to_regprocedure('public.extern_verantwortlich(uuid)') IS NULL THEN
    CREATE FUNCTION public.extern_verantwortlich(p_profil UUID) RETURNS UUID
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
    AS 'SELECT NULL::uuid';
  END IF;
END
$$;

REVOKE ALL ON FUNCTION public.ist_extern(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ist_extern(UUID) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.ist_konto_aktiv(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ist_konto_aktiv(UUID) TO authenticated, service_role;
-- Nur innerhalb des Triggers und für den Server — niemand fragt sonst ab,
-- wer für wen verantwortlich ist
REVOKE ALL ON FUNCTION public.extern_verantwortlich(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.extern_verantwortlich(UUID) TO service_role;

-- ── 2) Schalter pro Mitgliedschaft ──────────────────────────
ALTER TABLE public.project_members
  ADD COLUMN IF NOT EXISTS ganzes_projekt BOOLEAN NOT NULL DEFAULT false;
COMMENT ON COLUMN public.project_members.ganzes_projekt IS
  'Nur bei externen Konten wirksam: true = sieht alle nicht vertraulichen '
  'Aufgaben des Projekts statt nur die eigenen. Setzen: projektmitglied_sicht_setzen().';

-- ── 3) Mitgliedschaft und Sicht ─────────────────────────────
CREATE OR REPLACE FUNCTION public.is_project_member(p_project_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.project_members m
    WHERE m.project_id = p_project_id
      AND m.profile_id = auth.uid()
      AND public.ist_konto_aktiv(m.profile_id)
  );
$$;

-- Mitglied, das alle nicht vertraulichen Aufgaben sieht: jede interne
-- Person, eine externe nur mit dem Schalter oder in «Eigene Tasks»
CREATE OR REPLACE FUNCTION public.sieht_ganzes_projekt(p_project_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.project_members m
    WHERE m.project_id = p_project_id
      AND m.profile_id = auth.uid()
      AND public.ist_konto_aktiv(m.profile_id)
      AND (m.ganzes_projekt
           OR NOT public.ist_extern(m.profile_id)
           OR public.ist_persoenliches_projekt(m.project_id))
  );
$$;

-- Mitglied, das Ordner anlegt und Tags setzt: nie eine externe Person,
-- ausser in ihrem eigenen Projekt
CREATE OR REPLACE FUNCTION public.darf_projekt_gestalten(p_project_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $$
  SELECT public.is_project_member(p_project_id)
     AND (NOT public.ist_extern(auth.uid()) OR public.ist_persoenliches_projekt(p_project_id));
$$;

CREATE OR REPLACE FUNCTION public.is_member_of_task(p_task_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tasks t
    WHERE t.id = p_task_id
      AND ((NOT t.vertraulich AND public.sieht_ganzes_projekt(t.project_id))
           OR (public.is_project_member(t.project_id) AND public.ist_task_beteiligt(t.id)))
  );
$$;

-- Notizen, Anhänge und Beobachter: intern wie bisher, wer die Aufgabe
-- sieht; extern nur, wer an ihr beteiligt ist
CREATE OR REPLACE FUNCTION public.darf_an_task_schreiben(p_task_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $$
  SELECT public.is_member_of_task(p_task_id)
     AND (NOT public.ist_extern(auth.uid()) OR public.ist_task_beteiligt(p_task_id));
$$;

-- Tags: extern nur an selbst erstellten Aufgaben (der Folge-Task einer
-- Wiederholung übernimmt sie beim Schliessen)
CREATE OR REPLACE FUNCTION public.darf_task_tags_setzen(p_task_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $$
  SELECT public.is_member_of_task(p_task_id)
     AND (NOT public.ist_extern(auth.uid())
          OR EXISTS (SELECT 1 FROM public.tasks WHERE id = p_task_id AND created_by = auth.uid()));
$$;

CREATE OR REPLACE FUNCTION public.shares_project_with(p_profile_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.project_members a
    JOIN public.project_members b ON a.project_id = b.project_id
    WHERE a.profile_id = auth.uid()
      AND b.profile_id = p_profile_id
      AND public.ist_konto_aktiv(a.profile_id)
  );
$$;

CREATE OR REPLACE FUNCTION public.darf_firmen_tags_sehen(p_company_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $$
  SELECT public.is_project_admin()
      OR EXISTS (
        SELECT 1
        FROM public.projects p
        JOIN public.project_members m ON m.project_id = p.id
        WHERE p.company_id = p_company_id
          AND m.profile_id = auth.uid()
          AND public.ist_konto_aktiv(m.profile_id)
      );
$$;

CREATE OR REPLACE FUNCTION public.persoenliches_projekt_sichern()
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_profil UUID := auth.uid();
BEGIN
  IF v_profil IS NULL THEN
    RAISE EXCEPTION 'Nicht angemeldet';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = v_profil AND public.ist_konto_aktiv(id)
      AND (role = 'admin' OR can_use_projects OR can_manage_projects)
  ) THEN
    RAISE EXCEPTION 'Kein Zugang zum Projekt-Mgt';
  END IF;
  RETURN public.persoenliches_projekt_anlegen(v_profil);
END;
$$;

-- Titel der Mutter-Tasks eigener Unter-Tasks. Wer nur den Unter-Task
-- sieht, soll wissen, wozu er gehört — mehr als den Titel gibt es nicht,
-- und vertrauliche Mutter-Tasks bleiben ganz verborgen.
CREATE OR REPLACE FUNCTION public.mutter_task_titel()
RETURNS TABLE (id UUID, titel TEXT) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'extensions', 'pg_temp'
AS $$
  SELECT DISTINCT m.id, m.titel
  FROM public.tasks k
  JOIN public.tasks m ON m.id = k.parent_task_id
  WHERE NOT m.vertraulich
    AND public.is_project_member(k.project_id)
    AND (k.assignee_id = auth.uid()
         OR k.created_by = auth.uid()
         OR EXISTS (SELECT 1 FROM public.task_watchers w
                    WHERE w.task_id = k.id AND w.profile_id = auth.uid()));
$$;

-- Schalter «sieht das ganze Projekt». Eine Funktion statt einer
-- UPDATE-Policy: Mit der liessen sich auch Person und Projekt der
-- Mitgliedschaft umschreiben.
CREATE OR REPLACE FUNCTION public.projektmitglied_sicht_setzen(
  p_project_id UUID, p_profil UUID, p_ganzes_projekt BOOLEAN)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF NOT public.kann_projekt_verwalten(p_project_id) THEN
    RAISE EXCEPTION 'Nur die Projektverwaltung legt fest, was externe Mitglieder sehen.'
      USING ERRCODE = '42501';
  END IF;
  IF NOT public.ist_extern(p_profil) THEN
    RAISE EXCEPTION 'Interne Mitglieder sehen immer das ganze Projekt.';
  END IF;
  UPDATE public.project_members SET ganzes_projekt = COALESCE(p_ganzes_projekt, false)
   WHERE project_id = p_project_id AND profile_id = p_profil;
  RETURN FOUND;
END;
$$;

DO $$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'is_project_member(uuid)', 'sieht_ganzes_projekt(uuid)', 'darf_projekt_gestalten(uuid)',
    'is_member_of_task(uuid)', 'darf_an_task_schreiben(uuid)', 'darf_task_tags_setzen(uuid)',
    'shares_project_with(uuid)', 'darf_firmen_tags_sehen(uuid)', 'persoenliches_projekt_sichern()',
    'mutter_task_titel()', 'projektmitglied_sicht_setzen(uuid,uuid,boolean)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END
$$;

-- ── 4) Was Externe an Aufgaben ändern ───────────────────────
-- Die Policies entscheiden, welche ZEILEN jemand erreicht, dieser Trigger,
-- welche WERTE eine externe Person darin setzt:
--   · selbst erstellt: Inhalt, Termin, Ordner, Status; zuweisen nur an
--     sich oder die eigene Ansprechperson
--   · zugewiesen: nur Status
--   · beobachtet oder über den Schalter sichtbar: nichts
-- Nie: umhängen, «vertraulich», eigene Reihenfolge. Verglichen wird die
-- ganze Zeile, damit eine neue Spalte von selbst geschützt ist.
-- Der Name sorgt für die Reihenfolge: nach tasks_assignee_*, vor
-- tasks_folder, tasks_hierarchie und tasks_vertraulich_erben.
CREATE OR REPLACE FUNCTION public.task_extern_schutz()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_status TEXT[] := ARRAY['status', 'closed_at', 'closed_by', 'updated_at'];
BEGIN
  -- Server-Kontext, Folgeänderungen anderer Trigger, interne Personen
  IF v_uid IS NULL OR pg_trigger_depth() > 1 OR NOT public.ist_extern(v_uid) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.project_id IS DISTINCT FROM OLD.project_id THEN
      RAISE EXCEPTION 'Externe können Aufgaben nicht in ein anderes Projekt umhängen.';
    END IF;
  END IF;
  -- «Eigene Tasks»: dort gehört alles der Person selbst
  IF public.ist_persoenliches_projekt(NEW.project_id) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.created_by IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Externe können Aufgaben nur im eigenen Namen erstellen.';
    END IF;
  ELSE
    IF OLD.created_by IS DISTINCT FROM v_uid THEN
      IF OLD.assignee_id IS DISTINCT FROM v_uid THEN
        RAISE EXCEPTION 'Externe können nur eigene Aufgaben bearbeiten.';
      END IF;
      IF to_jsonb(NEW) - v_status IS DISTINCT FROM to_jsonb(OLD) - v_status THEN
        RAISE EXCEPTION 'Externe können an zugewiesenen Aufgaben nur den Status ändern.';
      END IF;
    END IF;
    IF NEW.vertraulich IS DISTINCT FROM OLD.vertraulich THEN
      RAISE EXCEPTION 'Externe können «vertraulich» nicht ändern.';
    END IF;
    IF NEW.position IS DISTINCT FROM OLD.position THEN
      RAISE EXCEPTION 'Externe können die Reihenfolge nicht ändern.';
    END IF;
    IF NEW.closed_by IS DISTINCT FROM OLD.closed_by AND NEW.closed_by IS NOT NULL AND NEW.closed_by <> v_uid THEN
      RAISE EXCEPTION 'Externe können Aufgaben nur im eigenen Namen schliessen.';
    END IF;
    -- Beim Schliessen entsteht der Folge-Task im Namen der externen
    -- Person, und den dürfte sie niemand anderem zuweisen: Die
    -- Wiederholung risse ohne Meldung ab.
    IF NEW.status = 'geschlossen' AND OLD.status <> 'geschlossen' AND NEW.wiederholung IS NOT NULL
       AND NEW.assignee_id IS NOT NULL AND NEW.assignee_id <> v_uid
       AND NEW.assignee_id IS DISTINCT FROM public.extern_verantwortlich(v_uid) THEN
      RAISE EXCEPTION 'Externe können wiederkehrende Aufgaben anderer Personen nicht schliessen.';
    END IF;
  END IF;

  -- Zuweisen und Unterordnen: beim Anlegen immer, sonst nur bei Änderung
  IF NEW.assignee_id IS NOT NULL AND NEW.assignee_id <> v_uid
     AND (TG_OP = 'INSERT' OR NEW.assignee_id IS DISTINCT FROM OLD.assignee_id)
     AND NEW.assignee_id IS DISTINCT FROM public.extern_verantwortlich(v_uid) THEN
    RAISE EXCEPTION 'Externe können Aufgaben nur sich selbst oder ihrer Ansprechperson zuweisen.';
  END IF;
  IF NEW.parent_task_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.parent_task_id IS DISTINCT FROM OLD.parent_task_id)
     AND NOT public.ist_task_beteiligt(NEW.parent_task_id) THEN
    RAISE EXCEPTION 'Externe können Unter-Tasks nur zu eigenen Aufgaben anlegen.';
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.task_extern_schutz() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS tasks_extern_schutz ON public.tasks;
CREATE TRIGGER tasks_extern_schutz
  BEFORE INSERT OR UPDATE ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.task_extern_schutz();

-- ── 5) Policies ─────────────────────────────────────────────
-- Der erste Zweig ist der Normalfall interner Personen
DROP POLICY IF EXISTS "tasks_select_member" ON public.tasks;
CREATE POLICY "tasks_select_member" ON public.tasks
  FOR SELECT USING (
    (NOT vertraulich AND public.sieht_ganzes_projekt(project_id))
    OR (public.is_project_member(project_id)
        AND (assignee_id = (SELECT auth.uid())
             OR created_by = (SELECT auth.uid())
             OR public.ist_task_beteiligt(id)))
  );

DROP POLICY IF EXISTS "tasks_update_member" ON public.tasks;
CREATE POLICY "tasks_update_member" ON public.tasks
  FOR UPDATE USING (
    (NOT vertraulich AND public.sieht_ganzes_projekt(project_id))
    OR (public.is_project_member(project_id)
        AND (assignee_id = (SELECT auth.uid())
             OR created_by = (SELECT auth.uid())
             OR public.ist_task_beteiligt(id)))
  )
  WITH CHECK (
    public.is_project_member(project_id)
    AND (NOT vertraulich OR public.darf_task_abschirmen(id, project_id))
  );

DROP POLICY IF EXISTS "project_folders_insert_member" ON public.project_folders;
CREATE POLICY "project_folders_insert_member" ON public.project_folders
  FOR INSERT WITH CHECK (public.darf_projekt_gestalten(project_id));
DROP POLICY IF EXISTS "project_folders_update_member" ON public.project_folders;
CREATE POLICY "project_folders_update_member" ON public.project_folders
  FOR UPDATE USING (public.darf_projekt_gestalten(project_id))
  WITH CHECK (public.darf_projekt_gestalten(project_id));
DROP POLICY IF EXISTS "project_folders_delete_member" ON public.project_folders;
CREATE POLICY "project_folders_delete_member" ON public.project_folders
  FOR DELETE USING (public.darf_projekt_gestalten(project_id));

DROP POLICY IF EXISTS "task_notes_insert" ON public.task_notes;
CREATE POLICY "task_notes_insert" ON public.task_notes
  FOR INSERT WITH CHECK (
    author_id = (SELECT auth.uid())
    AND ((public.is_project_admin() AND NOT public.ist_persoenlicher_task(task_id))
         OR public.darf_an_task_schreiben(task_id))
  );

-- Hochladen geht der Notiz voraus und braucht darum dieselbe Regel
DROP POLICY IF EXISTS "task_attachments_insert" ON storage.objects;
CREATE POLICY "task_attachments_insert" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'task-attachments'
    AND ((public.is_project_admin()
          AND NOT public.ist_persoenlicher_task(((storage.foldername(name))[1])::uuid))
         OR public.darf_an_task_schreiben(((storage.foldername(name))[1])::uuid))
  );

-- Externe holen nur interne Personen dazu und entfernen nur sich selbst
-- oder wen sie eingetragen haben
DROP POLICY IF EXISTS "task_watchers_insert_member" ON public.task_watchers;
CREATE POLICY "task_watchers_insert_member" ON public.task_watchers
  FOR INSERT WITH CHECK (
    public.darf_an_task_schreiben(task_id)
    AND (NOT public.ist_extern((SELECT auth.uid()))
         OR (added_by = (SELECT auth.uid()) AND NOT public.ist_extern(profile_id)))
  );
DROP POLICY IF EXISTS "task_watchers_delete_member" ON public.task_watchers;
CREATE POLICY "task_watchers_delete_member" ON public.task_watchers
  FOR DELETE USING (
    public.is_member_of_task(task_id)
    AND public.darf_task_beteiligte_aendern(task_id)
    AND (NOT public.ist_extern((SELECT auth.uid()))
         OR profile_id = (SELECT auth.uid())
         OR added_by = (SELECT auth.uid()))
  );

DROP POLICY IF EXISTS "task_tag_zuordnungen_insert_member" ON public.task_tag_zuordnungen;
CREATE POLICY "task_tag_zuordnungen_insert_member" ON public.task_tag_zuordnungen
  FOR INSERT WITH CHECK (public.darf_task_tags_setzen(task_id));
DROP POLICY IF EXISTS "task_tag_zuordnungen_delete_member" ON public.task_tag_zuordnungen;
CREATE POLICY "task_tag_zuordnungen_delete_member" ON public.task_tag_zuordnungen
  FOR DELETE USING (public.darf_task_tags_setzen(task_id));

-- ── Verifikation ────────────────────────────────────────────
SELECT 'Funktionen dieser Migration, die anon ausfuehren darf (muss 0 sein)' AS pruefung,
       count(*)::text AS ist, '0' AS muss
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('ist_extern', 'ist_konto_aktiv', 'extern_verantwortlich', 'sieht_ganzes_projekt',
                     'darf_projekt_gestalten', 'darf_an_task_schreiben', 'darf_task_tags_setzen',
                     'mutter_task_titel', 'projektmitglied_sicht_setzen', 'task_extern_schutz')
   AND has_function_privilege('anon', p.oid, 'EXECUTE')
UNION ALL
SELECT 'Trigger tasks_extern_schutz vorhanden (muss 1 sein)', count(*)::text, '1'
  FROM pg_trigger WHERE tgrelid = 'public.tasks'::regclass AND tgname = 'tasks_extern_schutz'
UNION ALL
SELECT 'authenticated darf extern_verantwortlich ausfuehren (muss false sein)',
       has_function_privilege('authenticated', 'public.extern_verantwortlich(uuid)', 'EXECUTE')::text, 'false';
