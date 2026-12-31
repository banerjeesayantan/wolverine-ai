import { describe, expect, it } from "vitest";
import { escapeCsvCell, toCsv } from "@/lib/corporate/csv";

describe("corporate CSV serialization", () => {
  it("quotes values and escapes embedded quotes", () => {
    expect(escapeCsvCell('Supplier "North"')).toBe('"Supplier ""North"""');
  });

  it.each(["=1+1", "+SUM(A1:A2)", "-1+2", "@cmd", "  =1+1", "\t=1+1"])(
    "neutralizes spreadsheet formula input %s",
    (value) => {
      expect(escapeCsvCell(value)[1]).toBe("'");
    },
  );

  it("serializes null values as empty cells and separates rows", () => {
    const csv = toCsv([["a", null], ["b", "c"]]);
    expect(csv).toContain('"a",""');
    expect(csv).toContain('"b","c"');
    expect(csv.endsWith("\r\n")).toBe(true);
  });
});
