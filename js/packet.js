// Compiles the packet for on-screen preview (Markdown → HTML) and handles the
// Word export (real .docx built by docx-export.js in the Town's format).
/* global marked, DOMPurify, docx */

import { billsMarkdown, fmt } from "./bills.js";
import { buildPacketDocx, tidyBalances } from "./docx-export.js";
import { listAttachments } from "./api.js";
import { agendaItems, orderedExhibits, exhibitsMarkdown } from "./exhibits.js";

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

// ---------- Exhibit pages ----------
// Each attached PDF page / photo becomes a page image in the Word file.
// pdf.js is loaded only when a download needs it.
const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/";
let pdfjsReady = null;
function loadPdfJs() {
  if (!pdfjsReady)
    pdfjsReady = new Promise((resolve, reject) => {
      const sc = document.createElement("script");
      sc.src = PDFJS + "pdf.min.js";
      sc.onload = () => {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.js";
        resolve(window.pdfjsLib);
      };
      sc.onerror = () => reject(new Error("Couldn't load the PDF reader. Check your internet connection and try again."));
      document.head.appendChild(sc);
    });
  return pdfjsReady;
}

const MAX_W = 1400; // px — about 165 dpi across a letter page; keeps files a sensible size
function canvasToJpeg(canvas) {
  return new Promise((res) => canvas.toBlob((b) => b.arrayBuffer().then((buf) => res({ data: new Uint8Array(buf), w: canvas.width, h: canvas.height })), "image/jpeg", 0.82));
}

async function pagesForAttachment(att) {
  const resp = await fetch(att.url);
  if (!resp.ok) throw new Error(`Couldn't download ${att.filename}`);
  const blob = await resp.blob();
  if (att.mime === "application/pdf") {
    const pdfjsLib = await loadPdfJs();
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: Math.min(2.5, MAX_W / base.width) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      pages.push(await canvasToJpeg(canvas));
    }
    return pages;
  }
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, MAX_W / bmp.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return [await canvasToJpeg(canvas)];
}

// "December 7, 2026" — from the session, or from the agenda's date line.
function meetingLabel(session) {
  const m = (session.sections.AGENDA?.content || "").match(/(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}/);
  return session.meeting_date || (m ? m[0] : new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }));
}

export async function downloadWord(session, { publicVersion = false, progress = () => {} } = {}) {
  configure();
  const code = session.id;
  const atts = await listAttachments(code);
  const ordered = orderedExhibits(atts, session.sections.EXHIBITS?.meta || {}, agendaItems(session.sections.AGENDA?.content));
  const shown = ordered.filter((e) => !(publicVersion && e.offsite));

  const exhibits = [];
  for (const [i, e] of shown.entries()) {
    progress(`Adding Exhibit ${e.letter} (${i + 1} of ${shown.length})…`);
    exhibits.push({ letter: e.letter, title: e.title, itemLabel: e.itemLabel, pages: await pagesForAttachment(e.att) });
  }

  // The website version leaves out the internal Financial Report and the
  // exhibits marked "keep off website" (packet SOP, public vs. internal).
  const sections = { ...session.sections };
  if (shown.length || atts.length) sections.EXHIBITS = { ...(sections.EXHIBITS || {}), content: exhibitsMarkdown(ordered, { publicVersion }) };
  const order = publicVersion ? COMPILE_ORDER.filter(([k]) => k !== "FINANCIAL_REPORT") : COMPILE_ORDER;

  progress("Putting the Word file together…");
  const doc = buildPacketDocx(docx, marked, { ...session, sections }, order, { exhibits });
  const blob = await docx.Packer.toBlob(doc);
  download(`Council Packet - ${meetingLabel(session)}${publicVersion ? " - Website" : ""}.docx`, blob);
}
