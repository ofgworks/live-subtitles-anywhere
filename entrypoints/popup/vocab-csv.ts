function csvField(value: string): string {
  const safe = /^[\s\uFEFF]*[=+@-]/u.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function vocabularyCsv(header: string[], rows: string[][]): string {
  return "\uFEFF" + [header, ...rows].map((row) => row.map(csvField).join(";")).join("\r\n");
}
