/**
 * Shared Attio-inspired Operate-mode CSS design system and zero-XSS MCP Apps
 * postMessage bridge (`io.modelcontextprotocol/ui`, #1430).
 *
 * All views are 100% self-contained (zero external fonts, scripts, or network
 * requests) and render untrusted CRM text exclusively via `textContent`.
 */

export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app' as const;

export const ATTIO_SHARED_CSS = `
:root {
  --bg: #ffffff;
  --bg-subtle: #fbfbfc;
  --bg-hover: #f4f5f7;
  --bg-pill: #f1f3f5;
  --border: #e5e7eb;
  --border-strong: #d1d5db;
  --text: #111827;
  --text-secondary: #4b5563;
  --text-muted: #6b7280;
  --accent: #2563eb;
  --accent-soft: #eff6ff;
  --accent-text: #1d4ed8;
  --emerald-bg: #ecfdf5;
  --emerald-text: #047857;
  --amber-bg: #fffbeb;
  --amber-text: #b45309;
  --amber-border: #fde68a;
  --rose-bg: #fff1f2;
  --rose-text: #be123c;
  --rose-border: #fecdd3;
  --bar-track: #f3f4f6;
  --radius-card: 10px;
  --radius-control: 6px;
  --radius-pill: 9999px;
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --bg: #111318;
    --bg-subtle: #161922;
    --bg-hover: #1e222e;
    --bg-pill: #232735;
    --border: #272b38;
    --border-strong: #373d4f;
    --text: #f3f4f6;
    --text-secondary: #c7ccd6;
    --text-muted: #8b93a6;
    --accent: #60a5fa;
    --accent-soft: rgba(59, 130, 246, 0.16);
    --accent-text: #93c5fd;
    --emerald-bg: rgba(16, 185, 129, 0.14);
    --emerald-text: #6ee7b7;
    --amber-bg: rgba(245, 158, 11, 0.14);
    --amber-text: #fcd34d;
    --amber-border: rgba(245, 158, 11, 0.35);
    --rose-bg: rgba(244, 63, 94, 0.15);
    --rose-text: #fda4af;
    --rose-border: rgba(244, 63, 94, 0.35);
    --bar-track: #1f2430;
  }
}

:root[data-theme="dark"] {
  --bg: #111318;
  --bg-subtle: #161922;
  --bg-hover: #1e222e;
  --bg-pill: #232735;
  --border: #272b38;
  --border-strong: #373d4f;
  --text: #f3f4f6;
  --text-secondary: #c7ccd6;
  --text-muted: #8b93a6;
  --accent: #60a5fa;
  --accent-soft: rgba(59, 130, 246, 0.16);
  --accent-text: #93c5fd;
  --emerald-bg: rgba(16, 185, 129, 0.14);
  --emerald-text: #6ee7b7;
  --amber-bg: rgba(245, 158, 11, 0.14);
  --amber-text: #fcd34d;
  --amber-border: rgba(245, 158, 11, 0.35);
  --rose-bg: rgba(244, 63, 94, 0.15);
  --rose-text: #fda4af;
  --rose-border: rgba(244, 63, 94, 0.35);
  --bar-track: #1f2430;
}

* { box-sizing: border-box; margin: 0; padding: 0; }

body {
  font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  font-size: 13px;
  line-height: 1.45;
  color: var(--text);
  background: var(--bg);
  -webkit-font-smoothing: antialiased;
  padding: 12px;
}

.app-shell {
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  background: var(--bg);
  overflow: hidden;
}

.app-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-subtle);
  flex-wrap: wrap;
}

.header-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
.header-title { font-size: 14px; font-weight: 600; letter-spacing: -0.01em; color: var(--text); }
.header-sub { font-size: 12px; color: var(--text-muted); }

.pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  font-size: 11px;
  font-weight: 500;
  background: var(--bg-pill);
  color: var(--text-secondary);
  white-space: nowrap;
}
.pill-blue { background: var(--accent-soft); color: var(--accent-text); }
.pill-emerald { background: var(--emerald-bg); color: var(--emerald-text); }
.pill-amber { background: var(--amber-bg); color: var(--amber-text); }
.pill-rose { background: var(--rose-bg); color: var(--rose-text); }

.copy-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-control);
  background: var(--bg);
  color: var(--text-secondary);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  cursor: pointer;
}
.copy-btn:hover { background: var(--bg-hover); border-color: var(--border-strong); }

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 14px;
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
}

.tabs { display: flex; gap: 4px; flex-wrap: wrap; }
.tab-btn {
  padding: 4px 9px;
  border: 1px solid transparent;
  border-radius: var(--radius-control);
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.tab-btn:hover { background: var(--bg-hover); color: var(--text); }
.tab-btn.active {
  background: var(--accent-soft);
  color: var(--accent-text);
  border-color: transparent;
}

.search-input {
  padding: 4px 9px;
  border: 1px solid var(--border);
  border-radius: var(--radius-control);
  background: var(--bg);
  color: var(--text);
  font-size: 12px;
  min-width: 170px;
}
.search-input:focus { outline: none; border-color: var(--accent); }

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(125px, 1fr));
  gap: 8px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-subtle);
}
.kpi-card {
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
}
.kpi-label { font-size: 11px; color: var(--text-muted); margin-bottom: 2px; }
.kpi-value { font-size: 16px; font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }

.banner {
  margin: 10px 14px 0;
  padding: 8px 10px;
  border-radius: 7px;
  font-size: 12px;
  border: 1px solid var(--amber-border);
  background: var(--amber-bg);
  color: var(--amber-text);
}
.banner-rose {
  border-color: var(--rose-border);
  background: var(--rose-bg);
  color: var(--rose-text);
}

.section { padding: 12px 14px; }
.empty-state { padding: 24px 14px; text-align: center; color: var(--text-muted); font-size: 12px; }

table { width: 100%; border-collapse: collapse; font-size: 12px; }
th {
  text-align: left;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  padding: 7px 10px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-subtle);
  white-space: nowrap;
}
th.sortable { cursor: pointer; user-select: none; }
th.sortable:hover { color: var(--text); }
td {
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  vertical-align: top;
  color: var(--text);
}
tr:last-child td { border-bottom: none; }
tr:hover td { background: var(--bg-hover); }
.num { text-align: right; font-variant-numeric: tabular-nums; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; }

.bar-wrap { display: flex; align-items: center; gap: 8px; }
.bar-track { flex: 1; height: 6px; border-radius: 9999px; background: var(--bar-track); overflow: hidden; min-width: 60px; }
.bar-fill { height: 100%; border-radius: 9999px; background: var(--accent); }

.item-list { display: flex; flex-direction: column; gap: 6px; }
.item-row {
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
}
.item-row-head { display: flex; justify-content: space-between; gap: 8px; align-items: center; margin-bottom: 3px; }
.item-row-title { font-weight: 500; color: var(--text); }
.item-row-meta { font-size: 11px; color: var(--text-muted); }
.item-row-body { font-size: 12px; color: var(--text-secondary); white-space: pre-wrap; word-break: break-word; }
`;

/**
 * Shared client-side bootstrap for MCP Apps iframe bridge + safe DOM helpers.
 * Never uses innerHTML on untrusted data.
 */
export const MCP_APP_BRIDGE_JS = `
(function() {
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function makeCopyBtn(value, label) {
    var btn = el('button', 'copy-btn', label || value);
    btn.type = 'button';
    btn.title = 'Copy ' + value;
    btn.addEventListener('click', function() {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(String(value)).then(function() {
          var prev = btn.textContent;
          btn.textContent = 'Copied';
          setTimeout(function() { btn.textContent = prev; }, 1200);
        }).catch(function() {});
      }
    });
    return btn;
  }

  function formatNumber(val) {
    if (val === null || val === undefined) return '—';
    if (typeof val === 'number') {
      return Number.isInteger(val)
        ? val.toLocaleString()
        : val.toLocaleString(undefined, { maximumFractionDigits: 2 });
    }
    return String(val);
  }

  function notifySize() {
    try {
      var h = Math.ceil(document.documentElement.scrollHeight);
      window.parent.postMessage({
        jsonrpc: '2.0',
        method: 'ui/notifications/size-changed',
        params: { height: h }
      }, '*');
    } catch (_) {}
  }

  function applyTheme(theme) {
    if (theme === 'dark' || theme === 'light') {
      document.documentElement.setAttribute('data-theme', theme);
    }
  }

  window.__attioUi = {
    el: el,
    clear: clear,
    makeCopyBtn: makeCopyBtn,
    formatNumber: formatNumber,
    notifySize: notifySize,
    mount: function(renderFn) {
      var root = document.getElementById('root');
      function handlePayload(raw) {
        var data = raw && raw.structuredContent
          ? (raw.structuredContent.data || raw.structuredContent)
          : (raw && raw.data ? raw.data : raw);
        clear(root);
        renderFn(root, data || {});
        notifySize();
      }

      window.addEventListener('message', function(ev) {
        var msg = ev.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.method === 'ui/notifications/tool-result') {
          handlePayload(msg.params);
        } else if (msg.method === 'ui/notifications/host-context-changed') {
          if (msg.params && msg.params.theme) applyTheme(msg.params.theme);
        }
      });

      // Announce readiness per MCP Apps ext-apps handshake
      try {
        window.parent.postMessage({
          jsonrpc: '2.0',
          id: 1,
          method: 'ui/initialize',
          params: {
            appInfo: { name: 'attio-mcp-ui', version: '1.0.0' },
            appCapabilities: {},
            protocolVersion: '2026-01-26'
          }
        }, '*');
      } catch (_) {}

      if (window.__INITIAL_PAYLOAD__) {
        handlePayload(window.__INITIAL_PAYLOAD__);
      } else {
        clear(root);
        root.appendChild(el('div', 'empty-state', 'Waiting for Attio tool result…'));
      }
    }
  };
})();
`;

export function wrapMcpAppHtml(title: string, viewScript: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>${ATTIO_SHARED_CSS}</style>
</head>
<body>
<div id="root" class="app-shell"></div>
<script>${MCP_APP_BRIDGE_JS}</script>
<script>${viewScript}</script>
</body>
</html>`;
}
