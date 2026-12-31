const FORMULA_PREFIX = /^[\\s\\u0000-\\u001f]*[=+@-]/;

export function escapeCsvCell(value) {
  if (value === null || value === undefined) return '""';
  let text = String(value);
  // Spreadsheet applications may execute formula-like text on open.
  if (FORMULA_PREFIX.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function toCsv(rows) {
  return rows.map((row) => row.map(escapeCsvCell).join(",")).join("\r\n") + "\r\n";
}
