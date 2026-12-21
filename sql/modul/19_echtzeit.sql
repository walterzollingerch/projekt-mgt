-- ============================================================
-- Echtzeit im Projekt (v1.36.0)
--
-- Wunsch des ZU-Teams (Dezember 2026): Ändert jemand eine Aufgabe, sehen
-- es die anderen im selben Projekt sofort, ohne die Seite neu zu laden.
--
-- Diese Trigger schicken über Supabase Realtime ein Signal an den Kanal
-- `projekt-mgt:<projekt-id>`. Das Signal trägt KEINE Inhalte, nur «hier hat
-- sich etwas geändert»; die Seite lädt danach mit den Rechten der Person
-- neu. Vertrauliche Aufgaben und die Grenze für Externe bleiben damit
-- Sache der bestehenden Policies. Was ein Signal verrät, ist einzig, DASS
-- im Projekt gerade gearbeitet wird.
--
--   Ereignis «aufgaben»  Aufgaben, Ordner, Notizen, Beobachter, Tags
--   Ereignis «projekt»   Projekt selbst und Mitglieder
--
-- Pro Anweisung ein Signal je Projekt, nicht pro Zeile: Ein Import von
-- hundert Aufgaben löst zwei Signale aus, nicht hundert.
--
-- Scheitert das Signal oder fehlt Realtime (lokale Prüf-Datenbank),
-- wird trotzdem gespeichert. Die Oberfläche fragt ohne Kanal
-- regelmässig nach.
--
-- Setzt 01 bis 18 voraus.
-- ============================================================

-- ── 1) Wer einen Projekt-Kanal hören darf ───────────────────
-- Dieselben Personen, die das Projekt öffnen und seine Aufgaben laden
-- dürfen. Ein Kanalname ohne gültige Projekt-ID ist nie erlaubt.
CREATE OR REPLACE FUNCTION public.darf_projekt_kanal(p_kanal TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_projekt UUID;
BEGIN
  IF auth.uid() IS NULL
     OR p_kanal IS NULL
     OR p_kanal !~ '^projekt-mgt:[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$' THEN
    RETURN false;
  END IF;
  v_projekt := substr(p_kanal, 13)::uuid;
  RETURN public.is_project_member(v_projekt) OR public.kann_projekt_verwalten(v_projekt);
END;
$$;
REVOKE ALL ON FUNCTION public.darf_projekt_kanal(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.darf_projekt_kanal(TEXT) TO authenticated, service_role;

-- Nur hören (SELECT). Ohne INSERT-Policy kann niemand aus dem Browser
-- selbst in einen privaten Kanal senden.
DO $$
BEGIN
  IF to_regclass('realtime.messages') IS NOT NULL THEN
    DROP POLICY IF EXISTS "projekt_mgt_kanal_hoeren" ON realtime.messages;
    CREATE POLICY "projekt_mgt_kanal_hoeren" ON realtime.messages
      FOR SELECT TO authenticated
      USING (extension = 'broadcast' AND public.darf_projekt_kanal((SELECT realtime.topic())));
  END IF;
END
$$;

-- ── 2) Signal senden ────────────────────────────────────────
-- `neu` und `alt` sind die Übergangstabellen der Trigger unten. Welche es
-- gibt, hängt vom Ereignis ab; plpgsql löst nur die erreichten Zweige auf.
CREATE OR REPLACE FUNCTION public.projekt_echtzeit_melden()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_projekte UUID[];
  v_projekt UUID;
  v_ereignis TEXT := CASE WHEN TG_TABLE_NAME IN ('projects', 'project_members') THEN 'projekt' ELSE 'aufgaben' END;
  v_quelle TEXT;
BEGIN
  IF to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NULL THEN
    RETURN NULL;
  END IF;

  -- Betroffene Zeilen. Beim Ändern nur, was sich wirklich geändert hat:
  -- Abgleiche schreiben oft denselben Stand nochmals. Alte UND neue Fassung,
  -- damit beim Umhängen beide Projekte Bescheid wissen.
  v_quelle := CASE TG_OP
    WHEN 'INSERT' THEN 'SELECT to_jsonb(n) AS z FROM neu n'
    WHEN 'DELETE' THEN 'SELECT to_jsonb(a) AS z FROM alt a'
    ELSE 'SELECT unnest(ARRAY[to_jsonb(a), to_jsonb(n)]) AS z FROM alt a JOIN neu n ON n.id = a.id '
         'WHERE to_jsonb(a) - ''updated_at'' IS DISTINCT FROM to_jsonb(n) - ''updated_at'''
  END;

  EXECUTE format(
    CASE TG_TABLE_NAME
      WHEN 'projects' THEN 'SELECT array_agg(DISTINCT (z->>''id'')::uuid) FROM (%s) q'
      -- Tags gehören der Firma und stehen in allen ihren Projekten
      WHEN 'task_tags' THEN 'SELECT array_agg(DISTINCT p.id) FROM (%s) q JOIN public.projects p '
                            'ON p.company_id = (z->>''company_id'')::uuid AND p.status = ''aktiv'''
      WHEN 'tasks' THEN 'SELECT array_agg(DISTINCT (z->>''project_id'')::uuid) FROM (%s) q'
      WHEN 'project_folders' THEN 'SELECT array_agg(DISTINCT (z->>''project_id'')::uuid) FROM (%s) q'
      WHEN 'project_members' THEN 'SELECT array_agg(DISTINCT (z->>''project_id'')::uuid) FROM (%s) q'
      -- Notizen, Beobachter, Tag-Zuordnungen: Projekt über die Aufgabe
      ELSE 'SELECT array_agg(DISTINCT t.project_id) FROM (%s) q JOIN public.tasks t ON t.id = (z->>''task_id'')::uuid'
    END, v_quelle) INTO v_projekte;

  FOREACH v_projekt IN ARRAY COALESCE(v_projekte, '{}') LOOP
    PERFORM realtime.send('{}'::jsonb, v_ereignis, 'projekt-mgt:' || v_projekt, true);
  END LOOP;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- Ein fehlendes Signal darf nie das Speichern verhindern
  RAISE WARNING 'Projekt-Echtzeit: %', SQLERRM;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.projekt_echtzeit_melden() FROM PUBLIC, anon, authenticated;

-- ── 3) Trigger ──────────────────────────────────────────────
-- Je Ereignis einer: Postgres erlaubt Übergangstabellen nur so.
-- Beobachter und Tag-Zuordnungen werden nur angelegt und gelöscht.
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['tasks', 'project_folders', 'task_notes', 'task_watchers',
                           'task_tag_zuordnungen', 'task_tags', 'project_members', 'projects'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_echtzeit_neu', t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_echtzeit_geaendert', t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_echtzeit_weg', t);
    IF t <> 'projects' THEN
      EXECUTE format('CREATE TRIGGER %I AFTER INSERT ON public.%I REFERENCING NEW TABLE AS neu '
                     'FOR EACH STATEMENT EXECUTE FUNCTION public.projekt_echtzeit_melden()', t || '_echtzeit_neu', t);
    END IF;
    IF t NOT IN ('task_watchers', 'task_tag_zuordnungen') THEN
      EXECUTE format('CREATE TRIGGER %I AFTER UPDATE ON public.%I REFERENCING OLD TABLE AS alt NEW TABLE AS neu '
                     'FOR EACH STATEMENT EXECUTE FUNCTION public.projekt_echtzeit_melden()', t || '_echtzeit_geaendert', t);
    END IF;
    EXECUTE format('CREATE TRIGGER %I AFTER DELETE ON public.%I REFERENCING OLD TABLE AS alt '
                   'FOR EACH STATEMENT EXECUTE FUNCTION public.projekt_echtzeit_melden()', t || '_echtzeit_weg', t);
  END LOOP;
END
$$;

-- ── Verifikation ────────────────────────────────────────────
SELECT 'Funktionen dieser Migration, die anon ausfuehren darf (muss 0 sein)' AS pruefung,
       count(*)::text AS ist, '0' AS muss
  FROM pg_proc p
 WHERE p.pronamespace = 'public'::regnamespace
   AND p.proname IN ('darf_projekt_kanal', 'projekt_echtzeit_melden')
   AND has_function_privilege('anon', p.oid, 'EXECUTE')
UNION ALL
SELECT 'Echtzeit-Trigger (muss 21 sein)', count(*)::text, '21'
  FROM pg_trigger WHERE tgfoid = 'public.projekt_echtzeit_melden()'::regprocedure;
