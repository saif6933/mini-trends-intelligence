// ==========================================================
// Mini Trends Intelligence System
// Keyword Files -> Real Pipeline Run (read-only check)
//
// Purpose: feed every keyword from the three keyword files
// (trends, viral, countries) into the REAL runIntelligencePipeline()
// and print a plain summary. It does not modify any file.
//
// Test-design choices (change later if needed):
//   - source      = "trend" | "viral" | "country"  (which file)
//   - signalType  = "Keyword" for all items
//   - category    = "General" for the country file (it has no categories)
//
// Run:
//   npx ts-node --project tsconfig.scripts.json script/runKeywordFilesRun.ts
// ==========================================================

import * as trendModule from "../lib/data/trend-keywords";
import { viralKeywords } from "../lib/data/viralKeywords";
import { countryKeywords } from "../lib/data/countryKeywords";
import {
  runIntelligencePipeline,
  PipelineInputItem,
} from "../lib/intelligence/pipelineIntegration";
import { processKeywordIdentity } from "../lib/intelligence/keywordIdentityEngine";
import { CANONICAL_ALIASES } from "../lib/data/canonicalAliases";
import { keywordCanonicalMap } from "../lib/data/keywordCanonicalMap";

type CategoryData = { visible?: string[]; more?: string[] };
type CountryCategoryMap = Record<string, Record<string, CategoryData>>;
type CountryOnlyMap = Record<string, { keywords: string[] }>;

const trendInfo = { exports: 0, countries: 0, onlyMain: 0 };

// ----------------------------------------------------------
// 1. Build input items from the three files
// ----------------------------------------------------------

function buildItems(): { items: PipelineInputItem[]; perSource: Record<string, number> } {
  const items: PipelineInputItem[] = [];
  const perSource: Record<string, number> = { trend: 0, viral: 0, country: 0 };

  const addCategoryFile = (data: CountryCategoryMap, source: "trend" | "viral") => {
    for (const [country, categories] of Object.entries(data)) {
      for (const [category, cat] of Object.entries(categories)) {
        const all = [...(cat.visible ?? []), ...(cat.more ?? [])];
        for (const rawKeyword of all) {
          items.push({
            rawKeyword,
            context: { country, category, source, signalType: "Keyword" },
          });
          perSource[source]++;
        }
      }
    }
  };

  // trend-keywords.ts keeps 5 countries in `trendKeywords` and the other
  // countries in separate exports (indiaTrends, chinaTrends, ...).
  // Merge every export so all countries are covered.
  const mergedTrend: CountryCategoryMap = {};
  for (const part of Object.values(trendModule)) {
    Object.assign(mergedTrend, part as unknown as CountryCategoryMap);
  }
  trendInfo.exports = Object.keys(trendModule).length;
  trendInfo.countries = Object.keys(mergedTrend).length;
  trendInfo.onlyMain = Object.keys(
    (trendModule as unknown as { trendKeywords: CountryCategoryMap }).trendKeywords
  ).length;
  addCategoryFile(mergedTrend, "trend");
  addCategoryFile(viralKeywords as unknown as CountryCategoryMap, "viral");

  for (const [country, block] of Object.entries(
    countryKeywords as unknown as CountryOnlyMap
  )) {
    for (const rawKeyword of block.keywords ?? []) {
      items.push({
        rawKeyword,
        context: { country, category: "General", source: "country", signalType: "Keyword" },
      });
      perSource.country++;
    }
  }

  return { items, perSource };
}

// ----------------------------------------------------------
// 2. Helpers
// ----------------------------------------------------------

const line = (s = "") => console.log(s);
const head = (s: string) => {
  line();
  line("==========================================");
  line(s);
  line("==========================================");
};
const mark = (ok: boolean) => (ok ? "PASS" : "CHECK");

// ----------------------------------------------------------
// 3. Main
// ----------------------------------------------------------

const started = Date.now();
const { items, perSource } = buildItems();

head("A. INPUT");
line(`Items built from files : ${items.length}`);
line(`  trend   : ${perSource.trend}`);
line(`  viral   : ${perSource.viral}`);
line(`  country : ${perSource.country}`);
line(`Trend file: ${trendInfo.exports} exports merged, ${trendInfo.countries} countries (the main "trendKeywords" export alone holds ${trendInfo.onlyMain})`);

// Data hygiene (read-only)
const emptyOnes = items.filter((i) => !i.rawKeyword || i.rawKeyword.trim() === "");
const untrimmed = items.filter((i) => i.rawKeyword !== i.rawKeyword.trim());
const seen = new Map<string, number>();
for (const i of items) {
  const k = [i.context?.source, i.context?.country, i.context?.category, i.rawKeyword.trim().toLowerCase()].join("|");
  seen.set(k, (seen.get(k) ?? 0) + 1);
}
const dupWithinList = Array.from(seen.values()).filter((n) => n > 1).length;
line(`Empty / blank keywords        : ${emptyOnes.length}`);
line(`Keywords with extra spaces    : ${untrimmed.length}`);
line(`Duplicates inside same list   : ${dupWithinList}`);
line(`Unique keyword strings        : ${new Set(items.map((i) => i.rawKeyword.trim().toLowerCase())).size}`);

// Per-item exception pre-check (finds WHICH item would break a batch)
head("B. PER-ITEM CRASH CHECK");
const failing: { raw: string; error: string }[] = [];
for (const item of items) {
  try {
    processKeywordIdentity(item.rawKeyword);
  } catch (e) {
    failing.push({ raw: String(item.rawKeyword), error: String(e) });
  }
}
line(`Items that throw an error : ${failing.length}  [${mark(failing.length === 0)}]`);
failing.slice(0, 10).forEach((f) => line(`  - "${f.raw}" -> ${f.error}`));

// Edge-case stress inputs (separate small runs)
head("C. EDGE-CASE INPUTS (each run alone)");
const edge: { label: string; value: unknown }[] = [
  { label: "empty string", value: "" },
  { label: "spaces only", value: "   " },
  { label: "5000 characters", value: "A".repeat(5000) },
  { label: "emoji", value: "🔥🔥" },
  { label: "null", value: null },
  { label: "undefined", value: undefined },
  { label: "number 123", value: 123 },
];
for (const e of edge) {
  try {
    const r = runIntelligencePipeline([{ rawKeyword: e.value as string }]);
    line(`  ${e.label.padEnd(16)} -> ran OK, entities=${r.summary.totalEntities}, invalid=${r.summary.invalidEntities}`);
  } catch (err) {
    line(`  ${e.label.padEnd(16)} -> THROWS: ${String(err).slice(0, 90)}`);
  }
}

// Full run (only items that did not throw)
const failSet = new Set(failing.map((f) => f.raw));
const good = items.filter((i) => !failSet.has(String(i.rawKeyword)));

head("D. FULL PIPELINE RUN");
let report: ReturnType<typeof runIntelligencePipeline> | null = null;
try {
  report = runIntelligencePipeline(good);
} catch (e) {
  line(`FULL RUN THREW AN ERROR: ${String(e)}  [CHECK]`);
}

if (report) {
  const s = report.summary;
  const listsTotal =
    report.canonicalEntities.length +
    report.aliasMerges.length +
    report.trueDuplicates.length +
    report.intentionalDuplicates.length +
    report.conflictDuplicates.length +
    report.unknownCandidates.length;

  line(`Items fed to pipeline     : ${good.length}`);
  line(`Entities produced         : ${s.totalEntities}`);
  line(`Total signals             : ${s.totalSignals}`);
  line(`Valid / Invalid entities  : ${s.validEntities} / ${s.invalidEntities}`);
  line();
  line("Classification counts:");
  line(`  Canonical Match       : ${report.canonicalEntities.length}`);
  line(`  Alias Duplicate       : ${report.aliasMerges.length}`);
  line(`  True Duplicate        : ${report.trueDuplicates.length}`);
  line(`  Intentional Duplicate : ${report.intentionalDuplicates.length}`);
  line(`  Conflict Duplicate    : ${report.conflictDuplicates.length}`);
  line(`  Unknown Entity        : ${report.unknownCandidates.length}`);

  head("E. CHECKS");
  line(`E1 Full run finished without crash          : ${mark(true)}`);
  line(`E2 Signals equal items fed (${s.totalSignals} vs ${good.length})        : ${mark(s.totalSignals === good.length)}`);
  line(`E3 Classification lists add up to entities  : ${mark(listsTotal === s.totalEntities)} (${listsTotal} vs ${s.totalEntities})`);
  line(`E4 Invalid verification results = 0         : ${mark(s.invalidEntities === 0)}`);
  line(`E5 Unknown entities = 0                     : ${mark(report.unknownCandidates.length === 0)}`);
  line(`E6 Items that throw = 0                     : ${mark(failing.length === 0)}`);

  const invalid = report.verificationResults.filter((v) => !v.verification.valid);
  if (invalid.length > 0) {
    line();
    line("Invalid entities (first 10):");
    invalid.slice(0, 10).forEach((v) =>
      line(`  - ${v.entityCanonical}: ${v.verification.issues.map((x) => x.code).join(", ")}`)
    );
  }

  // Biggest entity groups
  const all = [
    ...report.canonicalEntities,
    ...report.aliasMerges,
    ...report.trueDuplicates,
    ...report.intentionalDuplicates,
    ...report.conflictDuplicates,
    ...report.unknownCandidates,
  ];
  const top = [...all].sort((a, b) => b.signals.length - a.signals.length).slice(0, 8);
  head("F. LARGEST ENTITY GROUPS");
  top.forEach((e) => {
    const countries = new Set(e.signals.map((x) => x.country)).size;
    line(`  ${e.canonical.padEnd(32)} signals=${String(e.signals.length).padStart(3)} countries=${countries}  [${e.classification}]`);
  });
}

// Where canonical and normalizedKeyword differ (informational)
head("G. KEYWORDS WHERE canonical != normalizedKeyword");
const uniqueRaw = Array.from(new Set(good.map((i) => i.rawKeyword.trim())));
const diverge: string[] = [];
for (const raw of uniqueRaw) {
  const r = processKeywordIdentity(raw);
  if (r.normalizedKeyword.toLowerCase() !== r.canonical.toLowerCase()) {
    diverge.push(`${raw}  (canonical="${r.canonical}", normalized="${r.normalizedKeyword}")`);
  }
}
line(`Count: ${diverge.length}`);
diverge.slice(0, 40).forEach((d) => line(`  - ${d}`));

// ----------------------------------------------------------
// H. Dictionary recognition (REPORT ONLY)
// "Recognised" = the keyword (trimmed, case-insensitive) appears as a
// canonical name, alias or variant in either dictionary
// (canonicalAliases.ts or keywordCanonicalMap.ts).
// "Not yet recognised" does NOT mean wrong, invalid or rejected:
// it only means the dictionaries do not list that keyword yet.
// Nothing here rejects or changes any keyword.
// ----------------------------------------------------------
head("H. DICTIONARY RECOGNITION (report only, nothing is rejected)");
const knownTerms = new Set<string>();
for (const a of CANONICAL_ALIASES) {
  knownTerms.add(a.canonical.trim().toLowerCase());
  a.aliases.forEach((x) => knownTerms.add(x.trim().toLowerCase()));
}
for (const m of keywordCanonicalMap) {
  knownTerms.add(m.canonical.trim().toLowerCase());
  m.variants.forEach((x) => knownTerms.add(x.trim().toLowerCase()));
}
const uniqueBySource: Record<string, Set<string>> = {
  trend: new Set<string>(),
  viral: new Set<string>(),
  country: new Set<string>(),
};
const allUnique = new Set<string>();
for (const i of items) {
  const k = i.rawKeyword.trim().toLowerCase();
  allUnique.add(k);
  const src = i.context?.source ?? "";
  if (uniqueBySource[src]) uniqueBySource[src].add(k);
}
const pct = (a: number, b: number) => (b === 0 ? "0.0" : ((100 * a) / b).toFixed(1));
const countKnown = (s: Set<string>) => Array.from(s).filter((k) => knownTerms.has(k)).length;
const allKnown = countKnown(allUnique);
line(`Dictionaries: ${CANONICAL_ALIASES.length} alias entries + ${keywordCanonicalMap.length} canonical-map entries`);
line(`Unique keywords (all files) : ${allUnique.size}`);
line(`  recognised by a dictionary: ${allKnown} (${pct(allKnown, allUnique.size)}%)`);
line(`  not yet in a dictionary   : ${allUnique.size - allKnown} (${pct(allUnique.size - allKnown, allUnique.size)}%)`);
for (const src of ["trend", "viral", "country"]) {
  const s = uniqueBySource[src];
  const kn = countKnown(s);
  line(`  ${src.padEnd(8)} unique=${String(s.size).padStart(5)}  recognised=${String(kn).padStart(4)} (${pct(kn, s.size)}%)`);
}
line("Note: 'not yet in a dictionary' means coverage, not quality. A real new keyword is simply not listed yet.");

line();
line(`Finished in ${((Date.now() - started) / 1000).toFixed(1)} seconds.`);