import type { Logger } from "./types";

export interface WorldConfig {
  weatherEnabled: boolean;
  location: string;
  holidaysEnabled: boolean;
}

export interface WeatherInfo {
  location: string;
  description: string;
  temperatureC: number;
  observedAt: string;
}

export interface HolidayInfo {
  name: string;
  date: string;
  daysUntil: number;
}

export interface WorldState {
  weather: WeatherInfo | null;
  holiday: HolidayInfo | null;
}

interface WeatherCacheEntry {
  fetchedAt: number;
  value: WeatherInfo | null;
}

const WEATHER_SUCCESS_TTL_MS = 15 * 60 * 1000;
const WEATHER_FAILURE_TTL_MS = 5 * 60 * 1000;
const WEATHER_TIMEOUT_MS = 3500;
const HOLIDAY_LOOKAHEAD_DAYS = 3;

const SOLAR_HOLIDAYS: Array<{ month: number; day: number; name: string }> = [
  { month: 1, day: 1, name: "元旦" },
  { month: 2, day: 14, name: "情人节" },
  { month: 3, day: 8, name: "妇女节" },
  { month: 5, day: 1, name: "劳动节" },
  { month: 5, day: 4, name: "青年节" },
  { month: 6, day: 1, name: "儿童节" },
  { month: 9, day: 10, name: "教师节" },
  { month: 10, day: 1, name: "国庆节" },
  { month: 10, day: 24, name: "程序员节" },
  { month: 12, day: 24, name: "平安夜" },
  { month: 12, day: 25, name: "圣诞节" },
];

// 农历节日公历日期速查表（2026-2028，已核对万年历）。超出年份自动退化为仅公历节日。
const LUNAR_HOLIDAYS: Record<string, string> = {
  "2026-02-16": "除夕",
  "2026-02-17": "春节",
  "2026-03-03": "元宵节",
  "2026-06-19": "端午节",
  "2026-08-19": "七夕",
  "2026-09-25": "中秋节",
  "2026-10-18": "重阳节",
  "2027-02-05": "除夕",
  "2027-02-06": "春节",
  "2027-02-20": "元宵节",
  "2027-06-09": "端午节",
  "2027-08-08": "七夕",
  "2027-09-15": "中秋节",
  "2027-10-08": "重阳节",
  "2028-01-25": "除夕",
  "2028-01-26": "春节",
  "2028-02-09": "元宵节",
  "2028-05-28": "端午节",
  "2028-08-26": "七夕",
  "2028-10-03": "中秋节",
  "2028-10-26": "重阳节",
};

const weatherCache = new Map<string, WeatherCacheEntry>();

function localDateKey(date: Date): string {
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function holidayNameForDate(date: Date): string | null {
  const lunar = LUNAR_HOLIDAYS[localDateKey(date)];
  if (lunar) return lunar;
  const solar = SOLAR_HOLIDAYS.find(
    (item) => item.month === date.getMonth() + 1 && item.day === date.getDate(),
  );
  return solar?.name ?? null;
}

export function resolveHoliday(now = new Date(), lookaheadDays = HOLIDAY_LOOKAHEAD_DAYS): HolidayInfo | null {
  for (let offset = 0; offset <= lookaheadDays; offset += 1) {
    const candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    const name = holidayNameForDate(candidate);
    if (name) {
      return { name, date: localDateKey(candidate), daysUntil: offset };
    }
  }
  return null;
}

interface WttrCondition {
  temp_C?: string;
  weatherDesc?: Array<{ value?: string }>;
  lang_zh?: Array<{ value?: string }>;
}

function parseWttrResponse(location: string, payload: unknown, observedAt: string): WeatherInfo | null {
  if (!payload || typeof payload !== "object") return null;
  const conditions = (payload as { current_condition?: WttrCondition[] }).current_condition;
  const current = Array.isArray(conditions) ? conditions[0] : undefined;
  if (!current) return null;
  const temperatureC = Number(current.temp_C);
  const description = current.lang_zh?.[0]?.value?.trim() || current.weatherDesc?.[0]?.value?.trim() || "";
  if (!Number.isFinite(temperatureC) || !description) return null;
  return { location, description, temperatureC, observedAt };
}

export interface FetchWeatherOptions {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  logger?: Pick<Logger, "warn">;
}

export async function fetchWeather(location: string, options: FetchWeatherOptions = {}): Promise<WeatherInfo | null> {
  const normalizedLocation = location.trim();
  if (!normalizedLocation) return null;
  const now = options.now ?? (() => new Date());
  const nowMs = now().getTime();
  const cached = weatherCache.get(normalizedLocation);
  if (cached) {
    const ttl = cached.value ? WEATHER_SUCCESS_TTL_MS : WEATHER_FAILURE_TTL_MS;
    if (nowMs - cached.fetchedAt < ttl) return cached.value;
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? WEATHER_TIMEOUT_MS);
  let value: WeatherInfo | null = null;
  try {
    const response = await fetchImpl(
      `https://wttr.in/${encodeURIComponent(normalizedLocation)}?format=j1&lang=zh`,
      { signal: controller.signal, headers: { "User-Agent": "xinmo-companion" } },
    );
    if (response.ok) {
      value = parseWttrResponse(normalizedLocation, await response.json(), now().toISOString());
    }
  } catch (error) {
    options.logger?.warn?.("天气查询失败，已跳过", {
      message: error instanceof Error ? error.message : String(error),
    });
  } finally {
    clearTimeout(timer);
  }
  weatherCache.set(normalizedLocation, { fetchedAt: nowMs, value });
  return value;
}

export interface ResolveWorldStateOptions extends FetchWeatherOptions {}

export async function resolveWorldState(
  config: WorldConfig,
  options: ResolveWorldStateOptions = {},
): Promise<WorldState> {
  const now = options.now ?? (() => new Date());
  const holiday = config.holidaysEnabled ? resolveHoliday(now()) : null;
  const weather = config.weatherEnabled && config.location.trim()
    ? await fetchWeather(config.location, options)
    : null;
  return { weather, holiday };
}

export function describeWorldState(state: WorldState): string {
  const parts: string[] = [];
  if (state.weather) {
    parts.push(`${state.weather.location} ${state.weather.description} ${Math.round(state.weather.temperatureC)}°C`);
  }
  if (state.holiday) {
    parts.push(state.holiday.daysUntil === 0 ? `今天是${state.holiday.name}` : `${state.holiday.daysUntil}天后是${state.holiday.name}`);
  }
  return parts.join("；");
}

export function buildWorldContextLine(state: WorldState): string | null {
  const summary = describeWorldState(state);
  if (!summary) return null;
  return `世界状态：${summary}。可自然融入问候、关心或自拍场景选择，不要生硬播报，也不要编造未提供的天气或节日。`;
}

export function __clearWeatherCacheForTests(): void {
  weatherCache.clear();
}
