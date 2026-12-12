/** @jest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import TimetableImporter from "./TimetableImporter"

beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); jest.restoreAllMocks() })

it("retries saving the existing preview instead of extracting the image again", async () => {
  const preview = { changes: [{ date: "2026-10-23", times: { fajr_start: "05:30" } }], warnings: [] }
  global.fetch = jest.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => preview })
    .mockResolvedValueOnce({ ok: false, json: async () => ({ error: "Sheets unavailable" }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ updatedCells: 1, dates: 1 }) })
  render(<TimetableImporter />)
  fireEvent.change(screen.getByLabelText("Choose timetable image"), { target: { files: [new File(["image"], "timetable.png", { type: "image/png" })] } })
  fireEvent.click(await screen.findByRole("button", { name: "Apply to Google Sheet" }))
  fireEvent.click(await screen.findByRole("button", { name: "Retry saving" }))
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Updated 1"))
  expect((global.fetch as jest.Mock).mock.calls.map((call) => call[1].method)).toEqual(["POST", "PUT", "PUT"])
  expect((global.fetch as jest.Mock).mock.calls[2][1].body).toBe(JSON.stringify(preview))
})

const draftKey = "timetable-import-draft-v1"
const savedPreview = { changes: [{ date: "2026-10-23", times: { fajr_start: "05:30" } }], warnings: ["Check the source image"] }

it("flags the New Year jump and saves only selected dates after a reload", async () => {
  const changes = [
    { date: "2026-12-30", times: { asr_first_start: "14:01" } },
    { date: "2026-12-31", times: { asr_first_start: "14:02" } },
    { date: "2027-01-01", times: { asr_first_start: "14:33" } },
    { date: "2027-01-02", times: { asr_first_start: "14:34" } },
  ]
  localStorage.setItem(draftKey, JSON.stringify({ preview: { changes, warnings: [] }, fileName: "timetable.jpg" }))
  const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ updatedCells: 1, dates: 1 }) })
  global.fetch = fetchMock

  const view = render(<TimetableImporter />)
  expect(await screen.findByText(/Asr on 01\/01\/27 is 31 minutes later/)).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Exclude January 2027" }))
  expect(screen.queryByText(/31 minutes later/)).toBeNull()
  fireEvent.click(screen.getByRole("checkbox", { name: "Include 30/12/26" }))
  view.unmount()

  render(<TimetableImporter />)
  expect((await screen.findByRole<HTMLInputElement>("checkbox", { name: "Include 01/01/27" })).checked).toBe(false)
  fireEvent.click(screen.getByRole("checkbox", { name: "Include 31/12/26" }))
  const apply = screen.getByRole<HTMLButtonElement>("button", { name: "Apply to Google Sheet" })
  expect(apply.disabled).toBe(true)
  fireEvent.click(screen.getByRole("checkbox", { name: "Include 31/12/26" }))
  fireEvent.click(apply)
  await waitFor(() => expect(screen.getByText("Updated 1 start-time cells across 1 dates.")).toBeTruthy())
  expect(fetchMock.mock.calls[0][1].method).toBe("PUT")
  expect(JSON.parse(fetchMock.mock.calls[0][1].body).changes).toEqual([changes[1]])
})

it("shows the new filename and retries reading when an older draft is open", async () => {
  localStorage.setItem(draftKey, JSON.stringify({ preview: savedPreview, fileName: "saved.png" }))
  global.fetch = jest.fn()
    .mockResolvedValueOnce({ ok: false, json: async () => ({ error: "Gemini is overloaded" }) })
    .mockResolvedValueOnce({ ok: true, json: async () => savedPreview })
  render(<TimetableImporter />)
  await screen.findByText("saved.png")
  fireEvent.change(screen.getByLabelText("Choose timetable image"), { target: { files: [new File(["image"], "new.png", { type: "image/png" })] } })
  await screen.findByText("new.png")
  expect(screen.getByText("Saved preview from saved.png")).toBeTruthy()
  fireEvent.click(await screen.findByRole("button", { name: "Retry reading" }))
  await waitFor(() => expect(JSON.parse(localStorage.getItem(draftKey)!).fileName).toBe("new.png"))
  expect((global.fetch as jest.Mock).mock.calls.map((call) => call[1].method)).toEqual(["POST", "POST"])
})

it("restores a generated draft after leaving the page and retains it after a failed save", async () => {
  global.fetch = jest.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => savedPreview })
    .mockResolvedValueOnce({ ok: false, json: async () => ({ error: "Sheets unavailable" }) })
  const view = render(<TimetableImporter />)
  fireEvent.change(screen.getByLabelText("Choose timetable image"), { target: { files: [new File(["image"], "saved.png", { type: "image/png" })] } })
  await screen.findByRole("button", { name: "Apply to Google Sheet" })
  expect(JSON.parse(localStorage.getItem(draftKey)!).preview).toEqual(savedPreview)
  view.unmount()
  render(<TimetableImporter />)
  expect(await screen.findByText("saved.png")).toBeTruthy()
  expect(screen.getByText("05:30")).toBeTruthy()
  expect(screen.getByText("Check the source image")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Apply to Google Sheet" }))
  await screen.findByRole("button", { name: "Retry saving" })
  expect(localStorage.getItem(draftKey)).not.toBeNull()
  expect(global.fetch).toHaveBeenCalledTimes(2)
})

it("clears the browser draft after a successful save", async () => {
  localStorage.setItem(draftKey, JSON.stringify({ preview: savedPreview, fileName: "saved.png" }))
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ updatedCells: 1, dates: 1 }) })
  render(<TimetableImporter />)
  fireEvent.click(await screen.findByRole("button", { name: "Apply to Google Sheet" }))
  await waitFor(() => expect(localStorage.getItem(draftKey)).toBeNull())
  expect(screen.queryByRole("table")).toBeNull()
})

it("allows a saved draft to be discarded", async () => {
  localStorage.setItem(draftKey, JSON.stringify({ preview: savedPreview }))
  render(<TimetableImporter />)
  fireEvent.click(await screen.findByRole("button", { name: "Discard saved table" }))
  expect(localStorage.getItem(draftKey)).toBeNull()
  expect(screen.queryByRole("table")).toBeNull()
})

it("keeps extraction usable when browser storage is blocked", async () => {
  jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Blocked") })
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => savedPreview })
  render(<TimetableImporter />)
  fireEvent.change(screen.getByLabelText("Choose timetable image"), { target: { files: [new File(["image"], "saved.png", { type: "image/png" })] } })
  await screen.findByRole("button", { name: "Apply to Google Sheet" })
  expect(screen.getByRole("alert").textContent).toContain("Keep this page open")
})
