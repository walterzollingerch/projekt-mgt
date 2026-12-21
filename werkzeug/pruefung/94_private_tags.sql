-- ============================================================
-- Private Tags (sql/modul/20). Läuft nach 93_echtzeit.sql mit den
-- Personen aus 92: I und V intern, H abgelaufen, F extern; dazu ein Admin.
-- Jede Sperre steht neben derselben Handlung, die erlaubt ist.
-- ============================================================
\o /dev/null
TRUNCATE pruefung.ergebnis RESTART IDENTITY;

INSERT INTO pruefung.wer (name, id) SELECT n, gen_random_uuid()
  FROM unnest(ARRAY['ADM','tI','tV','tH','pOffen','pGeheim','pFremdes','wAlt','wNeu','wAnders']) n;
INSERT INTO public.profiles (id, email, full_name, company_id, role)
  VALUES (pruefung.p('ADM'), 'adm@test.local', 'Admin', pruefung.p('Firma'), 'admin');
INSERT INTO public.tasks (id, project_id, titel, assignee_id, created_by, vertraulich, due_date, wiederholung, status) VALUES
  (pruefung.p('pOffen'),  pruefung.p('PX'), 'offen',    pruefung.p('I'), pruefung.p('I'), false, NULL, NULL, 'offen'),
  (pruefung.p('pGeheim'), pruefung.p('PX'), 'vertraut', pruefung.p('I'), pruefung.p('I'), true,  NULL, NULL, 'offen'),
  (pruefung.p('wAlt'),    pruefung.p('PX'), 'Woche',    pruefung.p('I'), pruefung.p('I'), false, '2027-01-04', 'woechentlich', 'geschlossen'),
  (pruefung.p('wNeu'),    pruefung.p('PX'), 'Woche',    pruefung.p('I'), pruefung.p('I'), false, '2027-01-11', 'woechentlich', 'offen'),
  (pruefung.p('wAnders'), pruefung.p('PX'), 'Anderes',  pruefung.p('I'), pruefung.p('I'), false, NULL, NULL, 'offen');

-- Anlegen
SELECT pruefung.fest('I legt einen privaten Tag an', pruefung.als(pruefung.p('I'),
  $$INSERT INTO public.task_tags_privat (name, farbe) VALUES ('Fokus', 'rot')$$), '1 Zeilen');
SELECT pruefung.fest('V legt einen gleichnamigen an', pruefung.als(pruefung.p('V'),
  $$INSERT INTO public.task_tags_privat (name) VALUES ('Fokus')$$), '1 Zeilen');
SELECT pruefung.fest('I legt «fokus » ein zweites Mal an', (pruefung.als(pruefung.p('I'),
  $$INSERT INTO public.task_tags_privat (name) VALUES ('fokus ')$$) LIKE 'Fehler:%')::text, 'true');
SELECT pruefung.fest('I legt einen Tag im Namen von V an', (pruefung.als(pruefung.p('I'),
  $$INSERT INTO public.task_tags_privat (name, profile_id) VALUES ('x', pruefung.p('V'))$$) LIKE 'Fehler:%')::text, 'true');
SELECT pruefung.fest('Leerer Name', (pruefung.als(pruefung.p('I'),
  $$INSERT INTO public.task_tags_privat (name) VALUES ('  ')$$) LIKE 'Fehler:%')::text, 'true');
SELECT pruefung.fest('H (abgelaufen) legt einen Tag an', pruefung.als(pruefung.p('H'),
  $$INSERT INTO public.task_tags_privat (name) VALUES ('x')$$), 'Fehler: RLS');
UPDATE pruefung.wer SET id = (SELECT id FROM public.task_tags_privat WHERE profile_id = pruefung.p('I')) WHERE name = 'tI';
UPDATE pruefung.wer SET id = (SELECT id FROM public.task_tags_privat WHERE profile_id = pruefung.p('V')) WHERE name = 'tV';

-- Setzen
SELECT pruefung.fest('I setzt den Tag', pruefung.als(pruefung.p('I'),
  $$INSERT INTO public.task_tags_privat_zuordnungen (task_id, tag_id) VALUES (pruefung.p('pOffen'), pruefung.p('tI')), (pruefung.p('pGeheim'), pruefung.p('tI')), (pruefung.p('wAlt'), pruefung.p('tI'))$$), '3 Zeilen');
SELECT pruefung.fest('V setzt den eigenen Tag an derselben Aufgabe', pruefung.als(pruefung.p('V'),
  $$INSERT INTO public.task_tags_privat_zuordnungen (task_id, tag_id) VALUES (pruefung.p('pOffen'), pruefung.p('tV')), (pruefung.p('wAlt'), pruefung.p('tV'))$$), '2 Zeilen');
SELECT pruefung.fest('V setzt den Tag von I', (pruefung.als(pruefung.p('V'),
  $$INSERT INTO public.task_tags_privat_zuordnungen (task_id, tag_id) VALUES (pruefung.p('pOffen'), pruefung.p('tI'))$$) LIKE 'Fehler:%')::text, 'true');
SELECT pruefung.fest('V setzt einen Tag an einer vertraulichen Aufgabe, die V nicht sieht', pruefung.als(pruefung.p('V'),
  $$INSERT INTO public.task_tags_privat_zuordnungen (task_id, tag_id) VALUES (pruefung.p('pGeheim'), pruefung.p('tV'))$$), 'Fehler: RLS');

-- Sehen: nur die Person selbst
SELECT pruefung.fest('I sieht genau den eigenen Tag', pruefung.sicht(pruefung.p('I'), $$SELECT 1 FROM public.task_tags_privat$$), '1');
SELECT pruefung.fest('I sieht genau die eigenen Zuordnungen', pruefung.sicht(pruefung.p('I'), $$SELECT 1 FROM public.task_tags_privat_zuordnungen$$), '3');
SELECT pruefung.fest('V sieht genau die eigenen Zuordnungen', pruefung.sicht(pruefung.p('V'), $$SELECT 1 FROM public.task_tags_privat_zuordnungen$$), '2');
SELECT pruefung.fest('Admin sieht die Aufgabe', pruefung.sicht(pruefung.p('ADM'), $$SELECT 1 FROM public.tasks WHERE id = pruefung.p('pOffen')$$), '1');
SELECT pruefung.fest('… aber keinen privaten Tag', pruefung.sicht(pruefung.p('ADM'), $$SELECT 1 FROM public.task_tags_privat$$), '0');
SELECT pruefung.fest('… und keine Zuordnung', pruefung.sicht(pruefung.p('ADM'), $$SELECT 1 FROM public.task_tags_privat_zuordnungen$$), '0');
SELECT pruefung.fest('M (Projektverwalter) sieht keine Zuordnung', pruefung.sicht(pruefung.p('M'), $$SELECT 1 FROM public.task_tags_privat_zuordnungen$$), '0');

-- Ändern und löschen
SELECT pruefung.fest('I benennt um', pruefung.als(pruefung.p('I'), $$UPDATE public.task_tags_privat SET name = 'Heute', farbe = 'blau' WHERE id = pruefung.p('tI')$$), '1 Zeilen');
SELECT pruefung.fest('V benennt den Tag von I um', pruefung.als(pruefung.p('V'), $$UPDATE public.task_tags_privat SET name = 'x' WHERE id = pruefung.p('tI')$$), '0 Zeilen');
SELECT pruefung.fest('I schiebt den Tag V unter', (pruefung.als(pruefung.p('I'),
  $$UPDATE public.task_tags_privat SET profile_id = pruefung.p('V') WHERE id = pruefung.p('tI')$$) LIKE 'Fehler:%')::text, 'true');
SELECT pruefung.fest('Admin löscht den Tag von I', pruefung.als(pruefung.p('ADM'), $$DELETE FROM public.task_tags_privat WHERE id = pruefung.p('tI')$$), '0 Zeilen');
SELECT pruefung.fest('V entfernt die Zuordnung von I', pruefung.als(pruefung.p('V'), $$DELETE FROM public.task_tags_privat_zuordnungen WHERE tag_id = pruefung.p('tI')$$), '0 Zeilen');

-- Folge-Task: die Tags beider Personen gehen mit
SELECT pruefung.fest('V (nicht Ersteller) löst das Kopieren aus', pruefung.als(pruefung.p('V'),
  $$SELECT public.private_tags_an_folgetask(pruefung.p('wAlt'), pruefung.p('wNeu'))$$), '1 Zeilen');
SELECT pruefung.fest('… ohne Wirkung', (SELECT count(*)::text FROM public.task_tags_privat_zuordnungen WHERE task_id = pruefung.p('wNeu')), '0');
SELECT pruefung.fest('I kopiert auf eine andere Aufgabe', pruefung.als(pruefung.p('I'),
  $$SELECT public.private_tags_an_folgetask(pruefung.p('wAlt'), pruefung.p('wAnders'))$$), '1 Zeilen');
SELECT pruefung.fest('… ohne Wirkung', (SELECT count(*)::text FROM public.task_tags_privat_zuordnungen WHERE task_id = pruefung.p('wAnders')), '0');
SELECT pruefung.fest('I kopiert auf den Folge-Task', pruefung.als(pruefung.p('I'),
  $$SELECT public.private_tags_an_folgetask(pruefung.p('wAlt'), pruefung.p('wNeu'))$$), '1 Zeilen');
SELECT pruefung.fest('… beide Tags sind dort', (SELECT count(*)::text FROM public.task_tags_privat_zuordnungen WHERE task_id = pruefung.p('wNeu')), '2');
SELECT pruefung.fest('… I sieht davon nur den eigenen', pruefung.sicht(pruefung.p('I'),
  $$SELECT 1 FROM public.task_tags_privat_zuordnungen WHERE task_id = pruefung.p('wNeu')$$), '1');

-- Umhängen: Tag bleibt. Löschen: Zuordnungen gehen mit, Aufgaben bleiben.
UPDATE public.tasks SET project_id = pruefung.p('PY') WHERE id = pruefung.p('pOffen');
SELECT pruefung.fest('Nach dem Umhängen hat I den Tag noch', pruefung.sicht(pruefung.p('I'),
  $$SELECT 1 FROM public.task_tags_privat_zuordnungen WHERE task_id = pruefung.p('pOffen')$$), '1');
SELECT pruefung.fest('I löscht den Tag', pruefung.als(pruefung.p('I'), $$DELETE FROM public.task_tags_privat WHERE id = pruefung.p('tI')$$), '1 Zeilen');
SELECT pruefung.fest('… die Zuordnungen von I sind weg', pruefung.sicht(pruefung.p('I'), $$SELECT 1 FROM public.task_tags_privat_zuordnungen$$), '0');
SELECT pruefung.fest('… die Aufgabe steht noch', (SELECT count(*)::text FROM public.tasks WHERE id = pruefung.p('pOffen')), '1');
SELECT pruefung.fest('Kein Echtzeit-Trigger auf den privaten Tags',
  (SELECT count(*)::text FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text LIKE '%task_tags_privat%'), '0');
\o

SELECT nr, pruefung, ist, muss FROM pruefung.ergebnis WHERE ist IS DISTINCT FROM muss ORDER BY nr;
DO $$
DECLARE offen INTEGER; alle INTEGER;
BEGIN
  SELECT count(*) FILTER (WHERE ist IS DISTINCT FROM muss), count(*) INTO offen, alle FROM pruefung.ergebnis;
  IF offen > 0 THEN RAISE EXCEPTION 'Private Tags: % von % Pruefungen fehlgeschlagen', offen, alle; END IF;
  RAISE WARNING 'Private Tags: alle % Pruefungen ok', alle;
END
$$;
