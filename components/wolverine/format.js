// Display formatting only. Values arrive as exact decimal strings from the server;
// converting to Number here is for rendering and never feeds back into calculations.
export function money(value, currency = "USD") {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 2 }).format(n);
}
export const signClass = (value) => (Number(value) < 0 ? "text-loss" : Number(value) > 0 ? "text-gain" : "text-[#8A96A8]");
export const pct = (v) => (v === null || v === undefined ? "—" : `${v}%`);
export const when = (iso) => new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC";
export const day = (iso) => new Date(iso).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" });
