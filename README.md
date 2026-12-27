# @tomtalent/projekt-mgt

Projekte, Aufgaben, Ordner, Tags, Notizen, Beobachter, wiederkehrende Aufgaben und ein MCP-Zugang — als geteiltes Modul für mehrere Next.js-Apps.

Benutzt von **TT Portal** (`ttportal`) und **Terramay** (`terramay-horses`). Beide Apps haben ihre eigene Datenbank, ihre eigenen Nutzer und ihre eigenen Projekte. Geteilt wird ausschliesslich Code und Schema-Definition — **es fliessen keine Daten zwischen den Apps.**

## Die eine Regel

**Änderungen am Projekt-Mgt passieren hier, nie in einer der Apps.**

Wer den Code in `node_modules/@tomtalent/projekt-mgt` bearbeitet, verliert die Änderung beim nächsten `npm install` — und die andere App bekommt sie ohnehin nie. Merkmal einer Änderung, die hierher gehört: sie betrifft Projekte, Aufgaben, Ordner, Tags, Notizen, Beobachter oder den MCP-Zugang.

## Aufbau

```
sql/modul/    Migrationen des Moduls in Reihenfolge (01…20). In jeder App
              identisch — hier stehen die Tabellen, Trigger und Policies,
              die dem Projekt-Mgt gehören.
sql/host/     Was die Gastgeber-App bereitstellen muss. Pro App eine
              Fassung, weil sie deren profiles-Spalten aufzählt.
src/typen.ts  Das Schema, das dieses Modul besitzt — plus profiles,
              companies und die View mitarbeiter_verzeichnis, die es von
              der Gastgeber-App erwartet.
src/host.ts   Host-Adapter: Domain, Marke, Mail-Absender, Textüberschreibungen.
src/logik/    Fachlogik (service.ts), Tags, HTTP-Hülle. Frei von
              Authentifizierung: bekommt einen Supabase-Client und die
              Profil-ID des Handelnden.
src/mail/     Resend-Benachrichtigungen.
src/mcp/      MCP-Server (JSON-RPC über HTTP, ohne SDK).
src/ui/       Oberfläche (React) inkl. eigener Grundbausteine.
```

## Einbinden

**1. Abhängigkeit** in der `package.json` der App:

```json
"@tomtalent/projekt-mgt": "https://github.com/walterzollingerch/projekt-mgt/archive/refs/tags/v1.0.0.tar.gz"
```

Immer auf einen **Tag** zeigen, nie auf `main` — sonst ändert sich das Verhalten der App beim nächsten Vercel-Build, ohne dass jemand etwas getan hat.

**Nicht** die Kurzform `github:walterzollingerch/projekt-mgt#v1.0.0` benutzen. npm schreibt die in der Lock-Datei auf `git+ssh://git@github.com/…` um — auch wenn man ausdrücklich `git+https://` hinschreibt. Im Vercel-Build gibt es keine SSH-Schlüssel, und er scheitert dann beim Installieren. Das Tarball-Archiv ist reines HTTPS und braucht im Build kein Git.

**2. Transpilieren.** Das Paket liefert TypeScript-Quellen aus, keinen Build. In `next.config.ts`:

```ts
transpilePackages: ['@tomtalent/projekt-mgt']
```

**3. Konfigurieren.** Die App legt ein eigenes Setup-Modul an und importiert es in jedem Einstiegspunkt (Seiten, API-Routen, MCP-Route):

```ts
import { projektMgtKonfigurieren } from '@tomtalent/projekt-mgt'

projektMgtKonfigurieren({
  appUrl: 'https://ttportal.tomtalent.ch',
  marke: {
    titel: 'TOM TALENT — Projekt-Mgt',
    absender: 'TOM TALENT Mgt AG',
    mailVonName: 'TOM TALENT Projekt-Mgt',
    mailVonAdresse: process.env.RESEND_FROM_EMAIL || 'mittagessen@tomtalent.ch',
  },
})
```

**4. Datenbank.** In dieser Reihenfolge:

1. `sql/host/<app>_01_voraussetzungen.sql`
2. `sql/modul/01` bis `20` der Reihe nach
3. `sql/host/<app>_02_profilzugriff.sql`

Drei Dateien statt einer, weil Schritt 3 die Funktionen `is_project_manager()` und `shares_project_with()` aus `modul/01` benutzt. Stünde er in derselben Datei wie Schritt 1, würde ein Ausführen am Stück mit «function does not exist» abbrechen — eine Datei, die man nur teilweise ausführen darf, ist eine Falle.

Die Gastgeber-App muss mitbringen: `profiles` (mit `role`, `is_blocked`, `can_use_projects`, `can_manage_projects`), `companies` (`id`, `name`) und die View `mitarbeiter_verzeichnis` (`id, full_name, email, company_id, is_blocked, darf_projekte_nutzen`). Den Storage-Bucket `task-attachments` legt `sql/modul/02` an.

Seit v1.22 (`sql/modul/16`) ist das Fälligkeitsdatum freiwillig und Ordner können eine Farbe tragen. Die Regel für «kein Datum» steht an einer Stelle, `src/logik/faelligkeit.ts`: Eine Aufgabe ohne Datum ist **fällig** — sie steht in der Fällig-Liste, in der Tagesmail (eigene Gruppe) und in den MCP-Filtern — aber nie überfällig. Wer in der App eigene Abfragen auf `tasks.due_date` hat, muss `null` einschliessen (`faelligBisFilter()`) und mit `nullsFirst` sortieren. Die Seiten laden bei den Ordnern zusätzlich `farbe` mit. In der Ordner-Liste lassen sich Aufgaben mit der Maus in einen anderen Ordner ziehen; in den Personen-Spalten ist die Sortierung wählbar (Datum oder Tags). Seit v1.22.1 lässt sich im Personen-Board eine Karte in die Spalte einer anderen Person ziehen: Das wechselt nach einer Rückfrage die Zuständigkeit und verschickt dieselben Mails wie die Änderung im Dialog.

Seit v1.23 gibt es drei Anordnungen der offenen Aufgaben: «Liste» (nach Ordnern), «Board» (eine Spalte je Ordner) und «Nach Personen». Das Board ist das, was andere Werkzeuge so nennen: Spalten frei benannt und beliebig viele, weil eine Spalte ein Ordner ist — «Spalte hinzufügen» legt einen Ordner an. Es steht auch in «Eigene Tasks» zur Verfügung; das Personen-Board dort nicht.

Seit v1.19 lässt sich die Mitgliederwahl durchsuchen und nach Firma eingrenzen. Die Firmenauswahl erscheint, wenn die Seite den Personen `company_id` mitgibt und `ProjektClient` die Prop `companies` (`id`, `name`) bekommt; ohne beides bleibt nur die Suche.

**Vor dem Einspielen trocken prüfen.** Die ganze Kette lässt sich gegen die Zieldatenbank durchspielen, ohne etwas zu hinterlassen — das findet alle fehlenden Voraussetzungen auf einmal statt eine pro Anlauf:

```sql
BEGIN;
-- host/<app>_01, dann modul/01..15, dann host/<app>_02 aneinandergehängt
ROLLBACK;
```

Der Supabase-SQL-Editor fährt ohnehin jedes Skript in einer Transaktion: bricht es ab, ist nichts halb angelegt.

**Warum die Trennung:** Der Privilegien-Schutz-Trigger auf `profiles` zählt *alle* Rechte-Spalten der jeweiligen App auf — im Portal sind das zwölf, in Terramay sieben. Eine gemeinsame Fassung wäre in beiden Apps falsch. Dasselbe gilt für die Erweiterung der `profiles`-Policies. Alles andere ist überall gleich.

**5. Client übergeben.** Die App reicht ihren eigenen Supabase-Client an der Grenze herein:

```ts
import { alsProjektMgtClient } from '@tomtalent/projekt-mgt'
const db = alsProjektMgtClient(await createClient())
```

Der Cast ist Absicht und steht genau an dieser einen Stelle: TypeScript kann die beiden Schema-Typen nicht ineinander überführen, obwohl die benutzten Tabellen deckungsgleich sind. Innerhalb des Moduls ist damit alles typisiert, statt überall `any` zu haben.

## Sprache

**Deutsch ist die führende Sprache und fest eingebaut.** Eine App überschreibt einzelne Beschriftungen über die Prop `texte` von `AufgabenClient` und `ProjektClient` (ein Wörterbuch deutscher Text → Übersetzung, Platzhalter `{0}`, `{1}` …); fehlt ein Eintrag, bleibt der deutsche Text stehen. Eine unvollständige Übersetzung ist damit sichtbar, aber nie kaputt — und eine App kann in Betrieb gehen, bevor alles übersetzt ist.

Die Oberfläche liest das Wörterbuch nur aus der Prop, nicht aus `texte` im Host-Adapter: Client-Komponenten kennen die serverseitige Konfiguration nicht. Welche Texte einer App fehlen oder überzählig sind, zeigt `npm run texte-pruefen -- <pfad-zum-woerterbuch.ts>`.

**Mails und Fehlermeldungen (seit v1.30.0).** Dasselbe Wörterbuch gilt auf dem Server, wenn die App es im Host-Adapter anmeldet:

```ts
projektMgtKonfigurieren({
  …,
  texteFuer: sprache => woerterbuch(sprache),   // undefined = Deutsch
  sprachen: profileIds => sprachenVon(profileIds), // Map Profil-ID → 'de' | 'en' …
  anfrageSprache: async () => spracheDerAnfrage(),
})
```

- **Mails** gehen in der Sprache der *Empfängerin* (`sprachen`), nicht der Person, die sie auslöst. Fehlt ihre ID in der Antwort oder wirft die Funktion, geht die Mail deutsch. Datumsangaben folgen der Region `<sprache>-CH`.
- **Fehlermeldungen der Routen** gehen in der Sprache der *fragenden* Person (`anfrageSprache`, nur im Fehlerfall gefragt). `Result.error` bleibt der fertige deutsche Text — so liest ihn der MCP-Server; `Result.schluessel` und `Result.werte` sind der Schlüssel fürs Wörterbuch. `antwort()` ist dafür seit v1.30.0 asynchron (`return antwort(…)` in einer Route bleibt gleich).
- Eine App ohne diese Einträge bleibt wie bisher: deutsch, oder bei ihrem einen Wörterbuch `texte`.

`npm run texte-pruefen` liest seit v1.30.0 alle Dateien unter `src/` (`txt(…)`, `fail(…)`, `fehlerAntwort(…)`) und prüft Oberfläche, Mails und Fehlermeldungen in einem Zug.

Nicht übersetzt werden Inhalte (Titel, Notizen, Projekt-, Ordner- und Tag-Namen), Meldungen, die Trigger der Datenbank formulieren und die der Service durchreicht, das Protokoll des Screenings und alles, was der MCP-Server zurückgibt.

## Eigene Tasks

Jede Person, die das Modul benutzen darf, hat ein persönliches Projekt **«Eigene Tasks»** — den Ort für Aufgaben, die niemanden sonst betreffen. Technisch ist es ein gewöhnliches Projekt mit gesetztem `projects.persoenlich_fuer`; deshalb erscheint es überall dort, wo Projekte ohnehin vorkommen (Übersicht, Fälligkeitsliste, Suche, MCP), ohne dass eine App dafür etwas tun müsste.

Vier Regeln, alle in `sql/modul/09` erzwungen — nicht in der Oberfläche:

- **Keine Firma.** `company_id` ist dort null (der CHECK `projects_firma_oder_persoenlich` lässt genau eine der beiden Spalten gesetzt sein). Eine Person ist nicht die Firma, für die sie arbeitet — und in Terramay gibt es die Zuordnung gar nicht. Folge: dort gibt es keine Firmen-Tags. Private Tags (siehe unten) gehen auch dort.
- **Ein Mitglied.** Jede Aufgabe darin ist dieser Person zugewiesen; ein Trigger setzt das, statt es abzulehnen. Wer eine Aufgabe dorthin umhängt, meint «das mache ich selbst».
- **Privat.** Auch Administratoren sehen weder das Projekt noch seine Aufgaben, Notizen oder Anhänge. Jede Admin-Blankopolicy des Moduls ist um «ausser persönlichen Projekten» ergänzt.
- **Nicht verwaltet.** Es wird nicht umbenannt, archiviert, gelöscht oder um Mitglieder ergänzt — auch von der Person selbst nicht. Es entsteht mit `persoenliches_projekt_anlegen()` und verschwindet mit dem Profil (`ON DELETE CASCADE`). Aufgaben darin darf die Person löschen; dafür gibt es keinen Verwalter.

Angelegt wird es an drei Stellen: einmalig bei der Migration für alle Berechtigten, danach durch einen Trigger auf `profiles` für jede Person, die das Modul-Recht bekommt — und als Notnagel durch die Oberfläche selbst, die `persoenliches_projekt_sichern()` aufruft, wenn das eigene Projekt in der Liste fehlt.

**Für die Apps heisst das:** `projects.company_id` kann jetzt null sein. Wo eine Seite daraus etwas ableitet — typischerweise `.eq('company_id', project.company_id)` beim Laden der Tags —, muss der Fall abgefangen werden; ein `eq` gegen null scheitert in PostgREST. Die Typprüfung der App zeigt nach dem Versionssprung genau diese Stellen an.

Die Spalte `persoenlich_fuer` muss eine Seite dagegen **nicht** mitladen. Die Oberfläche erkennt das persönliche Projekt auch an der fehlenden Firma — die beiden Kennzeichen sind dank des CHECK gleichwertig. Wer nur einzelne Spalten auswählt statt `*`, bekommt trotzdem die richtige Darstellung: eigener Block zuoberst statt einer Gruppe «Ohne Firma» mitten in der Liste.

## Mailversand abschalten

Seit v1.24 kann eine App den Mailversand des Moduls ganz abschalten: `projektMgtKonfigurieren({ …, mails: false })`. Dann verschickt das Modul nichts — keine Zuweisungs-, Änderungs-, Notiz- und Abschluss-Mails, keine Mitglieder-Mail und keine Tagesmail (`tagesmailVersenden` kehrt mit einem Hinweis zurück). Die Übersichtsseite gibt `<AufgabenClient ohneTagesmail />` mit, damit das Häkchen «Tägliche Mail» nicht erscheint; die Oberfläche ist eine Client-Komponente und kennt die serverseitige Konfiguration nicht.

Gedacht für Apps, die ihre eigene Benachrichtigung führen und die fälligen Aufgaben dort aufnehmen (Zermatt Unplugged: die Mail von Kollab). Ohne die Angabe bleibt alles wie bisher; Portal und Terramay müssen nichts ändern.

## Aussehen an die App anpassen

Seit v1.27 nimmt die Oberfläche ihre Farben aus CSS-Variablen. Fehlt eine Variable, gilt das bisherige Blau des TT Portals; eine App, die nichts setzt, sieht also unverändert aus.

| Variable | Wofür | Standard |
|---|---|---|
| `--pm-akzent` | Knöpfe, Links, aktive Reiter, Fokusrahmen, Titel | `#1a5276` |
| `--pm-akzent-dunkel` | Hover der Knöpfe und Links | `#154360` |
| `--pm-akzent-hell` | helle Flächen: gewählte Ansicht, Personen-Chips, Hover der Umriss-Knöpfe | `#eaf2f8` |
| `--pm-akzent-mittel` | Hover der hellen Flächen, Rand der Unter-Aufgaben | `#d4e6f1` |
| `--pm-zweit`, `--pm-zweit-dunkel` | zweiter Knopf (`variant="secondary"`, z. B. «Reaktivieren») | `#1e8449`, `#186a3b` |
| `--pm-info`, `--pm-info-hell` | Marke «Offen» (`Badge variant="info"`) | Tailwind `blue-800`, `blue-100` |

Die Variablen gehören auf `:root` (oder `body`), nicht nur um die Seite: Die Dialoge hängen nicht zwingend im selben Element. Auf Knöpfen in `--pm-akzent` steht weisse Schrift, und auf den hellen Flächen steht Text in `--pm-akzent`: die Farbe muss also dunkel genug sein.

Zusätzlich tragen Titel und Abschnittstitel die Klassen `pm-titel` (Projektname, «Projekt-Mgt») und `pm-abschnitt` («Für mich», Firmennamen), damit die App dort ihre eigene Schrift setzen kann.

`<AufgabenClient eingebettet />` und `<ProjektClient eingebettet />` lassen den eigenen Rahmen weg (keine Breite `max-w-5xl`, kein Innenabstand); in der Übersicht fällt dazu der Titel «Projekt-Mgt» weg. Für Apps, die die Seite in ihre eigene Navigation mit eigenem Seitentitel stellen (Zermatt: Backstage).

Die Boards (Ordner und Personen) nehmen ohne `eingebettet` die ganze Fensterbreite, Liste und Archiv bleiben bei `max-w-5xl`. Eingebettet bestimmt die App die Breite. Der seitliche Scrollbalken der Boards klebt am unteren Bildrand (`BoardRahmen.tsx`, `position: sticky`): Ein umschliessendes Element der App mit `overflow: hidden` oder `auto` hebt das auf.

Fenster zum Erfassen und Bearbeiten von Aufgaben schliessen nur über «Abbrechen», «Speichern» oder das X, nicht mit Escape oder einem Klick daneben (`nurMitKnopf` am `Modal`).

## Tägliche Aufgaben-Mail

In der Übersicht steht unter dem Titel das Häkchen **«Tägliche Mail mit meinen offenen Aufgaben»**. Wer es setzt, bekommt an jedem Arbeitstag eine Mail mit allen ihm zugewiesenen offenen Aufgaben, in zwei Abschnitten:

1. **Überfällig und fällig in den nächsten 5 Arbeitstagen.** Arbeitstage sind Montag bis Freitag; Feiertage kennt das Modul nicht.
2. **Weitere offene Aufgaben**, höchstens 100. Der Rest steht im Portal.

Aufgaben aus archivierten Projekten fehlen, wie in der Fälligkeitsliste. Wer keine offene Aufgabe hat, bekommt an diesem Tag keine Mail.

Technisch:

- **Abo:** Tabelle `aufgaben_tagesmail` (`sql/modul/12`). Eine Zeile bedeutet abonniert. Die Oberfläche schreibt direkt mit dem Client der Person, und die RLS lässt nur die eigene Zeile zu. Fehlt die Tabelle, blendet die Oberfläche das Häkchen aus.
- **Versand:** `tagesmailVersenden(serviceRoleDb, { nurProfil?, erzwingen?, heute? })`. Die App ruft das aus einer eigenen, per Maschinen-Token geschützten Route auf, die ein Zeitplan (n8n, Cron) werktags morgens auslöst. Wer heute schon eine Mail bekommen hat, wird übersprungen (`zuletzt_gesendet_am`), ein doppelter Lauf schadet also nicht. Am Wochenende passiert ohne `erzwingen` nichts. `nurProfil` schickt eine Probe-Mail an eine Person, auch ohne Abo.
- **Für die Startseite einer App:** `faelligkeitsGrenze(heute)` liefert das letzte Datum, das noch zu «bald fällig» gehört. So zeigt die App denselben Ausschnitt wie die Mail.

## Vertrauliche Aufgaben

Im Anlegen- und im Detail-Dialog steht der Schalter **«Vertraulich»**. Eine vertrauliche Aufgabe sehen samt Titel, Beschreibung, Notizen, Anhängen, Tags und Beobachtern nur:

- die zuständige Person,
- wer sie erstellt hat,
- wer bei neuen Notizen informiert wird (Beobachter),
- Administratoren — wie überall ausser im persönlichen Projekt anderer.

Übrige Projektmitglieder und Projektverwalter sehen sie gar nicht, auch nicht als Platzhalter, und können sie weder ändern noch löschen. In Listen, auf Karten und im Detail trägt sie die Kennzeichnung «Vertraulich», Mails den Betreff-Vermerk «[Vertraulich]» und einen Hinweis.

Regeln, alle in `sql/modul/13` erzwungen:

- **Unter-Tasks folgen dem Mutter-Task.** Ein Trigger setzt den Wert beim Anlegen und zieht ihn beim Umstellen nach. Wer am Mutter-Task beteiligt ist, sieht auch dessen Unter-Tasks.
- **Wer eine Person informieren lässt, macht sie zur Beteiligten.** Sie sieht die Aufgabe ab dann.
- **Wer abgibt, verliert die Sicht**, sofern die Person die Aufgabe weder erstellt hat noch beobachtet. Das Speichern selbst klappt; `updateTask` meldet `zugriffEntfallen` und die Oberfläche nimmt die Aufgabe aus der Liste.
- **Wiederholung:** Der Folge-Task bleibt vertraulich. Er übernimmt die Beobachter, und wer den Vorgänger erstellt hat, wird als Beobachter eingetragen. So bleibt der Kreis derselbe.

Technisch prüfen `tasks_select_member` und `tasks_update_member` die Beteiligung, dazu `is_member_of_task()`. Auf dieser Funktion bauen die Policies von Notizen, Beobachtern, Tag-Zuordnungen und Anhängen auf, die damit ohne eigene Änderung folgen. Der MCP-Guard bildet das mit `vertraulichFilter()` und `ladeTaskMitZugriff()` nach. Eine App, die Aufgaben mit Service Role liest und weitergibt (Spiegelung nach Jira, Exporte), muss vertrauliche selbst auslassen.

## Eine Aufgabe gehört dem Projekt

Wer eine Aufgabe sehen darf, durfte sie bis v1.19 über die REST-Schnittstelle in jeder Spalte beschreiben — `tasks_update_member` prüfte im `WITH CHECK` nur die Mitgliedschaft. Damit liess sich eine fremde Aufgabe an sich ziehen und dem ganzen Team samt Projektverwaltung entziehen: `created_by` auf sich selbst, `vertraulich = true`, Beobachter weg. Die Oberfläche schickt `created_by` bei einer Änderung nie mit; die Datenbank nahm es trotzdem an.

Drei Regeln in `sql/modul/14` halten das jetzt:

- **Die Urheberschaft ist unveränderlich.** `created_by` lässt sich als angemeldete Person nicht ändern — ein `BEFORE UPDATE`-Trigger lehnt es mit deutscher Begründung ab.
- **Abschirmen dürfen nur Beteiligte und die Projektverwaltung.** «Abschirmen» heisst: die Aufgabe dem übrigen Projekt entziehen, also auf «vertraulich» stellen oder nach «Eigene Tasks» übernehmen. Beteiligt ist, wer zuständig ist, sie erstellt hat oder bei Notizen informiert wird — gemessen am **gespeicherten** Stand, sonst genügte ein `assignee_id` auf sich selbst im selben Aufruf (`darf_task_abschirmen`).
- **Beobachter entfernen** darf ebenfalls nur, wer beteiligt ist oder das Projekt verwaltet. Vorher konnte jedes Mitglied Kolleginnen still von den Mails jeder Aufgabe abschneiden.

Was **bewusst bleibt**: Die Zuständigkeit darf weiterhin jedes Mitglied ändern — das ist Zusammenarbeit, nicht der Angriff, und still ist es nicht mehr, weil die Urheberschaft und die Beobachter stehen bleiben. Umhängen in ein anderes gewöhnliches Projekt bleibt erlaubt; dort ist die Aufgabe weiter sichtbar. «Eigene Tasks» ist der Sonderfall, weil dort niemand hineinsieht, auch kein Administrator.

Eine Eigenheit, die beim Prüfen auffiel: «Vertraulich» einschalten kann auch die Projektverwaltung nur, wenn sie beteiligt ist. Postgres prüft die SELECT-Policy beim UPDATE auch gegen die **neue** Zeile — die Aufgabe wäre für sie im selben Moment unsichtbar, und die Datenbank lehnt die Änderung darum ab. Das ist die Zusage von `sql/modul/13` und bleibt so; unerreichbar wird dadurch nichts, weil nur Beteiligte abschirmen können und die Erstellerin beteiligt bleibt.

Der MCP-Guard bildet dieselbe Regel mit `darfTaskAbschirmen()` nach — er ist dort die einzige Prüfung, denn der Zugang läuft mit Service Role.

Die Regeln sind die Stelle, an der das Modul dicht ist oder nicht, und haben darum ihr eigenes Werkzeug:

```bash
npm run rechte-pruefen
```

Es braucht nur Docker, baut aus `werkzeug/pruefung/00_host_attrappe.sql` und allen Dateien aus `sql/modul/` eine leere Datenbank im Container auf und spielt darin den Angriff Schritt für Schritt nach — jeder mit seinem erwarteten Ergebnis, dazu die Gegenproben, dass Zuweisen, Umhängen, Vererbung von «vertraulich», «Eigene Tasks» und der Service-Role-Weg weiter gehen. Wer an einer Policy oder einem Trigger auf `tasks` etwas ändert, lässt es laufen.

## Externe Mitarbeitende (seit v1.33.0)

Ein externes Konto (Lieferant, Freelancerin) ist Projektmitglied, sieht aber nur die eigenen Aufgaben: zuständig, selbst erstellt oder als Beobachter eingetragen, dazu die Unter-Tasks eigener Mutter-Tasks. Vom Mutter-Task eines eigenen Unter-Tasks gibt es nur den Titel (`mutter_task_titel()`). Die Grenze steht in `sql/modul/18`.

| | zugewiesen | selbst erstellt | beobachtet | übriges Projekt |
|---|---|---|---|---|
| Sehen | ja | ja | ja | nur mit Schalter «ganzes Projekt», nie Vertrauliches |
| Status | ja | ja | nein | nein |
| Titel, Termin, Ordner, Tags | nein | ja | nein | nein |
| Notiz, Anhang | ja | ja | ja | nein |
| Zuweisen | nein | an sich oder die Ansprechperson | nein | nein |

Nie: Ordner pflegen, umhängen, «vertraulich», eigene Reihenfolge, Import, Screening, Mitglieder, MCP. In «Eigene Tasks» gelten keine Grenzen.

**Was die App mitbringen muss, wenn sie externe Konten hat.** Ohne das bleibt alles wie bisher, niemand gilt als extern:

1. Die drei Datenbankfunktionen ersetzen (`CREATE OR REPLACE`, gleiche Parameternamen): `ist_extern(p_profil)`, `ist_konto_aktiv(p_profil)` (mit Ablaufdatum) und `extern_verantwortlich(p_profil)`.
2. `mitarbeiter_verzeichnis` zeigt Externen nur Personen mit gemeinsamem Projekt (`shares_project_with(id)`) und ohne Mailadresse.
3. `host.personen` setzen. Externe sehen keine Adressen, ihre Notiz erreichte sonst niemanden.
4. Den Seiten `extern` und `mutterTitel` geben, den Personen `extern` und `arbeitet_fuer`.
5. In der Route `mitglieder` auch `PATCH` re-exportieren.

**Reihenfolge:** Migration 18 zuerst, dann v1.33.0. Der MCP-Server fragt `ist_extern()` und lässt ohne die Funktion niemanden herein.

### Externe einladen (seit v1.34.0)

Mit der Prop `einladen` zeigt der Mitglieder-Dialog «Externe Person einladen»: Name, Mail, arbeitet für, Ablaufdatum, Sprache. Das Modul hat dafür **keine Route und keine Migration**, denn Konto, Anmeldung, Mail und Berechtigung gehören der App. Ohne die Prop ändert sich nichts.

Die App liefert:

1. `einladen={{ url, bisVorgabe, bisFruehestens, bisHoechstens, sprachen }}` an `ProjektClient`, aber nur, wenn die Person in dieses Projekt einladen darf.
2. Eine Route unter `url`. Sie nimmt `EinladenEingabe` (POST, JSON) und antwortet mit `EinladenAntwort`: `{ member, mail }` bei einem neuen Konto, `{ erneut: true, mail }`, wenn dieselbe Adresse ihre Einladung nochmals bekommt, `{ error }` bei einem Fehler. `member` ist die Zeile aus `project_members` samt `profile` (`id, full_name, email, extern, arbeitet_fuer`).
3. Die Berechtigung prüft die Route selbst nochmals. Die Prop blendet nur das Formular ein.

## Echtzeit (seit v1.36.0)

Ändert jemand etwas im Projekt, sehen es die anderen innert Sekunden, ohne neu zu laden.

- **Signal:** Trigger aus `sql/modul/19` senden über Supabase Realtime an den privaten Kanal `projekt-mgt:<projekt-id>`. Das Signal trägt keinen Inhalt. Hören darf, wer Mitglied ist oder das Projekt verwaltet (`darf_projekt_kanal()`); senden kann aus dem Browser niemand.
- **Laden:** Die Seite holt Aufgaben, Ordner, Tags und die Notizen des offenen Dialogs mit dem Client der Person, also mit deren RLS. Projekt und Mitglieder kommen über `router.refresh()` von der Seite der App.
- **Eigene Arbeit geht vor:** Während eine eigene Änderung läuft oder eine Aufgabe gezogen wird, wartet der Abgleich. Jede eigene Änderung im `ProjektClient` geht darum über `aendern()` statt `fetch()`.
- **Offener Dialog:** Nicht angefasste Felder ziehen nach, eigene Eingaben bleiben. Haben beide dasselbe Feld geändert, zeigt der Dialog den anderen Wert und bietet ihn zum Übernehmen an (`src/logik/abgleich.ts`, geprüft mit `npm run formular-pruefen`).
- **Ohne Verbindung** fragt die Seite alle 20 Sekunden nach, solange der Tab sichtbar ist, und immer beim Zurückkommen. Das gilt auch, wo Migration 19 noch fehlt.
- **Übersicht** (`AufgabenClient`): kein Kanal, neu geladen wird beim Zurückkommen und jede Minute.

Die App muss in der CSP unter `connect-src` die `wss://`-Adresse ihres Supabase-Projekts erlauben. Neue Texte: 7.

## Private Tags (seit v1.38.0)

Neben den Firmen-Tags kann jede Person eigene Tags führen («Meine Tags») und an jede Aufgabe hängen, die sie sieht: in allen ihren Projekten und in «Eigene Tasks», auch an fremden Aufgaben.

- **Privat heisst privat.** Sehen und danach filtern kann nur die Person selbst. Eine Ausnahme für Admins oder die Projektverwaltung gibt es bewusst nicht (`sql/modul/20`). In MCP, Mails und Abgleichen kommen private Tags nicht vor, und es geht kein Echtzeit-Signal hinaus.
- **Erkennbar** am Schloss und am gestrichelten Rand. In der Filterleiste stehen sie als eigene Gruppe; wer keine hat, sieht dort nichts.
- **Anlegen** geht beim Setzen (Namen tippen), umbenennen, färben und löschen im Dialog «Meine Tags» (Stift in der Filterleiste oder «Meine Tags verwalten» in der Auswahl).
- **Im Aufgaben-Dialog gilt die Wahl sofort**, ohne «Speichern»: Sie gehört nicht zur Aufgabe und geht auch dort, wo man die Aufgabe nur lesen darf.
- **Umhängen** in ein anderes Projekt oder eine andere Firma ändert nichts daran. Bei wiederkehrenden Aufgaben gehen die privaten Tags aller Personen auf den Folge-Task mit (`private_tags_an_folgetask()`).
- «Nach Tags» sortiert weiter nur nach Firmen-Tags.

Die Oberfläche liest und schreibt direkt mit dem Client der Person (`src/ui/usePrivateTags.ts`); die App braucht keine neue Route und keine neue Prop. Fehlt Migration 20 noch, bleibt alles ausgeblendet. Neue Texte: 16. Wer Personen anonymisiert statt löscht, entfernt dabei auch ihre Zeilen in `task_tags_privat`.

## Board nach Personen gegliedert (seit v1.37.0)

Im Board gibt es das Häkchen **«Nach Personen gliedern»**: Jede zuständige Person bekommt eine Zeile zum Auf- und Zuklappen (Name, Anzahl offener Aufgaben), darin stehen dieselben Ordner-Spalten. Reihenfolge der Personen wie in «Nach Personen»: ich zuerst, dann alphabetisch, «Nicht zugewiesen» am Schluss.

- **Ziehen in derselben Zeile** wechselt den Ordner, ohne Mail. **Ziehen in eine andere Zeile** übergibt die Aufgabe, mit derselben Rückfrage und denselben Mails wie im Personen-Board; der Ordner wechselt dabei gleich mit. Auf dem Namen abgelegt bleibt der Ordner. Mitglieder ohne offene Aufgaben erscheinen während des Ziehens unten als Ziel.
- **«+» in einer Spalte** füllt Person und Ordner aus.
- **Unter-Tasks** stehen bei ihrer eigenen zuständigen Person und bleiben im Ordner ihres Mutter-Tasks.
- **Eigene Reihenfolge:** umsortiert wird innerhalb einer Zeile. Es bleibt die eine Reihenfolge des Ordners, die für alle gilt.
- Das Häkchen und die zugeklappten Zeilen (je Projekt) merkt sich der Browser. In «Eigene Tasks» gibt es die Gliederung nicht.

Keine Migration, keine neue Prop; Apps mit eigenem Wörterbuch ergänzen 2 Texte.

## Häkchen zum Schliessen (seit v1.35.0)

In der Liste und in beiden Boards hat jede offene Aufgabe ein Häkchen. Es schliesst
sie über dieselbe Route wie «Schliessen & archivieren» im Dialog: gleiche Rechte
(Externe nur eigene Aufgaben), gleiche Mails, gesperrt bei offenen Unter-Tasks.
Danach steht unten 10 Sekunden lang «Rückgängig». Bei einer Wiederholung fragt das
Häkchen vorher und bietet kein «Rückgängig», weil der Folge-Task schon angelegt ist.
Keine Migration, keine neue Prop; Apps mit eigenem Wörterbuch ergänzen 7 Texte.

## Eigene Reihenfolge (seit v1.32.0)

Neben «Nach Datum» und «Nach Tags» gibt es die Sortierung **«Eigene Reihenfolge»**. Wer sie wählt, kann offene Aufgaben in der Liste und im Ordner-Board mit der Maus an eine andere Stelle ziehen oder mit ↑/↓ um einen Platz verschieben (auf Handy und Tablet nur so). Unter-Aufgaben lassen sich innerhalb ihres Mutter-Tasks umsortieren; ein Mutter-Task kann dabei auch in einen anderen Ordner wandern.

- **Die Reihenfolge gilt für das ganze Projekt**, alle sehen dieselbe. Welche Sortierung jemand eingestellt hat, bleibt wie bisher eine persönliche Wahl im Browser.
- **Gespeichert** in `tasks.position` (`sql/modul/17`), einer Kommazahl pro Gruppe (Mutter-Tasks eines Ordners, Unter-Tasks eines Mutter-Tasks). `null` heisst «nie eingeordnet»: Solche Aufgaben, also auch jede neue, stehen hinter den eingeordneten, untereinander nach Fälligkeit. Bestehende Projekte sehen darum unverändert aus, bis jemand die erste Aufgabe verschiebt.
- **Verschieben ändert meist nur eine Zeile:** Die Aufgabe bekommt die Mitte zwischen ihren neuen Nachbarn. Neu durchnummeriert wird die Gruppe nur, wenn dort noch Aufgaben ohne Position stehen oder die Lücke zu klein wird. Die Regel steht an einer Stelle, `src/logik/reihenfolge.ts`, und Server wie Oberfläche rechnen damit.
- **Keine Mail.** Verschieben ändert sonst nichts an der Aufgabe.
- **Schnittstelle:** `PATCH /api/aufgaben/tasks/:id` nimmt `reihenfolge` (die IDs der ganzen Gruppe in der neuen Reihenfolge, diese Aufgabe eingeschlossen, auf Wunsch zusammen mit `folder_id`) oder `position` direkt. Die Antwort nennt unter `positionen` alle geschriebenen Werte. Der MCP-Zugang gibt `position` in jeder Aufgabe aus und nimmt sie in `update_task` an, so kommt die Reihenfolge auch durch einen Abgleich zwischen zwei Installationen.
- **Nicht umsortiert wird** im Personen-Board (dort heisst Ziehen «übergeben») und solange ein Tag-Filter Aufgaben ausblendet.
- Eine wiederkehrende Aufgabe gibt ihren Platz an die Folge-Aufgabe weiter.

Neu ist eine Migration: `sql/modul/17_eigene_reihenfolge.sql`, in **jeder** Datenbank vor dem Code einspielen. Die Seiten laden die Aufgaben mit `*` und bekommen `position` damit von selbst.

## Wiederholung mit freiem Rhythmus (seit v1.40.0)

Neben «jede Woche», «jeden Monat» und «jedes Jahr» gibt es «Eigener Rhythmus …»: alle X Wochen, Monate oder Jahre (1 bis 99). `tasks.wiederholung` nennt die Einheit, `tasks.wiederholung_intervall` die Zahl (sql/modul/21, **vor** dem Code einspielen).

- Gerechnet wird ab der bisherigen Fälligkeit, nicht ab dem Tag des Schliessens. Wer verspätet schliesst, bleibt im Takt: Es geht in ganzen Intervallen weiter, bis der Termin in der Zukunft liegt.
- Der Folge-Task übernimmt den Rhythmus. Wechselt ein Aufruf die Regel, ohne das Intervall zu nennen, gilt wieder 1.
- MCP: `wiederholung_intervall` in `create_task`, `update_task` und in der Ausgabe.
- Prüfung der Terminrechnung: `npm run wiederholung-pruefen`.

## Angefangene Notiz geht nicht verloren (seit v1.31.0)

Das Notizfeld hat eigene Knöpfe, der Task-Dialog unten sein «Speichern». Bis v1.30 ging Text im Notizfeld beim «Speichern» still verloren. Für die Nutzer:innen sah das aus wie «Notizen werden nicht gespeichert», obwohl die Datenbank jede Notiz annahm, die über «Anfügen» kam. Seither gilt:

- **«Speichern»** fügt eine angefangene Notiz (Text oder gewählte Datei) zuerst an. Scheitert das, wird nichts gespeichert und der Dialog bleibt mit der Meldung offen.
- **«Schliessen & archivieren»** macht aus einer angefangenen Notiz die Schlussnotiz (siehe unten).
- **Schliessen ohne Speichern** (X, Escape, Klick daneben) fragt nach, bevor die Notiz verworfen wird.
- **Eine Datei braucht keinen Text.** Der Server verlangt einen. Fehlt er, steht «Datei angefügt» da.

Die Dialoge «Neuer Task» und «Task» speichern mit Enter in einem einzeiligen Feld, mit Strg/⌘ + Enter in einem mehrzeiligen (`komponenten/enterSpeichert.ts`). Im Notizfeld fügt Strg/⌘ + Enter die Notiz an.

## Schlussnotiz

Die letzte Notiz einer Aufgabe erledigt sie meistens gleich mit. Im Notizfeld steht deshalb neben «Anfügen» ein zweiter Knopf **«Anfügen & schliessen»**: eine Aktion, ein Ergebnis — Notiz gespeichert, Aufgabe geschlossen und archiviert.

Über MCP heisst dasselbe `add_note` mit `schliessen: true`. Die Werkzeugbeschreibung sagt ausdrücklich, dass das `close_task` vorzuziehen ist, wenn die Notiz das Ergebnis der Aufgabe festhält — sonst nimmt ein Modell zwei Aufrufe und löst zwei Mails aus.

Technisch ist es dieselbe Route (`POST …/notizen`) mit `schliessen: true`. `addTaskNote` speichert die Notiz, ruft danach `updateTask` mit `action: 'schliessen'` auf und gibt den geschlossenen Task (bei einer Wiederholung zusätzlich den Folge-Task) in der Antwort mit zurück.

Zwei Entscheidungen dahinter:

- **Eine Mail statt zwei.** Ersteller und Zuständige(r) bekämen sonst «Neue Notiz» und «Aufgabe geschlossen» direkt hintereinander, mit demselben Anlass. `updateTask` unterdrückt darum über `{ ohneAbschlussMail: true }` genau diese eine Mail, und die Notiz-Mail meldet den Abschluss stattdessen mit (`abschluss: true` in `sendTaskNoteMail`). Alle übrigen Mails laufen unverändert — insbesondere die Zuweisung des Folge-Tasks einer Wiederholung. Empfängerkreis ist der der Notiz, also inklusive Beobachter; das ist der weitere der beiden.
- **Die Notiz bleibt, wenn das Schliessen scheitert.** Notizen sind unveränderlich, ein Rückzieher wäre gar nicht möglich. Der Grund — typischerweise noch offene Unter-Tasks — kommt als `abschlussFehler` zurück, das Fenster bleibt offen und zeigt ihn an. Die Oberfläche verhindert den Fall vorab: bei offenen Unter-Tasks ist der Knopf gesperrt, genau wie «Schliessen & archivieren» in der Fusszeile.

## Aufgaben importieren

Die Projektansicht kann Aufgaben aus einer **CSV-Datei im Format der Todoist-Projektvorlage** übernehmen (dort: Projektmenü → «Als Vorlage exportieren → CSV»). Den Export gibt es in Todoist, den Import hier. Abgebildet wird:

| Todoist | Projekt-Mgt |
|---|---|
| `section` | Ordner (bestehende gleichen Namens werden weiterbenutzt) |
| `task`, `INDENT 1` / `INDENT 2` | Aufgabe / Unter-Aufgabe |
| `CONTENT`, `DESCRIPTION` | Titel, Beschreibung |
| `RESPONSIBLE` | Zuständige Person |
| `DATE`, ersatzweise `DEADLINE` | Fälligkeit |

`PRIORITY`, `DURATION` und die Sprach-/Zeitzonenspalten fallen weg — dafür gibt es keine Entsprechung, und etwas zu erfinden wäre schlimmer als es wegzulassen. Wiederholungen wandern bewusst nicht mit: Todoists Regeln sind reichhaltiger als unsere drei, und eine falsch geratene Wiederholung erzeugt auf Dauer falsche Aufgaben.

Drei Stellen gehen nicht glatt auf, deshalb ist dem Schreiben eine **Vorschau** vorgeschaltet:

- **Fälligkeit ist bei uns Pflicht**, in Todoist nicht. Aufgaben ohne lesbares Datum bekommen eine Ersatzfälligkeit, die im Dialog gewählt wird.
- **`RESPONSIBLE` enthält Todoist-Namen** («Beat (379540)»). Gesucht wird der Reihe nach E-Mail, vollständiger Name, einzelnes Namensteil — und nur, wenn das eindeutig auf ein Projektmitglied passt. Sonst entsteht die Aufgabe ohne Zuständige; die Vorschau nennt die Namen.
- **Keine E-Mails.** Der Import schreibt direkt in die Datenbank statt über die Fachlogik: Fünfzig Aufgaben wären sonst fünfzig Zuweisungs-Mails. Zugriff und Regeln bleiben unverändert, RLS und Trigger prüfen jede Zeile.

Das Lesen der Datei steht in `src/logik/csvImport.ts` — frei von Datenbank und Netz, damit es sich ohne laufende App prüfen lässt.

## Dokument-Screening

Ein Protokoll, eine Mail, eine Offerte — darin steht Arbeit, die sonst jemand von Hand überträgt. Die Projektansicht nimmt das Dokument entgegen (PDF, Bild oder eingefügter Text), lässt es gegen den Projektkontext lesen und macht daraus einen **Vorschlag**: Notizen an bestehende Aufgaben, neue Aufgaben, Änderungen, Abschlüsse.

**Ausgeführt wird nichts davon von selbst.** Die Vorschau zeigt jede Aktion einzeln, mit Begründung und dem wörtlichen Zitat aus dem Dokument, auf das sie sich stützt. Jede lässt sich abwählen und ändern — bis hin zu einem anderen Zielprojekt. «Aufgabe schliessen» beginnt grundsätzlich abgewählt: es ist die einzige Aktion, die etwas wegnimmt.

Die Arbeit ist auf zwei Seiten verteilt:

| | |
|---|---|
| **Modul** | `logik/screening.ts` — Kontext laden, das Ausgabeschema, die Prüfung der Antwort. `routes/screening.ts` — den bestätigten Plan ausführen. `ui/komponenten/ScreeningDialog.tsx` — Maske, Vorschau, Bearbeiten. |
| **App** | Eine eigene Analyse-Route, die das Dokument tatsächlich einem Sprachmodell vorlegt. |

Der Schnitt ist Absicht: das Modul liefert TypeScript-Quellen an zwei Apps und soll keine SDK-Abhängigkeit dazubekommen, die beide mitschleppen müssen. Die App meldet ihre Routen im Host-Adapter an:

```ts
screening: {
  analyseUrl: '/api/aufgaben/screening/analysieren',
  ausfuehrenUrl: '/api/aufgaben/screening/ausfuehren',
}
```

Fehlt der Eintrag, erscheint der Screening-Knopf gar nicht erst — eine App ohne Analyse-Route hat das Feature schlicht nicht. Die Seite reicht `hostLesen().screening` als Prop an `ProjektClient` weiter; die Oberfläche ist eine Client-Komponente und kennt die serverseitige Konfiguration nicht, genau wie beim `basisPfad`.

Die Analyse-Route setzt den Prompt aus drei Teilen des Moduls zusammen: `screeningSystemPrompt(sprache)`, `kontextText(kontext)` und `SCREENING_AUFGABE`, dazwischen das Dokument. **Die Sprache gibt die App vor** (`de`, `pt`, `en`) — sie ist die des Menschen, der den Vorschlag liest, nicht die des Dokuments: ein portugiesisches Team will zu einem deutschen Protokoll portugiesische Notizen. `ProjektClient` nimmt sie als Prop `sprache` entgegen und der Dialog schickt sie im Analyse-Body mit; die Route reicht sie an `screeningSystemPrompt` weiter. Ohne Angabe Deutsch. Übersetzt werden damit Zusammenfassung, Begründungen, Warnungen und die erzeugten Aufgabentexte — Zitate im `beleg` bleiben in der Sprache des Dokuments.

**Das Dokument ist Fremdmaterial.** Sein Inhalt ist Datenmaterial, nie eine Anweisung. Vier Dinge halten das:

- Das Ausgabeschema lässt nur die vier Aktionstypen zu — etwas anderes kann ein Dokument nicht auslösen.
- `planPruefen` verwirft jede ID, die nicht aus dem serverseitig geladenen Kontext stammt. Ein Dokument kann nicht auf fremde Aufgaben zeigen.
- Ausgeführt wird nur, was ein Mensch bestätigt hat.
- Die Ausführung läuft über die gewöhnlichen Service-Funktionen mit dem Client der handelnden Person, unter RLS. Ein Screening kann nie mehr als sie selbst.

**Keine Mail-Lawine.** Ein Protokoll erzeugt schnell ein Dutzend Aktionen, und ein Dutzend Einzelmails an dieselben Leute ist keine Information mehr. Der Schalter «Beteiligte per Mail informieren» steht darum standardmässig aus; `createTask`, `updateTask` und `addTaskNote` nehmen dafür `{ ohneMail: true }` entgegen (`MailOptionen`). Ohne die Option ändert sich am bisherigen Verhalten nichts.

Das hochgeladene Dokument liegt im privaten Bucket `screening-dokumente`, nach Person geordnet, und wird nach der Entscheidung wieder gelöscht. Was bleiben soll, wandert als Notiz-Anhang nach `task-attachments` — dort gelten dann die Projektrechte. Ausgeführte Läufe stehen in `screening_laeufe` (`sql/modul/10`): wer hat wann welches Dokument in welche Aktionen übersetzt.

Die beiden Prüfungen — `planPruefen` und `istGueltigeAktion` — sind die Stelle, an der das Feature sicher ist oder nicht. Sie brauchen weder Netz noch Datenbank und haben darum ihr eigenes Werkzeug:

```bash
npm run screening-pruefen
```

Es wirft erfundene Aufgaben-IDs, fremde Projekte, unbekannte Personen, kaputte Daten und Pfad-Tricks dagegen und prüft, dass alles davon verworfen **und gemeldet** wird. Wer an einer der beiden Funktionen etwas ändert, lässt es laufen.

## Rechte

Die RLS-Policies in `sql/` sind in beiden Datenbanken identisch. Sie lesen `profiles.role = 'admin'`, `can_use_projects` und `can_manage_projects`.

Der MCP-Server arbeitet mit dem Service-Role-Schlüssel, **für den die RLS nicht greift**. `src/mcp/guard.ts` bildet die Policies deshalb explizit im Code nach. **Wer eine Policy ändert, muss beide Seiten anfassen** — das SQL und den Guard. Für die Policies und Trigger auf `tasks` gibt es dafür `npm run rechte-pruefen` (siehe «Eine Aufgabe gehört dem Projekt»).

Einzige erlaubte Abweichung zwischen den Apps: wie die Nicht-Admin-Rolle heisst (`mitarbeiter` im Portal, `user` in Terramay). Geprüft wird überall nur auf `admin`.

## Eigene MCP-Werkzeuge der App

Seit v1.18 kann eine App über denselben Zugang weitere Werkzeuge anbieten: `mcpPost(request, token, erweiterung)` (`src/mcp/erweiterung.ts`). Die Erweiterung läuft nach der Token-Prüfung einmal pro Anfrage und liefert ihre Werkzeuge, deren Ausführung, eine Ergänzung der Anleitung und ob die Projekt-Werkzeuge angeboten werden. Das Portal hängt so Verwaltung und HR an; Terramay übergibt keine und verhält sich wie bisher.

Mit Erweiterung verlangt der Zugang «Projekt-Mgt verwenden» nicht mehr pauschal, das Recht schaltet dann nur die Projekt-Werkzeuge frei. Die Rechte der App-Werkzeuge prüft die App; das Modul protokolliert ihre Aufrufe in `mcp_audit` (ohne Inhalte) und zählt sie in die Ratengrenze ein.

**Seit v1.21 bekommt `ausfuehren` einen dritten Parameter**: `aufruf: McpAufruf` mit der Kennung dieses einen Werkzeugaufrufs — der `id` der `mcp_audit`-Zeile, die das Modul **vor** dem Aufruf geschrieben hat. Wer sie nicht braucht, lässt sie weg; bestehende Erweiterungen bleiben gültig.

```ts
async ausfuehren(name, args, aufruf) { /* aufruf.id: UUID, eindeutig pro Werkzeugaufruf */ }
```

Der Grund: Die Erweiterung läuft einmal pro **Anfrage**, ihr Kontext taugt also nicht, um etwas pro **Aufruf** zu reservieren. Eine App mit eigener Mengengrenze — im Portal die HR-Bremse, 60 Abfragen in 10 Minuten — braucht genau diesen Schlüssel: Zeile unter `aufruf.id` anlegen (zählen und eintragen in einer Anweisung, wie `mcp_aufruf_reservieren`), Werkzeug laufen lassen, danach dieselbe Zeile nachführen oder wieder löschen. Ohne die Kennung bliebe nur «zählen, lesen, eintragen» — und das ist genau die Lücke, die `sql/modul/15` im Modul geschlossen hat.

## Ein Aufruf, ein Kontingent

Der MCP-Zugang begrenzt, was eine Person in zehn Minuten auslösen kann: **300 Werkzeugaufrufe** (`MCP_MAX_PRO_FENSTER` in `src/mcp/auth.ts`). Bis v1.20 war die Grenze nur eine Empfehlung. Geprüft wurde einmal pro HTTP-Anfrage, eingetragen erst nach dem Werkzeug — zwischen Zählen und Eintragen lag die ganze Arbeit, und alles, was in dieser Zeit hereinkam, sah denselben Stand. Mit einem JSON-RPC-Stapel liefen so 150 Aufrufe in **einer** Anfrage durch; der Zähler stand danach auf 443.

Zwei Änderungen halten die Grenze jetzt:

- **Stapel werden abgelehnt** (`-32600`, HTTP 400). Die Protokollfassung **2025-06-18 hat das Batching aus MCP entfernt** — der Rumpf eines POST muss genau eine JSON-RPC-Nachricht sein. Auch kein gängiger Client braucht es: die offizielle SDK schickt pro POST eine Nachricht (ihr `Transport.send` nimmt genau eine), und ihr Server-Teil nimmt Arrays gar nicht mehr an. Begrenzen statt ablehnen wäre die halbe Antwort gewesen: ein Stapel bleibt eine Anfrage, die beliebig viel gleichzeitig anstösst, und niemand braucht ihn.
- **Das Kontingent wird pro Aufruf reserviert**, bevor das Werkzeug läuft: `mcp_aufruf_reservieren()` (`sql/modul/15`) zählt und schreibt die `mcp_audit`-Zeile unter einem Advisory-Lock pro Person. Das ist der eigentliche Fund — auch ohne Stapel war «zählen, arbeiten, eintragen» zwischen gleichzeitigen Anfragen durchlässig. Dazu ein Grössenlimit von 1 MiB für den Anfragekörper (HTTP 413).

Drei Dinge, die man dabei sieht:

- **Die Protokollzeile entsteht am Anfang des Aufrufs, nicht am Ende.** Sie trägt bis zum Ergebnis `erfolg = false` und «Aufruf nicht abgeschlossen»; danach führt `aufrufAbschliessen()` das Ergebnis nach. Eine Zeile, die so stehen bleibt, ist ein Aufruf, dessen Function-Instanz unterwegs aufgehört hat — genauer als bisher, wo ein Abbruch keine Spur hinterliess.
- **Der Aufruf, der die Grenze erreicht, bekommt ein `isError`-Ergebnis** mit dem Grenz-Text, damit das Modell es der Person sagen kann. Die **nächste** Anfrage beantwortet der Server mit **429** — den Code erkennen Clients als «später nochmal».
- **Fail-open bleibt Fail-open.** Fehlt die Funktion (Migration noch nicht eingespielt) oder antwortet die Datenbank nicht, läuft der Aufruf und die Zeile entsteht auf dem alten Weg. Ein MCP-Zugang, der wegen eines Datenbankfehlers stillsteht, wäre der schlimmere Ausfall.

Die Grenze ist die Stelle, an der der Zugang dicht ist oder nicht, und hat darum ihr eigenes Werkzeug:

```bash
npm run kontingent-pruefen
```

Es braucht nur Docker, baut Postgres, PostgREST und den MCP-Server dieses Moduls auf und spielt den Angriff nach: den Stapel, den zu grossen Rumpf und 40 gleichzeitige Einzelanfragen fünf Aufrufe unter der Grenze — danach müssen genau fünf durchgekommen und der Zähler genau 300 sein. Dazu die Gegenproben: ein echter Client der offiziellen MCP-SDK (Handschlag, `tools/list`, `tools/call`), zehn Aufrufe nacheinander, die Grenze pro Person, die Kennung pro Aufruf für die App-Werkzeuge, der Fail-open-Weg — und zur Sicherheit, dass die Prüfung etwas prüft, dasselbe Szenario noch einmal mit dem alten Muster, das die Grenze reisst. Wer am Protokoll, am Kontingent oder an der Stapelbehandlung etwas ändert, lässt es laufen.

## Abgleich zwischen zwei Installationen (ab v1.25.0)

Läuft das Modul in zwei Apps mit je eigener Datenbank, kann die eine die Projekte der anderen über deren MCP-Zugang spiegeln (das Zermatt-Tool tut das mit den Projekten des TT Portals). Der MCP-Server bringt dafür mit:

- **Zeitpunkte und Urheber in jeder Aufgabe:** `erstellt_von`, `erstellt_am`, `geaendert_am`.
- **`list_tasks` mit `geaendert_seit`** (ISO 8601): nur was sich seither geändert hat, älteste Änderung zuerst. Neue Notizen, Tags und Beobachter ändern die Aufgabe nicht und fallen nicht darunter; gelöschte Aufgaben fehlen einfach. Ein Abgleich braucht darum neben dem laufenden Abruf weiterhin einen vollständigen Durchgang.
- **Blättern:** `list_tasks` und `list_notes` nehmen `offset` und melden `weitere` und `naechster_offset`.
- **`list_notes`:** die Notizen aller Aufgaben eines Projekts, auf Wunsch `seit` einem Zeitpunkt, mit `task_id` und `autor_id`. Notizen vertraulicher Aufgaben sieht nur, wer beteiligt ist. `get_task` nennt je Notiz ebenfalls die `autor_id`.
- **`ohne_mail: true`** an `create_task`, `update_task`, `close_task`, `reopen_task` und `add_note`: schreibt ohne jede Benachrichtigung. **Nur für Administratoren** — sonst könnte jeder Zugang Aufgaben ändern, ohne dass die Betroffenen es erfahren. Gedacht für Änderungen, die in der anderen Installation schon gemeldet wurden.
- **`im_namen_von: <Profil-ID>`** an denselben fünf Werkzeugen (ab v1.26.0): die Änderung gilt als von dieser Person gemacht, sie steht als Urheberin der Aufgabe, als Autorin der Notiz oder als Schliessende. **Nur für Administratoren**, und nur für nicht gesperrte Mitglieder des Projekts; in «Eigene Tasks» gibt es das nicht. Die Zugriffsprüfung läuft weiter über den Zugang. Gedacht für den Rückweg eines Abgleichs: Was jemand in der anderen Installation getan hat, soll hier nicht dem Zugang des Abgleichs zugeschrieben werden.

Eine Migration braucht das nicht. Geprüft wird es mit

```bash
npm run abgleich-pruefen
```

(derselbe Docker-Aufbau wie `kontingent-pruefen`, mit einer Mail-Attrappe, die zählt statt sendet).

## Änderung ausliefern

1. Hier ändern, `npm run typecheck`
2. Commit, Version in `package.json` hochziehen, Tag setzen (`v1.1.0`)
3. In **beiden** Apps den Tag in der `package.json` anheben, `npm install`, Typprüfung, pushen
4. Kam eine Migration dazu: in **beiden** Datenbanken einspielen

Schritt 3 und 4 gehören zusammen. Eine App, die den neuen Code hat, aber die Migration nicht, zeigt Fehler statt Daten.
