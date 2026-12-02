// Research Atlas — Markdown export (add-on, v0.11.1-md1)
// Read-only: opens the existing local IndexedDB ('research-atlas-local' / 'kv') and never writes to it.
// No network requests, no third-party code. Output is a single .md file downloaded by the browser.
// Rollback: remove the <script src="./export-md.js"> line from index.html and delete this file.

const DB_NAME = 'research-atlas-local';
const STORE = 'kv';

export function readAllLocal() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME);
    // If the database does not exist yet, do NOT create it: abort the upgrade and report.
    req.onupgradeneeded = () => { req.transaction.abort(); };
    req.onerror = () => reject(new Error('Local Atlas database not found in this browser profile.'));
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) { db.close(); reject(new Error('Local store not found.')); return; }
      const tx = db.transaction(STORE, 'readonly');
      const os = tx.objectStore(STORE);
      const out = new Map();
      const cur = os.openCursor();
      cur.onsuccess = () => {
        const c = cur.result;
        if (c) { out.set(String(c.key), c.value); c.continue(); }
      };
      tx.oncomplete = () => { db.close(); resolve(out); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
}

function parse(v, fallback) {
  if (v == null) return fallback;
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch { return fallback; }
}

// Keep user text intact but stop it from breaking the Markdown structure.
function oneLine(s) { return String(s ?? '').replace(/\s+/g, ' ').trim(); }
function quote(s) { return String(s ?? '').replace(/\r\n?/g, '\n').split('\n').map(l => '> ' + l).join('\n'); }
function block(s) { return String(s ?? '').replace(/\r\n?/g, '\n').trim(); }
function pageLabel(p) { const n = Number(p); return Number.isFinite(n) && n >= 0 ? 'p. ' + (n + 1) : 'p. ?'; }
function sourceLabel(s) { return s === 'pdf' ? 'PDF' : s ? String(s) : 'text'; }
function date(s) { const d = new Date(s); return isNaN(d) ? '' : d.toISOString().slice(0, 10); }
function byPage(a, b) { return (Number(a.page) || 0) - (Number(b.page) || 0) || (Number(a.start) || 0) - (Number(b.start) || 0); }

export function buildMarkdown(local, now = new Date()) {
  const papers = parse(local.get('atlas-demo-papers'), []);
  const list = Array.isArray(papers) ? papers.filter(p => p && typeof p.id === 'string') : [];
  const titleOf = id => oneLine(list.find(p => p.id === id)?.title) || '(paper not found)';
  const out = [];
  out.push('---');
  out.push('exported_from: Research Atlas');
  out.push('exported_at: ' + now.toISOString());
  out.push('papers: ' + list.length);
  out.push('---', '');
  out.push('# Research Atlas export', '');
  out.push('Human-written notes and highlights exported from this browser. PDF files are not included.', '');
  out.push('## Contents', '');
  list.forEach((p, i) => out.push(`${i + 1}. ${oneLine(p.title) || '(untitled)'}`));
  out.push('');

  let hCount = 0, tCount = 0, bCount = 0;
  for (const p of list) {
    const r = parse(local.get('atlas-reader-v2-' + p.id), {}) || {};
    const j = parse(local.get('atlas-note-' + p.id), {}) || {};
    const highlights = (Array.isArray(r.highlights) ? r.highlights : []).slice().sort(byPage);
    const thoughts = (Array.isArray(r.thoughts) ? r.thoughts : []).slice().sort(byPage);
    const bookmarks = (Array.isArray(r.bookmarks) ? r.bookmarks : []).slice().sort(byPage);
    hCount += highlights.length; tCount += thoughts.length; bCount += bookmarks.length;

    out.push('---', '');
    out.push('## ' + (oneLine(p.title) || '(untitled)'), '');
    const meta = [
      ['Author', p.author], ['Year', p.year], ['Type', p.type], ['Status', p.status],
      ['Tag', p.tag], ['URL / DOI', p.url], ['PDF file', r.pdfName]
    ].filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '');
    meta.forEach(([k, v]) => out.push(`- **${k}:** ${oneLine(v)}`));
    const prog = r.progress?.pdf;
    if (prog && Number.isSafeInteger(prog.totalPages) && prog.totalPages > 0) {
      const cur = Number.isSafeInteger(prog.page) ? prog.page + 1 : '?';
      out.push(`- **Last visited page:** ${cur} / ${prog.totalPages}`);
    }
    out.push('');

    const jKeys = [['summary', 'Summary'], ['methods', 'Methods'], ['critique', 'Critique'], ['connections', 'Connections']]
      .filter(([k]) => typeof j[k] === 'string' && j[k].trim());
    if (jKeys.length) {
      out.push('### Research journal', '');
      for (const [k, label] of jKeys) out.push('#### ' + label, '', block(j[k]), '');
    }

    if (highlights.length) {
      out.push(`### Highlights (${highlights.length})`, '');
      for (const h of highlights) {
        const style = h.style === 'underline' ? 'underline' : 'highlight';
        out.push(`- ${pageLabel(h.page)} · ${sourceLabel(h.source)} · ${style}${h.color ? ' · ' + oneLine(h.color) : ''}${date(h.createdAt) ? ' · ' + date(h.createdAt) : ''}`);
        out.push('', quote(h.text).replace(/^/gm, '  '), '');
        if (typeof h.note === 'string' && h.note.trim()) out.push('  **My note:** ' + block(h.note).replace(/\n/g, '\n  '), '');
      }
    }

    if (thoughts.length) {
      out.push(`### Thoughts (${thoughts.length})`, '');
      for (const t of thoughts) {
        out.push(`- ${pageLabel(t.page)} · ${sourceLabel(t.source)}${date(t.createdAt) ? ' · ' + date(t.createdAt) : ''}`);
        out.push('', '  ' + block(t.text).replace(/\n/g, '\n  '), '');
        if (t.linkPaperId) {
          const type = t.connectionType ? oneLine(t.connectionType) + ' → ' : '↔ ';
          out.push(`  *Connection (made by me):* ${type}${titleOf(t.linkPaperId)}`);
          if (t.connectionReason) out.push('  *Reason:* ' + oneLine(t.connectionReason));
          out.push('');
        }
      }
    }

    if (bookmarks.length) {
      out.push(`### Bookmarks (${bookmarks.length})`, '');
      for (const b of bookmarks) out.push(`- ${pageLabel(b.page)} · ${sourceLabel(b.source)} · ${oneLine(b.label) || 'Bookmark'}`);
      out.push('');
    }

    if (!jKeys.length && !highlights.length && !thoughts.length && !bookmarks.length) out.push('*No notes yet.*', '');
  }
  return { markdown: out.join('\n'), counts: { papers: list.length, highlights: hCount, thoughts: tCount, bookmarks: bCount } };
}

async function exportNow(btn) {
  const original = btn.textContent;
  btn.disabled = true; btn.textContent = 'Preparing…';
  try {
    const local = await readAllLocal();
    const { markdown, counts } = buildMarkdown(local);
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'research-atlas-notes-' + new Date().toISOString().slice(0, 10) + '.md';
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    btn.textContent = `Exported ${counts.papers} papers · ${counts.highlights} highlights · ${counts.thoughts} thoughts`;
    setTimeout(() => { btn.textContent = original; }, 6000);
  } catch (e) {
    console.warn('[Atlas md export]', e);
    btn.textContent = 'Export failed — nothing was changed';
    setTimeout(() => { btn.textContent = original; }, 6000);
  } finally {
    btn.disabled = false;
  }
}

function mount() {
  if (document.getElementById('exportMarkdown')) return;
  const btn = document.createElement('button');
  btn.id = 'exportMarkdown';
  btn.type = 'button';
  btn.className = 'btn light';
  btn.textContent = 'Export Markdown (.md)';
  btn.title = 'Download your notes, highlights, thoughts and bookmarks as one Markdown file (read-only, no upload)';
  btn.style.cssText = 'position:fixed;bottom:96px;right:16px;z-index:150;font-size:12px';
  btn.addEventListener('click', () => exportNow(btn));
  document.body.append(btn);
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
}
