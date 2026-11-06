# Freshroots Demand Planner

A small app that runs on your own computer, or online on Vercel (see section 10). Twice a week it reads the SAP export, cleans
the data, works out the numbers for every SKU, applies Raghav's rules (with Gemini as a
second opinion), and shows Raghav a review page. Only the lines he approves become draft
purchase orders, which can be sent to HubSpot as deals or downloaded as a CSV file.
**The app never places an order itself.**

On your own computer everything is free: Node.js, a few small open-source packages, and Gemini's free tier.

---

## 1. Start the app

**Windows:** double-click **`start.bat`**.
**Mac:** double-click **`start.command`** (or run `start.sh` from Terminal).

The first time, it installs what it needs (Node.js if missing, then the app's packages).
This takes a minute or two and needs the internet. After that it starts in a few seconds,
and your browser opens at **http://localhost:8420**.

Keep the black window open while you use the app. Closing it stops the app.
Automatic runs only happen while the app is open.

> If Windows asks "Do you want to allow this app?" the first time, click **Allow**. The app
> only listens on your own computer, not on the network.

## 2. Add your free Gemini key (optional, but recommended)

1. Go to **https://aistudio.google.com/apikey** and sign in with a Google account.
2. Click **Create API key** and copy it.
3. Open the file **`.env`** in this folder with Notepad (Mac: TextEdit). It is created
   the first time you start the app. If you can't see it, it may be hidden: on Windows,
   turn on "Hidden items" in File Explorer's View menu.
4. Paste the key after `GEMINI_API_KEY=` and save. Example: `GEMINI_API_KEY=AIzaSy...`

No restart is needed; the next run uses it. Without a key the app still works using the
rule checker only, and shows the red **"AI unavailable – rules only"** badge.

To change the Gemini model, edit `GEMINI_MODEL=` in the same file (default
`gemini-flash-latest`, which always points to Google's current free Flash model; Google retires older model names over time).

**How the app stays within the free limits:** it sends 25 SKUs per request, waits a few
seconds between requests, waits and retries when Google says "too many requests", and
saves every answer so the same data is never sent twice.

## 3. Using it (for Raghav)

| Page | What it is for |
|---|---|
| **Review** | The main page. A run brief at the top (what needs ordering, pausing or deciding, and how much is reviewed), a cleaning summary, then every SKU with its numbers, a 12-week trend line, flags and the recommended action. Click a row for full details, Gemini's reason next to the rule checker's, and the alternatives. Approve, change the quantity, or reject. |
| **Exceptions** | Items the system will not decide on its own (new launches, conflicting flags, sudden swings, unusual distributors, data problems, Gemini disagreeing with the rules). Each card says why you are needed. Pick an option and write a note. |
| **Purchase orders** | When every exception is decided, click **Create purchase orders**. Only approved lines are included, grouped by distributor. Then click **Send to HubSpot** to create each one as a deal in HubSpot (once HubSpot is connected, see section 12), or download the CSV. Decisions for that run are then locked. |
| **Runs & data** | Upload the SAP export files (drag and drop), and see every past run with its full cleaning log. |
| **Performance** | Approval and override rates, the most common override reasons, exceptions by type, Gemini-vs-rules mismatch rate, review time, data age, and business results against the old baseline. Upload monthly stockout and write-off figures here. Kill-criteria warnings show here and as a banner. |
| **Rules** | The current rules in plain words, the "to confirm with Raghav" list, and an editor for `rules.yaml`. |

**Old data is one decision, not hundreds.** If the whole stock file is older than
`inventory_max_age_days`, or the latest sales week ended more than `sales_max_age_days` before the
run (both in `settings.yaml`), the Review page shows one warning. Upload fresh files and run again,
or click **Accept for this run** and write a note. Purchase orders stay locked until one of the two.
A stock date that is old for only some SKUs is still an exception for those SKUs.

**Demo date.** The case export is a fixed snapshot (stock dated 19 Oct 2026, sales to W42), so
every run after that would warn that the data is old. `plan_as_of: "2026-10-22"` in
`settings.yaml` plans every run as of the export date instead of today; the header then shows
"Planned as of 22 Oct 2026 · demo date". **Set it to `""` for real use**, so runs use today's date.

**Faster exceptions.** **Accept the rule checker's answer** (Exceptions page) decides every open
exception the rule checker can answer, with one note recorded on each. Conflicting flags have no
rule answer, so they stay open. For an inactive or unknown distributor, **Order from a different
distributor** puts the SKU on an active distributor's purchase order.

**What changed since the last run.** The Review page lists every SKU whose answer differs from
the previous run (and marks it "changed" in the table), so a twice-weekly review starts with what
is new. The Cover column also shows days of stock, and turns amber within 15% of a limit.

**Test data.** `data/sap_export_with_tests/` is the case export plus five test SKUs, one for each
judgment case (new launch, sudden swing, inactive distributor, perishable overstock, conflicting
flags). Its README lists them. Upload the five files on **Runs & data** to try them.

**Zoho Inventory.** The case names Zoho Inventory as the purchasing system. **Download CSV for
Zoho** gives a file whose columns match Zoho's purchase order import; **Send to HubSpot** is the
connected alternative (section 12).

**Overrides need a reason.** Changing a quantity, rejecting, or choosing an alternative
cannot be saved without a short reason. These reasons record the judgment that the
rules don't cover.

**Keyboard shortcuts on the Review page:** `J`/`K` (or ↓/↑) next/previous row,
`Enter` details, `A` approve, `E` change quantity, `R` reject, `Esc` close,
`/` search, `?` list of shortcuts. `G` then `R`, `X`, `P` or `M` jumps to Review,
Exceptions, POs or Performance. `Ctrl K` (anywhere) searches pages, SKUs and actions.

**Run now:** the button at the top right runs immediately. Scheduled runs happen Monday
and Thursday at 07:00 (change in `settings.yaml`).

## 4. Using the real SAP export

Put the five export files in **`data/sap_export/`**, replacing the sample ones. They must keep
the same names and column headings:

`weekly_sales.csv`, `sku_master.csv`, `distributor_master.csv`, `current_inventory.csv`, `calendar.csv`

If a file is missing or has the wrong columns, the run stops with a plain message saying
which file and column. Other problems (duplicates, negative or blank sales, missing weeks,
unknown IDs, untidy IDs, stock data older than 7 days) are fixed and logged, or sent to
Raghav as a `DATA_ISSUE` exception when they can't be fixed safely.

Later, a `distributor_sales.csv` file (`SKU_ID, Distributor_ID, Week, Units_Sold`) can be
added to the same folder. The app will then also flag distributors whose latest week
swings sharply. Without it, only inactive or unknown distributors are flagged.

## 5. Changing Raghav's rules (`rules.yaml`)

Open **`rules.yaml`** in Notepad, or use the editor on the **Rules** page. Only change the
numbers and words after the colons. Every line has a note above it explaining what it does.
Changes apply from the next run. The Rules page refuses to save a file with a mistake in it,
and keeps the previous version as `rules.yaml.bak`.

Examples:
- Stockout limit from 6 to 5 weeks: `min_weeks_of_cover: 6` → `5` under `stockout_risk`.
- Festival uplift from 25% to 30%: `multiplier: 1.25` → `1.30` under `festival_uplift`.
- High-demand reorder from 1.5× to 2×: change `quantity_multiplier` for the
  `[STOCKOUT_RISK, HIGH_DEMAND]` and `[HIGH_DEMAND]` lines under `flag_combinations`.

App settings (schedule days and time, batch size, stock-age limit, PO grouping, baseline,
kill-criteria limits) are in **`settings.yaml`**. Changes to the schedule apply after the
app is restarted; the rest apply from the next run.

## 6. To confirm with Raghav

The brief left these open. They are set to sensible defaults, marked `TO CONFIRM` in
`rules.yaml`, and each can be changed there without touching code:

1. **"Average weekly sales" means the 12-week average.** (`average_weekly_sales: avg_12w`)
2. **Festival uplift** multiplies average weekly sales by 1.25 for the weeks-of-cover
   checks only. (`festival_uplift.multiplier`)
3. **The high-demand check compares raw sales**, with no festival uplift.
   (`high_demand.apply_festival_uplift: false`)
4. **How flags combine:**

   | Flags | Action |
   |---|---|
   | Stockout risk + high demand | Reorder immediately, 1.5× |
   | Stockout risk only | Reorder immediately, 1× |
   | High demand only | Reorder, 1.5× |
   | Overstock only | Pause (quantity 0) |
   | Overstock + high demand | Exception for Raghav |
   | No flags | No action |

5. **Sudden swing:** the latest week more than 40% away from the 4-week average is an
   exception. (`exceptions.sudden_swing_threshold: 0.40`)

Also worth confirming (data cleaning, in `settings.yaml` and the cleaning defaults):
stock data older than **7 days** is treated as out of date, and unknown SKU IDs and
out-of-date stock always go to Raghav rather than being fixed automatically when Gemini
is unavailable.

## 7. Where things are kept

| What | Where |
|---|---|
| All runs, cleaning changes, numbers, recommendations, decisions, override reasons, review times | `freshroots.db` (one SQLite database file; back it up by copying it) |
| Draft PO files (CSV) | `exports/` |
| Rules | `rules.yaml` |
| App settings | `settings.yaml` |
| Gemini key and model | `.env` |
| Online version's database address | `.env.vercel` (private; online settings live in Vercel) |
| Sample data / dirty test data | `data/sap_export/`, `data/test_dirty/` |

## 8. Tests

The acceptance tests from the brief are in `tests/`. To run them, open a terminal in this
folder and type `npm test`. You don't need them for everyday use. The dirty test data can
be rebuilt with `node scripts/make_dirty_data.js`.

## 9. If something goes wrong

- **The browser didn't open:** go to http://localhost:8420 yourself.
- **"The app could not be reached":** the black window was closed. Double-click the start file again.
- **"AI unavailable – rules only":** no key in `.env`, the key is wrong, or the free daily
  limit was reached. Hover over the badge to see which. The recommendations are still
  correct; they come from the rule checker.
- **A run failed:** Run history shows the reason in plain words (usually a missing file or column).

## 10. The online version (Vercel)

The same app also runs online at **https://freshroots-demand-planner-virid.vercel.app**, so
Raghav can use it from any browser. Differences from the version on your computer:

| | On your computer (start.bat) | Online (Vercel) |
|---|---|---|
| Sign-in | None | One shared password (APP_PASSWORD) |
| Database | `freshroots.db` file | Neon Postgres database "freshroots-demand-planner" |
| SAP export files | `data/sap_export/` folder | **Runs & data > drop the files on the upload box** (until then the built-in sample files are used) |
| Rules | `rules.yaml` file or Rules page | Rules page (saved in the database) |
| Schedule | While the app is open, from `settings.yaml` | Vercel Cron, Monday and Thursday 07:00 India time (`vercel.json`, written in UTC: `30 1 * * 1,4`) |
| Draft PO file | `exports/` folder and Download button | Download button |

**Long runs.** Vercel stops a single request after 5 minutes. A run that needs longer
saves its progress and carries on in a new request by itself; answers already received
from Gemini are reused, never asked again. The header shows progress such as
"Gemini forecast, batch 3 of 16".

**Secret settings** are kept in Vercel (Project > Settings > Environment Variables), never in
GitHub: `DATABASE_URL`, `APP_PASSWORD`, `CRON_SECRET`, `GEMINI_API_KEY`, `GEMINI_MODEL`.
To set or change them (for example a new password), open a terminal in this folder and run:

```
node scripts/setup-vercel-secrets.js
```

then deploy again (below). The database address is read from `.env.vercel`, a private file
that is not uploaded anywhere.

**Deploying a new version** after a code change, from this folder:

```
npx vercel deploy --prod
```

**Demo access.** For a demo account, the sign-in page can show the password in a
"Demo access" box (with a button that fills it in), so a visitor such as a reviewer can get in
without asking. It is switched on by the Vercel setting `DEMO_SHOW_PASSWORD=1`. While it is on,
**anyone with the link can sign in**, including pressing Send to HubSpot and starting runs. To
switch it off, remove `DEMO_SHOW_PASSWORD` in Vercel (Project > Settings > Environment
Variables) and deploy again; the box then disappears. Before real use, switch it off and choose
a new password with `node scripts/setup-vercel-secrets.js`.

**Vercel plan.** Vercel's free (Hobby) plan is for personal, non-commercial use. Ongoing
company use is meant for the paid Pro plan. The function limit (5 minutes per request) is
the same on both, and the app is built to work within it.

## 11. Still to connect (from the components map)

The planning loop works end to end today: export in, cleaning, rules + Gemini, Raghav's
review, draft POs out. These links are still manual or missing:

| Part | Today | To make it automatic |
|---|---|---|
| SAP export in | Someone uploads the 5 CSV files on **Runs & data** (or puts them in `data/sap_export/` on the computer version) | A scheduled SAP job that drops the files where the app can fetch them (shared drive, SFTP or email-to-storage). Needs SAP / IT access. |
| Purchase orders out | Built: **Send to HubSpot** creates one deal per purchase order. Needs the one-time connection in section 12 | Run `node scripts/setup-hubspot.js` once with a HubSpot super admin. |
| Distributor sell-through | Not used | `distributor_sales.csv` from distributors would sharpen forecasts; not in the brief's export yet. |
| Notifications | Raghav opens the site | Email or WhatsApp message when a run is ready or a kill-criteria warning appears (needs a sending service). |
| Business results | Monthly stockout and write-off figures typed or uploaded on **Performance** | A monthly finance export in the same CSV format. |
| Sign-in | One shared password | Individual accounts (so each decision records who made it) if more people than Raghav will review. |
| Hosting | Vercel Hobby plan, *.vercel.app address | Vercel Pro for company use, and a company address such as planner.freshroots.in. |
| Backups | Neon keeps a short restore window on the free plan | Turn on a longer history or a weekly database export. |
| Rules to confirm | Defaults in `rules.yaml` | Raghav confirms the list in section 6 (also shown on the **Rules** page). |
| Gemini limits | Free tier is enough for 15–50 SKUs | At ~400 SKUs a run makes many more calls; expect slower runs or a paid Gemini key. |

## 12. Connecting HubSpot

**Send to HubSpot** (Purchase orders page) creates each purchase order of a run in HubSpot as
a **deal**:

| Planner | HubSpot |
|---|---|
| Purchase order (one per distributor) | A deal named, for example, "DPO-2-001 · NutriFlow Distributors", in the pipeline and stage chosen at setup |
| Distributor | The company the deal is linked to |
| Each SKU and quantity | A line item on the deal, linked to the product with that SKU |
| Planner PO number | The deal property "Freshroots PO number" (created by the app) |

Procurement then takes the deal forward in HubSpot. Nothing goes to a distributor from this
app. The CSV download stays as a fallback.

**Before connecting,** make sure HubSpot has:
- each distributor as a **Company**, named as in `distributor_master.csv`;
- each SKU as a **Product** whose **SKU** field is the planner's code (SKU001, ...). If the
  product has a **Unit cost**, that is used as the line item price; otherwise HubSpot uses the
  product's price.

**One-time connection** (about 10 minutes, with a HubSpot super admin). In HubSpot create a
*service key* called "Freshroots planner" (Development > Keys > Service Keys; older accounts
use a private app under Settings > Integrations > Private Apps) with these scopes: `crm.objects.companies.read`, `crm.objects.deals.read`,
`crm.objects.deals.write`, `crm.objects.line_items.read`, `crm.objects.line_items.write`,
`crm.objects.products.read`, `crm.schemas.deals.read`, `crm.schemas.deals.write`. Then open
a terminal in this folder and run:

```
node scripts/setup-hubspot.js
```

Paste the service key when asked (it shows as `****`). The script checks it, lets you
choose the deal pipeline and the stage new purchase orders start in, saves the settings in
`.env` (this computer) and, if you agree, in Vercel, and redeploys the online version. The
key is never shown or uploaded to GitHub.

**How records are matched.** When names or codes in HubSpot differ, write them under
`hubspot:` in `settings.yaml`; a company can also be given by its HubSpot record ID:

```yaml
hubspot:
  companies:
    DIST001: "NutriFlow Distributors Pvt Ltd"
    DIST002: 18273645012
  products:
    SKU001: "FR-MANGO-200"
```

If anything cannot be matched, **nothing is sent** and the page lists what to fix.

**Never twice.** An order already sent shows "In HubSpot · deal ..." (a link to the deal) and is
not sent again. If a send was interrupted, clicking again sends only the rest, and a deal
HubSpot already has for that PO number is linked instead of duplicated.

**To disconnect,** remove the HUBSPOT_ settings from `.env` and from Vercel, and redeploy.

## 13. Components map

`docs/components-map.png` (and the editable `docs/components-map.svg`) shows who does what in
the system, by stage: trigger, input, context, processing, AI and output. `docs/components-map-simple.png`
is a one-page summary of the same flow for presentations. To change them, edit the
rows and boxes (DETAILED and SIMPLE) in `scripts/make-components-map.js`, then run:

```
node scripts/make-components-map.js
```

and make the PNG by opening the SVG in a browser, or with Edge:
`msedge --headless=new --window-size=1360,1770 --screenshot=docs\components-map.png docs\components-map.svg`
(use the full path to the SVG, as `file:///C:/...`).
