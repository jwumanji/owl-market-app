import { NextResponse } from "next/server";
import { cookies, type UnsafeUnwrappedCookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { isAllowedAdminEmail } from "@/lib/admin-auth";
import { gradeRank, type PsaCeiling } from "@/lib/centering-math";
import { createServiceClient } from "@/lib/supabase-server";
import { isMissingPostgrestRpcError } from "@/lib/supabase-rpc-errors";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const CENTERING_IMAGES_BUCKET = "centering-images";
const SIGNED_URL_TTL_SECONDS = 60 * 60;
const DEFAULT_SESSION_LIMIT = 50;
const MAX_SESSION_LIMIT = 200;
const FALLBACK_PAGE_SIZE = 1_000;
const HISTORY_RPC = "get_admin_centering_history_sessions";

type CenteringFace = "front" | "back";
type CeilingFilter = null | 55 | 60 | 999;

type MeasurementRow = {
  id: string;
  created_at: string | null;
  inventory_item_id: string | null;
  card_identity: string | null;
  face: CenteringFace | string | null;
  card_session_id: string | null;
  image_url: string | null;
  overlay_geometry: unknown;
  left_pct: string | number | null;
  right_pct: string | number | null;
  top_pct: string | number | null;
  bottom_pct: string | number | null;
  worst_axis: "leftRight" | "topBottom";
  worst_axis_max_pct: string | number | null;
  psa_ceiling: PsaCeiling;
  manual_adjustment: boolean | null;
};

type FacePayload = {
  id: string;
  face: CenteringFace;
  createdAt: string | null;
  imagePath: string | null;
  signedImageUrl: string | null;
  overlayGeometry: unknown;
  leftPct: number | null;
  rightPct: number | null;
  topPct: number | null;
  bottomPct: number | null;
  worstAxis: "leftRight" | "topBottom";
  worstAxisMaxPct: number | null;
  psaCeiling: PsaCeiling;
  manualAdjustment: boolean;
};

type SessionPayload = {
  id: string;
  cardSessionId: string | null;
  cardIdentity: string | null;
  createdAt: string | null;
  ceiling: PsaCeiling;
  manualAdjustment: boolean;
  front: FacePayload | null;
  back: FacePayload | null;
};

type HistoryIndexRow = {
  session_id: string;
  created_at: string | null;
  total_count: string | number | null;
};

const MEASUREMENT_SELECT =
  "id, created_at, inventory_item_id, card_identity, face, card_session_id, image_url, overlay_geometry, left_pct, right_pct, top_pct, bottom_pct, worst_axis, worst_axis_max_pct, psa_ceiling, manual_adjustment";

function createAuthClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new Error("Missing Supabase auth environment variables.");
  }

  const cookieStore = (cookies() as unknown as UnsafeUnwrappedCookies);
  return createServerClient(url, anonKey, {
    cookies: {
      get(name: string) {
        return cookieStore.get(name)?.value;
      },
      set(name: string, value: string, options) {
        cookieStore.set({ name, value, ...options });
      },
      remove(name: string, options) {
        cookieStore.set({ name, value: "", ...options });
      },
    },
  });
}

async function requireAdminUser() {
  const supabase = createAuthClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user || !isAllowedAdminEmail(user.email)) {
    return null;
  }

  return user;
}

function responseError(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

function numeric(value: string | number | null) {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function worseCeiling(a: PsaCeiling, b: PsaCeiling) {
  return gradeRank(a) <= gradeRank(b) ? a : b;
}

function sessionWorstMax(session: SessionPayload) {
  const values = [session.front?.worstAxisMaxPct, session.back?.worstAxisMaxPct]
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  return values.length > 0 ? Math.max(...values) : null;
}

function ceilingMatchesFilter(session: SessionPayload, filter: CeilingFilter) {
  if (filter === null) return true;
  const worstMax = sessionWorstMax(session);
  if (worstMax === null) return false;
  if (filter === 55) return worstMax <= 55;
  if (filter === 60) return worstMax <= 60;
  return worstMax > 60;
}

function parseCeilingFilter(value: string | null): CeilingFilter {
  if (value === "55") return 55;
  if (value === "60") return 60;
  if (value === "999") return 999;
  return null;
}

function isStoragePath(value: string) {
  return !/^https?:\/\//i.test(value);
}

function parseSessionLimit(value: string | null) {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed)) return DEFAULT_SESSION_LIMIT;
  return Math.min(MAX_SESSION_LIMIT, Math.max(1, parsed));
}

function parseOffset(value: string | null) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

function numberValue(value: string | number | null | undefined) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function signedUrlsForRows(
  supabase: ReturnType<typeof createServiceClient>,
  rows: MeasurementRow[]
) {
  const storagePaths = Array.from(
    new Set(
      rows
        .map((row) => row.image_url)
        .filter((path): path is string => Boolean(path && isStoragePath(path)))
    )
  );
  const urls = new Map<string, string | null>();

  for (const row of rows) {
    if (row.image_url && !isStoragePath(row.image_url)) {
      urls.set(row.image_url, row.image_url);
    }
  }

  if (storagePaths.length === 0) return urls;

  const { data, error } = await supabase.storage
    .from(CENTERING_IMAGES_BUCKET)
    .createSignedUrls(storagePaths, SIGNED_URL_TTL_SECONDS);

  if (error) {
    for (const path of storagePaths) urls.set(path, null);
    return urls;
  }

  for (const result of data ?? []) {
    if (result.path) urls.set(result.path, result.signedUrl ?? null);
  }
  return urls;
}

function facePayload(row: MeasurementRow, signedUrls: Map<string, string | null>): FacePayload {
  const face = row.face === "back" ? "back" : "front";

  return {
    id: row.id,
    face,
    createdAt: row.created_at,
    imagePath: row.image_url,
    signedImageUrl: row.image_url ? signedUrls.get(row.image_url) ?? null : null,
    overlayGeometry: row.overlay_geometry,
    leftPct: numeric(row.left_pct),
    rightPct: numeric(row.right_pct),
    topPct: numeric(row.top_pct),
    bottomPct: numeric(row.bottom_pct),
    worstAxis: row.worst_axis,
    worstAxisMaxPct: numeric(row.worst_axis_max_pct),
    psaCeiling: row.psa_ceiling,
    manualAdjustment: Boolean(row.manual_adjustment),
  };
}

function groupRows(rows: MeasurementRow[], signedUrls: Map<string, string | null>) {
  const groups = new Map<string, SessionPayload>();

  for (const row of rows) {
    const groupId = row.card_session_id ?? row.id;
    let group = groups.get(groupId);
    const face = facePayload(row, signedUrls);

    if (!group) {
      group = {
        id: groupId,
        cardSessionId: row.card_session_id,
        cardIdentity: row.card_identity,
        createdAt: row.created_at,
        ceiling: row.psa_ceiling,
        manualAdjustment: Boolean(row.manual_adjustment),
        front: null,
        back: null,
      };
      groups.set(groupId, group);
    }

    if (!group.cardIdentity && row.card_identity) group.cardIdentity = row.card_identity;
    if (!group.createdAt || (row.created_at && row.created_at > group.createdAt)) group.createdAt = row.created_at;
    group.ceiling = worseCeiling(group.ceiling, row.psa_ceiling);
    group.manualAdjustment = group.manualAdjustment || Boolean(row.manual_adjustment);

    if (face.face === "back") {
      group.back = face;
    } else {
      group.front = face;
    }
  }

  return Array.from(groups.values()).sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
}

async function loadFallbackRows(
  supabase: ReturnType<typeof createServiceClient>
) {
  const rows: MeasurementRow[] = [];

  for (let from = 0; ; from += FALLBACK_PAGE_SIZE) {
    const query = supabase
      .from("centering_measurements")
      .select(MEASUREMENT_SELECT)
      .is("inventory_item_id", null)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + FALLBACK_PAGE_SIZE - 1);

    const result = await query;
    if (result.error) return { rows: null, error: result.error };

    const page = (result.data ?? []) as MeasurementRow[];
    rows.push(...page);
    if (page.length < FALLBACK_PAGE_SIZE) break;
  }

  return { rows, error: null };
}

async function loadRowsForSessions(
  supabase: ReturnType<typeof createServiceClient>,
  sessionIds: string[]
) {
  if (sessionIds.length === 0) return { rows: [] as MeasurementRow[], error: null };

  const result = await supabase
    .from("centering_measurements")
    .select(MEASUREMENT_SELECT)
    .is("inventory_item_id", null)
    .or(`card_session_id.in.(${sessionIds.join(",")}),id.in.(${sessionIds.join(",")})`)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });

  return {
    rows: (result.data ?? []) as MeasurementRow[],
    error: result.error,
  };
}

export async function GET(request: Request) {
  let adminUser;
  try {
    adminUser = await requireAdminUser();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Authentication is not configured.";
    return responseError(message, 500);
  }

  if (!adminUser) {
    return responseError("Unauthorized", 401);
  }

  const url = new URL(request.url);
  const search = (url.searchParams.get("search") ?? "").trim().toLowerCase();
  const ceiling = parseCeilingFilter(url.searchParams.get("ceiling"));
  const limit = parseSessionLimit(url.searchParams.get("limit"));
  const offset = parseOffset(url.searchParams.get("offset"));
  const supabase = createServiceClient();
  const indexResult = await supabase.rpc(HISTORY_RPC, {
    p_search: search || null,
    p_ceiling: ceiling,
    p_limit: limit,
    p_offset: offset,
  });

  let rows: MeasurementRow[];
  let sessionIds: string[];
  let total: number;

  if (indexResult.error) {
    if (!isMissingPostgrestRpcError(indexResult.error, HISTORY_RPC)) {
      return responseError(indexResult.error.message, 500);
    }

    const fallback = await loadFallbackRows(supabase);
    if (fallback.error || !fallback.rows) {
      return responseError(fallback.error?.message ?? "Could not load history.", 500);
    }

    const matchedSessionIds = search
      ? new Set(
          fallback.rows
            .filter((row) => (row.card_identity ?? "").toLowerCase().includes(search))
            .map((row) => row.card_session_id ?? row.id)
        )
      : null;
    const searchableRows = matchedSessionIds
      ? fallback.rows.filter((row) => matchedSessionIds.has(row.card_session_id ?? row.id))
      : fallback.rows;
    const allSessions = groupRows(searchableRows, new Map())
      .filter((session) => ceilingMatchesFilter(session, ceiling));
    total = allSessions.length;
    sessionIds = allSessions.slice(offset, offset + limit).map((session) => session.id);
    const selected = new Set(sessionIds);
    rows = searchableRows.filter((row) => selected.has(row.card_session_id ?? row.id));
  } else {
    const indexRows = (indexResult.data ?? []) as HistoryIndexRow[];
    sessionIds = indexRows.map((row) => row.session_id);
    total = indexRows.length > 0 ? numberValue(indexRows[0].total_count) : 0;

    const selectedRows = await loadRowsForSessions(supabase, sessionIds);
    if (selectedRows.error) {
      return responseError(selectedRows.error.message, 500);
    }
    rows = selectedRows.rows;
  }

  const signedUrls = await signedUrlsForRows(supabase, rows);
  const sessionsById = new Map(groupRows(rows, signedUrls).map((session) => [session.id, session]));
  const sessions = sessionIds
    .map((sessionId) => sessionsById.get(sessionId))
    .filter((session): session is SessionPayload => Boolean(session));
  const nextOffset = offset + sessionIds.length;

  return NextResponse.json({
    rows: sessions,
    count: sessions.length,
    total,
    limit,
    offset,
    nextOffset,
    hasMore: nextOffset < total,
    filters: {
      search,
      ceiling,
    },
  });
}
