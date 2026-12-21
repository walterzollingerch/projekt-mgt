-- ============================================================
-- Echtzeit (sql/modul/19). Läuft nach 92_externe.sql mit deren Personen:
-- PX hat M, V, I und Externe, PY nur M und I.
-- Zwei Fragen: Kommt das Signal an den richtigen Kanal, genau einmal und
-- ohne Inhalt? Und wer darf hören?
-- ============================================================
\o /dev/null
TRUNCATE pruefung.ergebnis RESTART IDENTITY;

-- Signale, die `p_sql` auslöst: «Projekt:Ereignis xAnzahl»
CREATE FUNCTION pruefung.signale(p_sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE r TEXT;
BEGIN
  DELETE FROM realtime.messages;
  EXECUTE p_sql;
  SELECT string_agg(w || ':' || event || ' x' || n, ', ' ORDER BY w) INTO r FROM (
    SELECT COALESCE((SELECT name FROM pruefung.wer WHERE topic = 'projekt-mgt:' || id), topic) AS w, event, count(*) n
    FROM realtime.messages GROUP BY topic, event) q;
  RETURN COALESCE(r, 'keine');
END $$;

SELECT pruefung.fest('Hundert Aufgaben anlegen: ein Signal', pruefung.signale(
  $$INSERT INTO public.tasks (project_id, titel, created_by) SELECT pruefung.p('PX'), 'Stapel', pruefung.p('I') FROM generate_series(1,100)$$), 'PX:aufgaben x1');
SELECT pruefung.fest('Aufgabe ändern', pruefung.signale(
  $$UPDATE public.tasks SET titel = 'neu' WHERE id = pruefung.p('fremd')$$), 'PX:aufgaben x1');
SELECT pruefung.fest('Denselben Stand nochmals schreiben: kein Signal', pruefung.signale(
  $$UPDATE public.tasks SET titel = 'neu', updated_at = now() + interval '1 hour' WHERE id = pruefung.p('fremd')$$), 'keine');
SELECT pruefung.fest('Keine Zeile getroffen: kein Signal', pruefung.signale(
  $$UPDATE public.tasks SET titel = 'x' WHERE id = gen_random_uuid()$$), 'keine');
SELECT pruefung.fest('Umhängen: beide Projekte', pruefung.signale(
  $$UPDATE public.tasks SET project_id = pruefung.p('PY') WHERE id = pruefung.p('fremd')$$), 'PX:aufgaben x1, PY:aufgaben x1');
SELECT pruefung.fest('Notiz', pruefung.signale(
  $$INSERT INTO public.task_notes (task_id, author_id, text) VALUES (pruefung.p('geheim'), pruefung.p('I'), 'streng geheim')$$), 'PX:aufgaben x1');
SELECT pruefung.fest('… das Signal trägt keinen Inhalt', (SELECT string_agg(payload::text, ',') FROM realtime.messages), '{}');
SELECT pruefung.fest('… und ist privat', (SELECT bool_and(private)::text FROM realtime.messages), 'true');
SELECT pruefung.fest('Beobachter', pruefung.signale(
  $$INSERT INTO public.task_watchers (task_id, profile_id) VALUES (pruefung.p('geheim'), pruefung.p('V'))$$), 'PX:aufgaben x1');
SELECT pruefung.fest('Ordner', pruefung.signale(
  $$UPDATE public.project_folders SET name = 'Bühne 2' WHERE id = pruefung.p('Ordner')$$), 'PX:aufgaben x1');
SELECT pruefung.fest('Firmen-Tag: die Projekte der Firma', (pruefung.signale(
  $$UPDATE public.task_tags SET name = 'Tag neu' WHERE id = pruefung.p('Tag')$$) LIKE '%PX:aufgaben x1, PY:aufgaben x1%')::text, 'true');
SELECT pruefung.fest('Mitglied kommt dazu', pruefung.signale(
  $$INSERT INTO public.project_members (project_id, profile_id) VALUES (pruefung.p('PY'), pruefung.p('V'))$$), 'PY:projekt x1');
SELECT pruefung.fest('Projekt umbenennen', pruefung.signale(
  $$UPDATE public.projects SET name = 'Neu' WHERE id = pruefung.p('PY')$$), 'PY:projekt x1');
SELECT pruefung.fest('Aufgabe löschen', pruefung.signale(
  $$DELETE FROM public.tasks WHERE id = pruefung.p('fremd')$$), 'PY:aufgaben x1');

-- Hören: die Policy so fragen, wie Realtime es beim Beitritt tut
CREATE FUNCTION pruefung.hoert(p_wer TEXT, p_kanal TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE r TEXT;
BEGIN
  DELETE FROM realtime.messages;
  INSERT INTO realtime.messages (topic, extension, event, private) VALUES (p_kanal, 'broadcast', 'aufgaben', true);
  PERFORM set_config('realtime.topic', p_kanal, true);
  r := pruefung.sicht(pruefung.p(p_wer), 'SELECT 1 FROM realtime.messages');
  RETURN r;
END $$;
SELECT pruefung.fest('I (Mitglied) hört PX', pruefung.hoert('I', 'projekt-mgt:' || pruefung.p('PX')), '1');
SELECT pruefung.fest('G (extern, Mitglied) hört PX', pruefung.hoert('G', 'projekt-mgt:' || pruefung.p('PX')), '1');
SELECT pruefung.fest('G hört PY nicht', pruefung.hoert('G', 'projekt-mgt:' || pruefung.p('PY')), '0');
SELECT pruefung.fest('E (aus PX entfernt) hört PX nicht mehr', pruefung.hoert('E', 'projekt-mgt:' || pruefung.p('PX')), '0');
SELECT pruefung.fest('H (abgelaufen) hört PX nicht', pruefung.hoert('H', 'projekt-mgt:' || pruefung.p('PX')), '0');
SELECT pruefung.fest('E hört «Eigene Tasks»', pruefung.hoert('E', 'projekt-mgt:' || pruefung.p('EigenE')), '1');
SELECT pruefung.fest('M hört fremde «Eigene Tasks» nicht', pruefung.hoert('M', 'projekt-mgt:' || pruefung.p('EigenE')), '0');
SELECT pruefung.fest('Kanal ohne gültige ID', pruefung.hoert('I', 'projekt-mgt:alles'), '0');
SELECT pruefung.fest('Fremder Kanalname', pruefung.hoert('I', 'x' || pruefung.p('PX')), '0');
SELECT pruefung.fest('I kann nicht selbst senden', (pruefung.als(pruefung.p('I'),
  $$INSERT INTO realtime.messages (topic, extension, event) VALUES ('projekt-mgt:' || pruefung.p('PX'), 'broadcast', 'aufgaben')$$) LIKE 'Fehler:%')::text, 'true');

-- Kaputtes Realtime darf das Speichern nicht verhindern
CREATE OR REPLACE FUNCTION realtime.send(payload JSONB, event TEXT, topic TEXT, private BOOLEAN DEFAULT true)
RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'kaputt'; END $$;
UPDATE public.tasks SET titel = 'trotzdem' WHERE id = pruefung.p('geheim');
SELECT pruefung.fest('Ohne Realtime wird trotzdem gespeichert', (SELECT titel FROM public.tasks WHERE id = pruefung.p('geheim')), 'trotzdem');
\o

SELECT nr, pruefung, ist, muss FROM pruefung.ergebnis WHERE ist IS DISTINCT FROM muss ORDER BY nr;
DO $$
DECLARE offen INTEGER; alle INTEGER;
BEGIN
  SELECT count(*) FILTER (WHERE ist IS DISTINCT FROM muss), count(*) INTO offen, alle FROM pruefung.ergebnis;
  IF offen > 0 THEN RAISE EXCEPTION 'Echtzeit: % von % Pruefungen fehlgeschlagen', offen, alle; END IF;
  RAISE WARNING 'Echtzeit: alle % Pruefungen ok', alle;
END
$$;
