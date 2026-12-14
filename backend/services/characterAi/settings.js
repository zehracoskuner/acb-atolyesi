import { createHash } from "node:crypto";

export const taskLimits = Object.freeze({ post: 3, interaction: 2 });
export const budgetDefaults = { limitCents: 500, bufferCents: 50 };
export const defaultModels = Object.freeze({
  initial: "gemini-4-hydrogen", chapter: "gemini-3.5-flash-lite", post: "gemini-3.8-flash", interaction: "gemini-4-hydrogen",
});

// Gemini Developer API standard text rates, USD per million tokens.
const standardRates = {
  "gemini-4-hydrogen": [1.50, 7.50, 0.075],
  "gemini-4-argon": [4, 20, 0.20],
  "gemini-3.5-flash-lite": [0.30, 2.50, 0.03],
  "gemini-3.8-flash": [1.50, 7.50, 0.15],
};
const caps = { initial: [900_000, 24_576], chapter: [145_000, 8192], post: [16_384, 2048], interaction: [18_432, 3072] };
const istanbul = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function characterClock(date) {
  const { year, month, day, hour, minute } = Object.fromEntries(istanbul.formatToParts(date).map(part => [part.type, part.value]));
  const civilDay = new Date(Date.UTC(+year, +month - 1, +day));
  const weekday = (civilDay.getUTCDay() + 6) % 7;
  civilDay.setUTCDate(civilDay.getUTCDate() - weekday);
  return { month: `${year}-${month}`, week: civilDay.toISOString().slice(0, 10), weekday, minute: +hour * 60 + +minute };
}

export function characterAiSettings(env = process.env) {
  const ids = [...new Set((env.CHARACTER_AI_PILOT_IDS || "").split(",").map(id => id.trim().toLowerCase()).filter(Boolean))];
  if (ids.length > 5 || ids.some(id => !/^[a-f0-9]{24}$/.test(id))) throw new Error("INVALID_CHARACTER_AI_PILOTS");
  return { enabled: env.CHARACTER_AI_ENABLED === "true", ids };
}

export function taskSettings(task, now, env = process.env) {
  const model = env[`CHARACTER_AI_${task.toUpperCase()}_MODEL`]?.trim() || defaultModels[task];
  // A new model can be configured along with its verified standard text rates.
  const configured = env[`CHARACTER_AI_${task.toUpperCase()}_RATES`]?.trim();
  const oldFlashRate = model === "gemini-3.8-flash" && now < new Date("2027-01-01T00:00:00Z");
  const values = configured ? configured.split(",").map(part => part.trim() ? Number(part) : NaN)
    : oldFlashRate ? [0.75, 3.75, 0.075] : standardRates[model];
  if (!/^gemini-[a-z0-9.-]+$/.test(model || "") || values?.length !== 3 ||
      values.some(value => !Number.isFinite(value) || value < 0 || value > 1000) ||
      values[0] === 0 || values[1] === 0 || values[2] > values[0]) throw new Error("INVALID_CHARACTER_AI_MODEL_RATES");
  const [input, output, cached] = values;
  const [maxInput, maxOutput] = caps[task];
  return { model, rates: { input, output, cached }, maxInput, maxOutput,
    thinkingLevel: (task === "post" || task === "interaction") && model in standardRates ? "LOW" : undefined };
}

export function socialSlot(profileId, task, windows, now) {
  const clock = characterClock(now);
  const today = (windows?.[task] || []).filter(window => window.day === clock.weekday);
  for (const { from, to } of today) {
    const key = `${task}:${profileId}:${clock.week}:${clock.weekday}`;
    const sample = createHash("sha256").update(key).digest().readUInt32BE();
    // Spread pilots across the window and leave time for a subsequent worker tick.
    const start = from + sample % Math.max(1, to - from - 20);
    if (clock.minute >= start && clock.minute < to) return { key, expiresAt: new Date(Math.floor(+now / 60_000) * 60_000 + (to - clock.minute) * 60_000) };
  }
  return null;
}
