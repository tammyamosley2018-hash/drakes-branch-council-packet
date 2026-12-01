import { SCREENS, SECTIONS, SECTION_SCREENS, FIXED_DEFAULTS } from "./flow.js";
import { loadSession, saveSession, draftSection, listAttachments, uploadAttachment, deleteAttachment } from "./api.js";
import { agendaItems, orderedExhibits, exhibitsMarkdown } from "./exhibits.js";
import { md, compilePacket, downloadWord } from "./packet.js";
import { billsFromSource, FUNDS, fmt, total } from "./bills.js";

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const code = new URLSearchParams(location.search).get("s");
let s = null; // the session's local working state
let busy = null; // { id } while a section is being (re)drafted
let uiError = null; // { id, message }
let panel = null; // "change" | "edit" — open panel on a gen screen
let openDoc = null; // index of an expanded source document on the source screen
let atts = null; // exhibit attachments from the server (null = not loaded yet)
let attBusy = ""; // status text while uploading/removing
let attErr = "";

// ---------- Navigation ----------
const visible = () => SCREENS;
const indexOf = (id) => visible().findIndex((x) => x.id === id);
const current = () => visible()[Math.max(0, indexOf(s.pos))] || visible()[0];

function firstIncompleteScreen() {
  const incomplete = SECTION_SCREENS.find((x) => s.sections[x.task]?.status !== "approved");
  return incomplete ? incomplete.id : "done";
}

function go(id) {
  const i = indexOf(id);
  if (i < 0) return;
  s.pos = id;
  panel = null;
  uiError = null;
  openDoc = null;
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
const next = () => {
  const v = visible();
  go(v[Math.min(v.length - 1, indexOf(s.pos) + 1)].id);
};
const back = () => {
  const v = visible();
  go(v[Math.max(0, indexOf(s.pos) - 1)].id);
};

// ---------- Saving ----------
let saveTimer = null;
let saving = Promise.resolve();
function save(now = false) {
  clearTimeout(saveTimer);
  setSaveStatus("Saving…");
  const run = () => {
    saving = saving.then(
      () => saveSession(code, { sections: s.sections }).then(() => setSaveStatus("Saved"), () => setSaveStatus("Not saved — check your connection", true))
    );
  };
  if (now) run();
  else saveTimer = setTimeout(run, 500);
}
function setSaveStatus(text, bad) {
  const el = $("#save-status");
  if (el) {
    el.textContent = text;
    el.classList.toggle("bad", !!bad);
  }
}

window.addEventListener("beforeunload", (e) => {
  if (busy) {
    e.preventDefault();
    e.returnValue = "";
  }
});

// ---------- AI drafting ----------
function setSection(key, patch) {
  s.sections[key] = { ...(s.sections[key] || {}), ...patch, updatedAt: Date.now() };
}

// The Clerk-confirmed Old Business list, passed to the Agenda draft.
const carryContext = () => {
  const items = (s.sections.AGENDA?.carry || []).filter((c) => c.keep && c.text.trim());
  return `OLD BUSINESS for this agenda, confirmed by the Clerk (use exactly these, in this order, as lettered sub-items; do not add others): ${items.length ? items.map((c, i) => `${String.fromCharCode(65 + i)}. ${c.text.trim()}`).join("; ") : "NONE — write \"None\" under Old Business"}`;
};

async function runGen(scr, { feedback } = {}) {
  const previous = s.sections[scr.task]?.content;
  busy = { id: scr.id };
  uiError = null;
  panel = null;
  render();
  try {
    const context = scr.task === "AGENDA" ? carryContext() : undefined;
    const { text } = await draftSection({ code, section: scr.task, feedback, previous: feedback ? previous : undefined, context });
    setSection(scr.task, { content: text.trim(), status: "draft" });
    save(true);
  } catch (err) {
    uiError = { id: scr.id, message: err.message };
  } finally {
    busy = null;
    render();
  }
}

// Step 1 of the Agenda: ask which of last month's items are still open.
async function runCarryover(scr) {
  busy = { id: scr.id, what: "carry" };
  uiError = null;
  render();
  try {
    const { text } = await draftSection({ code, section: "CARRYOVER" });
    const carry = text
      .split("\n")
      .map((l) => l.replace(/^\s*[-*\d.]+\s*/, "").trim())
      .filter((l) => l && !/^none\b/i.test(l))
      .map((l) => {
        const [item, ...why] = l.split(/\s+[—–|]\s+|\s+-{2}\s+/);
        return { text: item.replace(/\*\*/g, "").trim(), reason: why.join(" — ").trim(), keep: true };
      });
    setSection("AGENDA", { carry, carryConfirmed: false });
    save(true);
  } catch (err) {
    uiError = { id: scr.id, message: err.message };
  } finally {
    busy = null;
    render();
  }
}

// ---------- Rendering ----------
function render() {
  renderSteps();
  const scr = current();
  const main = $("#screen");
  const fn = { welcome: vWelcome, source: vSource, gen: vGen, fixed: vGen, agenda: vAgenda, bills: vBills, exhibits: vExhibits, done: vDone }[scr.type];
  main.innerHTML = fn(scr);
  wire(scr, main);
}

function renderSteps() {
  const scr = current();
  const v = visible();
  $("#steps").innerHTML =
    `<ol>` +
    SECTIONS.map((name, i) => {
      const firstIdx = v.findIndex((x) => x.section === i);
      const state = i < scr.section ? "done" : i === scr.section ? "now" : "todo";
      const reachable = firstIdx > -1 && !busy;
      return `<li class="${state}">${reachable && state !== "now" ? `<button data-jump="${v[firstIdx].id}">${esc(name)}</button>` : `<span>${esc(name)}</span>`}</li>`;
    }).join("") +
    `</ol>`;
  $("#mobile-progress").innerHTML = `<span>Step ${scr.section + 1} of ${SECTIONS.length} · ${esc(SECTIONS[scr.section])}</span><div class="bar"><i style="width:${Math.round(((scr.section + 1) / SECTIONS.length) * 100)}%"></i></div>`;
  document.querySelectorAll("[data-jump]").forEach((b) => b.addEventListener("click", () => go(b.dataset.jump)));
}

const eyebrow = (scr, extra = "") => `<p class="eyebrow">${esc(SECTIONS[scr.section])}${extra ? ` · ${extra}` : ""}</p>`;
const backBtn = () => `<button class="btn ghost" data-act="back">← Back</button>`;

function vWelcome() {
  const n = (s.source_documents || []).length;
  return `<section class="card welcome">
    <p class="eyebrow">Welcome</p>
    <h1>This month's Council packet</h1>
    <p class="lead">${n} source document${n === 1 ? "" : "s"} ${n === 1 ? "is" : "are"} loaded and ready. I'll help you draft the packet one section at a time — for each one, I'll read the real source material and write a draft, and you review it before moving to the next section.</p>
    <div class="what-you-get">
      <h2>How this works</h2>
      <ul class="checks">
        <li>Each section is drafted on its own, from the source material only</li>
        <li>Nothing is invented — if a section has no real source material, it's left blank for you to fill in</li>
        <li>You approve, edit, or ask for changes before moving on</li>
        <li>At the end, download the approved text to carry into the usual PDF/publish process</li>
      </ul>
    </div>
    <p class="note"><strong>Your progress saves automatically</strong> — you can close this page anytime and come back to this same link to pick up where you left off.</p>
    <div class="actions"><span></span><button class="btn primary" data-act="next">Let's begin →</button></div>
  </section>`;
}

function vSource() {
  const docs = s.source_documents || [];
  return `<section class="card">
    ${eyebrow({ section: 0 })}
    <h1>Source Material</h1>
    <p class="lead">This is everything that was pulled in for this month's packet. Open any document to check what's actually in it before you start reviewing drafts.</p>
    <div class="doc-list">
      ${docs
        .map(
          (d, i) => `<div class="doc-item">
          <button class="doc-head" data-doc-toggle="${i}"><span>${openDoc === i ? "▾" : "▸"}</span> ${esc(d.filename)}</button>
          ${openDoc === i ? `<pre class="doc-text">${esc(d.text)}</pre>` : ""}
        </div>`
        )
        .join("") || `<p class="hint">No source documents were loaded for this session.</p>`}
    </div>
    <div class="actions">${backBtn()}<button class="btn primary" data-act="next">Continue →</button></div>
  </section>`;
}

function errorBox(scr) {
  return uiError && uiError.id === scr.id
    ? `<div class="error"><p>${esc(uiError.message)}</p><button class="btn primary" data-act="retry">Try again</button></div>`
    : "";
}

function reviewPanel(scr, draft) {
  if (panel === "change")
    return `<div class="panel"><label class="field"><span>What would you like changed?</span><small>Be specific — "the second motion was actually made by Council Member Lee", "add the vote count", "shorter"…</small><textarea id="feedback" rows="4"></textarea></label>
      <div class="actions"><button class="btn ghost" data-act="close">Cancel</button><button class="btn primary" data-act="rewrite">Rewrite it</button></div></div>`;
  if (panel === "edit")
    return `<div class="panel"><label class="field"><span>Edit the text directly</span><small>Words between ** ** are bold. In the Minutes, account balances go between \`\`\`balances lines as "Name | amount" — the TOTAL is added for you.</small><textarea id="edit" rows="16" class="mono">${esc(draft)}</textarea></label>
      <div class="actions"><button class="btn ghost" data-act="close">Cancel</button><button class="btn primary" data-act="save-edit">Save my edits</button></div></div>`;
  return "";
}

function vGen(scr) {
  const entry = s.sections[scr.task];
  const draft = entry?.content;
  const approved = entry?.status === "approved";
  if (busy && busy.id === scr.id) {
    return `<section class="card">${eyebrow(scr)}<h1>${esc(scr.title)}</h1>
      <p class="busy"><span class="dots"></span>${busy.what === "carry" ? "Reading last month's minutes for unfinished business…" : `Reading the source material and drafting the ${esc(scr.title)}…`}</p></section>`;
  }
  if (draft === undefined) {
    return `<section class="card">${eyebrow(scr)}<h1>${esc(scr.title)}</h1>${errorBox(scr)}
      ${uiError ? "" : `<p class="busy"><span class="dots"></span>Getting started…</p>`}
      <div class="actions">${backBtn()}</div></section>`;
  }
  const empty = !draft.trim();
  return `<section class="card">
    ${eyebrow(scr)}
    <div class="title-row"><h1>${esc(scr.title)}</h1>${approved ? `<span class="badge">Approved</span>` : ""}</div>
    ${errorBox(scr)}
    ${empty
      ? `<p class="hint">No source material was found for this section. That's expected if this meeting didn't cover it — fill it in by hand if it should be here, or try again if you think it was missed.</p>`
      : `<article class="draft prose">${md(draft)}</article>`}
    <div class="review">
      <p class="check">${esc(scr.check)}</p>
      ${reviewPanel(scr, draft)}
      ${panel ? "" : `<div class="actions">
        ${backBtn()}
        <div class="right">
          ${scr.type === "fixed"
            ? `<button class="btn ghost" data-act="reset">Reset to standard text</button><button class="btn secondary" data-act="edit">Edit it myself</button>`
            : scr.type === "agenda"
            ? `<button class="btn ghost" data-act="recarry">Change Old Business</button><button class="btn ghost" data-act="edit">Edit it myself</button><button class="btn secondary" data-act="change">Ask for changes</button>`
            : empty ? `<button class="btn ghost" data-act="retry">Try again</button>` : `<button class="btn ghost" data-act="edit">Edit it myself</button><button class="btn secondary" data-act="change">Ask for changes</button>`}
          <button class="btn primary" data-act="approve">${approved ? "Continue →" : empty ? "Leave blank — continue →" : "Looks right — continue →"}</button>
        </div></div>`}
    </div>
  </section>`;
}

function vAgenda(scr) {
  const entry = s.sections.AGENDA || {};
  if (busy && busy.id === scr.id) return vGen(scr);
  // Sessions started before the checklist existed already have an agenda.
  if ((entry.carryConfirmed || !entry.carry) && entry.content !== undefined) return vGen(scr);
  if (!entry.carry) {
    return `<section class="card">${eyebrow(scr)}<h1>Agenda</h1>${errorBox(scr)}
      ${uiError ? "" : `<p class="busy"><span class="dots"></span>Getting started…</p>`}<div class="actions">${backBtn()}</div></section>`;
  }
  return `<section class="card">
    ${eyebrow(scr, "Step 1 of 2")}
    <h1>Old Business carried over</h1>
    <p class="lead">From last month's minutes, these items look unfinished. Uncheck anything that was resolved, and add anything that's missing. New Business comes from the files named "New Business…".</p>
    ${errorBox(scr)}
    <div class="carry-list">
      ${entry.carry.length ? entry.carry.map((c, i) => `<label class="carry"><input type="checkbox" data-carry="${i}" ${c.keep ? "checked" : ""}><span><strong>${esc(c.text)}</strong>${c.reason ? `<small>${esc(c.reason)}</small>` : ""}</span></label>`).join("") : `<p class="hint">Nothing in last month's minutes looks unfinished.</p>`}
    </div>
    <div class="add-row"><input id="carry-add" type="text" placeholder="Add an Old Business item…"><button class="btn ghost" data-act="carry-add">Add</button></div>
    <div class="actions">${backBtn()}<div class="right"><button class="btn ghost" data-act="carry-redo">Re-read the minutes</button><button class="btn primary" data-act="carry-go">Draft the agenda with these →</button></div></div>
  </section>`;
}

function billsData() {
  const e = s.sections.BILLS;
  if (!e?.data) setSection("BILLS", { data: billsFromSource(s.source_documents), status: "draft" });
  return s.sections.BILLS.data;
}

function vBills(scr) {
  const data = billsData();
  const approved = s.sections.BILLS.status === "approved";
  const paidRows = (f) => data.paid.filter((r) => r.fund === f);
  const tbp = data.toBePaid;
  return `<section class="card">
    ${eyebrow(scr)}
    <div class="title-row"><h1>Bills</h1>${approved ? `<span class="badge">Approved</span>` : ""}</div>
    <p class="lead">Read straight from <strong>${esc(data.source || "the QuickBooks exports")}</strong> — no AI, so nothing is dropped or invented. Check the totals, and add or fix anything below.</p>
    <h2>Bills To Be Paid</h2>
    <table class="bill-edit">
      <thead><tr><th>Fund</th><th>Vendor</th><th>Description</th><th class="amt">Amount</th><th></th></tr></thead>
      <tbody>${tbp.map((r, i) => `<tr>
        <td><select data-tbp="${i}" data-f="fund">${Object.entries(FUNDS).map(([k, v]) => `<option value="${k}" ${r.fund === k ? "selected" : ""}>${v}</option>`).join("")}</select></td>
        <td><input data-tbp="${i}" data-f="name" value="${esc(r.name)}"></td>
        <td><input data-tbp="${i}" data-f="memo" value="${esc(r.memo)}"></td>
        <td class="amt"><input data-tbp="${i}" data-f="amount" inputmode="decimal" value="${r.amount === "" ? "" : esc(r.amount)}"></td>
        <td><button class="btn ghost small" data-tbp-del="${i}" aria-label="Remove">✕</button></td></tr>`).join("") || `<tr><td colspan="5" class="hint">None yet.</td></tr>`}</tbody>
    </table>
    <p><button class="btn ghost" data-act="tbp-add">+ Add an unpaid bill</button></p>
    ${["GF", "WS"].map((f) => { const t = tbp.filter((r) => r.fund === f && r.name); return `<p class="sum">${FUNDS[f]} to be paid: <strong>$${fmt(total(t))}</strong></p>`; }).join("")}
    <h2>Bills Already Paid</h2>
    <p class="hint">Unchecked rows are left off the packet. (From the QuickBooks exports, the Mayor's and Zoning Administrator's checks start unchecked by request.)</p>
    ${["GF", "WS"].map((f) => { const rows = paidRows(f); return `<h3>${FUNDS[f]}</h3>${rows.length ? `<table class="bill-list"><tbody>${rows.map((r) => `<tr class="${r.include ? "" : "off"}"><td><input type="checkbox" data-paid="${esc(r.id)}" ${r.include ? "checked" : ""}></td><td>${esc(r.date)}</td><td>${esc(r.name)}</td><td>${esc(r.memo)}</td><td class="amt">$${fmt(r.amount)}</td></tr>`).join("")}</tbody></table><p class="sum">Total ${FUNDS[f]} paid: <strong>$${fmt(total(rows.filter((r) => r.include)))}</strong></p>` : `<p class="hint">No ${FUNDS[f]} bills paid were found.</p>`}`; }).join("")}
    <div class="review"><p class="check">${esc(scr.check)}</p>
      <div class="actions">${backBtn()}<div class="right"><button class="btn ghost" data-act="bills-reload">Reload from the folder</button><button class="btn primary" data-act="approve">${approved ? "Continue →" : "Looks right — continue →"}</button></div></div></div>
  </section>`;
}

// ---------- Exhibits ----------
const exMeta = () => {
  if (!s.sections.EXHIBITS) setSection("EXHIBITS", { meta: {}, status: "draft" });
  if (!s.sections.EXHIBITS.meta) s.sections.EXHIBITS.meta = {};
  return s.sections.EXHIBITS.meta;
};
const exItems = () => agendaItems(s.sections.AGENDA?.content);
function syncExhibitsText() {
  s.sections.EXHIBITS.content = atts && atts.length ? exhibitsMarkdown(orderedExhibits(atts, exMeta(), exItems())) : "";
}
// QuickBooks statements (Balance Sheet, P&L, Cash Flow) stay off the website
// per the packet SOP, so they start out checked "keep off website".
const looksFinancial = (filename) => {
  const d = (s.source_documents || []).find((x) => x.filename === filename || `${x.filename}.pdf` === filename);
  return !!d && /balance sheet|profit\s*&\s*loss|statement of cash flows/i.test(d.text || "");
};
async function loadAtts() {
  try {
    atts = await listAttachments(code);
    attErr = "";
    const meta = exMeta();
    for (const a of atts) if (!meta[a.id]) meta[a.id] = { offsite: looksFinancial(a.filename) };
    syncExhibitsText();
  } catch (err) {
    attErr = err.message;
    atts = atts || [];
  }
  render();
}
async function addFiles(files) {
  for (const f of files) {
    attBusy = `Uploading ${f.name}…`;
    render();
    try {
      await uploadAttachment(code, f);
    } catch (err) {
      attErr = `${f.name}: ${err.message}`;
    }
  }
  attBusy = "";
  setSection("EXHIBITS", { status: "draft" });
  save();
  await loadAtts();
}

function vExhibits(scr) {
  if (atts === null) return `<section class="card">${eyebrow(scr)}<h1>Exhibits</h1><p class="busy"><span class="dots"></span>Loading attachments…</p></section>`;
  const meta = exMeta();
  const items = exItems();
  const ordered = orderedExhibits(atts, meta, items);
  const approved = s.sections.EXHIBITS.status === "approved";
  const opts = (sel) => `<option value="">Other / not on agenda</option>${items.map((i) => `<option value="${esc(i.key)}" ${i.key === sel ? "selected" : ""}>${esc(i.label)}</option>`).join("")}`;
  return `<section class="card">
    ${eyebrow(scr)}
    <div class="title-row"><h1>Exhibits</h1>${approved ? `<span class="badge">Approved</span>` : ""}</div>
    <p class="lead">Attach the supporting documents for this meeting. They're printed behind the agenda, lettered in agenda order, in the Council packet. Files named "New Business…" in the Drive folder are added for you.</p>
    ${attErr ? `<div class="error"><p>${esc(attErr)}</p></div>` : ""}
    <label class="dropzone" id="dropzone">
      <input type="file" id="att-input" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.gif,application/pdf,image/jpeg,image/png,image/webp,image/gif">
      <strong>${attBusy ? esc(attBusy) : "Drop files here or tap to choose"}</strong>
      <small>PDF, JPG or PNG, up to 25 MB each. iPhone photos: save as JPEG first.</small>
    </label>
    ${ordered.length ? `<div class="ex-list">${ordered.map((e) => `<div class="ex-row">
      <div class="ex-letter">${esc(e.letter)}</div>
      <div class="ex-fields">
        <label class="field"><span>Title</span><input data-ex="${esc(e.id)}" data-f="title" value="${esc(e.title)}"></label>
        <label class="field"><span>Agenda item</span><select data-ex="${esc(e.id)}" data-f="item">${opts(e.item)}</select></label>
        <label class="inline"><input type="checkbox" data-ex="${esc(e.id)}" data-f="offsite" ${e.offsite ? "checked" : ""}> Keep off website (personnel or FYI-only)</label>
        <p class="ex-file">${esc(e.att.filename)}${e.att.source === "drive" ? " · from the Drive folder" : ""} · ${e.att.url ? `<a href="${esc(e.att.url)}" target="_blank" rel="noopener">View</a> · ` : ""}<button class="linkbtn" data-ex-del="${esc(e.id)}">Remove</button></p>
      </div></div>`).join("")}</div>` : `<p class="hint">No exhibits attached yet.</p>`}
    ${items.length ? "" : `<p class="hint">Tip: draft the Agenda first so you can tie each exhibit to its agenda item.</p>`}
    <div class="review"><p class="check">${esc(scr.check)}</p>
      <div class="actions">${backBtn()}<div class="right"><button class="btn ghost" data-act="ex-refresh">Refresh</button><button class="btn primary" data-act="approve">${approved ? "Continue →" : "Looks right — continue →"}</button></div></div></div>
  </section>`;
}

function vDone() {
  const totalN = SECTION_SCREENS.length;
  const approvedCount = SECTION_SCREENS.filter((x) => s.sections[x.task]?.status === "approved").length;
  const draftedCount = SECTION_SCREENS.filter((x) => (x.task === "BILLS" ? s.sections.BILLS?.data : s.sections[x.task]?.content?.trim())).length;
  return `<section class="card done">
    <p class="eyebrow">All done</p>
    <h1>Draft complete</h1>
    <p class="lead">${draftedCount} of ${totalN} sections have content; ${approvedCount} are approved. <strong>Council packet</strong> is the full Word file to email to Council, with the exhibit pages included. <strong>Website version</strong> is the same packet without the Financial Report and without exhibits marked "keep off website", ready to hand over for posting. The clerk still adds the QuickBooks reports.</p>
    <p id="dl-status" class="note"></p>
    <div class="actions left">
      <button class="btn primary" data-act="word">Council packet (with exhibits)</button>
      <button class="btn secondary" data-act="word-public">Website version</button>
      <button class="btn secondary" data-act="print">Print / Save as PDF</button>
      ${backBtn()}
    </div>
  </section>
  <article class="card prose packet">${md(compilePacket(s))}</article>`;
}

// ---------- Events ----------
function wire(scr, root) {
  root.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); act(b.dataset.act, scr); }));
  root.querySelectorAll("[data-doc-toggle]").forEach((b) =>
    b.addEventListener("click", () => {
      const i = Number(b.dataset.docToggle);
      openDoc = openDoc === i ? null : i;
      render();
    })
  );

  // Bills inputs: typing updates data without re-rendering (keeps focus);
  // leaving a field re-renders so totals update.
  root.querySelectorAll("[data-tbp]").forEach((el) => {
    const upd = () => {
      const r = s.sections.BILLS.data.toBePaid[Number(el.dataset.tbp)];
      r[el.dataset.f] = el.dataset.f === "amount" ? (el.value.trim() === "" ? "" : Number(el.value.replace(/[$,]/g, "")) || 0) : el.value;
      setSection("BILLS", { status: "draft" });
      save();
    };
    el.addEventListener("input", upd);
    el.addEventListener("change", () => { upd(); render(); });
  });
  root.querySelectorAll("[data-tbp-del]").forEach((b) => b.addEventListener("click", () => { s.sections.BILLS.data.toBePaid.splice(Number(b.dataset.tbpDel), 1); setSection("BILLS", { status: "draft" }); save(); render(); }));
  root.querySelectorAll("[data-paid]").forEach((cb) => cb.addEventListener("change", () => { const r = s.sections.BILLS.data.paid.find((x) => x.id === cb.dataset.paid); r.include = cb.checked; setSection("BILLS", { status: "draft" }); save(); render(); }));
  root.querySelectorAll("[data-carry]").forEach((cb) => cb.addEventListener("change", () => { s.sections.AGENDA.carry[Number(cb.dataset.carry)].keep = cb.checked; save(); }));

  // Exhibits: field edits, removal, uploads.
  root.querySelectorAll("[data-ex]").forEach((el) => {
    const upd = () => {
      const m = (exMeta()[el.dataset.ex] ||= {});
      m[el.dataset.f] = el.type === "checkbox" ? el.checked : el.value;
      setSection("EXHIBITS", { status: "draft" });
      syncExhibitsText();
      save();
    };
    el.addEventListener("input", upd);
    el.addEventListener("change", () => { upd(); if (el.dataset.f !== "title") render(); });
  });
  root.querySelectorAll("[data-ex-del]").forEach((b) =>
    b.addEventListener("click", async (e) => {
      e.preventDefault();
      attBusy = "Removing…";
      render();
      try { await deleteAttachment(code, b.dataset.exDel); delete exMeta()[b.dataset.exDel]; } catch (err) { attErr = err.message; }
      attBusy = "";
      setSection("EXHIBITS", { status: "draft" });
      save();
      await loadAtts();
    })
  );
  const input = root.querySelector("#att-input");
  if (input) input.addEventListener("change", () => input.files.length && addFiles([...input.files]));
  const dz = root.querySelector("#dropzone");
  if (dz) {
    dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("over"); });
    dz.addEventListener("dragleave", () => dz.classList.remove("over"));
    dz.addEventListener("drop", (e) => { e.preventDefault(); dz.classList.remove("over"); if (e.dataTransfer.files.length) addFiles([...e.dataTransfer.files]); });
  }
  if (scr.type === "exhibits" && atts === null) return loadAtts();

  // Kick off work automatically when arriving at a section with nothing yet.
  if (busy || uiError) return;
  const entry = s.sections[scr.task];
  if (scr.type === "gen" && entry?.content === undefined) runGen(scr);
  if (scr.type === "fixed" && entry?.content === undefined) { setSection(scr.task, { content: FIXED_DEFAULTS[scr.task], status: "draft" }); save(); render(); }
  if (scr.type === "agenda" && !entry?.carry && entry?.content === undefined) runCarryover(scr);
}

function act(name, scr) {
  switch (name) {
    case "next":
      return next();
    case "back":
      return back();
    case "retry":
      uiError = null;
      if (scr.type === "agenda" && !s.sections.AGENDA?.carryConfirmed) return runCarryover(scr);
      return runGen(scr);
    case "reset":
      setSection(scr.task, { content: FIXED_DEFAULTS[scr.task], status: "draft" });
      save(true);
      return render();
    case "recarry":
      setSection("AGENDA", { carryConfirmed: false });
      if (!s.sections.AGENDA.carry) return runCarryover(scr);
      return render();
    case "carry-redo":
      return runCarryover(scr);
    case "carry-add": {
      const v = $("#carry-add").value.trim();
      if (!v) return;
      s.sections.AGENDA.carry.push({ text: v, reason: "Added by the Clerk", keep: true });
      save();
      return render();
    }
    case "carry-go":
      setSection("AGENDA", { carryConfirmed: true });
      save(true);
      return runGen(scr);
    case "tbp-add":
      s.sections.BILLS.data.toBePaid.push({ fund: "GF", name: "", memo: "", amount: "" });
      return render();
    case "bills-reload": {
      setSection("BILLS", { data: billsFromSource(s.source_documents), status: "draft" });
      save(true);
      return render();
    }
    case "approve":
      setSection(scr.task, { status: "approved" });
      save(true);
      return next();
    case "change":
    case "edit":
      panel = name;
      return render();
    case "close":
      panel = null;
      return render();
    case "rewrite": {
      const fb = $("#feedback").value.trim();
      if (!fb) return;
      return runGen(scr, { feedback: fb });
    }
    case "save-edit": {
      const t = $("#edit").value.trim();
      setSection(scr.task, { content: t, status: "draft" });
      save(true);
      panel = null;
      return render();
    }
    case "word":
    case "word-public": {
      const st = $("#dl-status");
      const progress = (t) => { if (st) st.textContent = t; };
      progress("Building the Word file…");
      return downloadWord(s, { publicVersion: name === "word-public", progress })
        .then(() => progress("Done — check your Downloads folder."))
        .catch((err) => { progress(""); alertBox(err); });
    }
    case "ex-refresh":
      atts = null;
      render();
      return loadAtts();
    case "print":
      return window.print();
  }
}

function alertBox(err) {
  const card = document.querySelector(".card.done");
  if (card) card.insertAdjacentHTML("beforeend", `<div class="error"><p>Couldn't build the Word file: ${esc(err.message)}</p></div>`);
}

// ---------- Start ----------
async function start() {
  const main = $("#screen");
  if (!code) {
    main.innerHTML = `<section class="card"><h1>Missing link</h1><p class="lead">This page needs your session link. Please use the link emailed when the packet source material was ready.</p></section>`;
    return;
  }
  try {
    const data = await loadSession(code);
    s = { ...data, sections: data.sections || {} };
  } catch (err) {
    main.innerHTML = `<section class="card"><h1>Hmm, that link didn't work</h1><p class="lead">${esc(err.message)}</p></section>`;
    return;
  }
  s.pos = "welcome";
  document.title = `Council Packet · ${s.meeting_date || "Draft"}`;
  document.body.classList.add("ready");
  render();
}

start();
