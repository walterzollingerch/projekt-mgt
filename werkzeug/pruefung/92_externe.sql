-- ============================================================
-- Externe Mitarbeitende (sql/modul/18)
--
-- Läuft nach 90_task_schutz.sql in derselben Datenbank: Die Prüfungen
-- dort laufen mit den VORGABEN des Moduls (niemand ist extern), hier
-- ersetzt die Gastgeber-App sie — in derselben Reihenfolge wie echt.
--
--   E  extern, Ansprechperson V    F  extern, dieselbe Firma wie E
--   G  extern mit «ganzes Projekt» H  extern, Konto abgelaufen
--   V  intern, Ansprechperson      I  intern, einfaches Mitglied
--   M  Projektverwalter (aus 90)
-- Jede Sperre steht neben derselben Handlung, die erlaubt ist.
-- ============================================================
\o /dev/null
TRUNCATE pruefung.ergebnis RESTART IDENTITY;

ALTER TABLE public.profiles ADD COLUMN art TEXT NOT NULL DEFAULT 'intern',
  ADD COLUMN abgelaufen BOOLEAN NOT NULL DEFAULT false, ADD COLUMN ansprechperson UUID;
CREATE OR REPLACE FUNCTION public.ist_extern(p_profil UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$ SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_profil AND art = 'extern') $$;
CREATE OR REPLACE FUNCTION public.ist_konto_aktiv(p_profil UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$ SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_profil AND NOT is_blocked AND NOT abgelaufen) $$;
CREATE OR REPLACE FUNCTION public.extern_verantwortlich(p_profil UUID) RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp'
AS $$ SELECT ansprechperson FROM public.profiles WHERE id = p_profil $$;

INSERT INTO pruefung.wer (name, id)
  SELECT n, gen_random_uuid() FROM unnest(ARRAY['E','F','G','H','V','I','PX','PY','Ordner','Tag',
    'zuE','vonE','beobE','fremd','geheim','geheimE','mutter','kindE','kindFremd','wdh','wdhE','zuH','neuE','neuKind','neuV']) n;
INSERT INTO public.profiles (id, email, full_name, company_id, can_use_projects, art, ansprechperson, abgelaufen)
  SELECT pruefung.p(n), lower(n) || '@extern.local', 'Person ' || n, pruefung.p('Firma'), true,
         a, CASE WHEN a = 'extern' THEN pruefung.p('V') END, n = 'H'
  FROM (VALUES ('V','intern'),('I','intern'),('E','extern'),('F','extern'),('G','extern'),('H','extern')) v(n,a) ORDER BY a DESC;
INSERT INTO pruefung.wer (name, id) SELECT 'EigenE', id FROM public.projects WHERE persoenlich_fuer = pruefung.p('E');
INSERT INTO public.projects (id, company_id, name, created_by) VALUES
  (pruefung.p('PX'), pruefung.p('Firma'), 'Mit Externen', pruefung.p('M')),
  (pruefung.p('PY'), pruefung.p('Firma'), 'Ohne Externe', pruefung.p('M'));
INSERT INTO public.project_members (project_id, profile_id, added_by, ganzes_projekt)
  SELECT pruefung.p('PX'), pruefung.p(n), pruefung.p('M'), n = 'G'
  FROM unnest(ARRAY['M','V','I','E','F','G','H']) n;
INSERT INTO public.project_members (project_id, profile_id) VALUES
  (pruefung.p('PY'), pruefung.p('M')), (pruefung.p('PY'), pruefung.p('I'));
INSERT INTO public.project_folders (id, project_id, name) VALUES (pruefung.p('Ordner'), pruefung.p('PX'), 'Bühne');
INSERT INTO public.task_tags (id, company_id, name) VALUES (pruefung.p('Tag'), pruefung.p('Firma'), 'Extern-Test');

INSERT INTO public.tasks (id, project_id, titel, assignee_id, created_by, due_date, vertraulich, wiederholung) VALUES
  (pruefung.p('zuE'),     pruefung.p('PX'), 'zugewiesen',  pruefung.p('E'), pruefung.p('I'), '2027-01-10', false, NULL),
  (pruefung.p('vonE'),    pruefung.p('PX'), 'erstellt',    pruefung.p('V'), pruefung.p('E'), '2027-01-10', false, NULL),
  (pruefung.p('beobE'),   pruefung.p('PX'), 'beobachtet',  pruefung.p('I'), pruefung.p('I'), '2027-01-10', false, NULL),
  (pruefung.p('fremd'),   pruefung.p('PX'), 'fremd',       pruefung.p('I'), pruefung.p('I'), '2027-01-10', false, NULL),
  (pruefung.p('geheim'),  pruefung.p('PX'), 'geheim',      pruefung.p('I'), pruefung.p('I'), '2027-01-10', true,  NULL),
  (pruefung.p('geheimE'), pruefung.p('PX'), 'geheim an E', pruefung.p('E'), pruefung.p('I'), '2027-01-10', true,  NULL),
  (pruefung.p('mutter'),  pruefung.p('PX'), 'Mutter',      pruefung.p('I'), pruefung.p('I'), '2027-01-10', false, NULL),
  (pruefung.p('zuH'),     pruefung.p('PX'), 'an H',        pruefung.p('H'), pruefung.p('I'), '2027-01-10', false, NULL),
  (pruefung.p('wdh'),     pruefung.p('PX'), 'wöchentlich', pruefung.p('I'), pruefung.p('E'), '2027-01-10', false, 'woechentlich'),
  (pruefung.p('wdhE'),    pruefung.p('PX'), 'wöchentlich E', pruefung.p('E'), pruefung.p('I'), '2027-01-10', false, 'woechentlich');
INSERT INTO public.tasks (id, project_id, parent_task_id, titel, assignee_id, created_by) VALUES
  (pruefung.p('kindE'),     pruefung.p('PX'), pruefung.p('mutter'), 'Kind von E', pruefung.p('E'), pruefung.p('I')),
  (pruefung.p('kindFremd'), pruefung.p('PX'), pruefung.p('mutter'), 'Kind von I', pruefung.p('I'), pruefung.p('I'));
INSERT INTO public.task_watchers (task_id, profile_id, added_by) VALUES
  (pruefung.p('beobE'), pruefung.p('E'), pruefung.p('I')), (pruefung.p('zuE'), pruefung.p('M'), pruefung.p('I'));
INSERT INTO public.task_notes (task_id, author_id, text) VALUES
  (pruefung.p('fremd'), pruefung.p('I'), 'intern'), (pruefung.p('zuE'), pruefung.p('I'), 'für E');
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('task-attachments', pruefung.p('fremd') || '/a.pdf'), ('task-attachments', pruefung.p('zuE') || '/a.pdf');

-- ── Sicht ───────────────────────────────────────────────────
SELECT pruefung.fest('E sieht genau die eigenen Aufgaben (zuE, vonE, beobE, geheimE, kindE, wdh, wdhE)',
  pruefung.sicht(pruefung.p('E'), $$SELECT 1 FROM public.tasks WHERE project_id = pruefung.p('PX') AND id IN (SELECT pruefung.p(n) FROM unnest(ARRAY['zuE','vonE','beobE','geheimE','kindE','wdh','wdhE']) n)$$)
  || ' von ' || pruefung.sicht(pruefung.p('E'), $$SELECT 1 FROM public.tasks$$), '7 von 7');
SELECT pruefung.fest('I (intern) sieht alle nicht vertraulichen und die eigene vertrauliche',
  pruefung.sicht(pruefung.p('I'), $$SELECT 1 FROM public.tasks WHERE project_id = pruefung.p('PX')$$), '12');
SELECT pruefung.fest('V (intern) sieht alle ausser den zwei vertraulichen',
  pruefung.sicht(pruefung.p('V'), $$SELECT 1 FROM public.tasks WHERE project_id = pruefung.p('PX')$$), '10');
SELECT pruefung.fest('F (extern, an nichts beteiligt) sieht keine Aufgabe',
  pruefung.sicht(pruefung.p('F'), $$SELECT 1 FROM public.tasks$$), '0');
SELECT pruefung.fest('G (Schalter) sieht dasselbe wie eine unbeteiligte interne Person',
  pruefung.sicht(pruefung.p('G'), $$SELECT 1 FROM public.tasks$$), '10');
SELECT pruefung.fest('H (abgelaufen) sieht die eigene Aufgabe nicht',
  pruefung.sicht(pruefung.p('H'), $$SELECT 1 FROM public.tasks$$), '0');
SELECT pruefung.fest('H (abgelaufen) sieht kein Firmenprojekt',
  pruefung.sicht(pruefung.p('H'), $$SELECT 1 FROM public.projects WHERE persoenlich_fuer IS NULL$$), '0');
SELECT pruefung.fest('H (abgelaufen) sieht keine Tags', pruefung.sicht(pruefung.p('H'), $$SELECT 1 FROM public.task_tags$$), '0');
SELECT pruefung.fest('E sieht das Projekt, in dem E Mitglied ist, und kein anderes',
  pruefung.sicht(pruefung.p('E'), $$SELECT 1 FROM public.projects WHERE persoenlich_fuer IS NULL$$), '1');
SELECT pruefung.fest('E sieht nur Notizen eigener Aufgaben', pruefung.sicht(pruefung.p('E'), $$SELECT 1 FROM public.task_notes$$), '1');
SELECT pruefung.fest('I sieht beide Notizen',
  pruefung.sicht(pruefung.p('I'), $$SELECT 1 FROM public.task_notes WHERE task_id IN (pruefung.p('fremd'), pruefung.p('zuE'))$$), '2');
SELECT pruefung.fest('E sieht nur Anhänge eigener Aufgaben', pruefung.sicht(pruefung.p('E'), $$SELECT 1 FROM storage.objects$$), '1');
SELECT pruefung.fest('E bekommt den Titel des Mutter-Tasks, nur diesen',
  pruefung.sicht(pruefung.p('E'), $$SELECT 1 FROM public.mutter_task_titel() WHERE titel = 'Mutter'$$)
  || ' von ' || pruefung.sicht(pruefung.p('E'), $$SELECT 1 FROM public.mutter_task_titel()$$), '1 von 1');
SELECT pruefung.fest('F bekommt keinen Mutter-Titel', pruefung.sicht(pruefung.p('F'), $$SELECT 1 FROM public.mutter_task_titel()$$), '0');

-- ── Status und Inhalt ───────────────────────────────────────
SELECT pruefung.fest('E schliesst die zugewiesene Aufgabe', pruefung.als(pruefung.p('E'),
  $$UPDATE public.tasks SET status='geschlossen', closed_at=now(), closed_by=pruefung.p('E') WHERE id=pruefung.p('zuE')$$), '1 Zeilen');
SELECT pruefung.fest('E öffnet sie wieder', pruefung.als(pruefung.p('E'),
  $$UPDATE public.tasks SET status='offen', closed_at=NULL, closed_by=NULL WHERE id=pruefung.p('zuE')$$), '1 Zeilen');
SELECT pruefung.fest('E schliesst im Namen von I', pruefung.als(pruefung.p('E'),
  $$UPDATE public.tasks SET status='geschlossen', closed_by=pruefung.p('I') WHERE id=pruefung.p('zuE')$$),
  'Fehler: Externe können Aufgaben nur im eigenen Namen schliessen.');
SELECT pruefung.fest('E ändert den Titel einer zugewiesenen Aufgabe', pruefung.als(pruefung.p('E'),
  $$UPDATE public.tasks SET titel='x' WHERE id=pruefung.p('zuE')$$), 'Fehler: Externe können an zugewiesenen Aufgaben nur den Status ändern.');
SELECT pruefung.fest('E gibt die zugewiesene Aufgabe weiter', pruefung.als(pruefung.p('E'),
  $$UPDATE public.tasks SET assignee_id=pruefung.p('V') WHERE id=pruefung.p('zuE')$$), 'Fehler: Externe können an zugewiesenen Aufgaben nur den Status ändern.');
SELECT pruefung.fest('E ändert Titel, Termin und Ordner der selbst erstellten Aufgabe', pruefung.als(pruefung.p('E'),
  $$UPDATE public.tasks SET titel='neu', due_date='2027-02-01', folder_id=pruefung.p('Ordner') WHERE id=pruefung.p('vonE')$$), '1 Zeilen');
SELECT pruefung.fest('E ändert eine nur beobachtete Aufgabe', pruefung.als(pruefung.p('E'),
  $$UPDATE public.tasks SET status='geschlossen' WHERE id=pruefung.p('beobE')$$), 'Fehler: Externe können nur eigene Aufgaben bearbeiten.');
SELECT pruefung.fest('E ändert eine fremde Aufgabe', pruefung.als(pruefung.p('E'),
  $$UPDATE public.tasks SET status='geschlossen' WHERE id=pruefung.p('fremd')$$), '0 Zeilen');
SELECT pruefung.fest('G (Schalter) ändert eine fremde, sichtbare Aufgabe', pruefung.als(pruefung.p('G'),
  $$UPDATE public.tasks SET status='geschlossen' WHERE id=pruefung.p('fremd')$$), 'Fehler: Externe können nur eigene Aufgaben bearbeiten.');
SELECT pruefung.fest('I (intern) ändert eine Aufgabe, an der I nicht beteiligt ist', pruefung.als(pruefung.p('V'),
  $$UPDATE public.tasks SET titel='fremd2' WHERE id=pruefung.p('fremd')$$), '1 Zeilen');
SELECT pruefung.fest('H (abgelaufen) ändert die eigene Aufgabe', pruefung.als(pruefung.p('H'),
  $$UPDATE public.tasks SET status='geschlossen' WHERE id=pruefung.p('zuH')$$), '0 Zeilen');
SELECT pruefung.fest('E stellt die eigene Aufgabe auf vertraulich', pruefung.als(pruefung.p('E'),
  $$UPDATE public.tasks SET vertraulich=true WHERE id=pruefung.p('vonE')$$), 'Fehler: Externe können «vertraulich» nicht ändern.');
SELECT pruefung.fest('E sortiert um', pruefung.als(pruefung.p('E'),
  $$UPDATE public.tasks SET position=1 WHERE id=pruefung.p('vonE')$$), 'Fehler: Externe können die Reihenfolge nicht ändern.');
SELECT pruefung.fest('E zieht die eigene Aufgabe nach «Eigene Tasks» ab', pruefung.als(pruefung.p('E'),
  $$UPDATE public.tasks SET project_id=pruefung.p('EigenE') WHERE id=pruefung.p('vonE')$$), 'Fehler: Externe können Aufgaben nicht in ein anderes Projekt umhängen.');
SELECT pruefung.fest('E weist die eigene Aufgabe I zu', pruefung.als(pruefung.p('E'),
  $$UPDATE public.tasks SET assignee_id=pruefung.p('I') WHERE id=pruefung.p('vonE')$$), 'Fehler: Externe können Aufgaben nur sich selbst oder ihrer Ansprechperson zuweisen.');
SELECT pruefung.fest('E schliesst eine wiederkehrende Aufgabe von I', pruefung.als(pruefung.p('E'),
  $$UPDATE public.tasks SET status='geschlossen' WHERE id=pruefung.p('wdh')$$), 'Fehler: Externe können wiederkehrende Aufgaben anderer Personen nicht schliessen.');
SELECT pruefung.fest('E schliesst die eigene wiederkehrende Aufgabe', pruefung.als(pruefung.p('E'),
  $$UPDATE public.tasks SET status='geschlossen' WHERE id=pruefung.p('wdhE')$$), '1 Zeilen');
SELECT pruefung.fest('E löscht die selbst erstellte Aufgabe', pruefung.als(pruefung.p('E'),
  $$DELETE FROM public.tasks WHERE id=pruefung.p('vonE')$$), '0 Zeilen');

-- ── Anlegen ─────────────────────────────────────────────────
SELECT pruefung.fest('E legt eine Aufgabe für sich an und bekommt die Zeile zurück', pruefung.als(pruefung.p('E'),
  $$INSERT INTO public.tasks (id,project_id,titel,assignee_id,created_by) VALUES (pruefung.p('neuE'),pruefung.p('PX'),'n',pruefung.p('E'),pruefung.p('E')) RETURNING id$$), '1 Zeilen');
SELECT pruefung.fest('E legt eine Aufgabe für die Ansprechperson an', pruefung.als(pruefung.p('E'),
  $$INSERT INTO public.tasks (id,project_id,titel,assignee_id,created_by) VALUES (pruefung.p('neuV'),pruefung.p('PX'),'n',pruefung.p('V'),pruefung.p('E'))$$), '1 Zeilen');
SELECT pruefung.fest('E legt eine Aufgabe für I an', pruefung.als(pruefung.p('E'),
  $$INSERT INTO public.tasks (project_id,titel,assignee_id,created_by) VALUES (pruefung.p('PX'),'n',pruefung.p('I'),pruefung.p('E'))$$), 'Fehler: Externe können Aufgaben nur sich selbst oder ihrer Ansprechperson zuweisen.');
SELECT pruefung.fest('E legt eine Aufgabe im Namen von I an', pruefung.als(pruefung.p('E'),
  $$INSERT INTO public.tasks (project_id,titel,assignee_id,created_by) VALUES (pruefung.p('PX'),'n',pruefung.p('E'),pruefung.p('I'))$$), 'Fehler: Externe können Aufgaben nur im eigenen Namen erstellen.');
SELECT pruefung.fest('E legt einen Unter-Task zur eigenen Aufgabe an', pruefung.als(pruefung.p('E'),
  $$INSERT INTO public.tasks (id,project_id,parent_task_id,titel,assignee_id,created_by) VALUES (pruefung.p('neuKind'),pruefung.p('PX'),pruefung.p('zuE'),'n',pruefung.p('E'),pruefung.p('E'))$$), '1 Zeilen');
SELECT pruefung.fest('E legt einen Unter-Task zu einer fremden Aufgabe an', pruefung.als(pruefung.p('E'),
  $$INSERT INTO public.tasks (project_id,parent_task_id,titel,assignee_id,created_by) VALUES (pruefung.p('PX'),pruefung.p('fremd'),'n',pruefung.p('E'),pruefung.p('E'))$$), 'Fehler: Externe können Unter-Tasks nur zu eigenen Aufgaben anlegen.');
SELECT pruefung.fest('E legt eine Aufgabe in einem fremden Projekt an', pruefung.als(pruefung.p('E'),
  $$INSERT INTO public.tasks (project_id,titel,created_by) VALUES (pruefung.p('PY'),'n',pruefung.p('E'))$$), 'Fehler: RLS');
SELECT pruefung.fest('E führt «Eigene Tasks» frei: anlegen', pruefung.als(pruefung.p('E'),
  $$INSERT INTO public.tasks (project_id,titel,created_by,position) VALUES (pruefung.p('EigenE'),'privat',pruefung.p('E'),1)$$), '1 Zeilen');
SELECT pruefung.fest('… und umsortieren', pruefung.als(pruefung.p('E'),
  $$UPDATE public.tasks SET position=2, titel='p' WHERE project_id=pruefung.p('EigenE')$$), '1 Zeilen');
SELECT pruefung.fest('… und Ordner anlegen', pruefung.als(pruefung.p('E'),
  $$INSERT INTO public.project_folders (project_id,name) VALUES (pruefung.p('EigenE'),'privat')$$), '1 Zeilen');

-- ── Notizen, Anhänge, Beobachter, Ordner, Tags ──────────────
SELECT pruefung.fest('E schreibt eine Notiz zur eigenen Aufgabe', pruefung.als(pruefung.p('E'),
  $$INSERT INTO public.task_notes (task_id,author_id,text) VALUES (pruefung.p('zuE'),pruefung.p('E'),'t')$$), '1 Zeilen');
SELECT pruefung.fest('E schreibt eine Notiz zur beobachteten Aufgabe', pruefung.als(pruefung.p('E'),
  $$INSERT INTO public.task_notes (task_id,author_id,text) VALUES (pruefung.p('beobE'),pruefung.p('E'),'t')$$), '1 Zeilen');
SELECT pruefung.fest('G (Schalter) schreibt eine Notiz zu einer fremden Aufgabe', pruefung.als(pruefung.p('G'),
  $$INSERT INTO public.task_notes (task_id,author_id,text) VALUES (pruefung.p('fremd'),pruefung.p('G'),'t')$$), 'Fehler: RLS');
SELECT pruefung.fest('V (intern) schreibt eine Notiz zu derselben Aufgabe', pruefung.als(pruefung.p('V'),
  $$INSERT INTO public.task_notes (task_id,author_id,text) VALUES (pruefung.p('fremd'),pruefung.p('V'),'t')$$), '1 Zeilen');
SELECT pruefung.fest('E lädt einen Anhang zur eigenen Aufgabe hoch', pruefung.als(pruefung.p('E'),
  $$INSERT INTO storage.objects (bucket_id,name) VALUES ('task-attachments',pruefung.p('zuE')||'/b.pdf')$$), '1 Zeilen');
SELECT pruefung.fest('G (Schalter) lädt einen Anhang zur fremden Aufgabe hoch', pruefung.als(pruefung.p('G'),
  $$INSERT INTO storage.objects (bucket_id,name) VALUES ('task-attachments',pruefung.p('fremd')||'/b.pdf')$$), 'Fehler: RLS');
SELECT pruefung.fest('E holt I als Beobachter dazu', pruefung.als(pruefung.p('E'),
  $$INSERT INTO public.task_watchers (task_id,profile_id,added_by) VALUES (pruefung.p('zuE'),pruefung.p('I'),pruefung.p('E'))$$), '1 Zeilen');
SELECT pruefung.fest('E holt die externe Person F dazu', pruefung.als(pruefung.p('E'),
  $$INSERT INTO public.task_watchers (task_id,profile_id,added_by) VALUES (pruefung.p('zuE'),pruefung.p('F'),pruefung.p('E'))$$), 'Fehler: RLS');
SELECT pruefung.fest('E entfernt M, den I eingetragen hat', pruefung.als(pruefung.p('E'),
  $$DELETE FROM public.task_watchers WHERE task_id=pruefung.p('zuE') AND profile_id=pruefung.p('M')$$), '0 Zeilen');
SELECT pruefung.fest('E entfernt den selbst eingetragenen Beobachter', pruefung.als(pruefung.p('E'),
  $$DELETE FROM public.task_watchers WHERE task_id=pruefung.p('zuE') AND profile_id=pruefung.p('I')$$), '1 Zeilen');
SELECT pruefung.fest('E sieht den Ordner', pruefung.sicht(pruefung.p('E'), $$SELECT 1 FROM public.project_folders WHERE project_id=pruefung.p('PX')$$), '1');
SELECT pruefung.fest('E legt einen Ordner an', pruefung.als(pruefung.p('E'),
  $$INSERT INTO public.project_folders (project_id,name) VALUES (pruefung.p('PX'),'E')$$), 'Fehler: RLS');
SELECT pruefung.fest('E benennt einen Ordner um', pruefung.als(pruefung.p('E'),
  $$UPDATE public.project_folders SET name='x' WHERE id=pruefung.p('Ordner')$$), '0 Zeilen');
SELECT pruefung.fest('E löscht einen Ordner', pruefung.als(pruefung.p('E'),
  $$DELETE FROM public.project_folders WHERE id=pruefung.p('Ordner')$$), '0 Zeilen');
SELECT pruefung.fest('I benennt denselben Ordner um', pruefung.als(pruefung.p('I'),
  $$UPDATE public.project_folders SET name='Bühne 1' WHERE id=pruefung.p('Ordner')$$), '1 Zeilen');
SELECT pruefung.fest('E setzt einen Tag an der zugewiesenen Aufgabe', pruefung.als(pruefung.p('E'),
  $$INSERT INTO public.task_tag_zuordnungen (task_id,tag_id) VALUES (pruefung.p('zuE'),pruefung.p('Tag'))$$), 'Fehler: RLS');
SELECT pruefung.fest('E setzt einen Tag an der selbst erstellten Aufgabe', pruefung.als(pruefung.p('E'),
  $$INSERT INTO public.task_tag_zuordnungen (task_id,tag_id) VALUES (pruefung.p('vonE'),pruefung.p('Tag'))$$), '1 Zeilen');

-- ── Mitglieder und Schalter ─────────────────────────────────
SELECT pruefung.fest('E fügt ein Mitglied hinzu', pruefung.als(pruefung.p('E'),
  $$INSERT INTO public.project_members (project_id,profile_id) VALUES (pruefung.p('PX'),pruefung.p('A'))$$), 'Fehler: RLS');
SELECT pruefung.fest('E schaltet sich selbst das ganze Projekt frei (Funktion)', pruefung.als(pruefung.p('E'),
  $$SELECT public.projektmitglied_sicht_setzen(pruefung.p('PX'),pruefung.p('E'),true)$$), 'Fehler: Nur die Projektverwaltung legt fest, was externe Mitglieder sehen.');
SELECT pruefung.fest('E schaltet sich selbst das ganze Projekt frei (direkt)', pruefung.als(pruefung.p('E'),
  $$UPDATE public.project_members SET ganzes_projekt=true WHERE profile_id=pruefung.p('E')$$), '0 Zeilen');
SELECT pruefung.fest('I (kein Verwalter) schaltet frei', pruefung.als(pruefung.p('I'),
  $$SELECT public.projektmitglied_sicht_setzen(pruefung.p('PX'),pruefung.p('E'),true)$$), 'Fehler: Nur die Projektverwaltung legt fest, was externe Mitglieder sehen.');
SELECT pruefung.fest('M setzt den Schalter bei einer internen Person', pruefung.als(pruefung.p('M'),
  $$SELECT public.projektmitglied_sicht_setzen(pruefung.p('PX'),pruefung.p('I'),true)$$), 'Fehler: Interne Mitglieder sehen immer das ganze Projekt.');
SELECT pruefung.fest('M schaltet F frei', pruefung.als(pruefung.p('M'),
  $$SELECT public.projektmitglied_sicht_setzen(pruefung.p('PX'),pruefung.p('F'),true)$$), '1 Zeilen');
SELECT pruefung.fest('… F sieht danach die nicht vertraulichen Aufgaben',
  (pruefung.sicht(pruefung.p('F'), $$SELECT 1 FROM public.tasks$$)::int
   = (SELECT count(*) FROM public.tasks WHERE project_id = pruefung.p('PX') AND NOT vertraulich))::text, 'true');
SELECT pruefung.fest('M nimmt den Schalter wieder weg', pruefung.als(pruefung.p('M'),
  $$SELECT public.projektmitglied_sicht_setzen(pruefung.p('PX'),pruefung.p('F'),false)$$), '1 Zeilen');
SELECT pruefung.fest('… F sieht danach nichts mehr', pruefung.sicht(pruefung.p('F'), $$SELECT 1 FROM public.tasks$$), '0');
DELETE FROM public.project_members WHERE project_id = pruefung.p('PX') AND profile_id = pruefung.p('E');
SELECT pruefung.fest('Aus dem Projekt entfernt sieht E auch eigene Aufgaben darin nicht mehr',
  pruefung.sicht(pruefung.p('E'), $$SELECT 1 FROM public.tasks WHERE project_id = pruefung.p('PX')$$), '0');
\o

SELECT nr, pruefung, ist, muss FROM pruefung.ergebnis WHERE ist IS DISTINCT FROM muss ORDER BY nr;
DO $$
DECLARE offen INTEGER; alle INTEGER;
BEGIN
  SELECT count(*) FILTER (WHERE ist IS DISTINCT FROM muss), count(*) INTO offen, alle FROM pruefung.ergebnis;
  IF offen > 0 THEN RAISE EXCEPTION 'Externe: % von % Pruefungen fehlgeschlagen', offen, alle; END IF;
  RAISE WARNING 'Externe: alle % Pruefungen ok', alle;
END
$$;
