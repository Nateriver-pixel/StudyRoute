export type HolidayMap = Record<string, string>;

const CACHE_KEY = "studyroute_jp_holidays_v1";
const HOLIDAYS_API_URL = "https://holidays-jp.github.io/api/v1/date.json";
const CACHE_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7日

interface HolidayCachePayload {
  fetchedAt: number;
  data: HolidayMap;
}

export function getCachedHolidays(): HolidayMap {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<HolidayCachePayload>;
    if (parsed && typeof parsed.data === "object" && parsed.data !== null) {
      return parsed.data;
    }
    return {};
  } catch {
    return {};
  }
}

export async function fetchJapaneseHolidays(
  force = false,
): Promise<HolidayMap> {
  let cached: HolidayMap = {};
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<HolidayCachePayload>;
      if (parsed && typeof parsed.data === "object" && parsed.data !== null) {
        cached = parsed.data;
        if (
          !force &&
          typeof parsed.fetchedAt === "number" &&
          Date.now() - parsed.fetchedAt < CACHE_TTL_MS
        ) {
          return cached;
        }
      }
    }
  } catch {
    cached = {};
  }

  try {
    const res = await fetch(HOLIDAYS_API_URL);
    if (!res.ok) return cached;
    const json = (await res.json()) as unknown;
    if (!json || typeof json !== "object" || Array.isArray(json)) {
      return cached;
    }
    const normalized: HolidayMap = {};
    for (const [key, val] of Object.entries(json as Record<string, unknown>)) {
      if (typeof val === "string") {
        normalized[key] = val;
      }
    }
    try {
      const payload: HolidayCachePayload = {
        fetchedAt: Date.now(),
        data: normalized,
      };
      window.localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
    } catch {
      // localStorage 容量超過や利用不可時はメモリ返却のみ
    }
    return normalized;
  } catch {
    return cached;
  }
}
