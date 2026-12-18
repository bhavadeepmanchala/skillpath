import { describe, it, expect, vi, afterEach } from "vitest"
import { createValidation, ValidationApiError } from "../demand-api"

describe("createValidation", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("sends X-Employer-Key header when apiKey is provided", async () => {
    const payload = {
      id: 1,
      roleId: 1,
      skillId: 2,
      status: "CONFIRMED",
      note: null,
      confidence: 0.667,
    }
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => payload,
    })
    vi.stubGlobal("fetch", fetchMock)

    const result = await createValidation(
      { roleId: 1, skillId: 2, status: "CONFIRMED" },
      "  secret-key  "
    )
    expect(result).toEqual(payload)
    const [, init] = fetchMock.mock.calls[0]
    expect(init.headers).toEqual({
      "Content-Type": "application/json",
      "X-Employer-Key": "secret-key",
    })
  })

  it("parses status and Retry-After on 401, 429, and 503", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      headers: new Headers({ "Retry-After": "42" }),
      json: async () => ({ message: "Too many validation submissions" }),
    })
    vi.stubGlobal("fetch", fetchMock)

    await expect(
      createValidation({ roleId: 1, skillId: 2, status: "CONFIRMED" }, "k")
    ).rejects.toMatchObject({
      name: "ValidationApiError",
      status: 429,
      retryAfterSeconds: 42,
    })
  })
})
