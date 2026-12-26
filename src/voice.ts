const SARVAM_BASE = "https://api.sarvam.ai";

async function sarvamFetch(apiKey: string, path: string, init: RequestInit): Promise<unknown> {
  const res = await fetch(`${SARVAM_BASE}${path}`, {
    ...init,
    headers: { "api-subscription-key": apiKey, ...(init.headers ?? {}) },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`POST ${path} failed: ${res.status} ${body.slice(0, 500)}`);
  }
  return res.json();
}

export const INTENTS = [
  "credit",
  "payment",
  "correct",
  "query_udhaar",
  "query_stock",
  "statement",
  "stock_in",
  "stock_adjust",
  "summary",
  "chatter",
] as const;
export type Intent = (typeof INTENTS)[number];

export interface IntentResult {
  intent: Intent | "unknown";
  confidence: number;
}

const INTENT_CRITERIA: Record<Intent, string> = {
  credit: "a sale on credit or udhaar: the customer takes items and will pay later, or a partly-paid sale",
  payment: "the customer pays money toward their pending udhaar or settles part or all of a khata balance",
  correct: "the shopkeeper corrects or changes the last recorded entry, such as a wrong amount, wrong item, or wrong payment",
  query_udhaar: "asking how much udhaar or pending balance a customer owes, or the total udhaar pending",
  query_stock: "asking how much stock is available for an item, or for all items",
  statement: "asking for a customer's ledger or recent entries and history",
  stock_in: "new stock has arrived or is being added for an item, possibly with a purchase price",
  stock_adjust: "the stock count of an item needs to be reduced, increased, or corrected without a sale (damage, wastage, recount)",
  summary: "asking for today's summary: entries, sales, cash received, udhaar, or payments",
  chatter: "greeting, thanks, chit-chat, or unclear/not about shop records",
};

function isIntent(value: string): value is Intent {
  return (INTENTS as readonly string[]).includes(value);
}

export async function classifyIntent(apiKey: string, transcript: string): Promise<IntentResult> {
  try {
    const body = JSON.stringify({
      model: "sarvam-prism",
      state: transcript,
      questions: {
        intent: {
          type: "choice",
          instructions: "What does the shopkeeper want the billing assistant to do?",
          criteria: INTENT_CRITERIA,
        },
      },
    });
    const raw = await sarvamFetch(apiKey, "/v2/systemone", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    const answers = (raw as { answers?: Record<string, unknown> } | null)?.answers;
    const answer = answers?.["intent"] as { choice?: unknown; confidence?: unknown; probabilities?: unknown } | undefined;
    if (!answer || typeof answer.choice !== "string") {
      throw new Error("missing intent answer");
    }
    const choice = answer.choice;
    const confidence = typeof answer.confidence === "number" && Number.isFinite(answer.confidence) ? answer.confidence : 0;
    return { intent: isIntent(choice) ? choice : "unknown", confidence };
  } catch (error) {
    console.warn("intent_router_failed", error instanceof Error ? error.message : String(error));
    return { intent: "unknown", confidence: 0 };
  }
}

interface TtsVoice {
  code: string;
  model: string;
  speaker: string;
}

const VOICES: Record<string, TtsVoice> = {
  "en-IN": { code: "en-IN", model: "bulbul:v4-flash", speaker: "shubh_enhi_ads" },
  "hi-IN": { code: "hi-IN", model: "bulbul:v4-flash", speaker: "ishita_hi_ads" },
  "bn-IN": { code: "bn-IN", model: "bulbul:v3", speaker: "ishita" },
  "gu-IN": { code: "gu-IN", model: "bulbul:v3", speaker: "ishita" },
  "kn-IN": { code: "kn-IN", model: "bulbul:v3", speaker: "ishita" },
  "ml-IN": { code: "ml-IN", model: "bulbul:v3", speaker: "ishita" },
  "mr-IN": { code: "mr-IN", model: "bulbul:v3", speaker: "ishita" },
  "pa-IN": { code: "pa-IN", model: "bulbul:v3", speaker: "ishita" },
  "ta-IN": { code: "ta-IN", model: "bulbul:v3", speaker: "ishita" },
  "te-IN": { code: "te-IN", model: "bulbul:v3", speaker: "ishita" },
  "od-IN": { code: "od-IN", model: "bulbul:v3", speaker: "ishita" },
};

export function ttsLanguage(languageCode: string | null): TtsVoice {
  const code = languageCode === "or-IN" ? "od-IN" : languageCode;
  const voice = code !== null ? VOICES[code] : undefined;
  const fallback = VOICES["en-IN"]!;
  return voice ? { ...voice } : { ...fallback };
}

interface TtsResponse {
  audios?: unknown;
}

export async function tts(
  apiKey: string,
  text: string,
  languageCode: string | null,
): Promise<{ audioBase64: string; language: string }> {
  const voice = ttsLanguage(languageCode);
  const raw = await sarvamFetch(apiKey, "/text-to-speech", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      text,
      language_code: voice.code,
      speaker: voice.speaker,
      model: voice.model,
      output_audio_codec: "wav",
    }),
  });
  const audios = (raw as TtsResponse | null)?.audios;
  const first = Array.isArray(audios) ? audios[0] : undefined;
  if (typeof first !== "string" || first.length === 0) {
    throw new Error("text-to-speech returned no audio");
  }
  return { audioBase64: first, language: voice.code };
}

interface TranslateResponse {
  translated_text?: unknown;
}

export async function translateText(apiKey: string, text: string, targetLanguageCode: string): Promise<string> {
  const target = targetLanguageCode === "or-IN" ? "od-IN" : targetLanguageCode;
  if (target.startsWith("en")) return text;
  const raw = await sarvamFetch(apiKey, "/translate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      input: text,
      source_language_code: "en-IN",
      target_language_code: target,
      model: "mayura:v1",
      mode: "modern-colloquial",
    }),
  });
  const translated = (raw as TranslateResponse | null)?.translated_text;
  if (typeof translated !== "string" || translated.length === 0) {
    throw new Error("translate returned no translated_text");
  }
  return translated;
}

export async function synthesize(
  apiKey: string,
  text: string,
  languageCode: string | null,
): Promise<{ audioBase64: string; spokenText: string; language: string }> {
  let voice = ttsLanguage(languageCode);
  let spokenText = text;
  if (voice.code !== "en-IN") {
    try {
      spokenText = await translateText(apiKey, text, voice.code);
    } catch (error) {
      console.warn("translate_failed", error instanceof Error ? error.message : String(error));
      spokenText = text;
      voice = ttsLanguage("en-IN");
    }
  }
  const result = await tts(apiKey, spokenText, voice.code);
  return { audioBase64: result.audioBase64, spokenText, language: voice.code };
}
