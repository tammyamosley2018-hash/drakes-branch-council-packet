// The wizard, screen by screen. Source material arrives up front from n8n's
// Drive-folder ingestion. Each packet section gets its own screen and its own
// approve/edit checkpoint before moving on.
//
// Screen types:
//   gen    — drafted by a narrow AI call scoped to that one section
//   agenda — like gen, but first shows a checklist of Old Business items
//            carried over from last month's minutes for the Clerk to confirm
//   bills  — built by code straight from the QuickBooks "Bills Paid" exports
//            (no AI), plus Bills To Be Paid rows the Clerk types in
//   fixed  — standard text that's the same most months (no AI); editable
//   exhibits — attached files (uploaded, or copied from "New Business…" files
//            in the Drive folder by the intake), each tied to an agenda item

export const SECTIONS = [
  "Source Material",
  "Agenda",
  "Bills",
  "Minutes",
  "Police Report",
  "Fire Department Report",
  "Committee Reports",
  "Exhibits",
  "Financial Report",
  "Your Packet",
];

// Standing committee roster — keep in sync with the edge function's
// COMMITTEE_ROSTER and SOPs/committee_roster.md.
export const COMMITTEES = [
  ["Finance", "D. Kennedy & E. Wells, Jr."],
  ["Water/Sewer", "P. Wells, Sr. & T. Pettus"],
  ["Streets", "C. Errickson & Liz Davis"],
  ["Museum", "D. Kennedy"],
  ["Buildings & Grounds", "J. Gregory & E. Wells, Jr."],
  ["Personnel", "P. Wells, Sr. & C. Errickson"],
  ["Grants", "L. Davis & D. Kennedy"],
  ["Event Committee", "J. Gregory & Liz Davis"],
];

export const FIXED_DEFAULTS = {
  COMMITTEE_REPORTS: COMMITTEES.map(([n, m], i) => `${String.fromCharCode(65 + i)}. ${n} — ${m}: Report to be given at meeting.`).join("\n\n"),
  FIRE_REPORT: "Report to be provided by the Drakes Branch Fire Department.",
  FINANCIAL_REPORT: "Balance Sheet, Profit & Loss, and Statement of Cash Flows for the General Fund and Water/Sewer: QuickBooks reports attached (provided by the Clerk).",
};

const DEFS = [
  { key: "AGENDA", type: "agenda", title: "Agenda", check: "Check the Old Business and New Business items, and the meeting date." },
  { key: "BILLS", type: "bills", title: "Bills", check: "Bills Paid comes straight from the QuickBooks exports. Add any unpaid bills under Bills To Be Paid." },
  { key: "MINUTES", type: "gen", title: "Minutes", check: "Check every name, motion, vote, and dollar figure against last month's minutes." },
  { key: "POLICE_REPORT", type: "gen", title: "Police Report", check: "Does this match the police report for this period?" },
  { key: "FIRE_REPORT", type: "gen", title: "Fire Department Report", check: "The Fire Department provides this each month. If it hasn't arrived, leave the standard line." },
  { key: "COMMITTEE_REPORTS", type: "fixed", title: "Committee Reports", check: "Committees give their reports at the meeting, so this is standard text. Edit only if something changed." },
  { key: "EXHIBITS", type: "exhibits", title: "Exhibits", check: "Each exhibit should be tied to its agenda item. Mark personnel or FYI-only items \"Keep off website\"." },
  { key: "FINANCIAL_REPORT", type: "fixed", title: "Financial Report", check: "Standard line — the QuickBooks reports are attached by the Clerk." },
];

export const SCREENS = [
  { id: "welcome", type: "welcome", section: 0 },
  { id: "source", type: "source", section: 0 },
  ...DEFS.map((def, i) => ({ id: def.key.toLowerCase(), section: i + 1, task: def.key, ...def })),
  { id: "done", type: "done", section: SECTIONS.length - 1 },
];

export const SECTION_SCREENS = SCREENS.filter((x) => x.task);
