// Lightweight public route and API timing audit for Moon Market.
//
// Examples:
//   node scripts/audit-public-performance.mjs --base-url=http://localhost:3003
//   node scripts/audit-public-performance.mjs --base-url=http://localhost:3003 --games=one-piece,riftbound,lorcana
//   node scripts/audit-public-performance.mjs --base-url=https://owl-market.vercel.app --repeat=3 --report=C:\tmp\owl-perf.md

import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";

const DEFAULT_BASE_URL = process.env.OWL_PERF_BASE_URL ?? "http://localhost:3003";
const BASE_URL = normalizeBaseUrl(readArg("--base-url") ?? DEFAULT_BASE_URL);
const GAME_ROUTE = readArg("--game-route") ?? "one-piece";
const GAME_QUERY_ARG = readArg("--game-query");
const GAME_QUERY = GAME_QUERY_ARG ?? "one_piece";
const GAMES_ARG = readArg("--games");
const REPORT_PATH = readArg("--report");
const REPEAT = parsePositiveInt(readArg("--repeat"), 1);
const WARMUPS = parseNonNegativeInt(readArg("--warmups"), 0);
const FAIL_SLOW_MS = parseNonNegativeInt(readArg("--fail-slow-ms"), 0);

const GAME_PROFILES = {
  "one-piece": {
    query: "one_piece",
    catalogSearch: "Luffy",
    pages: ["markets", "catalog", "rarities", "sets", "characters", "terminal/sealed"],
    characterApi: true,
  },
  riftbound: {
    query: "riftbound",
    catalogSearch: "Jinx",
    pages: ["markets", "catalog", "rarities", "sets", "champions", "languages", "sales"],
    characterApi: false,
  },
  lorcana: {
    query: "lorcana",
    catalogSearch: "Mickey",
    pages: ["markets", "catalog", "rarities", "sets", "characters", "franchises", "promos"],
    characterApi: true,
  },
};

function selectedGameProfiles() {
  if (!GAMES_ARG) {
    const known = GAME_PROFILES[GAME_ROUTE];
    return [{ route: GAME_ROUTE, ...(known ?? {
      pages: ["markets", "catalog", "rarities", "sets", "characters"],
      characterApi: true,
    }), query: GAME_QUERY_ARG ?? known?.query ?? GAME_QUERY }];
  }

  return GAMES_ARG.split(",").map((value) => value.trim()).filter(Boolean).map((route) => {
    const profile = GAME_PROFILES[route];
    if (!profile) {
      throw new Error(`Unknown game '${route}' in --games. Expected one-piece, riftbound, or lorcana.`);
    }
    return { route, ...profile };
  });
}

function endpointsForGames(profiles) {
  const pages = [["global", "home", "/"]];
  const apis = [];

  for (const profile of profiles) {
    pages.push([profile.route, "overview", `/games/${profile.route}`]);
    pages.push(...profile.pages.map((page) => [
      profile.route,
      page,
      `/games/${profile.route}/${page}`,
    ]));
    apis.push(
      [profile.route, "catalog", `/api/public/catalog?game=${profile.route}`],
      [
        profile.route,
        "catalog search",
        `/api/public/catalog?game=${profile.route}&q=${encodeURIComponent(profile.catalogSearch ?? "card")}`,
      ],
      [profile.route, "markets", `/api/markets?game=${profile.query}&limit=20`],
      [profile.route, "markets value", `/api/markets?game=${profile.query}&limit=20&sort=value`],
      [profile.route, "rarities", `/api/rarities?game=${profile.query}`],
      [profile.route, "sets", `/api/sets?game=${profile.query}`],
    );
    if (profile.characterApi) {
      apis.push([
        profile.route,
        "characters overview",
        `/api/characters?game=${profile.query}&view=overview`,
      ]);
    }
  }

  return { pages, apis };
}

function readArg(name) {
  const prefix = `${name}=`;
  const arg = process.argv.find((value) => value.startsWith(prefix));
  return arg ? arg.slice(prefix.length) : null;
}

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativeInt(value, fallback) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function normalizeBaseUrl(value) {
  try {
    return new URL(value).origin;
  } catch {
    throw new Error(`Invalid --base-url '${value}'.`);
  }
}

function endpointUrl(path) {
  return new URL(path, BASE_URL).toString();
}

function countMatches(value, pattern) {
  return value.match(pattern)?.length ?? 0;
}

function bytesFor(value) {
  return Buffer.byteLength(value, "utf8");
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

function formatMs(value) {
  return `${Math.round(value)}ms`;
}

function formatBytes(value) {
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(2)} MB`;
  if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${value} B`;
}

function mdTable(headers, rows) {
  const lines = [];
  lines.push(`| ${headers.join(" | ")} |`);
  lines.push(`| ${headers.map(() => "---").join(" | ")} |`);
  for (const row of rows) {
    lines.push(`| ${row.map((cell) => String(cell ?? "").replace(/\|/g, "\\|")).join(" | ")} |`);
  }
  return lines.join("\n");
}

async function fetchTimed(path, accept) {
  const url = endpointUrl(path);
  const start = performance.now();
  const response = await fetch(url, {
    headers: {
      accept,
      "user-agent": "MoonMarketPublicPerformanceAudit/1.0",
    },
  });
  const ttfbMs = performance.now() - start;
  const text = await response.text();
  return {
    body: text,
    bytes: bytesFor(text),
    cacheControl: response.headers.get("cache-control") ?? "",
    contentType: response.headers.get("content-type") ?? "",
    ms: performance.now() - start,
    ok: response.ok,
    status: response.status,
    ttfbMs,
    url,
  };
}

async function measureEndpoint(path, accept) {
  for (let i = 0; i < WARMUPS; i += 1) {
    await fetchTimed(path, accept).catch(() => null);
  }

  const samples = [];
  for (let i = 0; i < REPEAT; i += 1) {
    samples.push(await fetchTimed(path, accept));
  }

  const timings = samples.map((sample) => sample.ms);
  const ttfbTimings = samples.map((sample) => sample.ttfbMs);
  const representative = samples[samples.length - 1];
  return {
    ...representative,
    maxMs: Math.max(...timings),
    medianMs: median(timings),
    medianTtfbMs: median(ttfbTimings),
    minMs: Math.min(...timings),
    samples,
  };
}

function analyzePage(result) {
  const html = result.body;
  return {
    cacheControl: result.cacheControl,
    cardImageRefs: countMatches(html, /\/storage\/v1\/object\/public\/card-images\//g),
    highPriorityImages: countMatches(html, /fetchPriority="high"|fetchpriority="high"/g),
    imagePreloads: countMatches(html, /rel="preload"[^>]+as="image"/g),
    imgTags: countMatches(html, /<img\b/g),
    nextImageRefs: countMatches(html, /\/_next\/image/g),
    status: result.status,
  };
}

function analyzeApi(result) {
  let records = "";
  try {
    const parsed = JSON.parse(result.body);
    if (Array.isArray(parsed)) {
      records = String(parsed.length);
    } else if (parsed && typeof parsed === "object" && Array.isArray(parsed.cards)) {
      const total = Number.isFinite(parsed.totalCards) ? `/${parsed.totalCards}` : "";
      records = `${parsed.cards.length}${total}`;
    } else if (parsed && typeof parsed === "object") {
      records = String(Object.keys(parsed).length);
    }
  } catch {
    records = "non-json";
  }
  return {
    cacheControl: result.cacheControl,
    records,
    status: result.status,
  };
}

async function main() {
  const profiles = selectedGameProfiles();
  const endpoints = endpointsForGames(profiles);
  const pageRows = [];
  const apiRows = [];
  const failures = [];

  for (const [game, label, path] of endpoints.pages) {
    const result = await measureEndpoint(path, "text/html,application/xhtml+xml");
    const analysis = analyzePage(result);
    if (!result.ok) failures.push(`${game}/${label} returned ${result.status}`);
    if (FAIL_SLOW_MS > 0 && result.medianMs > FAIL_SLOW_MS) {
      failures.push(`${game}/${label} median ${formatMs(result.medianMs)} exceeded ${FAIL_SLOW_MS}ms`);
    }
    pageRows.push([
      game,
      label,
      analysis.status,
      formatMs(result.medianTtfbMs),
      formatMs(result.medianMs),
      formatMs(result.minMs),
      formatMs(result.maxMs),
      formatBytes(result.bytes),
      analysis.imgTags,
      analysis.cardImageRefs,
      analysis.nextImageRefs,
      analysis.imagePreloads,
      analysis.highPriorityImages,
      analysis.cacheControl || "-",
    ]);
  }

  for (const [game, label, path] of endpoints.apis) {
    const result = await measureEndpoint(path, "application/json");
    const analysis = analyzeApi(result);
    if (!result.ok) failures.push(`${game}/${label} returned ${result.status}`);
    if (FAIL_SLOW_MS > 0 && result.medianMs > FAIL_SLOW_MS) {
      failures.push(`${game}/${label} median ${formatMs(result.medianMs)} exceeded ${FAIL_SLOW_MS}ms`);
    }
    apiRows.push([
      game,
      label,
      analysis.status,
      formatMs(result.medianTtfbMs),
      formatMs(result.medianMs),
      formatMs(result.minMs),
      formatMs(result.maxMs),
      formatBytes(result.bytes),
      analysis.records,
      analysis.cacheControl || "-",
    ]);
  }

  const lines = [
    "# Moon Market Public Performance Audit",
    "",
    `Base URL: ${BASE_URL}`,
    `Games: ${profiles.map((profile) => `${profile.route} (${profile.query})`).join(", ")}`,
    `Repeat: ${REPEAT}`,
    `Warmups: ${WARMUPS}`,
    "",
    "## Pages",
    "",
    mdTable(
      ["Game", "Route", "Status", "TTFB p50", "Total p50", "Min", "Max", "HTML", "img", "card refs", "next image", "preloads", "high priority", "cache"],
      pageRows,
    ),
    "",
    "## APIs",
    "",
    mdTable(["Game", "Route", "Status", "TTFB p50", "Total p50", "Min", "Max", "Body", "Records/total", "cache"], apiRows),
    "",
  ];

  if (failures.length > 0) {
    lines.push("## Failures", "", ...failures.map((failure) => `- ${failure}`), "");
    process.exitCode = 1;
  }

  const output = lines.join("\n");
  console.log(output);

  if (REPORT_PATH) {
    fs.mkdirSync(path.dirname(path.resolve(REPORT_PATH)), { recursive: true });
    fs.writeFileSync(REPORT_PATH, output);
    console.log(`Wrote ${REPORT_PATH}`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
