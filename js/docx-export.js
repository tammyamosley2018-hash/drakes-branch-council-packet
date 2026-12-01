// Builds the packet as a real Word (.docx) file in the Town's established
// look — modeled on the May 2023 packet: Times New Roman 12 pt, centered bold
// agenda header, Roman-numeral agenda items with indented lettered sub-items,
// a portrait bills page, minutes with indented justified paragraphs, the
// centered/aligned Account Balances block with a bold TOTAL, "Date / Page X
// of Y" page headers on the minutes, and Mayor/Clerk signature lines.
// No seal or clip art, nothing landscape (Clerk's preference).
//
// Takes the `docx` and `marked` libraries as arguments so it runs both in the
// browser (CDN globals) and in Node for testing.

import { FUNDS, fmt, total } from "./bills.js";

const FONT = "Times New Roman";

// A complete, standard style sheet (Normal, Default Paragraph Font, Normal
// Table, No List, header/footer). The docx library's own style sheet points
// at a "Normal" style it never defines; Word and Google Docs tolerate that,
// but Apple Pages then drops ALL formatting (font, centering, indents,
// spacing, page breaks). Supplying this fixes Pages. Times New Roman 12 pt,
// no default spacing (each paragraph sets its own).
const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:eastAsia="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US" w:eastAsia="en-US" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style><w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/><w:unhideWhenUsed/></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style><w:style w:type="numbering" w:default="1" w:styleId="NoList"><w:name w:val="No List"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/></w:style><w:style w:type="paragraph" w:styleId="Header"><w:name w:val="header"/><w:basedOn w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Footer"><w:name w:val="footer"/><w:basedOn w:val="Normal"/></w:style></w:styles>`;
const SZ = 24; // half-points → 12 pt
const IN = 1440; // twips per inch

// Drop a stray paragraph that just repeats the next balances block's title.
export const tidyBalances = (text) => String(text || "").replace(/^[ \t]*([^\n`]+?)[ \t]*\n+(```balances\s*\ntitle:\s*)\1\s*$/gim, "$2$1");

export const SIGNERS = [
  ["Deborah Kennedy", "Mayor, Town of Drakes Branch"],
  ["Tammy Harmon", "Town Clerk, Town of Drakes Branch"],
];

export function buildPacketDocx(D, marked, session, order, { exhibits = [] } = {}) {
  const { Paragraph, TextRun, AlignmentType, TabStopType, Table, TableRow, TableCell, WidthType, BorderStyle, Header, PageNumber, LineRuleType } = D;
  const sec = session.sections || {};
  const body = (k) => (sec[k]?.content || "").trim();

  // Font/size come from the document default style (setting them per run made
  // docx emit run properties out of schema order, which Pages/Word mis-read).
  // "\t" in text becomes a real Word tab element.
  const run = (text, o = {}) => {
    const parts = String(text).split("\t");
    const children = [];
    parts.forEach((p, i) => { if (i) children.push(new D.Tab()); if (p) children.push(p); });
    return new TextRun({ children, ...o });
  };
  const P = (children, o = {}) => new Paragraph({ children: Array.isArray(children) ? children : [children], spacing: { after: 0, line: 240, lineRule: LineRuleType ? LineRuleType.AUTO : undefined }, ...o });
  const blank = () => P([run("")]);

  // Markdown inline → TextRuns (bold/italic only — that's all the Town's documents use).
  function inline(text, base = {}) {
    const toks = marked.Lexer.lexInline(text || "");
    const out = [];
    const walk = (ts, st) => {
      for (const t of ts) {
        if (t.type === "strong") walk(t.tokens, { ...st, bold: true });
        else if (t.type === "em") walk(t.tokens, { ...st, italics: true });
        else if (t.tokens && t.type !== "text") walk(t.tokens, st);
        else if (t.type === "br") out.push(run("", { ...st, break: 1 }));
        else out.push(run(decode(t.text ?? t.raw ?? ""), st));
      }
    };
    walk(toks, base);
    return out.length ? out : [run("")];
  }
  const decode = (s) => String(s).replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  const plain = (s) => decode(String(s).replace(/\*\*|__|^#+\s*/g, "")).trim();

  const pageTitle = (text, pageBreakBefore = true) =>
    P([run(text.toUpperCase(), { bold: true, underline: {} })], { alignment: AlignmentType.CENTER, pageBreakBefore, spacing: { after: 360 } });

  // ---------- Agenda ----------
  function agenda() {
    const lines = body("AGENDA").split("\n").map((l) => l.replace(/^\s*[-*]\s+/, "").trim()).filter(Boolean);
    const out = [];
    let i = 0;
    const header = [];
    // Roman numerals must come in order (I, II, III…) — otherwise a lettered
    // sub-item like "C." or "D." would be mistaken for Roman 100/500.
    const roman = (n) => [[10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]].reduce((s, [v, r]) => { while (n >= v) { s += r; n -= v; } return s; }, "");
    let nextRoman = 1;
    while (i < lines.length && !plain(lines[i]).startsWith("I. ")) header.push(plain(lines[i++]));
    header.forEach((h) => out.push(P([run(h, { bold: true })], { alignment: AlignmentType.CENTER })));
    out.push(blank());
    for (; i < lines.length; i++) {
      const l = plain(lines[i]);
      let m;
      if ((m = l.match(/^([IVXLC]+)\.\s+(.*)$/)) && m[1] === roman(nextRoman)) {
        nextRoman++;
        out.push(P([run(`${m[1]}.`), run(`\t${m[2]}`)], { indent: { left: 1.25 * IN, hanging: 0.75 * IN }, tabStops: [{ type: TabStopType.LEFT, position: 1.25 * IN }], spacing: { before: 60 } }));
      } else if ((m = l.match(/^([A-Z])\.\s+(.*)$/))) {
        out.push(P([run(`${m[1]}.`), run(`\t${m[2]}`)], { indent: { left: 1.75 * IN, hanging: 0.5 * IN }, tabStops: [{ type: TabStopType.LEFT, position: 1.75 * IN }], spacing: { before: 0 } }));
      } else {
        out.push(P(inline(lines[i]), { indent: { left: 1.25 * IN }, spacing: { before: 80 } }));
      }
    }
    return out;
  }

  // ---------- Bills ----------
  function billsTable(rows) {
    const none = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
    const borders = { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none };
    const W = [2.6, 2.9, 1.0].map((x) => Math.round(x * IN));
    const cell = (text, w, o = {}, cb = {}) =>
      new TableCell({ width: { size: w, type: WidthType.DXA }, margins: { top: 0, bottom: 0, left: 60, right: 60 }, verticalAlign: D.VerticalAlign ? D.VerticalAlign.TOP : undefined, borders: { top: none, bottom: none, left: none, right: none, ...cb }, children: [P([run(text, { size: 22, ...(o.run || {}) })], { alignment: o.align, spacing: { before: 0, after: 0, line: 240 } })] });
    const trs = rows.map((r) => new TableRow({ cantSplit: true, children: [cell(r.name, W[0]), cell(r.memo || "", W[1]), cell(`$${fmt(r.amount)}`, W[2], { align: AlignmentType.RIGHT })] }));
    trs.push(new TableRow({ children: [cell("TOTAL", W[0], { run: { bold: true } }), cell("", W[1]), cell(`$${fmt(total(rows))}`, W[2], { align: AlignmentType.RIGHT, run: { bold: true } }, { top: { style: BorderStyle.SINGLE, size: 6, color: "000000" } })] }));
    return new Table({ width: { size: W.reduce((a, b) => a + b), type: WidthType.DXA }, columnWidths: W, borders, rows: trs });
  }
  function bills() {
    const data = sec.BILLS?.data || { paid: [], toBePaid: [] };
    const out = [pageTitle("Bills", true)];
    const group = (title, rowsFor) => {
      out.push(P([run(title, { bold: true, underline: {} })], { alignment: AlignmentType.CENTER, spacing: { before: 240, after: 120 } }));
      for (const f of ["GF", "WS"]) {
        const rows = rowsFor(f);
        out.push(P([run(FUNDS[f], { bold: true })], { spacing: { before: 200, after: 80 } }));
        if (rows.length) out.push(billsTable(rows));
        else out.push(P([run("None.")], { indent: { left: 0.25 * IN } }));
      }
    };
    group("BILLS TO BE PAID", (f) => (data.toBePaid || []).filter((r) => r.fund === f && r.name));
    group("BILLS ALREADY PAID", (f) => (data.paid || []).filter((r) => r.fund === f && r.include));
    return out;
  }

  // ---------- Minutes ----------
  function balancesBlock(lines) {
    const rows = lines.map((l) => l.split("|").map((x) => x.trim())).filter((r) => r.length >= 2 && r[0]);
    const out = [];
    const tabs = [{ type: TabStopType.LEFT, position: 2.25 * IN }, { type: TabStopType.RIGHT, position: 5.25 * IN }];
    rows.forEach((r, i) => {
      const amt = Number(r[1].replace(/[$,]/g, ""));
      const shown = isNaN(amt) ? r[1] : `${i === 0 ? "$" : ""}${fmt(amt)}`;
      out.push(P([run(`\t${r[0]}\t`), run(shown, { underline: i === rows.length - 1 ? {} : undefined })], { tabStops: tabs, spacing: { before: i === 0 ? 120 : 0 } }));
    });
    const sum = rows.reduce((t, r) => t + (Number(r[1].replace(/[$,]/g, "")) || 0), 0);
    out.push(P([run("\tTOTAL\t", { bold: true }), run(`$${fmt(sum)}`, { bold: true })], { tabStops: [{ type: TabStopType.CENTER, position: 3.25 * IN }, { type: TabStopType.RIGHT, position: 5.25 * IN }], spacing: { before: 160, after: 200 } }));
    return out;
  }

  function minutes() {
    let text = tidyBalances(body("MINUTES"));
    let date = "";
    text = text.replace(/^\s*DATE:\s*(.+)\s*$/im, (_, d) => { date = d.trim(); return ""; });
    const out = [
      P([run("COUNCIL MEETING MINUTES", { bold: true, underline: {} })], { alignment: AlignmentType.CENTER }),
      P([run(date, { bold: true })], { alignment: AlignmentType.CENTER, spacing: { before: 200, after: 240 } }),
    ];
    const para = (children) => P(children, { alignment: AlignmentType.JUSTIFIED, indent: { firstLine: 0.5 * IN }, spacing: { after: 240 } });
    const heading = (h) => P([run(plain(h).toUpperCase().replace(/:?$/, ":"), { bold: true })], { indent: { left: 0.5 * IN }, spacing: { before: 120, after: 240 }, keepNext: true });
    // Section headings that sometimes arrive on the same line as their text.
    const HEAD_INLINE = /^(SPEAKERS ON AGENDA|SPEAKERS|COMMITTEE REPORTS|SERGEANT'S REPORT|FIRE DEPARTMENT REPORT|OLD BUSINESS|UNFINISHED BUSINESS|NEW BUSINESS|CLOSED SESSION|RETURN TO OPEN SESSION|ACTIONS ADOPTED FOLLOWING CLOSED SESSION|ADJOURNMENT)\s*:\s*([\s\S]+)$/;
    for (const t of marked.lexer(text)) {
      if (t.type === "code") {
        const ls = t.text.split("\n");
        const titled = /^title\s*:/i.test(ls[0] || "") ? ls.shift().replace(/^title\s*:\s*/i, "") : "";
        if (titled) out.push(P([run(titled, { bold: true })], { alignment: AlignmentType.CENTER, spacing: { before: 120 } }));
        out.push(...balancesBlock(ls));
      } else if (t.type === "heading") {
        out.push(P([run(plain(t.text).toUpperCase().replace(/:?$/, ":"), { bold: true })], { indent: { left: 0.5 * IN }, spacing: { before: 120, after: 240 }, keepNext: true }));
      } else if (t.type === "paragraph" && HEAD_INLINE.test(t.text)) {
        const [, head, rest] = t.text.match(HEAD_INLINE);
        out.push(heading(head));
        out.push(para(inline(rest.replace(/\n/g, " "))));
      } else if (t.type === "paragraph") {
        const lines = t.text.split("\n");
        // A lone ALL-CAPS line is a section heading in the Town's minutes style.
        if (lines.length === 1 && /^[A-Z0-9 '&/–—-]+:?$/.test(plain(lines[0])) && plain(lines[0]).length < 60) {
          out.push(P([run(plain(lines[0]).replace(/:?$/, ":"), { bold: true })], { indent: { left: 0.5 * IN }, spacing: { before: 120, after: 240 }, keepNext: true }));
        } else out.push(para(inline(t.text.replace(/\n/g, " "))));
      } else if (t.type === "list") {
        t.items.forEach((it) => out.push(para(inline(it.text.replace(/\n/g, " ")))));
      } else if (t.type === "space" || t.type === "hr") {
        // skip
      } else if (t.text) out.push(para(inline(t.text)));
    }
    // Signature lines, right half of the page, as in the sample.
    // keepNext on every line so both signatures stay on one page together.
    SIGNERS.forEach(([name, title], i) => {
      const last = i === SIGNERS.length - 1;
      out.push(P([run("_______________________________")], { indent: { left: 3.5 * IN }, spacing: { before: i === 0 ? 720 : 600 }, keepNext: true, keepLines: true }));
      out.push(P([run(name)], { indent: { left: 3.5 * IN }, keepNext: true }));
      out.push(P([run(title)], { indent: { left: 3.5 * IN }, keepNext: !last }));
    });
    return { children: out, date };
  }

  // ---------- Generic sections (Police, Fire, Committees, Exhibits, Financial) ----------
  function generic(key, title, breakBefore) {
    const out = [pageTitle(title, breakBefore)];
    for (const t of marked.lexer(body(key))) {
      if (t.type === "heading") out.push(P([run(plain(t.text), { bold: true })], { spacing: { before: 200, after: 120 }, keepNext: true }));
      else if (t.type === "paragraph") out.push(P(inline(t.text.replace(/\n/g, " ")), { spacing: { after: 200 }, alignment: AlignmentType.LEFT }));
      else if (t.type === "list")
        t.items.forEach((it, i) =>
          out.push(P([run(t.ordered ? `${(t.start || 1) + i}.\t` : "•\t"), ...inline(it.text.replace(/\n/g, " "))], { indent: { left: 0.5 * IN, hanging: 0.25 * IN }, tabStops: [{ type: TabStopType.LEFT, position: 0.5 * IN }], spacing: { after: 80 } }))
        );
      else if (t.type === "table") {
        const n = t.header.length;
        const widths = t.header.map((h, i) => (i === n - 1 ? 3.0 : 3.5 / Math.max(1, n - 1)));
        const scale = 6.5 / widths.reduce((a, b) => a + b);
        const W = widths.map((w) => Math.round(w * scale * IN));
        const cell = (txt, w, bold) => new TableCell({ width: { size: w, type: WidthType.DXA }, margins: { left: 60, right: 60 }, children: [P(inline(txt, { size: 20, bold }))] });
        out.push(
          new Table({
            width: { size: W.reduce((a, b) => a + b), type: WidthType.DXA },
            columnWidths: W,
            rows: [new TableRow({ tableHeader: true, children: t.header.map((h, i) => cell(h.text, W[i], true)) }), ...t.rows.map((r) => new TableRow({ children: r.map((c, i) => cell(c.text, W[i], false)) }))],
          })
        );
        out.push(blank());
      } else if (t.type === "code") out.push(...balancesBlock(t.text.split("\n")));
    }
    return out;
  }

  // ---------- Assemble ----------
  // US Letter (the library defaults to A4), 1" margins.
  const props = { page: { size: { width: 8.5 * IN, height: 11 * IN }, margin: { top: IN, bottom: IN, left: IN, right: IN } } };
  const sections = [];
  const agendaKids = [...(body("AGENDA") ? agenda() : [P([run("(Agenda not drafted)")])]), ...bills()];
  sections.push({ properties: props, headers: { default: new Header({ children: [P([run("\u00A0")])] }) }, children: agendaKids });

  if (body("MINUTES")) {
    const m = minutes();
    sections.push({
      properties: { ...props, titlePage: true, page: { ...props.page, pageNumbers: { start: 1 } } },
      headers: {
        first: new Header({ children: [P([run("")])] }),
        default: new Header({
          // "Page X" only: Google Docs can't display a per-section page total.
          children: [P([run(m.date)]), P([run("Page "), new TextRun({ children: [PageNumber.CURRENT] })], { spacing: { after: 240 } })],
        }),
      },
      children: m.children,
    });
  }

  // Exhibit pages: each attached page as a full-page image, first page
  // labeled "EXHIBIT A — Title (agenda item)".
  function exhibitPages() {
    const out = [];
    const PAGE_W = 6.5 * 96, PAGE_H = 9 * 96; // printable area in px at 96/in
    for (const ex of exhibits) {
      ex.pages.forEach((pg, i) => {
        const maxH = i === 0 ? PAGE_H - 60 : PAGE_H;
        const k = Math.min(PAGE_W / pg.w, maxH / pg.h);
        if (i === 0) out.push(P([run(`EXHIBIT ${ex.letter} — ${ex.title}`, { bold: true }), run(`  (${ex.itemLabel})`, { size: 20 })], { pageBreakBefore: true, alignment: AlignmentType.CENTER, spacing: { after: 120 } }));
        out.push(P([new D.ImageRun({ data: pg.data, transformation: { width: Math.round(pg.w * k), height: Math.round(pg.h * k) } })], { alignment: AlignmentType.CENTER, pageBreakBefore: i > 0 }));
      });
    }
    return out;
  }

  // Remaining sections, each on its own page, in agenda order; exhibit pages
  // follow the Exhibits list.
  const rest = [];
  for (const [key, title] of order) {
    if (["AGENDA", "BILLS", "MINUTES"].includes(key) || !body(key)) continue;
    rest.push(...generic(key, title, rest.length > 0));
    if (key === "EXHIBITS") rest.push(...exhibitPages());
  }
  // Blank headers so the minutes' "Date / Page" header doesn't carry over.
  // A real (non-breaking space) character: Pages treats an empty header as
  // "same as previous" and would carry the minutes' date/page header forward.
  const blankHeader = () => new Header({ children: [P([run("\u00A0")])] });
  const noHeader = { default: blankHeader(), first: blankHeader() };
  if (rest.length) sections.push({ properties: props, headers: noHeader, children: rest });

  return new D.Document({
    externalStyles: STYLES_XML,
    sections,
  });
}
