# FeedFlow redesign: guidelines

This is the reference for the redesign work on branch `feed-tool-gennemgang`. It is based on two sources:

- **The review recording.** `gennemgang feed tool kompara.mp4`, about 17 minutes, in Danish. It walks through the prototype next to the current tool and next to DataFeedWatch. A raw transcript is in [gennemgang-transcript.txt](gennemgang-transcript.txt).
- **The prototype artifact.** "FeedFlow redesign" at https://claude.ai/artifact/YP7hRmnWCD23TYQkcsYyaY. It is a clickable prototype with example data: the shop "Bottles With History" and the agency "Gamoba".

When the recording and the prototype disagree, the recording wins: it is the later review of the prototype. Points the recording left unclear are listed in §8 as open questions. Don't guess on those; ask.

The project's hard rules still apply. Shopify is read-only. Credentials are per project and encrypted. See `AGENTS.md`.

---

## 1. Scope decisions from the review

| Area | Decision |
|---|---|
| Overall | Implement the prototype's pages and elements in the feed tool, in the Kompara look (§5, replaced Design B + "Kobolt" on 27 Nov. 2026). The prototype has more elements than the tool has today. |
| **CSS** (Comparison Shopping Service) | **Postponed.** It depends on a partner agreement that isn't in place. Ignore all CSS UI: the page, the CSS chips on Feeds, CSS merchants, CSS steps and CSS add-ons. |
| **Master fields** | **Built (Nov. 2026).** Shop-level fields with logic, set up once under Shop › Master fields and used from Mapping (the type “Master field”, or `master:<key>` as a source) and in include/exclude rules. Table `master_fields` (migration 058); evaluated in `lib/mappingEval`. |
| Agency level | Wanted. It is really just a login or account with several users (see §2). The name "Agency" is a placeholder. |
| Shop level | Corresponds to today's **Project** (one Shopify connection). |
| Feed level | Changes. Feeds were Google-only, one per language. Now a feed is **market (country) × channel** (see §3). |
| AI Titles | Works today. Restyle only; no change to the logic or to the levels. |
| Products, Overview, Include/exclude, Preview | Same data as today, laid out the new way, with the additions listed in §4. |
| Mapping | Same logic, plus **lookup tables** and **extra formatting** (§4). |
| Labels | Restyle, with specific removals (§4). |
| Performance / Campaigns / Wasted spend | The Google Ads connection and its data already exist. Rearrange them into the new layout. |

---

## 2. Hierarchy and navigation

There are three levels, and the sidebar changes with the level.

```
Agency (account/login, several users)
  └─ Shop  (= today's Project, one Shopify connection; shows its markets)
       └─ Feed  (market × channel, e.g. 🇩🇪 Google Shopping)
```

**Agency level**
- Shows every shop the account has access to, in one table. Columns: Kunde, Adgang, Land, Plan, Feeds, Fejl. Leave out the CSS column for now.
- Stats sit in one card: Kunder, Feeds i alt, Fejl der kræver handling.
- Clicking a customer row opens that shop.
- **Agency users.** The agency manages its own users and must be able to add them. The current tool can't do this yet.
- **Plan parameters** must be controllable somewhere, such as the number of users and the packages or plans. *How* is undecided, so build it so the limits can be configured, not hard-coded.
- Monitoring, Connected companies and Partner levels exist in the prototype but weren't discussed. Treat them as later work.

**Shop level** (sidebar: "← Alle kunder", Feeds, General performance, Værktøjer ▸, Konto ▸). The Konto (Account) group is hidden until its pages are built (30 Nov. 2026): Company settings, Billing, Manage access and Notifications are placeholders today.
- There is a shop switcher at the top of the sidebar for moving between shops.
- **Feeds page:** one table with every feed, grouped by country or market. Each group row shows a flag, the country, the language, the product count in the shop, and **"+ Add new feed"**. A market with no feeds says "Ingen feeds i <land> endnu."
- **Add new feed:** choose the **channel type** (Google Shopping, Meta Catalog, Daisycon or Microsoft Ads) and connect it to a market. If the shop uses Shopify Markets, its markets are listed here.
- In the recording, the header button "Connect shop" was questioned on this page. The page's primary action is about feeds, not about connecting shops.
- **Per-country rules.** Some countries allow more channels or features than others; outside the EU, for example, there can be registration requirements. Build a rule table of channels or features × countries that can be extended later. Don't hard-code it in the UI.

**Feed level** (sidebar: "← Tilbage til shop", a feed card such as "🇩🇪 Google Shopping · Tysk · BWH", Overview, Product alerts, Products, **Opsætning ▸** Mapping / Inkludér / ekskludér / AI Titles / Labels / Preview & eksport, **Annoncer ▸** Performance / Campaigns, Settings). Wasted spend is a tab on Product alerts since 2 Dec. 2026 (docs/product-alerts/STATUS.md)
- The setup pages form a five-step flow. Each page ends with a step footer: "Trin X af 5 i opsætningen af feedet", a "Tilbage til …" button and a "Gem og videre til …" button.

**Global chrome**
- Breadcrumbs: `Gamoba › Shop › Page` at shop level, and `Shop › [🇩🇪 Google Shopping pill] › Page` at feed level.
- Top right: a feed status pill ("Feed kører", feed level only), plus search. There is no notification bell (removed 30 Nov. 2026): what needs a decision is flagged in the menu, below.
- **Flags in the menu** (decided 30 Nov. 2026): what needs a decision is flagged beside the page where it is dealt with, not on the bell. Red = an error or something missing (feed errors on Overview, unmapped required fields on Mapping, critical problems on Monitoring, a failing sync on Settings). Light blue = waits for you: saved changes that aren't in the generated feed yet (the refresh icon beside Mapping, Include / exclude, AI Titles, Labels or Settings and beside Overview, where "Generate feed" is; at shop level beside Feeds), and changes or access requests to approve. "Not in the feed yet" is read from the Activity log: a change logged after the feed's `generated_at` (`lib/unpublishedChanges.ts`).
- **User menu:** the avatar must be clickable and open a user/account menu, like Supabase's.
- Below 820px the sidebar collapses to a top pill nav.

---

## 3. Feed model change

| Before | After |
|---|---|
| A feed was Google Shopping only, one per language. | A feed is **one channel in one market**. |
| Only one type of feed. | The channel type is chosen when the feed is created: Google Shopping, Meta Catalog, Daisycon or Microsoft Ads. More can come later. |

There are now two choices under the feed level: the **market** and the **channel**. Rules for which channels are allowed in which markets come from the per-country table in §2.

---

## 4. Page-by-page notes (feed level)

**Overview.** An alternative to today's feed page, showing the same data laid out differently:
- One stats card: Varer i feed, Felter mappet, Ekskluderet, Advarsler.
- The feed URL box with "Kopiér link".
- A "Fejl og advarsler" list. Each issue is a clickable row that links to the affected products or to the field in mapping.

**Products.** The same as today, "bare meget pænere":
- Rows expand into three columns: Titel (I shoppen / I feedet), Værdier i feedet, and Metafelter fra shoppen. This lets you see the mapping result for that product.
- Filters and sorting.
- A **"Sync again"** button. **Show when the feed last synced.**

**Mapping.** The same logic as today. Fields are grouped; the Required group is open and the other groups are collapsed. Each field row has an icon, the field name, a type select, tokens, "Preview" and "+ Rule". There are two additions:
1. **Lookup table.** Take a source value, match it against a table, and output the mapped value: "if it matches this, insert that value". DataFeedWatch was shown as the reference; it lets you supply the table as a CSV or Google Sheet URL.
2. **Extra formatting.** Formatting steps that manipulate the data further, both on the incoming source value and on the output, so you can transform the data after fetching it.

Also on Mapping:
- The "Labels" mapping type in the prototype is unclear. It may be a leftover, so leave it out unless someone confirms it.
- **Live preview** has two modes: "Ét felt" (one field across random products) and "Én vare" (all mappings for one chosen product). It must be expandable, because there is much more data than fits.

**Inkludér / ekskludér.** Rules plus how many products each rule takes out. The top segment shows the included and excluded counts.

**AI Titles.** Keep the current functionality and restyle it in the five-step stepper (Buckets → Scope → Teach → Run → Test). The rule is unchanged: "Du godkender altid, før noget går live."

**Labels**
- Buckets form a **funnel**. They are checked top-down and the first match wins ("Tjekkes oppefra. Første match vinder."). Keep the lookback window.
- **Remove the "Niveau" select** (Pr. vare / Pr. variant) from Labels. The level is already chosen in feed Settings, and Labels should **inherit** it.
- **Custom label 0–4** must be a selector at the top of the page.
- **Remove the "Budstrategi" POAS/ROAS toggle** from Labels. It is chosen elsewhere (see §8).

**Performance / Campaigns / Wasted spend.** The Google Ads connection and its data already exist, so this is presentation work only. In Wasted spend, check which rules apply before redesigning it.

**Settings** (applies to this feed only)
- Kilde
- Tidsplan: generate the feed and fetch performance, each with a frequency and a time. This is also where **Niveau** is set.
- Google Ads-konto, linked per feed, with a campaign filter.
- Konverteringsmål: Omsætning and Profit.
- Settings that used to live elsewhere move to this level.

---

## 5. Visual system (chosen 27 Nov. 2026: the Kompara look)

The app uses the same colours and type as kompara.io, so customers meet the product the website shows. This replaced Design B + "Kobolt" (beige canvas, black buttons, peach active states). The look was drawn and approved on the design canvas "Kompara app redesign" (https://claude.ai/artifact/TjVjtkGM8wvNRJJoJ1Unyt).

The `feedflow-design` skill (`.claude/skills/feedflow-design/`) is the authoritative, detailed version of this section. Load it before any UI work. The screenshots in its `references/` folder show the page layouts from the earlier design, not the colours.

**In short**
- Light blue-grey ground `#f5f6fa`, white cards with a hairline border `#e3e6ee` and 16px radius.
- Inter for text, tables and numbers; Outfit 600 for headings and big figures. No monospace in the UI.
- Blue `#2743d6` for primary buttons and links. Light blue `#eef1fd` for the active menu item and selected states. Navy `#101736` for the one highlighted card on a page. Peach `#fff1ea` for AI.
- Status is a green check and plain text, never a coloured dot. Red labels only for things that need action. No uppercase labels.
- The Kompara logo (`public/kompara-logo.png`) in the sidebar and the mobile top bar.

## 6. Copy and tone

- **English only.** The app goes live in English from `feed-tool-gennemgang-en` (decided 2026-11-27). The Danish branch `feed-tool-gennemgang` is dropped; changes are no longer ported to it.
- In the Danish UI, feature and page names stay in English where the prototype uses English (Overview, Products, Mapping, AI Titles, Labels, Settings).
- Keep it plain, short and direct. Address the user as "du" or "I/jeres".
- No exclamation marks and no marketing language. Use concrete numbers.
- Each page's lede says why the page exists. Subtitles explain the why, for example "Tjekkes oppefra. Første match vinder."
- Empty states say what to do next, for example "Ingen varer matcher. Ryd søgning og filtre for at se alle."

---

## 7. What not to build now

- CSS, anywhere.
- The agency pages Connected companies and Partner levels, the "Spørg Flow" AI chat, and the Design A and C variants.
- The prototype's leftover "Labels" mapping type, unless someone confirms it.
- Anything that writes to Shopify. Product actions such as "Ekskludér fra feed" and "Skriv titel selv" only change FeedFlow's own feed data.

- The **campaign filter** in Settings and the **Plan column** on the agency dashboard. Both are in the prototype, but skipped for now (Nov. 2026).

---

## 7a. Status (Nov. 2026)

**Built:** the app shell (sidebar per level, breadcrumbs with the feed switcher, the "Feed running" status pill, search on ⌘K / Ctrl+K; the "Needs attention" bell was removed 30 Nov. 2026 in favour of flags in the menu), the Agency → Shop → Feed hierarchy, all feed pages from §4, the step footer on the five setup pages, the Mapping Live preview with "One field" and "One product", Master fields (shop level, used from Mapping and by Claude), agency Monitoring (feed quality per customer, critical errors, badge in the sidebar), flag emoji (with a font fallback on Windows) and the phone-width layout.

**Skipped for now:** the campaign filter in Settings and the Plan column on the agency dashboard (see §7).

**Still open:** the questions in §8.

---

## 8. Open questions (unclear in the recording)

1. **The POAS/ROAS toggle on Labels.** The recording says it should be removed because "det vælger man jo hernede", but it doesn't make clear where "hernede" is. It could be the Labels template setup ("Hvad byder I efter?") or the conversion goals in Settings.
2. ~~**Plan and user limits** at agency level.~~ **Answered (Nov. 2026).** They come from the plan the account subscribes to: `plans` holds the feed, shop, user and sync limits and the included SKUs, enforced in `lib/ops/limits.ts` for both the UI and Claude. Gamoba's platform admins keep the public plans, make custom plans per company, and keep the add-on catalogue that raises those limits (Admin). See `docs/billing-data-model.md`.
3. **The channel × country rule table.** What is the source of truth, and who keeps it up to date?
4. **"Labels" mapping type.** Drop it or keep it?
5. **Settings.** The recording refers to something "skubbet herind" from elsewhere, and to "Kali 2.0", which the transcription couldn't resolve. Confirm which settings move to feed level.
6. **The name for the "Agency" level.** It was described as a placeholder, with other words to come.
