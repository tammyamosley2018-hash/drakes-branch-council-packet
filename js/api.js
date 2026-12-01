import { API_BASE, SUPABASE_ANON_KEY } from "./config.js";

async function call(path, opts = {}) {
  const res = await fetch(API_BASE + path, {
    ...opts,
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      ...(opts.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export const loadSession = (code) => call(`/packet-session/${encodeURIComponent(code)}`);
export const saveSession = (code, patch) =>
  call(`/packet-session/${encodeURIComponent(code)}`, { method: "PUT", body: JSON.stringify(patch) });

// Drafts one section. Not streamed — this is an occasional monthly tool, not
// a high-traffic chat UI, so a short wait with a spinner is a fine tradeoff
// for a much simpler backend/frontend than parsing an SSE event stream.
// `context` carries Clerk-confirmed facts into a draft (e.g. the Old Business
// items she checked off for the Agenda).
export const draftSection = ({ code, section, feedback, previous, context }) =>
  call(`/draft-packet-section`, { method: "POST", body: JSON.stringify({ code, section, feedback, previous, context }) });

// ---------- Exhibit attachments (packet-attachments edge function) ----------
const attUrl = (code, extra = "") => `${API_BASE}/packet-attachments?code=${encodeURIComponent(code)}${extra}`;
const authHeaders = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` };

async function attCall(url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: { ...authHeaders, ...(opts.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export const listAttachments = (code) => attCall(attUrl(code)).then((d) => d.attachments || []);
export const uploadAttachment = (code, file) =>
  attCall(attUrl(code, `&filename=${encodeURIComponent(file.name)}&source=upload`), {
    method: "POST",
    headers: { "Content-Type": file.type || "application/octet-stream" },
    body: file,
  }).then((d) => d.attachment);
export const deleteAttachment = (code, id) => attCall(attUrl(code, `&id=${encodeURIComponent(id)}`), { method: "DELETE" });
