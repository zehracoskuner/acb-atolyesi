const endpoint = "https://generativelanguage.googleapis.com/v1beta/models";
const categories = ["HARASSMENT", "HATE_SPEECH", "SEXUALLY_EXPLICIT", "DANGEROUS_CONTENT"];
export const characterGeminiKey = () => process.env.CHARACTER_AI_GEMINI_KEY || process.env.GEMINI_API_KEY;

export function geminiBody(request, settings) {
  return {
    systemInstruction: { parts: [{ text: request.system }] },
    contents: [{ role: "user", parts: [{ text: JSON.stringify(request.input) }] }],
    safetySettings: categories.map(category => ({ category: `HARM_CATEGORY_${category}`, threshold: "BLOCK_MEDIUM_AND_ABOVE" })),
    generationConfig: {
      candidateCount: 1, maxOutputTokens: settings.maxOutput, responseMimeType: "application/json",
      responseJsonSchema: request.schema,
      ...(settings.thinkingLevel ? { thinkingConfig: { thinkingLevel: settings.thinkingLevel } } : {}),
    },
  };
}

export function usageTokens(metadata) {
  if (!Number.isSafeInteger(metadata?.promptTokenCount) || metadata.promptTokenCount < 0) return null;
  const values = {
    inputTokens: metadata.promptTokenCount, outputTokens: metadata.candidatesTokenCount ?? 0,
    thinkingTokens: metadata.thoughtsTokenCount ?? 0, cachedTokens: metadata.cachedContentTokenCount ?? 0,
  };
  return Object.values(values).every(value => Number.isSafeInteger(value) && value >= 0) && values.cachedTokens <= values.inputTokens
    ? values : null;
}

export async function generateCharacterContent(model, body, { fetcher = fetch, key = characterGeminiKey() } = {}) {
  if (!key) return { tokens: null, error: "MISSING_CHARACTER_AI_KEY", sent: false };
  try {
    const response = await fetcher(`${endpoint}/${model}:generateContent`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(180_000),
      headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body: JSON.stringify(body),
    });
    const data = await response.json();
    const tokens = usageTokens(data.usageMetadata);
    if (!response.ok) return { tokens, error: `GEMINI_HTTP_${response.status}`, sent: true };
    const candidate = data.candidates?.[0];
    if (candidate?.finishReason !== "STOP") return { tokens, error: candidate?.finishReason === "MAX_TOKENS" ? "GEMINI_TRUNCATED" : "GEMINI_BLOCKED", sent: true };
    try {
      return { tokens, result: JSON.parse(candidate.content?.parts?.filter(part => !part.thought).map(part => part.text || "").join("")), sent: true };
    } catch {
      return { tokens, error: "GEMINI_INVALID_JSON", sent: true };
    }
  } catch {
    return { tokens: null, error: "GEMINI_NO_RESPONSE", sent: true };
  }
}
