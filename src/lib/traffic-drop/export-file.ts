import type { DailyPoint } from "@/lib/gsc/daily";

// Reads the file Search Console gives when you click Export > Download CSV: a zip with one CSV per
// tab. Everything happens in the browser. Files are recognised by what they contain, not by name or
// header, since both follow the language of the owner's Search Console.

export class ExportError extends Error {}

export type SearchConsoleExport = {
  daily: DailyPoint[];
  /** The site's host name, from the pages listed in the export. */
  host: string | null;
};

const MAX_BYTES = 30_000_000;
const HOW = "In Search Console, open Performance > Search results, then Export > Download CSV.";

export async function readExport(files: File[]): Promise<SearchConsoleExport> {
  if (files.reduce((s, f) => s + f.size, 0) > MAX_BYTES) throw new ExportError(`This file is too big for a Search Console export. ${HOW}`);
  const texts: string[] = [];
  for (const file of files) {
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      throw new ExportError("We couldn't open this. If your computer unzipped the export into a folder, select the CSV files inside it.");
    }
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) texts.push(...(await unzipCsv(bytes)));
    else texts.push(new TextDecoder().decode(bytes));
  }
  return parseExport(texts);
}

export function parseExport(texts: string[]): SearchConsoleExport {
  let daily: DailyPoint[] | null = null;
  let host: string | null = null;
  for (const text of texts) {
    const rows = parseCsv(text);
    const body = rows.slice(1);
    if (!body.length) continue;
    if (/^\d{4}-\d{2}-\d{2}$/.test(body[0][0])) {
      if (rows[0].length > 5) {
        throw new ExportError("This export compares two periods. Turn off Compare in Search Console, pick \"Last 16 months\" and export again.");
      }
      if (rows[0].length < 3) continue;
      daily = body
        .filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r[0]))
        .map((r) => {
          const p = r.length >= 5 ? decimal(r[4]) : null;
          return { d: r[0], c: whole(r[1]), i: whole(r[2]), ...(p ? { p } : {}) };
        });
    } else if (/^https?:\/\//.test(body[0][0])) {
      host ??= mainHost(body);
    }
  }
  if (!daily) throw new ExportError(`We couldn't find the daily chart in this file. ${HOW} Then drop the whole zip here, or the file named Chart.csv.`);
  return { daily, host };
}

const whole = (s = "") => Number(s.replace(/[^\d]/g, "")) || 0;
const decimal = (s = "") => Number(s.trim().replace(",", ".")) || 0;

/** The host with the most clicks: a domain property can list several. */
function mainHost(rows: string[][]): string | null {
  const clicks = new Map<string, number>();
  for (const r of rows) {
    try {
      const h = new URL(r[0]).hostname;
      clicks.set(h, (clicks.get(h) ?? 0) + whole(r[1]) + 0.001);
    } catch {}
  }
  return [...clicks].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, "");
  const header = text.slice(0, text.search(/\r?\n|$/));
  // Search Console writes commas; a file saved again from a spreadsheet may use ; or tabs.
  const sep = [",", ";", "\t"].sort((a, b) => header.split(b).length - header.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let k = 0; k < text.length; k++) {
    const ch = text[k];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[k + 1] === '"') cell += text[++k];
      else quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell.replace(/\r$/, ""));
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  row.push(cell.replace(/\r$/, ""));
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

/** The CSV files of a zip, read from its central directory and inflated by the browser. */
export async function unzipCsv(bytes: Uint8Array): Promise<string[]> {
  const broken = () => new ExportError(`We couldn't read this zip. ${HOW}`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = bytes.length - 22;
  while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw broken();
  const names: string[] = [];
  const out: string[] = [];
  try {
    let at = view.getUint32(eocd + 16, true);
    for (let k = view.getUint16(eocd + 10, true); k > 0; k--) {
      if (view.getUint32(at, true) !== 0x02014b50) throw broken();
      const method = view.getUint16(at + 10, true);
      const size = view.getUint32(at + 20, true);
      const nameLength = view.getUint16(at + 28, true);
      const local = view.getUint32(at + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
      names.push(name);
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
      if (!/\.csv$/i.test(name) || name.startsWith("__MACOSX")) continue;
      const from = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = bytes.slice(from, from + size);
      if (method === 0) out.push(new TextDecoder().decode(data));
      else if (method === 8) {
        out.push(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text());
      } else throw broken();
    }
  } catch (err) {
    throw err instanceof ExportError ? err : broken();
  }
  if (!out.length && names.includes("[Content_Types].xml")) {
    throw new ExportError("This is an Excel file. In Search Console, choose Export > Download CSV instead.");
  }
  return out;
}
