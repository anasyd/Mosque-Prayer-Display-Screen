import { parseGeminiTimetableResponse } from "@/lib/timetableImport"
import { sheetsUpdatePrayerStartTimes } from "@/services/GoogleSheetsService"
import { TimetableImportPreview } from "@/types/TimetableImportType"

const GEMINI_API_KEY = process.env.GEMINI_API_KEY ?? ""
// Keep this configurable because Gemini model names and availability can change.
const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite"
const GEMINI_FALLBACK_MODELS = (process.env.GEMINI_FALLBACK_MODELS ?? "gemini-3.8-flash")
  .split(",")
  .map((model) => model.trim())
  .filter(Boolean)
const IMPORT_TIMEOUT_MS = 50_000
const MODEL_TIMEOUT_MS = 25_000
const GEMINI_HTTP_ERRORS: Record<number, string> = {
  404: "model unavailable",
  408: "timed out",
  429: "rate limit or quota reached",
  503: "temporarily overloaded",
  504: "timed out",
}

const GEMINI_PROMPT = `Read this prayer timetable image and return ONLY valid JSON.
Use the visible Gregorian date in each row as the source of truth. Do not infer or shift dates using Hijri dates.
Return this exact shape: {"sourceTitle":"optional title","rows":[{"date":"YYYY-MM-DD","times":{"fajr_start":"HH:mm","sunrise_start":"HH:mm","zuhr_start":"HH:mm","asr_first_start":"HH:mm","maghrib_start":"HH:mm","isha_start":"HH:mm"},"confidence":0.0,"notes":[]}]}
Times must be 24-hour HH:mm. Use null for an unreadable cell. Never include congregation or Jama'ah times.`

export async function extractTimetableFromImage(image: Buffer, mimeType: string): Promise<TimetableImportPreview> {
  if (!GEMINI_API_KEY) throw new Error("GEMINI_API_KEY has not been configured")
  // Google routes the older model ID to 3.8 Flash.
  const models = [...new Set([GEMINI_MODEL, ...GEMINI_FALLBACK_MODELS]
    .map((model) => model === "gemini-3.7-flash" ? "gemini-3.8-flash" : model))]
  const contents = [{ parts: [{ text: GEMINI_PROMPT }, { inlineData: { mimeType, data: image.toString("base64") } }] }]
  const failures: string[] = []
  const deadline = Date.now() + IMPORT_TIMEOUT_MS
  for (const model of models) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) break

    const signal = AbortSignal.timeout(Math.min(MODEL_TIMEOUT_MS, remaining))
    const generationConfig: { responseMimeType: string; thinkingConfig?: { thinkingLevel: string } } = {
      responseMimeType: "application/json",
    }
    if (["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite"].includes(model)) {
      generationConfig.thinkingConfig = { thinkingLevel: "LOW" }
    }

    let response: Response
    try {
      response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": GEMINI_API_KEY },
        body: JSON.stringify({ contents, generationConfig }),
        signal,
      })
    } catch {
      failures.push(`${model}: ${signal.aborted ? "timed out" : "could not connect"}`)
      continue
    }

    if (!response.ok) {
      if ([400, 401, 403].includes(response.status)) {
        throw new Error(`Gemini rejected the request for ${model} (HTTP ${response.status}). Check the Gemini API key, billing, and model configuration.`)
      }
      const reason = GEMINI_HTTP_ERRORS[response.status] ?? "request failed"
      failures.push(`${model}: ${reason} (HTTP ${response.status})`)
      continue
    }

    try {
      const payload = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }> }
      const text = payload.candidates?.[0]?.content?.parts?.filter((part) => !part.thought).map((part) => part.text ?? "").join("")
      if (text) {
        const preview = parseGeminiTimetableResponse(text)
        if (preview.changes.length) return preview
      }
    } catch {
      // Try the next model if this response could not be read.
    }
    failures.push(`${model}: ${signal.aborted ? "timed out" : "returned an unreadable timetable"}`)
  }

  const detail = failures.join("; ") || "The request timed out"
  throw new Error(`Gemini could not read the timetable. ${detail}. Please retry.`)
}

export async function applyTimetableChanges(preview: TimetableImportPreview) {
  if (preview.changes.length === 0) throw new Error("There are no valid timetable changes to apply")
  const updatedCells = await sheetsUpdatePrayerStartTimes(preview.changes)
  return { updatedCells, dates: new Set(preview.changes.map((change) => change.date)).size }
}
