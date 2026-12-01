// Exhibit attachments: which agenda item each file supports, its title, and
// whether it stays off the website version. Files themselves live in the
// packet-attachments store; their per-file choices live in
// session.sections.EXHIBITS.meta = { [attachmentId]: { title, item, offsite } }.
//
// Exhibits are lettered A, B, C… in agenda order (Speakers, Old Business,
// New Business, then "Other"). Letters stay the same in both downloads; the
// website version just leaves out the ones marked "keep off website"
// (personnel items, FYI-only regional newsletters — per the packet SOP).

// Pull the lettered sub-items under Speakers / Old Business / New Business
// out of the drafted agenda text.
export function agendaItems(agendaText) {
  const groups = [
    [/^VIII\.\s/i, "Speakers"],
    [/^XII\.\s/i, "Old Business"],
    [/^XIII\.\s/i, "New Business"],
  ];
  const items = [];
  // Standing items an exhibit can also support (e.g. QuickBooks statements
  // behind Account Balances).
  const standing = [
    [/^VI\.\s/i, "Account Balances"],
    [/^VII\.\s/i, "Bills to be Paid"],
    [/^X\.\s/i, "Sergeant's Report"],
    [/^XI\.\s/i, "Fire Department Report"],
  ];
  let current = null;
  let rank = 0;
  for (const raw of String(agendaText || "").split("\n")) {
    const l = raw.replace(/\*\*/g, "").replace(/^\s*[-*]\s+/, "").trim();
    if (/^[IVX]+\.\s/.test(l)) {
      const st = standing.find(([re]) => re.test(l));
      if (st) items.push({ key: st[1], label: st[1], rank: rank++ });
      const g = groups.find(([re]) => re.test(l));
      current = g ? g[1] : null;
      continue;
    }
    const m = l.match(/^([A-Z])\.\s+(.*)$/);
    if (current && m && !/^none\b/i.test(m[2])) items.push({ key: `${current}|${m[1]}`, label: `${current} ${m[1]} – ${m[2]}`, rank: rank++ });
  }
  return items;
}

export function defaultTitle(filename) {
  return String(filename || "")
    .replace(/\.(pdf|jpe?g|png|webp|gif)$/i, "")
    .replace(/^.*?council packet\s*/i, "")
    .replace(/[_]+/g, " ")
    .trim() || "Exhibit";
}

// Ordered, lettered exhibits. `atts` = attachment records from the server.
export function orderedExhibits(atts, meta, items) {
  const rankOf = (key) => {
    const i = items.find((x) => x.key === key);
    return i ? i.rank : 1e6;
  };
  const list = (atts || []).map((a, idx) => {
    const m = meta?.[a.id] || {};
    const item = items.find((x) => x.key === m.item);
    return { id: a.id, att: a, title: m.title || defaultTitle(a.filename), item: m.item || "", itemLabel: item ? item.label : "Other", offsite: !!m.offsite, rank: rankOf(m.item), idx };
  });
  list.sort((a, b) => a.rank - b.rank || a.idx - b.idx);
  list.forEach((e, i) => (e.letter = i < 26 ? String.fromCharCode(65 + i) : `A${String.fromCharCode(65 + i - 26)}`));
  return list;
}

export function exhibitsMarkdown(ordered, { publicVersion = false } = {}) {
  const shown = ordered.filter((e) => !(publicVersion && e.offsite));
  if (!shown.length) return "None.";
  return shown.map((e, i) => `${i + 1}. **Exhibit ${e.letter} — ${e.title}** (${e.itemLabel})`).join("\n");
}
