"use client"

import { ChangeEvent, useEffect, useState } from "react"
import { findUnusualPrayerTimeChanges, parseGeminiTimetableResponse, PRAYER_START_COLUMNS } from "@/lib/timetableImport"
import { TimetableImportPreview } from "@/types/TimetableImportType"

const DRAFT_KEY = "timetable-import-draft-v1"

const monthFormatter = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })

function formatDisplayDate(date: string) {
  const [year, month, day] = date.split("-")
  return `${day}/${month}/${year.slice(-2)}`
}

export default function TimetableImporter() {
  const [preview, setPreview] = useState<TimetableImportPreview | null>(null)
  const [fileName, setFileName] = useState("")
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [excludedDates, setExcludedDates] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<{ action: "read" | "save"; message: string } | null>(null)

  const [storageWarning, setStorageWarning] = useState<string | null>(null)
  const selectedChanges = preview?.changes.filter(({ date }) => !excludedDates.includes(date)) ?? []
  const unusualChanges = findUnusualPrayerTimeChanges(preview?.changes ?? []).filter(({ date }) => !excludedDates.includes(date))
  const months = new Map<string, string[]>()
  for (const { date } of preview?.changes ?? []) {
    const month = date.slice(0, 7)
    const dates = months.get(month) ?? []
    dates.push(date)
    months.set(month, dates)
  }

  useEffect(() => {
    try {
      const raw = localStorage.getItem(DRAFT_KEY)
      if (!raw) return
      const draft = JSON.parse(raw)
      const restored = parseGeminiTimetableResponse(JSON.stringify(draft.preview))
      if (!restored.changes.length) return
      setPreview({ ...restored, warnings: Array.isArray(draft.preview.warnings) ? draft.preview.warnings.filter((warning: unknown) => typeof warning === "string") : restored.warnings })
      setFileName(typeof draft.fileName === "string" ? draft.fileName : "Saved timetable")
      const dates = new Set(restored.changes.map(({ date }) => date))
      if (Array.isArray(draft.excludedDates)) {
        setExcludedDates(draft.excludedDates.filter((date: unknown) => typeof date === "string" && dates.has(date)))
      }
      setMessage("Restored the unsaved timetable from this browser. Review it before applying.")
    } catch {
      setStorageWarning("The saved timetable could not be restored. Browser storage may be unavailable or the draft damaged.")
    }
  }, [])

  function clearDraft() {
    try {
      localStorage.removeItem(DRAFT_KEY)
      setStorageWarning(null)
    } catch {
      setStorageWarning("Could not clear the browser draft. It may reappear after refreshing.")
    }
    setPreview(null)
    setFileName("")
    setSelectedFile(null)
    setExcludedDates([])
  }

  function saveDraft(nextPreview: TimetableImportPreview, name: string, excluded: string[]) {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ preview: nextPreview, fileName: name, excludedDates: excluded }))
      setStorageWarning(null)
    } catch {
      setStorageWarning("Browser storage is unavailable or full. Keep this page open until the timetable is saved.")
    }
  }

  function toggleDates(dates: string[]) {
    if (!preview) return
    const include = dates.every((date) => excludedDates.includes(date))
    const next = include
      ? excludedDates.filter((date) => !dates.includes(date))
      : [...new Set([...excludedDates, ...dates])]
    setExcludedDates(next)
    if (error?.action === "save") setError(null)
    saveDraft(preview, fileName, next)
  }

  async function readTimetable(file: File) {
    setSelectedFile(file); setMessage(null); setError(null); setBusy(true)
    try {
      const body = new FormData(); body.append("image", file)
      const response = await fetch("/api/admin/timetable", { method: "POST", body })
      const data = await response.json().catch(() => null)
      if (!response.ok || !data) throw new Error(data?.error ?? "Could not read the image. Please retry.")
      setPreview(data)
      setFileName(file.name)
      setExcludedDates([])
      saveDraft(data, file.name, [])
    } catch (caught) { setError({ action: "read", message: caught instanceof Error ? caught.message : "Could not read the image" }) }
    finally { setBusy(false) }
  }

  async function handleUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (file) await readTimetable(file)
  }

  async function retryUpload() {
    if (selectedFile) await readTimetable(selectedFile)
  }

  async function applyChanges() {
    if (!preview || selectedChanges.length === 0) return
    setBusy(true); setError(null); setMessage(null)
    try {
      const response = await fetch("/api/admin/timetable", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...preview, changes: selectedChanges }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error ?? "Could not update the sheet")
      setMessage(`Updated ${data.updatedCells} start-time cells across ${data.dates} dates.`); clearDraft()
    } catch (caught) { setError({ action: "save", message: caught instanceof Error ? caught.message : "Could not update the sheet" }) }
    finally { setBusy(false) }
  }

  return (
    <section className="w-full max-w-5xl overflow-hidden rounded-3xl border border-slate-200 bg-[#f7faf8] shadow-[0_18px_55px_rgba(15,55,47,0.10)]">
      <div className="grid gap-8 bg-[#0c5a4b] px-6 py-8 text-white sm:px-8 lg:grid-cols-[1fr_auto] lg:items-end">
        <div><p className="mb-3 text-xs font-semibold uppercase tracking-[0.22em] text-emerald-200">Prayer timetable</p><h2 className="max-w-xl text-3xl font-semibold tracking-tight sm:text-4xl">Bring a printed timetable into the sheet.</h2><p className="mt-3 max-w-2xl text-sm leading-6 text-emerald-50/80">Upload a clear timetable image. Gemini will read the Gregorian dates and prayer start times, then wait for your approval before anything is changed.</p></div>
        <label className="inline-flex cursor-pointer items-center justify-center rounded-full bg-[#f4c95d] px-5 py-3 text-sm font-bold text-[#17352f] transition hover:bg-[#ffe08c] focus-within:outline focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-[#f4c95d]">{busy ? "Reading…" : "Choose timetable image"}<input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" onChange={handleUpload} disabled={busy} /></label>
      </div>
      <div className="px-6 py-6 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-5 text-sm"><span className="font-medium text-slate-800">{selectedFile?.name || fileName || "No image selected"}</span><span className="text-slate-500">Only start times are eligible for update.</span></div>
        {error && <div role="alert" className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800"><span>{error.message}</span><button type="button" onClick={error.action === "save" ? applyChanges : retryUpload} disabled={busy} className="rounded-full border border-red-300 px-4 py-2 font-semibold text-red-800 transition hover:bg-red-100 disabled:cursor-wait disabled:opacity-60">{error.action === "save" ? "Retry saving" : "Retry reading"}</button></div>}
        {storageWarning && <p role="alert" className="mt-5 text-sm text-amber-900">{storageWarning}</p>}
        {message && <p role="status" className="mt-5 rounded-2xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{message}</p>}
        {preview && selectedFile && fileName !== selectedFile.name && <p className="mt-5 text-sm text-slate-600">Saved preview from {fileName}</p>}
        {preview && (
          <div className="mt-6">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-700">Review before saving</p>
                <p className="mt-1 text-sm text-slate-600" aria-live="polite">
                  {selectedChanges.length} of {preview.changes.length} dates selected{preview.sourceTitle ? ` · ${preview.sourceTitle}` : ""}
                </p>
              </div>
              <button type="button" onClick={applyChanges} disabled={busy || !selectedChanges.length} className="rounded-full bg-[#0c5a4b] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#09483c] disabled:opacity-60">
                {busy ? "Saving…" : "Apply to Google Sheet"}
              </button>
            </div>
            <p className="mb-3 text-sm text-slate-600">Uncheck a date to skip it. The sheet stores times by month and day.</p>
            {months.size > 1 && (
              <div className="mb-4 flex flex-wrap gap-2">
                {[...months].map(([month, dates]) => (
                  <button key={month} type="button" onClick={() => toggleDates(dates)} disabled={busy} className="rounded-full border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-60">
                    {dates.every((date) => excludedDates.includes(date)) ? "Include" : "Exclude"} {monthFormatter.format(new Date(`${month}-01`))}
                  </button>
                ))}
              </div>
            )}
            {unusualChanges.length > 0 && (
              <div className="mb-4 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
                <p className="font-semibold">Double-check these time changes</p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {unusualChanges.map(({ date, previousDate, key, prayer, from, to, changeMinutes }) => (
                    <li key={`${date}-${key}`}>
                      {prayer} on {formatDisplayDate(date)} is {Math.abs(changeMinutes)} minutes {changeMinutes > 0 ? "later" : "earlier"} than on {formatDisplayDate(previousDate)} ({from} to {to}).
                    </li>
                  ))}
                </ul>
                <p className="mt-2">Check the printed times and the source app’s calculation settings before saving.</p>
              </div>
            )}
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
              <table className="min-w-[720px] w-full text-left text-sm">
                <thead className="bg-[#e7f0ed] text-xs uppercase tracking-[0.12em] text-[#315a52]">
                  <tr>
                    <th scope="col" className="px-3 py-3">Include</th>
                    <th scope="col" className="px-4 py-3">Date</th>
                    {PRAYER_START_COLUMNS.map(([, label]) => <th scope="col" key={label} className="px-3 py-3">{label}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preview.changes.map((change) => {
                    const dateLabel = formatDisplayDate(change.date)
                    const included = !excludedDates.includes(change.date)
                    return (
                      <tr key={change.date} className={included ? undefined : "bg-slate-50"}>
                        <td className="px-3 py-3">
                          <input type="checkbox" aria-label={`Include ${dateLabel}`} checked={included} onChange={() => toggleDates([change.date])} disabled={busy} className="h-4 w-4 accent-[#0c5a4b]" />
                        </td>
                        <th scope="row" className="whitespace-nowrap px-4 py-3 font-semibold text-slate-800">{dateLabel}</th>
                        {PRAYER_START_COLUMNS.map(([key]) => (
                          <td key={key} className={unusualChanges.some((warning) => warning.date === change.date && warning.key === key) ? "bg-amber-100 px-3 py-3 font-semibold text-amber-950" : "px-3 py-3 text-slate-600"}>
                            {change.times[key] ?? <span className="text-amber-600">—</span>}
                          </td>
                        ))}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {preview.warnings.length > 0 && (
              <div className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
                <p className="font-semibold">Review warnings</p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {preview.warnings.map((warning) => <li key={warning}>{warning}</li>)}
                </ul>
              </div>
            )}
            <button type="button" onClick={() => { clearDraft(); setMessage(null); setError(null) }} disabled={busy} className="mt-4 rounded-full border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-60">Discard saved table</button>
            <p className="mt-4 text-xs leading-5 text-slate-500">Unsaved tables are kept in this browser, including after logging out. Saving updates only the selected start times.</p>
          </div>
        )}
      </div>
    </section>
  )
}
