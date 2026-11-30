// Compiles the packet for on-screen preview (Markdown → HTML) and handles the
// Word export (real .docx built by docx-export.js in the Town's format).
/* global marked, DOMPurify, docx */

import { billsMarkdown, fmt } from "./bills.js";
import { buildPacketDocx, tidyBalances } from "./docx-export.js";

// Account balance blocks are written as fenced ```balances blocks
// ("Label | amount" lines, optional "title: …" first line). On screen they
// render as a small aligned table with a computed TOTAL.
function balancesHtml(text) {
  const lines = text.split("\n");
  const title = /^title\s*:/i.test(lines[0] || "") ? lines.shift().replace(/^title\s*:\s*/i, "") : "";
  const rows = lines.map((l) => l.split("|").map((x) => x.trim())).filter((r) => r.length >= 2 && r[0]);
  const sum = rows.reduce((t, r) => t + (Number(r[1].replace(/[$,]/g, "")) || 0), 0);
  const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
  return `${title ? `<p class="bal-title"><strong>${esc(title)}</strong></p>` : ""}<table class="balances">${rows
    .map((r, i) => `<tr><td>${esc(r[0])}</td><td class="amt${i === rows.length - 1 ? " last" : ""}">${i === 0 ? "$" : ""}${esc(fmt(Number(r[1].replace(/[$,]/g, ""))))}</td></tr>`)
    .join("")}<tr class="total"><td>TOTAL</td><td class="amt">$${fmt(sum)}</td></tr></table>`;
}

let configured = false;
function configure() {
  if (configured || typeof marked === "undefined") return;
  marked.use({
    renderer: {
      code(code, lang) {
        const src = typeof code === "object" ? code.text : code;
        const l = typeof code === "object" ? code.lang : lang;
        if ((l || "").trim() === "balances") return balancesHtml(src);
        return false;
      },
    },
  });
  configured = true;
}

export function md(text) {
  configure();
  return DOMPurify.sanitize(marked.parse(tidyBalances(text), { gfm: true, breaks: false }), { ADD_ATTR: ["target"] });
}

const demote = (text, by = 2) => (text || "").replace(/^(#{1,4}) /gm, (_, h) => "#".repeat(Math.min(6, h.length + by)) + " ");

// Packet order — follows the agenda (Committee Reports, Sergeant, Fire, then
// exhibits), with the internal-only Financial Report last.
export const COMPILE_ORDER = [
  ["AGENDA", "Agenda"],
  ["BILLS", "Bills"],
  ["MINUTES", "Minutes"],
  ["COMMITTEE_REPORTS", "Committee Reports"],
  ["POLICE_REPORT", "Police Report"],
  ["FIRE_REPORT", "Fire Department Report"],
  ["EXHIBITS", "Exhibits"],
  ["FINANCIAL_REPORT", "Financial Report (internal only — not for the public packet)"],
];

export const sectionText = (session, key) =>
  key === "BILLS" ? (session.sections.BILLS?.data ? billsMarkdown(session.sections.BILLS.data) : "") : (session.sections[key]?.content || "").trim();

export function compilePacket(session) {
  const title = session.meeting_date ? `Council Packet Draft — ${session.meeting_date}` : "Council Packet Draft";
  const parts = [`# ${title}`];
  const missing = [];
  for (const [key, t] of COMPILE_ORDER) {
    const body = sectionText(session, key);
    if (body) parts.push(`## ${t}\n\n${demote(body)}`);
    else missing.push(t);
  }
  if (missing.length) parts.push(`## Not Drafted\n\nThese sections are still empty: ${missing.join(", ")}.`);
  return parts.join("\n\n---\n\n");
}

function download(name, blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 500);
}

export async function downloadWord(session) {
  configure();
  const doc = buildPacketDocx(docx, marked, session, COMPILE_ORDER);
  const blob = await docx.Packer.toBlob(doc);
  const stamp = session.meeting_date || new Date().toISOString().slice(0, 10);
  download(`Council Packet - ${stamp}.docx`, blob);
}
