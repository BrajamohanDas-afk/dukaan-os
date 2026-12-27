const SARVAM_BASE = "https://api.sarvam.ai";

const SARVAM_TIMEOUT_MS = 15_000;

async function sarvamFetch(apiKey: string, path: string, init: RequestInit, timeoutMs = SARVAM_TIMEOUT_MS): Promise<unknown> {
  const res = await fetch(`${SARVAM_BASE}${path}`, {
    ...init,
    headers: { "api-subscription-key": apiKey, ...(init.headers ?? {}) },
    signal: init.signal ?? AbortSignal.timeout(timeoutMs),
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
  let lastError: unknown = null;
  // Read-only intent classification is safe to retry once; after this the
  // caller may write to SQLite and no retry is allowed.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const raw = await sarvamFetch(
        apiKey,
        "/v2/systemone",
        { method: "POST", headers: { "content-type": "application/json" }, body },
        8_000,
      );
      const answers = (raw as { answers?: Record<string, unknown> } | null)?.answers;
      const answer = answers?.["intent"] as { choice?: unknown; confidence?: unknown; probabilities?: unknown } | undefined;
      if (!answer || typeof answer.choice !== "string") {
        throw new Error("missing intent answer");
      }
      const choice = answer.choice;
      const confidence = typeof answer.confidence === "number" && Number.isFinite(answer.confidence) ? answer.confidence : 0;
      return { intent: isIntent(choice) ? choice : "unknown", confidence };
    } catch (error) {
      lastError = error;
    }
  }
  console.warn("intent_router_failed", lastError instanceof Error ? lastError.message : String(lastError));
  return { intent: "unknown", confidence: 0 };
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
  const raw = await sarvamFetch(
    apiKey,
    "/text-to-speech",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        text,
        language_code: voice.code,
        speaker: voice.speaker,
        model: voice.model,
        output_audio_codec: "wav",
      }),
    },
    20_000,
  );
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
  const raw = await sarvamFetch(
    apiKey,
    "/translate",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        input: text,
        source_language_code: "en-IN",
        target_language_code: target,
        model: "mayura:v1",
        mode: "modern-colloquial",
      }),
    },
    10_000,
  );
  const translated = (raw as TranslateResponse | null)?.translated_text;
  if (typeof translated !== "string" || translated.length === 0) {
    throw new Error("translate returned no translated_text");
  }
  return translated;
}

export const RESPONSE_LANGUAGE_CODES = [
  "en-IN",
  "hi-IN",
  "bn-IN",
  "gu-IN",
  "kn-IN",
  "ml-IN",
  "mr-IN",
  "pa-IN",
  "ta-IN",
  "te-IN",
  "or-IN",
] as const;

export type ResponseLanguageCode = (typeof RESPONSE_LANGUAGE_CODES)[number];

export function isResponseLanguage(value: string): value is ResponseLanguageCode {
  return (RESPONSE_LANGUAGE_CODES as readonly string[]).includes(value);
}

const NATIVE_SCRIPT_RANGES: ReadonlyArray<{
  code: ResponseLanguageCode;
  ranges: ReadonlyArray<readonly [number, number]>;
}> = [
  { code: "hi-IN", ranges: [[0x0900, 0x097f], [0xa8e0, 0xa8ff]] },
  { code: "bn-IN", ranges: [[0x0980, 0x09ff]] },
  { code: "pa-IN", ranges: [[0x0a00, 0x0a7f]] },
  { code: "gu-IN", ranges: [[0x0a80, 0x0aff]] },
  { code: "or-IN", ranges: [[0x0b00, 0x0b7f]] },
  { code: "ta-IN", ranges: [[0x0b80, 0x0bff]] },
  { code: "te-IN", ranges: [[0x0c00, 0x0c7f]] },
  { code: "kn-IN", ranges: [[0x0c80, 0x0cff]] },
  { code: "ml-IN", ranges: [[0x0d00, 0x0d7f]] },
];

function nativeScriptLanguage(transcript: string, detected: string | null): ResponseLanguageCode | null {
  for (const char of transcript) {
    const codePoint = char.codePointAt(0);
    if (codePoint === undefined) continue;
    // Danda and double danda are shared punctuation, not script evidence.
    if (codePoint === 0x0964 || codePoint === 0x0965) continue;
    for (const { code, ranges } of NATIVE_SCRIPT_RANGES) {
      for (const [lo, hi] of ranges) {
        if (codePoint >= lo && codePoint <= hi) {
          if (code === "hi-IN" && detected === "mr-IN") return "mr-IN";
          return code;
        }
      }
    }
  }
  return null;
}

// Function/verb markers only: Hindi nouns such as khata/udhaar/hisaab and English
// verbs such as add/purchase must not flip an English sentence to hi-IN.
const HINGLISH_MARKERS: Readonly<Record<string, true>> = {
  ke: true, ki: true, ka: true, ko: true, mein: true, se: true, aur: true,
  hai: true, hain: true, hua: true, hui: true, nahi: true, nahin: true,
  haan: true, ji: true, karo: true, kar: true, karna: true, kardo: true,
  likh: true, likho: true, likhna: true, de: true, deo: true, diya: true,
  diye: true, dii: true, dijiye: true, batao: true, bata: true, bataiye: true,
  kitna: true, kitne: true, kitni: true, kahan: true, bacha: true, bache: true,
  chahiye: true, lao: true, laao: true, daal: true, daalo: true, jod: true,
  jodo: true, bech: true, becha: true,
};

export function resolveResponseLanguage(
  transcript: string,
  sttLanguage: string | null,
  requested: string | null,
  sticky: string | null,
): string {
  const requestedCode = requested?.trim() ?? "";
  if (isResponseLanguage(requestedCode)) return requestedCode;

  const trimmed = transcript.trim();
  const stickyCode = sticky?.trim() ?? "";
  const stickySupported = isResponseLanguage(stickyCode);
  if (trimmed.length === 0) return stickySupported ? stickyCode : "en-IN";

  const native = nativeScriptLanguage(trimmed, sttLanguage);
  if (native !== null) return native;

  const short = trimmed.length <= 14 || trimmed.split(/\s+/).length <= 2;
  if (short && stickySupported) return stickyCode;

  const words = trimmed.toLowerCase().match(/[a-z]+/g) ?? [];
  for (const word of words) {
    if (HINGLISH_MARKERS[word] === true) return "hi-IN";
  }
  return "en-IN";
}

const DIGIT_ZEROES = [0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0x0660, 0x06f0];

export function numbersMatch(original: string, translated: string): boolean {
  const extract = (value: string): string[] => {
    let mapped = "";
    for (const char of value) {
      const codePoint = char.codePointAt(0) ?? 0;
      let textChar = char;
      for (const zero of DIGIT_ZEROES) {
        if (codePoint >= zero && codePoint <= zero + 9) {
          textChar = String(codePoint - zero);
          break;
        }
      }
      mapped += textChar;
    }
    const numbers = mapped.replace(/(?<=\d),(?=\d)/g, "").match(/\d+(?:\.\d+)?/g) ?? [];
    return numbers.map((number) => String(Number(number))).sort();
  };
  const before = extract(original);
  const after = extract(translated);
  return before.length === after.length && before.every((value, index) => value === after[index]);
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
      const translated = await translateText(apiKey, text, voice.code);
      if (numbersMatch(text, translated)) {
        spokenText = translated;
      } else {
        // Numbers changed in translation: speak the original English text.
        spokenText = text;
        voice = ttsLanguage("en-IN");
      }
    } catch (error) {
      console.warn("translate_failed", error instanceof Error ? error.message : String(error));
      spokenText = text;
      voice = ttsLanguage("en-IN");
    }
  }
  const result = await tts(apiKey, spokenText, voice.code);
  return { audioBase64: result.audioBase64, spokenText, language: voice.code };
}
