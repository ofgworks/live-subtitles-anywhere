import { describe, expect, it } from "vitest";
import { vocabularyCsv } from "./vocab-csv";

describe("vocabularyCsv", () => {
  it("starts with a UTF-8 BOM and preserves quotes, separators and line breaks", () => {
    const csv = vocabularyCsv(["kelime", "çeviri", "bağlam"], [['"hello"', "merhaba;", "Birinci satır\nİkinci satır"]]);
    expect([...new TextEncoder().encode(csv).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(csv).toBe('\uFEFF"kelime";"çeviri";"bağlam"\r\n"""hello""";"merhaba;";"Birinci satır\nİkinci satır"');
  });

  it("forces spreadsheet formula prefixes to be read as text, including after whitespace", () => {
    const csv = vocabularyCsv(["kelime", "çeviri", "bağlam"], [
      ["=2+2", "+123", "-123"],
      ["@SUM(A1)", "  =1", "good"]
    ]);
    expect(csv).toContain("\"'=2+2\";\"'+123\";\"'-123\"\r\n\"'@SUM(A1)\";\"'  =1\";\"good\"");
  });
});
