# km-app-design: status

Appen skal ligne kompara.io. Samme sider og elementer som før, men farver, skrift, kort, ikoner og knapper følger hjemmesiden. Arbejdet ligger på branchen `km-app-design` i `C:\Users\kenne\Kompara app` (repo Gamoba/productfeed). Branchen udgår fra `feed-tool-gennemgang-en` (den engelske UI-gren), commit `f566e39`.

## Start her (efter 30/11-2026)

**Redesignet ligger nu på `feed-tool-gennemgang-en`** (den gren, appen går live fra), ikke på `km-app-design`. Committet og pushet 30/11 efter Kenneths ja ("ja til 1 og 2"). `backup-uncommitted.patch` er slettet, da arbejdet nu er i git.

- 30/11 kl. 10.43 blev de ucommittede ændringer lagt i en git-stash (`stash@{0}`, "WIP on feed-tool-gennemgang-en: f566e39"), og grenen blev trukket frem til `dae926a` (9 nye commits fra 27/11, bl.a. kontoskifter og FeedFlow → Kompara i teksterne). Claude lagde stashen ind igen 30/11 om eftermiddagen. Kun Sidebar.tsx og TopBar.tsx gav konflikt (logoet); Kompara-logoet blev valgt. **Stashen er ikke slettet**; den er backup, til arbejdet er committet.
- `km-app-design` står stadig på `f566e39` uden ændringer og kan slettes, når Kenneth siger god for det.
- Dansk gren: droppet 27/11 (AGENTS.md), så der skal ikke porteres.

**Bygget 30/11 (Kenneths ønsker, til godkendelse):**
1. **Tallene står i menuen, ikke på klokken.** Klokken ("Needs attention") har ikke længere et rødt tal. Det, man skal tage stilling til, står ud for siden i menuen (`NavFlag` i `app/components/shell/nav.ts`, `.shell-mark` i `shell.css`), også i mobilens pills, og en lukket gruppe (Setup, Tools) viser sine undersiders markeringer.
   - Rød = fejl/mangler: kritiske problemer ud for Monitoring, fejl i feedet ud for Overview, manglende påkrævede felter ud for Mapping, sync der fejler ud for Settings, butiksforbindelse der fejler ud for Connections, feeds med problemer ud for Feeds.
   - Lys blå = venter på dig: ændringer fra Claude ud for API / MCP, adgangsanmodninger ud for Agency access, og "gemt, men ikke i feedet endnu" (refresh-ikon).
2. **"Gemt, men ikke i feedet endnu".** Når man gemmer i Mapping, valideres feedet igen, men XML'en, kanalerne henter, bygges ikke om. Det sker først ved "Generate feed", den planlagte sync eller når den gemte XML er over 6 timer gammel. Nu får siden (Mapping, Include / exclude, AI Titles, Labels, Settings) og Overview et blåt refresh-ikon i menuen, på butiksniveau får Feeds det, og Overview viser "Saved changes not in the feed yet" og en række "N saved changes are not in the feed yet" med "Generate feed". Efter generering forsvinder det.
   - Beregnes ud fra aktivitetsloggen: linjer efter feedets `generated_at` (`lib/unpublishedChanges.ts`), så der er ingen ny kolonne eller migration. Kun handlinger, der ændrer XML'en, tæller (fx ikke tidsplaner eller AI-bucket-navne).
   - Lige efter et Save sætter siden en lokal markering i fanen (`noteFeedChange` i `useShell.ts`), fordi aktivitetslinjen skrives lige efter svaret.
   - Mapping viser også en linje efter et Save: "Saved. Channels get the change when the feed is generated again. Generate it on Overview".
3. **Account-gruppen på butiksniveau er skjult** (Kenneths ja 30/11), til siderne er bygget. Company settings, Billing, Manage access og Notifications er pladsholdere; ruterne findes stadig, og brødkrummen kender dem (`SHOP_PLACEHOLDER_PAGES` i `nav.ts`).
4. Designreglerne er opdateret: `.claude/skills/feedflow-design/SKILL.md` (App-skal) og `docs/redesign/GUIDELINES.md` §2.

**Tjekket 30/11:** `tsc` grøn, eslint uden fejl på de ændrede filer (2 gamle advarsler i MappingClient). Set i KM Chrome på desktop og mobil (390 px, iframe): Dashboard (Monitoring 1, klokken uden tal), BWH › FR Google Shopping (Overview/Mapping/Setup med refresh-ikon via lokal testmarkering, fjernet igen), BWH butik (Feeds), Theis Test (rød 1 ud for Overview). Serverforespørgslen er kørt mod databasen (kun læsning) og fandt fx 9 Mapping-ændringer i Theis Test, når generering sættes en uge tilbage. Der er **ikke** gemt noget i BWH's rigtige mapping (databasen er produktion).

**Menupunkter i canvasset, som ikke ses i appen:**
- Connected companies og Partner levels er rigtige sider, men vises kun, når man arbejder i en bureaukonto (MCC). Kenneth står i "Gamoba" (kundekonto); de vises i "Test Agency" (vælges i kontoskifteren øverst i menuen). Admin vises kun for Gamoba-ansatte.
- På butiksniveau er de fire punkter under **Account** (Company settings, Billing, Manage access, Notifications) kun pladsholdere (`PlaceholderPage`). De står i menuen, men virker ikke endnu. Resten (Feeds, Master fields, General performance, Connections, Activity log, API / MCP) er rigtige sider.
- Feed-niveauet er ens i canvas og app.

**Klokken er fjernet** (Kenneth 30/11: "ja fjern den"). Knappen "Needs attention" øverst til højre er væk på desktop og mobil, og det samme er dens CSS og listen over fejlede automatiske kørsler i `/api/shell`, som kun klokken brugte. Ventende Claude-ændringer hentes stadig, da de står ud for API / MCP. Fejlede automatiske kørsler, der ikke er produktsyncs (fx hentning af Google Ads-tal), ses nu kun i Activity log. Committet og pushet 30/11 efter Kenneths ja. Kenneth har sagt, at der ikke skal ændres noget i database eller stak, kun det han beder om. `km-app-design` og `stash@{0}` er ikke slettet (ikke spurgt endnu).

**Dev-serveren** (Kenneths, startet i VS Code 14.01) opfangede først ændringerne efter et par minutter; computeren havde ned til 0,3 GB fri hukommelse.

## Start her (efter 27/11-2026), historik

**Intet er committet.** Alle ændringer ligger kun i arbejdsmappen på `km-app-design`. Backup: `backup-uncommitted.patch` i denne mappe (`git apply` på `f566e39`). Patchen har ikke de nye filer med, men de ligger i `public/` (se "Nye filer").

**Næste skridt, i den rækkefølge:**
1. **Se produktsiden i browseren.** Den er bygget, men ikke set. Start appen med `npm run dev` i `C:\Users\kenne\Kompara app` og åbn http://localhost:3000 (Kenneth er logget ind i KM Chrome). Åbn BWH, feedet "Tysk - BWH", Products, og fold Dolcetto di Diano d'Alba 1990 ud. Tjek både desktop og mobil (390 px). Sidste gang stoppede Claude Code dev-serveren, fordi computeren manglede hukommelse, så den startes kun, når Kenneth beder om det.
2. **Kenneths svar på to spørgsmål:**
   - Skal `km-app-design` committes og pushes?
   - Skal ordet "FeedFlow" skiftes til Kompara i login (`app/login/LoginForm.tsx`), invitationen (`app/auth/invite/page.tsx`), OAuth-samtykket (`app/oauth/consent/page.tsx`) og fanens titel (`app/layout.tsx`)? Logoet i appen er allerede Kompara.
3. **Den danske gren.** AGENTS.md kræver, at alt også kommer over på `feed-tool-gennemgang` (dansk UI). Det er ikke gjort.

## Hvad er gjort

### 1. Gennemgang (27/11)
Appen og kompara.io blev sammenlignet. Hovedpointen var, at hjemmesidens produktbilleder (Source, Copy feed, Mapping, Include/exclude) allerede er tegninger af appen i hjemmesidens stil, mens den rigtige app så anderledes ud: beige baggrund, sorte knapper, kun Outfit og ferskenfarvet aktivt menupunkt. Hjemmesidens kode ligger i `C:\Users\kenne\Kompara hjemmeside\website` (tokens i `src/app/globals.css` og `src/components/ui/layout.tsx`).

### 2. Design-canvas (godkendt 27/11)
https://claude.ai/artifact/TjVjtkGM8wvNRJJoJ1Unyt ("Kompara app redesign", privat). Kenneth: "det er pænere det du har lavet - det må du gerne lave".
- Tavlen "Nyt udtryk: før og efter" (i dag mod forslag, og farverne).
- Agency dashboard, Feeds, Overview, Products og Mapping på desktop og mobil.
- "Products: åben vare som produktside" på desktop og mobil (tegnet efter Kenneths ønske om, at en åbnet vare skal ligne en rigtig produktside med specifikationer og informationer).
- Alt med BWH's rigtige data. Feedlinket vises med rankclimbr.com, appens nuværende domæne. Flaskebilledet er tegnet, fordi canvasset ikke kan hente shoppens billeder.
- Kildefilerne ligger i `canvas/` i denne mappe. Logoet er uploadet til canvasset som asset `/_blob/b9afdff867b0638bdcd7d88669473eab`. Ret en tavle ved at rette filen og publicere den igen til samme artifact (Artifact-værktøjet: `url` ovenfor, `root` = en mappe med filerne under `project/`).

### 3. Nyt udtryk bygget i koden (27/11 aften)
- **Tokens** i `app/globals.css`:
  - Grunden er lys gråblå `#f5f6fa`, med hvide kort, en tynd kant `#e3e6ee` og 16 px radius.
  - Primærknapper er blå `#2743d6`, og valgt/aktiv er lys blå `#eef1fd` / `#1c33a8`.
  - Det ene fremhævede kort pr. side er mørkeblåt `#101736`. Fersken `#fff1ea` betyder AI.
  - Graferne bruger blå, orange og lilla.
  - Gamle aliaser peger på de nye tokens, så alle sider skiftede på én gang.
- **Skrift:**
  - Inter er sat til tekst, tabeller og tal. Filerne ligger i `public/fonts` (de samme Google-filer som kompara.io) med `@font-face` i `globals.css`.
  - Outfit 600 er sat til `h1`, `h2`, `h3` og store tal, i alle sidernes CSS.
- **App-skal** (`app/components/shell/shell.css`, `Sidebar.tsx`, `TopBar.tsx`):
  - Sidemenuen er hvid i fuld højde med Kompara-logoet (`public/kompara-logo.png`).
  - Det aktive menupunkt er lys blåt, og indholdet er centreret til maks 1160 px.
  - Feedstatus i topbaren er flueben + tekst.
  - På mobil er topbaren hvid med pills.
- **Status uden prikker:** `.st` er et grønt flueben + tekst. Etiketterne med store bogstaver er gjort til almindelige små etiketter overalt.
- **Overview:** feedlinket har sit eget mørkeblå kort (`.ov-linkcard`) med en hvid "Copy link"-knap. Nøgletallene står i én kasse med skillelinjer.
- **Mapping:**
  - Felt-ikonerne er lys blå.
  - Reglerne står i et blødt panel i stedet for at have en orange venstrekant.
  - "ONLY IF / ELSE IF / THEN / ELSE" er blevet til "Only if / Else if / Then / Else".
- **Agency:** kundeavatarerne er lys blå.
- **Designreglerne** er skrevet om, så de passer til det nye:
  - `.claude/skills/feedflow-design/SKILL.md`
  - `docs/redesign/GUIDELINES.md` §5
  - `lib/design-tokens.ts`
- **Tjekket** i KM Chrome på desktop og mobil (390 px): Agency dashboard, Feeds, Overview, Products og Mapping. `tsc` er grøn. `npm run lint` melder to fejl, men de findes i forvejen i `scripts/_tmp-investigate.mts` og `scripts/verify-title-optimization.ts` og har ikke noget med redesignet at gøre.

### 4. Produktsiden i Products (27/11 sent, ikke set i browser)
Kenneth: "du må gerne lave det". `ProductDetail` i `app/products/ProductsClient.tsx` og `.pd-*` i `app/products/products.css`.
- **Øverst:** billede med miniaturer, producent, titel og titlen i feedet, hvis den er anderledes. Derefter pris (førpris overstreget), lager og "In the feed".
- **Info:** type, tags, beskrivelse med "Show all", og en faktarække med SKU, stregkode, vægt, status og antal kollektioner.
- **Specifications:** metafelterne i en tæt tabel med to kolonner. 18 vises, "Show all" viser resten. Rich text og JSON-lister vises som tekst.
- **In the feed:** feedets værdier, "N of 41 fields mapped" og de felter, der ikke er mappet endnu.
- **Varianter:** egen tabel, når der er flere end én.
- **Mobil:** den udfoldede vare sidder fast i venstre side og holder sig til skærmens bredde, selv om tabellen scroller sidelæns.
- `tsc` og `eslint app/products` er grønne.

## Nye filer
- `public/fonts/Inter-Latin.woff2`, `public/fonts/Inter-LatinExt.woff2`, `public/fonts/Inter.LICENSE.txt`
- `public/kompara-logo.png`
- `docs/redesign/km-app-design/` (denne mappe)

## Kendte småting (ikke rettet)
- Overview skriver "9 / 39" (fast tal i `app/feed/[feedId]/page.tsx`), mens Mapping og produktsiden tæller 41 felter. Det fandtes før redesignet.
- Nogle få prikker er tilbage som punkttegn: i Google Ads-noterne (`.wl-dot` i `GoogleAdsClient.tsx`, `GoogleAdsSetup.tsx`, `BucketRunTab.tsx`) og i "Needs attention"-listen (`.shell-att-dot`). Det er ikke statusmærker, men de kan fjernes, hvis Kenneth vil.
- Nogle tekster bruger stadig "·" som skilletegn, fx "Account · Owner" og "Tysk - BWH · you are in this feed". Teksterne er ikke rørt.
- I Mapping er "8/8 mapped" ikke grøn, og det valgte Value/Field-segment er blåt (canvasset havde det sort).

## Husregler, der gælder her
- Kenneth ser og godkender visuelle ændringer på canvasset, før de bygges.
- Ingen prik-statusmærker, ingen små versal-overskrifter (eyebrows), ingen monospace til datafelter.
- Shopify er read-only (AGENTS.md). Redesignet rører kun styling og markup.
