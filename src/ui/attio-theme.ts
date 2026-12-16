import { PACKAGE_VERSION } from '@/utils/package-version.js';

/**
 * Shared Attio-inspired Direction B (Compact RevOps Table) CSS design system,
 * inline SVG glyph builders (official Attio mark, LinkedIn, mail, phone, globe,
 * chevron, section icons), and zero-XSS MCP Apps postMessage bridge (#1430).
 *
 * 100% self-contained (zero external CDNs, fonts, or network requests) and
 * renders untrusted CRM text exclusively via `textContent`.
 */

export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app' as const;

export const ATTIO_SHARED_CSS = `
:root {
  --bg: #ffffff;
  --bg-subtle: #fafafa;
  --bg-muted: #f1f3f5;
  --bg-hover: #f3f4f6;
  --border: #e5e7eb;
  --border-subtle: #f0f1f3;
  --text: #111827;
  --text-secondary: #4b5563;
  --text-muted: #6b7280;
  --blue: #2563eb;
  --blue-soft: #eff6ff;
  --blue-text: #1d4ed8;
  --green: #059669;
  --green-soft: #ecfdf5;
  --green-text: #047857;
  --amber: #d97706;
  --amber-soft: #fffbeb;
  --amber-text: #b45309;
  --amber-border: #fde68a;
  --rose: #e11d48;
  --rose-soft: #fff1f2;
  --rose-text: #be123c;
  --purple: #7c3aed;
  --purple-soft: #f5f3ff;
  --purple-text: #6d28d9;
  --linkedin: #0a66c2;
  --bar-track: #e9ecf1;
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --bg: #12141a;
    --bg-subtle: #171a22;
    --bg-muted: #1d212b;
    --bg-hover: #222633;
    --border: #272b38;
    --border-subtle: #1e222d;
    --text: #f3f4f6;
    --text-secondary: #c5cbd6;
    --text-muted: #838b9d;
    --blue: #3b82f6;
    --blue-soft: rgba(59, 130, 246, 0.14);
    --blue-text: #93c5fd;
    --green: #10b981;
    --green-soft: rgba(16, 185, 129, 0.14);
    --green-text: #6ee7b7;
    --amber: #f59e0b;
    --amber-soft: rgba(245, 158, 11, 0.14);
    --amber-text: #fcd34d;
    --amber-border: rgba(245, 158, 11, 0.35);
    --rose: #f43f5e;
    --rose-soft: rgba(244, 63, 94, 0.14);
    --rose-text: #fda4af;
    --purple: #8b5cf6;
    --purple-soft: rgba(139, 92, 246, 0.15);
    --purple-text: #c4b5fd;
    --linkedin: #60a5fa;
    --bar-track: #222633;
  }
}

:root[data-theme="dark"] {
  --bg: #12141a;
  --bg-subtle: #171a22;
  --bg-muted: #1d212b;
  --bg-hover: #222633;
  --border: #272b38;
  --border-subtle: #1e222d;
  --text: #f3f4f6;
  --text-secondary: #c5cbd6;
  --text-muted: #838b9d;
  --blue: #3b82f6;
  --blue-soft: rgba(59, 130, 246, 0.14);
  --blue-text: #93c5fd;
  --green: #10b981;
  --green-soft: rgba(16, 185, 129, 0.14);
  --green-text: #6ee7b7;
  --amber: #f59e0b;
  --amber-soft: rgba(245, 158, 11, 0.14);
  --amber-text: #fcd34d;
  --amber-border: rgba(245, 158, 11, 0.35);
  --rose: #f43f5e;
  --rose-soft: rgba(244, 63, 94, 0.14);
  --rose-text: #fda4af;
  --purple: #8b5cf6;
  --purple-soft: rgba(139, 92, 246, 0.15);
  --purple-text: #c4b5fd;
  --linkedin: #60a5fa;
  --bar-track: #222633;
}

* { box-sizing: border-box; margin: 0; padding: 0; }

body {
  font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--text);
  background: var(--bg);
  -webkit-font-smoothing: antialiased;
  padding: 10px;
}

.app-shell {
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--bg);
  overflow: hidden;
}

.app-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 13px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-subtle);
  flex-wrap: wrap;
}
.header-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.header-right { display: flex; align-items: center; gap: 7px; }
.header-title { font-size: 14px; font-weight: 650; letter-spacing: -0.01em; color: var(--text); }
.title-link {
  display: inline-flex; align-items: center; gap: 7px;
  font-size: 14px; font-weight: 650; letter-spacing: -0.01em;
  color: var(--text); text-decoration: none;
}
.title-link:hover { color: var(--blue-text); }

.sub-strip {
  display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
  padding: 7px 13px; border-bottom: 1px solid var(--border);
  background: var(--bg); font-size: 11.5px; color: var(--text-muted);
}
.sub-strip strong { color: var(--text); font-weight: 600; }

.sec-hd {
  display: flex; align-items: center; justify-content: space-between;
  padding: 6px 13px; font-size: 10.5px; font-weight: 600; text-transform: uppercase;
  letter-spacing: 0.05em; color: var(--text-muted); background: var(--bg-muted);
  border-top: 1px solid var(--border); border-bottom: 1px solid var(--border);
}
.sec-hd-left { display: inline-flex; align-items: center; gap: 6px; }

.icon-svg { width: 13px; height: 13px; flex-shrink: 0; display: block; }
.icon-attio { width: 14px; height: 12.5px; flex-shrink: 0; display: block; }
.chevron-svg {
  width: 14px; height: 14px; display: block; color: var(--text-muted);
  transition: transform 0.15s ease, color 0.12s ease;
}
.chevron-svg.open { transform: rotate(90deg); color: var(--text); }
tr.clickable:hover .chevron-svg { color: var(--text); }

.icon-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  padding: 3px 7px; border-radius: 6px; border: 1px solid var(--border);
  background: var(--bg); color: var(--text-secondary);
  text-decoration: none; font-size: 11px; font-weight: 500; cursor: pointer;
}
.icon-btn:hover { border-color: var(--text-muted); background: var(--bg-hover); color: var(--text); }
.icon-btn-sq { width: 24px; height: 24px; padding: 0; }
.icon-btn-li { color: var(--linkedin); }

.record-link {
  display: inline-flex; align-items: center; gap: 6px;
  color: var(--text); text-decoration: none; font-weight: 500;
  padding: 2px 5px; margin: -2px -5px; border-radius: 5px;
}
.record-link:hover { color: var(--blue-text); background: var(--bg-muted); }
.record-link .icon-attio { color: var(--text-muted); }
.record-link:hover .icon-attio { color: var(--text); }

.action-link {
  display: inline-flex; align-items: center; gap: 6px;
  color: var(--text-secondary); text-decoration: none;
  padding: 2px 6px; margin: -2px -6px; border-radius: 5px;
}
.action-link:hover { color: var(--text); background: var(--bg-muted); }
.action-link .icon-svg { color: var(--text-muted); }
.action-link:hover .icon-svg { color: var(--blue-text); }

.dot { width: 7px; height: 7px; border-radius: 9999px; display: inline-block; flex-shrink: 0; }
.pill {
  display: inline-flex; align-items: center; gap: 5px;
  padding: 2px 7px; border-radius: 9999px;
  font-size: 11px; font-weight: 500; white-space: nowrap;
  background: var(--bg-muted); color: var(--text-secondary);
}
.pill-blue { background: var(--blue-soft); color: var(--blue-text); }
.pill-green { background: var(--green-soft); color: var(--green-text); }
.pill-amber { background: var(--amber-soft); color: var(--amber-text); }
.pill-rose { background: var(--rose-soft); color: var(--rose-text); }
.pill-purple { background: var(--purple-soft); color: var(--purple-text); }

.toolbar {
  display: flex; align-items: center; justify-content: space-between;
  gap: 8px; padding: 7px 13px; border-bottom: 1px solid var(--border); flex-wrap: wrap;
}
.tabs { display: flex; gap: 4px; flex-wrap: wrap; }
.tab-btn {
  padding: 4px 9px; border: 1px solid transparent; border-radius: 6px;
  background: transparent; color: var(--text-secondary);
  font-size: 12px; font-weight: 500; cursor: pointer;
}
.tab-btn:hover { background: var(--bg-hover); color: var(--text); }
.tab-btn.active { background: var(--blue-soft); color: var(--blue-text); }

.search-input {
  padding: 4px 9px; border: 1px solid var(--border); border-radius: 6px;
  background: var(--bg); color: var(--text); font-size: 12px; min-width: 165px;
}
.search-input:focus { outline: none; border-color: var(--blue); }

.kpi-grid {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(125px, 1fr));
  gap: 8px; padding: 10px 13px; border-bottom: 1px solid var(--border); background: var(--bg);
}
.kpi-card {
  padding: 7px 9px; border: 1px solid var(--border); border-radius: 7px; background: var(--bg-subtle);
}
.kpi-label { font-size: 10.5px; color: var(--text-muted); }
.kpi-value { font-size: 15px; font-weight: 650; font-variant-numeric: tabular-nums; margin-top: 2px; }

.banner {
  margin: 8px 13px; padding: 7px 10px; border-radius: 7px; font-size: 12px;
  border: 1px solid var(--amber-border); background: var(--amber-soft); color: var(--amber-text);
}

.empty-state { padding: 20px 13px; text-align: center; color: var(--text-muted); font-size: 12px; }

table { width: 100%; border-collapse: collapse; font-size: 12px; }
th {
  text-align: left; font-size: 11px; font-weight: 500; color: var(--text-muted);
  padding: 6px 13px; border-bottom: 1px solid var(--border); background: var(--bg-subtle);
  white-space: nowrap;
}
th.sortable { cursor: pointer; user-select: none; }
th.sortable:hover { color: var(--text); }
td { padding: 7px 13px; border-bottom: 1px solid var(--border-subtle); vertical-align: middle; color: var(--text); }
tr:last-child td { border-bottom: none; }
tr.clickable { cursor: pointer; }
tr.clickable:hover td { background: var(--bg-hover); }
.num { text-align: right; font-variant-numeric: tabular-nums; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; }
.muted { color: var(--text-muted); }

.expand-row td { background: var(--bg-subtle); padding: 9px 13px 11px 28px; border-bottom: 1px solid var(--border); }
.expand-box { border-left: 2px solid var(--blue); padding-left: 10px; font-size: 12px; color: var(--text-secondary); white-space: pre-wrap; word-break: break-word; }

.bar-wrap { display: flex; align-items: center; gap: 8px; }
.bar-track { flex: 1; height: 6px; border-radius: 9999px; background: var(--bar-track); overflow: hidden; min-width: 60px; }
.bar-fill { height: 100%; border-radius: 9999px; background: var(--blue); }

.hint-bar {
  padding: 6px 13px; font-size: 11px; color: var(--text-muted);
  background: var(--bg-subtle); border-top: 1px solid var(--border);
  display: flex; justify-content: space-between; flex-wrap: wrap; gap: 6px;
}
`;

/**
 * Shared zero-XSS DOM helpers + official Attio SVG mark + glyph builders +
 * MCP Apps postMessage bridge. Never uses innerHTML.
 */
export const MCP_APP_BRIDGE_JS = `
(function() {
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var ATTIO_D = 'M123.285 34.0706C126.853 39.3739 126.853 47.9724 123.285 53.2758L116.115 63.9347H138.078C141.47 63.9347 144.724 65.9378 147.122 69.5033L163.661 94.087C167.229 99.3903 167.229 107.989 163.661 113.292L147.575 137.204C145.176 140.769 141.923 142.772 138.53 142.772H108.557C105.165 142.772 101.912 140.769 99.5129 137.204L83.1683 112.908L66.8237 137.204C64.4251 140.769 61.1718 142.772 57.7796 142.772H27.8061C24.414 142.772 21.1607 140.769 18.7621 137.204L2.67585 113.292C-0.891949 107.989 -0.891949 99.3903 2.67585 94.087L59.4282 9.72697C61.8268 6.16149 65.0801 4.15839 68.4723 4.15839H97.8643C101.257 4.15839 104.51 6.16149 106.908 9.72697L123.285 34.0706ZM102.484 17.7461C100.843 15.3065 98.1818 15.3065 96.5407 17.7461L41.6947 99.2724C40.0535 101.712 40.0535 105.667 41.6947 108.107L56.1652 129.617C57.8064 132.056 60.4673 132.056 62.1085 129.617L116.954 48.0904C118.596 45.6508 118.596 41.6955 116.954 39.256L102.484 17.7461ZM142.859 77.7625C141.218 75.3229 138.557 75.3229 136.916 77.7625L122.446 99.2724C120.804 101.712 120.804 105.667 122.446 108.107L136.916 129.617C138.557 132.056 141.218 132.056 142.859 129.617L157.33 108.107C158.971 105.667 158.971 101.712 157.33 99.2724L142.859 77.7625Z';

  function svgEl(tag, attrs) {
    var n = document.createElementNS(SVG_NS, tag);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  }

  function attioLogo() {
    var s = svgEl('svg', { viewBox: '0 0 167 147', class: 'icon-attio', 'aria-hidden': 'true' });
    s.appendChild(svgEl('path', { fill: 'currentColor', 'fill-rule': 'evenodd', 'clip-rule': 'evenodd', d: ATTIO_D }));
    return s;
  }

  function icon(name, cls) {
    var s = svgEl('svg', { viewBox: '0 0 16 16', class: cls || 'icon-svg', 'aria-hidden': 'true' });
    if (name === 'linkedin') {
      s.appendChild(svgEl('path', { fill: 'currentColor', d: 'M2.5 2A1.5 1.5 0 0 0 1 3.5v9A1.5 1.5 0 0 0 2.5 14h9a1.5 1.5 0 0 0 1.5-1.5v-9A1.5 1.5 0 0 0 11.5 2h-9zM4.9 5.5a.9.9 0 1 1 0-1.8.9.9 0 0 1 0 1.8zm.8 6.5H4.1V6.6h1.6V12zm6.3 0h-1.6V9.2c0-.7-.25-1.2-.9-1.2-.5 0-.8.33-.92.65-.05.12-.06.28-.06.45V12H6.9V6.6h1.55v.75c.22-.35.63-.88 1.53-.88 1.12 0 1.98.73 1.98 2.3V12z' }));
    } else if (name === 'mail') {
      s.appendChild(svgEl('rect', { x: '1.75', y: '3', width: '12.5', height: '10', rx: '1.75', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.35' }));
      s.appendChild(svgEl('path', { d: 'M2.5 4.2L8 8.4l5.5-4.2', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.35', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    } else if (name === 'phone') {
      s.appendChild(svgEl('path', { d: 'M4.2 2.2h2.2l1 2.7-1.4 1.1a9 9 0 0 0 4 4l1.1-1.4 2.7 1v2.2a1.2 1.2 0 0 1-1.3 1.2C6.8 12.6 3.4 9.2 3 3.5a1.2 1.2 0 0 1 1.2-1.3z', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.3', 'stroke-linejoin': 'round' }));
    } else if (name === 'globe') {
      s.appendChild(svgEl('circle', { cx: '8', cy: '8', r: '6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.3' }));
      s.appendChild(svgEl('path', { d: 'M2 8h12M8 2a9 9 0 0 1 0 12M8 2a9 9 0 0 0 0 12', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.2' }));
    } else if (name === 'briefcase') {
      s.appendChild(svgEl('rect', { x: '2', y: '5', width: '12', height: '8.5', rx: '1.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.3' }));
      s.appendChild(svgEl('path', { d: 'M5.5 5V3.5A1.5 1.5 0 0 1 7 2h2a1.5 1.5 0 0 1 1.5 1.5V5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.3' }));
    } else if (name === 'users') {
      s.appendChild(svgEl('circle', { cx: '6', cy: '5.5', r: '2.2', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.3' }));
      s.appendChild(svgEl('path', { d: 'M2 13c0-2.1 1.8-3.5 4-3.5s4 1.4 4 3.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.3', 'stroke-linecap': 'round' }));
    } else if (name === 'clock') {
      s.appendChild(svgEl('circle', { cx: '8', cy: '8', r: '6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.3' }));
      s.appendChild(svgEl('path', { d: 'M8 4.8V8l2.2 1.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.3', 'stroke-linecap': 'round' }));
    } else if (name === 'note') {
      s.appendChild(svgEl('path', { d: 'M4 2h6l3 3v9H4V2z', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.3', 'stroke-linejoin': 'round' }));
      s.appendChild(svgEl('path', { d: 'M6 7.5h4M6 10h3', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.2', 'stroke-linecap': 'round' }));
    } else if (name === 'thread') {
      s.appendChild(svgEl('path', { d: 'M2.5 3.5h11v7.5H7l-3 2.5V11H2.5V3.5z', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.3', 'stroke-linejoin': 'round' }));
    } else if (name === 'chevron') {
      s.appendChild(svgEl('path', { d: 'M6 3.5L10.5 8 6 12.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }
    return s;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  function dotPill(dotColor, cls, text) {
    var p = el('span', 'pill ' + cls);
    var d = el('span', 'dot');
    d.style.background = dotColor;
    p.appendChild(d);
    p.appendChild(document.createTextNode(String(text)));
    return p;
  }

  function iconPill(iconName, cls, text) {
    var p = el('span', 'pill ' + cls);
    p.appendChild(icon(iconName));
    p.appendChild(document.createTextNode(String(text)));
    return p;
  }

  function safeHttpsUrl(url) {
    if (typeof url !== 'string') return null;
    var trimmed = url.trim();
    if (/^https:\\/\\//i.test(trimmed)) return trimmed;
    if (/^[a-z0-9.-]+\\.[a-z]{2,}(\\/.*)?$/i.test(trimmed)) return 'https://' + trimmed;
    return null;
  }

  function recordLink(name, webUrl) {
    var safe = safeHttpsUrl(webUrl);
    if (!safe) {
      var sp = el('span', 'record-link');
      sp.appendChild(attioLogo());
      sp.appendChild(document.createTextNode(String(name)));
      return sp;
    }
    var a = el('a', 'record-link');
    a.href = safe; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.title = 'Open in Attio';
    a.appendChild(attioLogo());
    a.appendChild(document.createTextNode(String(name)));
    return a;
  }

  function makeCopyBtn(value, label) {
    var btn = el('button', 'icon-btn mono', label || value);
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
    icon: icon,
    attioLogo: attioLogo,
    dotPill: dotPill,
    iconPill: iconPill,
    safeHttpsUrl: safeHttpsUrl,
    recordLink: recordLink,
    makeCopyBtn: makeCopyBtn,
    formatNumber: formatNumber,
    notifySize: notifySize,
    mount: function(renderFn) {
      var root = document.getElementById('root');
      function parseTextPayload(raw) {
        if (!raw || !Array.isArray(raw.content)) return null;
        for (var i = 0; i < raw.content.length; i++) {
          var part = raw.content[i];
          if (part && part.type === 'text' && typeof part.text === 'string') {
            var trimmed = part.text.trim();
            if (trimmed.charAt(0) === '{') {
              try { return JSON.parse(trimmed); } catch (_) {}
            }
          }
        }
        return null;
      }

      function extractErrorText(raw) {
        if (raw && raw.structuredContent && raw.structuredContent.error && raw.structuredContent.error.message) {
          return String(raw.structuredContent.error.message);
        }
        if (raw && Array.isArray(raw.content)) {
          for (var i = 0; i < raw.content.length; i++) {
            var part = raw.content[i];
            if (part && part.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
              var trimmed = part.text.trim();
              if (trimmed.charAt(0) === '{') {
                try {
                  var parsed = JSON.parse(trimmed);
                  if (parsed && parsed.error && parsed.error.message) return String(parsed.error.message);
                  if (parsed && parsed.message) return String(parsed.message);
                } catch (_) {}
              }
              return trimmed;
            }
          }
        }
        return 'Tool execution failed.';
      }

      function handlePayload(raw) {
        if (raw && raw.isError === true) {
          clear(root);
          root.appendChild(el('div', 'banner', extractErrorText(raw)));
          notifySize();
          return;
        }
        var envelope = raw && raw.structuredContent
          ? raw.structuredContent
          : (raw && raw.data ? raw : (parseTextPayload(raw) || raw));
        var data = envelope && envelope.data ? envelope.data : envelope;
        clear(root);
        renderFn(root, data || {});
        notifySize();
      }

      window.addEventListener('message', function(ev) {
        var msg = ev.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.id === 1 && Object.prototype.hasOwnProperty.call(msg, 'result')) {
          if (msg.result && msg.result.hostContext) applyTheme(msg.result.hostContext.theme);
          window.parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/initialized' }, '*');
        } else if (msg.method === 'ui/notifications/tool-input') {
          return;
        } else if (msg.id !== undefined && (msg.method === 'ui/resource-teardown' || msg.method === 'ping')) {
          window.parent.postMessage({ jsonrpc: '2.0', id: msg.id, result: {} }, '*');
        } else if (msg.method === 'ui/notifications/tool-result') {
          handlePayload(msg.params);
        } else if (msg.method === 'ui/notifications/host-context-changed') {
          if (msg.params && msg.params.theme) applyTheme(msg.params.theme);
        }
      });

      try {
        window.parent.postMessage({
          jsonrpc: '2.0',
          id: 1,
          method: 'ui/initialize',
          params: {
            appInfo: { name: 'attio-mcp-ui', version: ${JSON.stringify(PACKAGE_VERSION)} },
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
