import * as cheerio from "cheerio";

// React (Next.js and others) can send a page in pieces: a placeholder where the content goes, the content
// further down in a hidden block, and a one-line script that puts it in place. Browsers and Google run that
// script. We only read HTML, so without this the text would sit outside <main> and the page look empty.
//   $RC("B:0","S:0")  replaces the loading state of boundary B:0 with the content of S:0 ($RR: same, with styles)
//   $RS("S:1","P:1")  puts S:1 where placeholder P:1 is, inside another piece
const MOVES = /\$R([CRS])\("([\w:-]+)","([\w:-]+)"/g;

/** Parses a page, with the pieces React streams put where a browser would show them. */
export function loadHtml(html: string): cheerio.CheerioAPI {
  const $ = cheerio.load(html);
  if (!/\$R[CRS]\("/.test(html)) return $;
  const byId = (id: string) => $(`[id="${id}"]`).first();
  const moves = $("script")
    .toArray()
    .flatMap((el) => [...$(el).text().matchAll(MOVES)]);
  for (const [, kind, first, second] of moves) {
    const [piece, place] = kind === "S" ? [byId(first), byId(second)] : [byId(second), byId(first)];
    if (!piece.length || !place.length) continue;
    if (kind !== "S") removeLoadingState($, place[0]);
    place.before(piece.contents());
    place.remove();
    piece.remove();
  }
  return $;
}

/** Removes what follows a boundary's placeholder, up to the comment that closes the boundary. */
function removeLoadingState($: cheerio.CheerioAPI, placeholder: { next: unknown }) {
  type Node = { type: string; data?: string; next: Node | null };
  const loading: Node[] = [];
  let depth = 0;
  for (let node = placeholder.next as Node | null; node; node = node.next) {
    if (node.type === "comment") {
      if (node.data === "/$" && depth-- === 0) {
        loading.forEach((n) => $(n as never).remove());
        return;
      }
      if (/^\$[?!~]?$/.test(node.data ?? "")) depth++;
    }
    loading.push(node);
  }
}
