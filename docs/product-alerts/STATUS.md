# Product alerts: status

## Start her (3. dec. 2026)

Bygget 3/12 efter Kenneths ja, på branchen **`product-alerts-dates`** (ud fra `product-alerts` 5aaff34). Ikke merget, ingen PR. Master = produktion, så intet er live, men **migration 070 ER kørt på den fælles database** 3/12 (Kenneths ja).

1. **Datoer i "What we know"** (Lost visibility). Virker uden ændringer i databasen:
   - "Out of stock since 12 Nov." læses fra lagerhistorikken (`variant_stock_snapshots`, migration 045, skrevet ved hver produktsync siden 27/8). Datoen er den første sync, der så varen udsolgt efter den sidste, der så den på lager. Den rigtige ændring ligger mellem to syncs (timer med planlagt sync). Hvis historikken ikke kan give en sikker dato, står der "Out of stock now." som før. I et produktfeed er datoen, da den sidste variant blev udsolgt.
   - "Not in the feed now: a rule on Include / exclude takes it out. The rules changed on 29 Nov." læses fra aktivitetsloggen, kun hvis reglerne er ændret inden for de 28 dage, listen sammenligner.
   - "Set to draft in Shopify" får ingen dato (sprunget over i forslaget, Kenneth sagde ja 3/12; appen gemmer ikke statusændringer).
   - Kørt mod de rigtige feeds 3/12 (kun læsning): "Primært produktfeed til DK" viser "Out of stock since 12 Nov." på Varia VS3 (2 rækker), "Tysk - BWH" viser "Out of stock since 25 Nov." på Bordeaux 1989 - Probierbox. Tid pr. feed: 1,6 til 4,7 sekunder (BWH er den langsomste).
2. **Rødt tal ud for Product alerts i menuen** (Gone + Running out inden for 7 dage), med menuens eksisterende røde mærke (`NavFlag`, `.shell-mark.is-error`), som på canvasset.
   - Gemmes i tabellen `feed_alert_counts` (migration 070, kørt 3/12 med `npx tsx --env-file=.env scripts/migrate.ts`; DATABASE_URL ligger i `.env`, ikke `.env.local`). Rollback: `supabase/rollback/rollback_070.sql`. `scripts/migrate.ts --dry-run` viser, hvad der ville køre, uden at køre det.
   - Opdateres af `/api/cron/google-ads` efter dens hentninger (`lib/productAlertRefresh.ts`): for hver forbundet feed, hvis Ads-tallene eller produkterne er synket siden sidste optælling, eller tallet er over et døgn gammelt. Stopper med at tage nye feeds efter 3,5 minutter; resten tages ved næste kørsel. Feeds i en konto uden gyldig plan springes over. Virker først i produktion, når branchen er merget; indtil da læser intet i produktion tabellen.
   - Opdateres også, når Product alerts åbnes (efter svaret, `after()`), så menuen passer med siden.
   - `/api/shell` læser kun den gemte række (`lib/productAlertCounts.ts`, uden hele beregningen).
   - Uden tabellen (fx en database uden 070): ingen tal i menuen, ingen fejl i loggen, siden virker som før.
   - Tal 3/12: 4 (kaffe: 2 Gone + 2 Running out), 4 (BWH: 4 Running out), 0 (Google Shopping · DK).
   - Testet 3/12: siden i KM Chrome (localhost) på 390 px og desktop: rødt 4 i sidemenuen og i mobilens pille, datoerne i tabellen og på kortene, Running out med den nye fodnote. Opdateringen kørt én gang fra et testscript: 2 feeds regnet på 6,6 sekunder, anden kørsel fandt intet at gøre. Selve cron-ruten er ikke kørt (den kører kun fra master).
3. **Running out: mindst 5 klik uden salgstempo** (Kenneth bad om en undersøgelse 3/12; grænsen er min anbefaling, til godkendelse). Varer med for få salg til et tempo (under 20 stk. på 90 dage) og 3 eller færre på lager kommer kun med, hvis de har fået mindst 5 klik på de 14 dage (`RUNNING_RULE.minClicksWithoutPace`). Varer med et rigtigt salgstempo kommer med som før.
   - Grundlag (`scripts/check-product-alerts.ts --running`): på BWH var 77 af 78 enkeltflasker uden tempo med 1 til 2 klik og 0,1 til 88 kr. på 14 dage (feedet: 6.221 kr., 908 klik, 501 varer med annoncekroner). BWH går fra 78 til 4: proptrækkeren "Vintage Korkenzieher Two Prong Pro" (16 på lager, 2,5 om dagen, 47 klik, 247 kr.) og tre flasker med 6 klik. Kaffe går fra 3 til 2: xBloom (27 klik, 259 kr., 47 % af feedets annoncekroner) og en tamper (8 klik); mælkekanden med 1 klik og 1,60 kr. er ude.
   - Klik og ikke kroner, fordi klik ikke afhænger af valuta, og fordi BWH ikke har en konverteringshandling valgt (0 konverteringer i hele feedet).
   - Fodnoten under listen siger reglen og hvor mange der er udeladt.

tsc, eslint og Shopify-read-only-tjekket er grønne.

Næste skridt:

1. Kenneth ser grænsen på 5 klik og siger god for den (eller en anden).
2. Pull request mod master, når Kenneth siger til. Branchen bygger på `product-alerts`, så PR'en tager begge dele med.

## Start her (2. dec. 2026, aften), historik

Siden **Product alerts** (`/feed/[feedId]/alerts`) ligger på branchen `product-alerts` (fra origin/master 9b41b61). Den er **committet og pushet til origin/product-alerts** og ikke merget. Master = produktion, så intet er live. Kenneth godkender, før noget går videre.

Status:

- Koden er gennemgået af en uafhængig agent to gange (2/12), og fundene er rettet.
- Reglerne er kørt mod de tre feeds med Google Ads (2/12, kun læsning), og grænserne er justeret ud fra resultatet (se "Kalibrering 2/12").
- Siden er **ikke set i en browser** endnu.

Designet er godkendt på canvasset "Kompara: Product alerts": https://claude.ai/artifact/VrMzHCRN4qMCoySD1v3ocX (version 1796225877-421c). Canvasset er referencen for opbygning og tekster.

Næste skridt:

1. Se siden i browseren på 390 px og desktop med en feed, der har Google Ads (fx "Primært produktfeed til DK"). Tjek mod canvasset.
2. Kenneth tager stilling til de åbne punkter under "Kalibrering 2/12".
3. Pull request mod master, når Kenneth siger til. Alt arbejde sker på en ny branch, aldrig på master/main.

Kør reglerne mod rigtige feeds (kun læsning, ca. 1 til 4 sekunder pr. feed):

```
npx tsx --env-file=.env scripts/check-product-alerts.ts            (alle feeds)
npx tsx --env-file=.env scripts/check-product-alerts.ts <feedId>   (én feed)
```

## Hvad der er bygget

| Fil | Hvad |
|---|---|
| `lib/productAlerts.ts` | Reglerne og data til alle seks faner. Grænserne står som konstanter øverst. |
| `app/feed/[feedId]/alerts/page.tsx` | Serverdelen: login, ejerskab, henter alle lister på én gang. `?tab=` vælger fanen. |
| `app/feed/[feedId]/alerts/AlertsView.tsx` | Faner, chips, søgning, tabel på desktop og kort på mobil (under 820 px). |
| `app/feed/[feedId]/alerts/alerts.css`, `loading.tsx` | Udseende og skelet. |
| `app/feed/[feedId]/google-ads/waste/page.tsx` | Omdirigerer nu til `alerts?tab=waste`. Den gamle tabel og CSS er slettet. |
| `app/components/shell/nav.ts` | "Product alerts" lige under Overview; Wasted spend er ude af Ads-gruppen. |
| `docs/redesign/GUIDELINES.md` | Menubeskrivelsen er opdateret. |
| `scripts/check-product-alerts.ts` | Læser reglerne mod rigtige feeds (kun læsning). |

## Fanerne og reglerne

Alle lister følger feedets niveau (Settings: pr. variant eller pr. produkt). En vare med flere vare-ID'er (ét pr. land) lægges sammen til én række; Lost visibility er dog pr. vare-ID. I et produktfeed bedømmes hele produktet (lager, pris), også når vare-ID'et indeholder et variant-ID.

Hvis Google Ads-data stopper mere end 3 dage før i går (sync slået fra eller fejler), venter Lost visibility, Never shown og New, slow start på næste sync; ellers ville alle varer ligne, at Google holdt op med at vise dem. De tre andre faner skriver, hvor dataene stopper.

| Fane | Regel |
|---|---|
| Lost visibility | Sidste 14 dage mod de 14 før, til og med i går. Mindst 100 visninger før. Gone = under 5 % tilbage. Dropping = mindst −50 % og mindst 25 procentpoint værre end hele feedet. Vare-ID'er, der ikke matcher et produkt i shoppen, tælles i fodnoten, ikke i listen. "What we know" viser kun nuværende fakta: ikke aktiv i Shopify, taget ud af en regel, udsolgt, ny AI-titel i perioden. Ellers "Check Merchant Center". |
| Running out | Annoncekroner de sidste 14 dage og lager til 14 dage eller mindre ved det nuværende salgstempo (rød ved 7). Uden nok salg til et tempo (under 20 stk. på 90 dage): med 3 eller færre på lager og mindst ét salg i perioden. Lager, der ikke spores eller kan oversælges, er udeladt. |
| Never shown | I feedet, på lager, udgivet for mindst 30 dage siden, 0 visninger de sidste 30 dage. Kræver 30 dages Ads-data. Tjekker stregkode (GTIN-kontrolciffer) og billeder under Googles minimum på 100 × 100 px. "Last shown" ser op til 180 dage tilbage og viser "—", hvis opslaget fejler (siden fejler ikke). |
| New, slow start | Udgivet for 7 til 30 dage siden, på lager, med færre visninger end halvdelen af en typisk ny vare i feedet (medianen), højst 50. Med under 5 nye varer gælder 50. Varer udgivet før Ads-dataene starter, springes over. |
| Low margin | Annoncekroner de sidste 30 dage og dækningsgrad under 30 % (rød under 20 %). Pris ex moms og kostpris fra Shopify, samme grundlag som marginkolonnen på Performance; i et produktfeed gennemsnittet over varianter med kostpris. Break-even ROAS, break-even CPC og profit efter annoncer. Returer indgår ikke (Kenneth 2/12). |
| Wasted spend | Sidste 30 dage, pr. vare: udsolgt nu, ingen omsætning, eller (med en bruttoavance-handling) bruttoavance under annoncekroner. Samme tre regler som den gamle side, nu pr. vare. Den gamle sides periodevælger og forslagskort er væk, som på canvasset. |

## Kalibrering 2/12

Kørt mod de tre feeds med Google Ads. Antal rækker efter justeringen:

| Feed | Lost | Running out | Never shown | New, slow | Low margin | Wasted |
|---|---|---|---|---|---|---|
| Primært produktfeed til DK (kaffe, produktfeed) | 4 | 3 | 49 | 0 | 7 | 10 |
| Tysk - BWH (vin, enkeltflasker) | 1 | 79 | 115 | 48 | blokeret | blokeret |
| Google Shopping · DK (vin) | 0 | 0 | 404 | 18 | 0 | 0 |

Justeret 2/12:

- Lost visibility listede 80 "Unknown item" på Google Shopping · DK og 25 på BWH (vare-ID'er uden produkt i shoppen). De står nu i fodnoten.
- Running out listede 345 enkeltflasker på BWH, der aldrig havde solgt. Nu kræves mindst ét salg: 79.
- New, slow start listede 140 af 157 nye varer på BWH (en typisk ny vare har 7 visninger). Grænsen følger nu feedets typiske nye vare: 48.

Åbne punkter til Kenneth:

- **Running out på BWH:** 79 varer med 1 til 2 flasker og 1 til 7 kr. i annoncekroner. Bør der være en minimumsgrænse for annoncekroner?
- **Google Shopping · DK:** 6.342 kr. i annoncekroner på 30 dage gik til vare-ID'er, der ikke matcher et produkt i shoppen, og hele feedet faldt 90 % i visninger. Det ligner et ID-mønster, der ikke passer, eller en konto, der også viser en anden shops varer. Bør tjekkes uafhængigt af denne side.
- **BWH Never shown:** 114 af 115 har en stregkode, der fejler GTIN-kontrollen. Det er sikkert interne varenumre, ikke GTIN'er. Teksten siger kun, at kontrolcifret fejler.
- **Low margin og Wasted spend er blokeret på BWH,** fordi der ikke er valgt en omsætningshandling på Performance.

## Ikke med endnu

- ~~Rødt tal i menuen~~ og ~~datoer for lager og regler~~: bygget 3/12 (se øverst).
- **Datoer for Shopify-status og custom labels.** Appen gemmer ikke, hvornår en Shopify-status eller et custom label ændrede sig. Performance-labels kommer ikke ind i feedet i dag, så "Moved to the custom label" kan ikke ske endnu.
- **Merchant Center-faner** (Disapproved, Limited, Pending). Venter på en Merchant Center-forbindelse (Kenneth 2/12).

## Afvigelse fra husstandarden

Projektet bruger Supabase og server components i stedet for Prisma, Clerk og TanStack Query. Product alerts følger projektet.
