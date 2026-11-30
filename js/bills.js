// Bills page — built by plain code from the QuickBooks "Bills Paid" exports
// (no AI, so no dropped rows or invented amounts). The n8n intake converts
// each .xlsx export to CSV text; this reads those rows directly.
//
// Rules (from the Clerk, 2026-11-30):
//  - Every transaction row in a "Bills Paid" export counts as paid, including
//    QuickBooks "Bill" rows (the only unpaid bills are the ones the Clerk
//    types in under Bills To Be Paid).
//  - The Mayor's salary check and the Zoning Administrator check are left
//    off the list at their request. The Clerk can re-include any row.

const EXCLUDE = [/mayor salary/i, /zoning administrator/i];

function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const fundOf = (filename) => (/water|sewer|w\/s/i.test(filename) ? "WS" : /general/i.test(filename) ? "GF" : null);
const money = (s) => Math.abs(Number(String(s).replace(/[$,\s"]/g, "")) || 0);

// Returns [{ id, fund, date, num, name, memo, amount, include }]
export function paidFromSource(docs) {
  const out = [];
  for (const d of docs || []) {
    if (!/bills\s*paid/i.test(d.filename)) continue;
    const fund = fundOf(d.filename);
    if (!fund) continue;
    const rows = parseCsv(d.text || "");
    const head = rows.find((r) => r.some((c) => c.trim() === "Type") && r.some((c) => c.trim() === "Amount"));
    if (!head) continue;
    const col = (name) => head.findIndex((c) => c.trim() === name);
    const [cType, cDate, cNum, cName, cMemo, cAmt] = ["Type", "Date", "Num", "Name", "Memo", "Amount"].map(col);
    rows.forEach((r, i) => {
      const type = (r[cType] || "").trim();
      if (!type || type === "Type" || !(r[cAmt] || "").trim()) return;
      const memo = (r[cMemo] || "").trim();
      out.push({
        id: `${fund}-${i}`,
        fund,
        date: (r[cDate] || "").trim(),
        num: (r[cNum] || "").trim(),
        name: (r[cName] || "").trim(),
        memo,
        amount: money(r[cAmt]),
        include: !EXCLUDE.some((re) => re.test(memo)),
      });
    });
  }
  const key = (x) => { const [m, d, y] = x.date.split("/"); return `${y}${m}${d}`; };
  return out.sort((a, b) => a.fund.localeCompare(b.fund) || key(a).localeCompare(key(b)));
}

export const fmt = (n) => (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const total = (rows) => Math.round(rows.reduce((t, r) => t + (Number(r.amount) || 0), 0) * 100) / 100;

export const FUNDS = { GF: "General Fund", WS: "Water/Sewer" };

// Bills data shape stored in session.sections.BILLS.data:
// { paid: [...rows from paidFromSource, with include toggled], toBePaid: [{ fund, name, memo, amount }] }
export function billsMarkdown(data) {
  const out = [];
  const block = (title, rows, fund) => {
    out.push(`**${title} — ${FUNDS[fund]}**`);
    if (!rows.length) { out.push("None."); return; }
    out.push(["| Vendor | Description | Amount |", "|---|---|---:|", ...rows.map((r) => `| ${r.name} | ${r.memo || ""} | $${fmt(r.amount)} |`), `| **Total** | | **$${fmt(total(rows))}** |`].join("\n"));
  };
  for (const f of ["GF", "WS"]) block("Bills To Be Paid", (data.toBePaid || []).filter((r) => r.fund === f && r.name), f);
  for (const f of ["GF", "WS"]) block("Bills Already Paid", (data.paid || []).filter((r) => r.fund === f && r.include), f);
  return out.join("\n\n");
}
