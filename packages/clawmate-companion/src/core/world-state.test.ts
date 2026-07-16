import assert from "node:assert/strict";
import test from "node:test";
import {
  __clearWeatherCacheForTests,
  buildWorldContextLine,
  fetchWeather,
  resolveHoliday,
  resolveWorldState,
} from "./world-state";

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const WTTR_PAYLOAD = {
  current_condition: [
    { temp_C: "22", weatherDesc: [{ value: "Light rain" }], lang_zh: [{ value: "小雨" }] },
  ],
};

test("resolveHoliday matches lunar table dates and lookahead", () => {
  const springFestival = resolveHoliday(new Date(2026, 1, 17, 9, 0));
  assert.equal(springFestival?.name, "春节");
  assert.equal(springFestival?.daysUntil, 0);

  const beforeMidAutumn = resolveHoliday(new Date(2026, 8, 23, 9, 0));
  assert.equal(beforeMidAutumn?.name, "中秋节");
  assert.equal(beforeMidAutumn?.daysUntil, 2);

  const solar = resolveHoliday(new Date(2027, 9, 1, 9, 0));
  assert.equal(solar?.name, "国庆节");

  const ordinary = resolveHoliday(new Date(2026, 6, 14, 9, 0));
  assert.equal(ordinary, null);
});

test("fetchWeather parses wttr payload and caches results", async () => {
  __clearWeatherCacheForTests();
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return jsonResponse(WTTR_PAYLOAD);
  }) as unknown as typeof fetch;

  const first = await fetchWeather("Hangzhou", { fetchImpl, now: () => new Date("2026-07-14T10:00:00.000Z") });
  assert.equal(first?.description, "小雨");
  assert.equal(first?.temperatureC, 22);

  const cached = await fetchWeather("Hangzhou", { fetchImpl, now: () => new Date("2026-07-14T10:05:00.000Z") });
  assert.equal(cached?.description, "小雨");
  assert.equal(calls, 1);

  const refreshed = await fetchWeather("Hangzhou", { fetchImpl, now: () => new Date("2026-07-14T10:30:00.000Z") });
  assert.equal(refreshed?.description, "小雨");
  assert.equal(calls, 2);
});

test("fetchWeather degrades silently on provider failure", async () => {
  __clearWeatherCacheForTests();
  const fetchImpl = (async () => {
    throw new Error("network down");
  }) as unknown as typeof fetch;

  const result = await fetchWeather("Hangzhou", { fetchImpl });
  assert.equal(result, null);
});

test("resolveWorldState skips weather unless enabled with a location", async () => {
  __clearWeatherCacheForTests();
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return jsonResponse(WTTR_PAYLOAD);
  }) as unknown as typeof fetch;

  const disabled = await resolveWorldState(
    { weatherEnabled: false, location: "Hangzhou", holidaysEnabled: true },
    { fetchImpl, now: () => new Date(2026, 1, 17, 9, 0) },
  );
  assert.equal(disabled.weather, null);
  assert.equal(disabled.holiday?.name, "春节");
  assert.equal(calls, 0);

  const missingLocation = await resolveWorldState(
    { weatherEnabled: true, location: "", holidaysEnabled: false },
    { fetchImpl, now: () => new Date(2026, 1, 17, 9, 0) },
  );
  assert.equal(missingLocation.weather, null);
  assert.equal(missingLocation.holiday, null);
  assert.equal(calls, 0);

  const enabled = await resolveWorldState(
    { weatherEnabled: true, location: "Hangzhou", holidaysEnabled: true },
    { fetchImpl, now: () => new Date(2026, 1, 17, 9, 0) },
  );
  assert.equal(enabled.weather?.temperatureC, 22);
  assert.equal(calls, 1);
});

test("buildWorldContextLine renders a single compact line", () => {
  const line = buildWorldContextLine({
    weather: { location: "Hangzhou", description: "小雨", temperatureC: 21.6, observedAt: "2026-07-14T10:00:00.000Z" },
    holiday: { name: "七夕", date: "2026-08-19", daysUntil: 2 },
  });
  assert.match(line ?? "", /Hangzhou 小雨 22°C/);
  assert.match(line ?? "", /2天后是七夕/);

  assert.equal(buildWorldContextLine({ weather: null, holiday: null }), null);
});
