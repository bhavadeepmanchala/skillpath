import { describe, it, expect } from "vitest"
import { resolveDistrictQueryParam } from "../district-plan-params"

const SAMPLE_DISTRICTS = [
  { districtId: 1, name: "Bengaluru Urban", state: "Karnataka", postings: 2500 },
  { districtId: 15, name: "Ahmedabad", state: "Gujarat", postings: 1800 },
  { districtId: 40, name: "Kancheepuram", state: "Tamil Nadu", postings: 400 },
]

describe("district-plan-params", () => {
  it("resolves valid positive numeric ?district= query param present in districts catalog", () => {
    expect(resolveDistrictQueryParam("15", SAMPLE_DISTRICTS)).toBe("15")
    expect(resolveDistrictQueryParam(" 1 ", SAMPLE_DISTRICTS)).toBe("1")
    expect(resolveDistrictQueryParam("40", SAMPLE_DISTRICTS)).toBe("40")
  })

  it("ignores missing, malformed, non-positive, or unknown ?district= values", () => {
    expect(resolveDistrictQueryParam(null, SAMPLE_DISTRICTS)).toBe("")
    expect(resolveDistrictQueryParam(undefined, SAMPLE_DISTRICTS)).toBe("")
    expect(resolveDistrictQueryParam("", SAMPLE_DISTRICTS)).toBe("")
    expect(resolveDistrictQueryParam("Bengaluru", SAMPLE_DISTRICTS)).toBe("")
    expect(resolveDistrictQueryParam("0", SAMPLE_DISTRICTS)).toBe("")
    expect(resolveDistrictQueryParam("-5", SAMPLE_DISTRICTS)).toBe("")
    expect(resolveDistrictQueryParam("15.5", SAMPLE_DISTRICTS)).toBe("")
    expect(resolveDistrictQueryParam("999", SAMPLE_DISTRICTS)).toBe("")
    expect(resolveDistrictQueryParam("15", [])).toBe("")
  })
})
