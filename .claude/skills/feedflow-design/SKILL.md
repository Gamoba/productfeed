---
name: feedflow-design
description: >
  Visuelt designsprog for appens UI (Kompara-udtrykket, valgt 27. nov. 2026,
  samme farver og skrift som kompara.io). Brug denne skill HVER gang du bygger,
  ændrer eller reviewer UI/styling i appen: sider, komponenter, kort, knapper,
  lister, tabeller, navigation, sidemenu, tomme tilstande og tekster i UI'et.
  Skill'en definerer tokens, app-skal, komponentregler og tone. Trigger på
  enhver opgave der rører hvordan appen SER UD eller hvordan en side er bygget op.
---

# Appens designsystem (Kompara)

Appen skal ligne kompara.io, så kunden møder det produkt, hjemmesiden viser. Farver og skrift er de samme som i hjemmesidens kode (`Kompara hjemmeside/website/src/app/globals.css` og `src/components/ui/layout.tsx`). Udtrykket er tegnet og godkendt på design-canvasset "Kompara app redesign" (https://claude.ai/artifact/TjVjtkGM8wvNRJJoJ1Unyt): en tavle med før og efter, og Agency dashboard, Feeds, Overview, Products og Mapping på desktop og mobil. Canvasset er referencen. Skærmbillederne i `references/` er fra det tidligere design (Design B + Kobolt) og viser kun sidernes opbygning, ikke farverne.

Scope, sidehierarki og hvad der er udskudt står i `docs/redesign/GUIDELINES.md`. Læs den også, når du bygger en ny side.

> Rent UI og præsentation. Rør ALDRIG funktionel logik, data, routes, ownership, grounding eller migrationer i en design-opgave. Shopify er read-only (se `AGENTS.md`).

---

## Kerneprincipperne

1. **Lys, kølig grund.** Baggrunden er lys gråblå (`#f5f6fa`). Indholdet ligger på hvide kort med 16px radius, en tynd kant (`#e3e6ee`) og en blød skygge. Ingen gradienter og ingen glød.
2. **Farve har en fast betydning.**
   - **Blå** (`#2743d6`) er primærknapper, links og fokus.
   - **Lys blå** (`#eef1fd` med `#1c33a8`) er valgt eller aktivt: menupunkt, chip, bucket, felt-ikoner.
   - **Mørkeblå** (`#101736`) er **ét** fremhævet kort pr. side, fx feedlinket på Overview.
   - **Fersken** (`#fff1ea` med `#9a3f16`) er AI.
   - **Blæk** (`#12141a`) er valgte segmenter (fx 7d/30d, "All 41").
   - **Grøn** betyder godt. **Rød** betyder advarsel eller fejl, også når det er "warning".
3. **Status er tekst, ikke prikker.** En god tilstand er et grønt flueben foran almindelig tekst ("Ready", "Source OK", "Feed running"). Røde labels uden prik bruges kun til det, der kræver handling: "Not connected", "Mangler", "Kilde fejler". Brug aldrig farvede prikker som statusmærke.
4. **Ingen små versal-etiketter.** Etiketter over værdier og grupper er 12,5px, sætningsbogstaver, dæmpede. Ingen uppercase og ingen spærring.
5. **Farven sidder i teksten.** Skriv `+12` med grønt og `−3`, "4 advarsler" eller "i går" med rødt. Farv ikke hele flader for at markere status.
6. **Tal samles i én kasse.** Nøgletal står i ét kort eller én indre kasse med lodrette skillelinjer, ikke ét kort pr. tal. Nøgletal står aldrig i sidehovedet.
7. **Hver side forklarer sig selv.** H1 og en lede på en eller to sætninger, der siger hvad siden er til.
8. **Lister med ting man kan klikke på.** Fejl og advarsler er klikbare rækker, der fører derhen, hvor man retter dem.

---

## Tokens

Kilden er `:root` i `app/globals.css`. `lib/design-tokens.ts` peger på de samme variabler.

```css
:root{
  /* typografi */
  --font: "Twemoji Country Flags", "Inter", "Segoe UI", system-ui, sans-serif;      /* tekst, tabeller, tal */
  --font-display: "Twemoji Country Flags", var(--font-outfit), "Segoe UI", sans-serif; /* overskrifter, store tal */
  --code: var(--font-jetbrains), ui-monospace, Menlo, monospace; /* KUN kode/XML og API-tokens */

  /* flader */
  --canvas:#f5f6fa; --canvas-2:#eef0f5; --canvas-line:#e3e6ee;
  --on-canvas:#12141a; --on-canvas-muted:#5f6577;
  --card:#ffffff; --card-2:#f5f6fa; --card-fg:#12141a;
  --muted:#5f6577; --body:#4a5060;
  --line:#e3e6ee; --line-soft:#eef0f5; --field-line:#d5d9e4;

  /* valgt/aktiv */
  --tint:#eef1fd; --tint-fg:#1c33a8; --tint-2:#c5cdf8;
  /* AI */
  --peach:#fff1ea; --peach-fg:#9a3f16; --peach-ink:#c2541f;
  /* knapper og links */
  --primary:#2743d6; --primary-hover:#1c33a8; --primary-fg:#ffffff; --accent-ink:#2743d6;
  /* det ene fremhævede kort */
  --hi:#101736; --hi-fg:#ffffff; --hi-muted:#c9cee8; --hi-2:#1e2752; --hi-accent:#ffffff;
  /* valgte segmenter */
  --dark:#12141a; --dark-fg:#ffffff;

  /* status: advarsler er røde overalt */
  --good:#1f7a55; --good-bg:#e3f4ec;
  --warn:#b3261e; --warn-bg:#fbeceb;
  --bad:#b3261e;  --bad-bg:#fbeceb;

  /* grafer: hjemmesidens blå, orange og lilla */
  --series-1:#2743d6; --series-2:#e8743b; --series-3:#8ea0ee; --series-4:#a9b0c2; --series-5:#b3261e;

  /* form */
  --r-lg:16px; --r-md:12px; --r-sm:8px;
  --shadow:0 1px 2px rgba(27,36,72,.04), 0 8px 24px rgba(27,36,72,.04);
}
```

Kanalfarver bruges kun i det lille kanal-ikon (`--ch-google` osv.), et afrundet felt med et hvidt bogstav.

---

## Typografi

- **Inter** til al tekst, tabeller og tal: 14px grundtekst, line-height 1.45. Filerne ligger i `public/fonts` (Latin og Latin Extended, de samme som kompara.io), indlæst med `@font-face` i `globals.css`.
- **Outfit** (vægt 600) til H1, H2, H3, korttitler og store tal. `h1, h2, h3` får `--font-display` automatisk.
- **Ingen monospace i UI'et.** Feltnavne, varenumre og værdier skrives med `--font` og `tabular-nums`. JetBrains Mono kun til XML/kode og API-tokens.

| Element | Størrelse og vægt |
|---|---|
| H1 | 24 til 30px (clamp), Outfit 600, letter-spacing −0.02em |
| Lede | 14,5px, `--body`, maks 80ch |
| Korttitel (H3) | 15px, Outfit 600, med en undertitel på 12 til 13px dæmpet |
| Store tal | 28 til 32px, Outfit **600**, letter-spacing −0.02em |
| Tabelhoved | 12 til 12,5px, vægt 500, dæmpet, sætningsbogstaver |
| Etiket | 12,5px, vægt 500, dæmpet, sætningsbogstaver |

Tal: `font-variant-numeric: tabular-nums`. Den danske gren bruger dansk formatering (`2.786`, `21.940 kr.`).

---

## App-skal

Strukturen er beskrevet i GUIDELINES §2. Her er den visuelle del.

- **Sidemenu:** hvid, fuld højde, sticky, med en tynd kant mod højre, 248px bred. Oppefra: Kompara-logoet (`public/kompara-logo.png`, 22px højt), shop-vælger eller konto-kort (hvidt med tynd kant, 32px avatar i lys blå med initialer), tilbage-link, feed-kort på feed-niveau, navigationen og nederst brugerkortet (rund avatar i fersken).
- **Menupunkter:** 13,5px, vægt 500, `--body`. Aktivt punkt: lys blå flade, `--tint-fg`, vægt 600. Grupper folder ud med en chevron; underpunkter er rykket ind med en venstre hårlinje.
- **Markeringer i menuen** (`NavFlag` i `app/components/shell/nav.ts`, `.shell-mark` i `shell.css`): det, man skal tage stilling til, står ud for den side, hvor det løses. Rød (`--warn-bg`/`--warn`) = fejl eller mangler (fejl i feedet ud for Overview, manglende påkrævede felter ud for Mapping, kritiske problemer ud for Monitoring, sync der fejler ud for Settings). Lys blå (`--tint`/`--tint-fg`) = venter på dig (gemte ændringer, der ikke er i feedet endnu, med refresh-ikonet ud for siden og Overview; ændringer og adgang, der venter på godkendelse). Tal når der er noget at tælle, ellers et 11px-ikon. En lukket gruppe viser sine undersiders markeringer. Samme markeringer i mobilens pills.
- **Indhold:** centreret, maks `--content-max` (1160px) plus 32px luft i hver side.
- **Topbar:** brødkrummer 13px; på feed-niveau er feedet en hvid pill med kant. Til højre: feedstatus som tekst med flueben ("Feed running"), en rund ikonknap (hvid med kant) til søg. Der er ingen notifikationsklokke (fjernet 30/11-2026); det, man skal tage stilling til, står i menuen.
- **Under 820px:** sidemenuen skjules. Topbaren bliver hvid med logo, værktøjer, brødkrummer og en vandret række af pills (valgt = lys blå). Alle kort fylder hele bredden.

---

## Komponenter

**Kort**

| Variant | Udseende og brug |
|---|---|
| `card` | Hvid, 16px radius, 1px `--line`-kant, `--shadow`, 16px padding. |
| `card flush` | Ingen padding. Til tabeller fra kant til kant. |
| Fremhævet kort | `--hi` (mørkeblå) med hvid tekst og `--hi-muted` undertekst. **Ét** pr. side. Indeni er knappen hvid med blå tekst, og indre felter er `--hi-2`. Eksempel: `.ov-linkcard` på Overview. |
| `note` | `--card-2`, 12px radius. `note warn` er rød. |

**Knapper**

| Variant | Udseende |
|---|---|
| Alle | Pilleform, vægt 600, valgfri ikon foran. Skalerer til 0.97, når der trykkes. |
| Primær (`wl-btn-primary`, `ff-btn-primary`) | Blå `#2743d6`, hvid tekst, hover `#1c33a8`. |
| Sekundær (`wl-btn-secondary`, `ff-btn-secondary`) | Hvid, 1,5px `--field-line`-kant, hover blæk-kant. |
| `link` | Blå tekst, vægt 600, understreget ved hover. "Open feed", "Edit". |

**Status og etiketter**

| Komponent | Udseende og brug |
|---|---|
| `st` | Grønt flueben og tekst i `--body`. `st st-off` er en grå streg og dæmpet tekst. |
| `pill good / warn / bad` | Rund label uden prik, vægt 600. Kun til det, der kræver handling. |
| `pill ai` | Fersken. Til AI. |
| Rød tekst | Rød tekst med vægt 500 eller 600 og uden pill. |

**Input og filtre:** hvide felter med `--field-line`-kant og 10px radius; søgefelter er runde med et forstørrelsesglas. Segmenter og filter-chips: det valgte er blæk (`--dark`).

**Tabeller:** hårlinjer (`--line-soft`) mellem rækkerne, ingen zebra, tal højrestillet, hover `#fafbfd`. Første kolonne har et ikon eller en avatar i lys blå (36px, 10px radius) og et navn i vægt 600 med en dæmpet linje under.

**Mapping:** felt-ikoner i lys blå (30px, blå streg). Regler (Only if / Else if / Then / Else) står i et blødt panel (`#f8f9fd`, hårlinje, 12px radius), ikke med en farvet venstrekant. Nøgleordene er 12,5px, vægt 600, sætningsbogstaver.

**Products, åben vare:** en vare, der foldes ud, vises som en produktside (`.pd-*` i `app/products/products.css`): billede med miniaturer, producent, titel (og titlen i feedet, hvis den er anderledes), pris, lager, "In the feed", type og tags, beskrivelse og en faktarække (SKU, stregkode, vægt, status, kollektioner). Under det står **Specifications** (shoppens metafelter i en tæt tabel med to kolonner, 32px rækker, 18 vist og "Show all") og **In the feed** (feedets værdier og de felter, der ikke er mappet endnu). Varianter får deres egen tabel, når der er flere end én. Tegnet på canvasset som "Products: åben vare som produktside".

**Buckets, stepper og trinfod:** valgt bucket er lys blå. Det aktuelle trin i stepperen er mørkeblå med nummeret i hvidt. Trinfoden er et hvidt kort.

**Ikoner:** inline SVG på et 24px viewBox, stroke 1,7 til 1,9, runde ender, `currentColor`. Ikonfelter i tre toner: lys blå (felter og navigation), grøn (i orden), fersken (AI), rød (fejl).

**Bevægelse:** sider toner ind over 0,35s; skuffer glider ind fra højre over 0,28s. Alt slås fra under `prefers-reduced-motion`. Fokus: `outline: 2px solid var(--accent-ink)`.

---

## Tekst og tone

- **Sprog:** to grene. `feed-tool-gennemgang` er dansk UI, `feed-tool-gennemgang-en` er engelsk. Feature- og sidenavne beholdes på engelsk (Overview, Products, Mapping, AI Titles, Labels, Settings).
- **Stil:** kort, direkte og konkret. Ingen udråbstegn og intet marketingsprog. Rigtige tal.
- **Tomme tilstande** siger, hvad man gør nu.

---

## Tjekliste før du afslutter en flade

- [ ] Ligger siden på den lyse gråblå grund med hvide kort (16px radius, tynd kant)?
- [ ] Er overskrifter og store tal i Outfit 600, og tekst og tabeller i Inter?
- [ ] Har siden H1 og en lede, og står handlingerne til højre med den blå primærknap sidst?
- [ ] Er status vist som flueben og tekst, uden farvede prikker, og er røde labels kun brugt til det, der kræver handling?
- [ ] Er der ingen etiketter i versaler?
- [ ] Er der højst ét mørkeblåt kort på siden, og er valgt/aktiv vist med lys blå?
- [ ] Er der ingen monospace uden for kode og XML?
- [ ] Kan klikbare rækker og lister bruges med tastaturet?
- [ ] Virker siden ved 820px og under (tjek 390px)?
- [ ] Matcher siden canvasset?
- [ ] Har du KUN rørt styling og markup, og ikke logik, data eller migrationer?
