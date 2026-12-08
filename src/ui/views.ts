/**
 * Attio-styled MCP App views (#1430):
 * 1. Record Briefing Card (`account_brief`, `deal_brief`, `person_brief`)
 * 2. Merge Diff Preview (`records_merge`)
 * 3. Pipeline & Aggregate Report (`reports_run`)
 */

import { wrapMcpAppHtml } from '@/ui/attio-theme.js';

const BRIEFING_VIEW_JS = `
window.__attioUi.mount(function(root, data) {
  var ui = window.__attioUi;
  var el = ui.el;

  var header = el('div', 'app-header');
  var left = el('div', 'header-left');
  var kind = data.brief_type || data.resource_type || 'record';
  left.appendChild(el('span', 'pill pill-blue', String(kind).toUpperCase()));
  var title = (data.record && (data.record.name || data.record.title)) || data.title || 'Attio Briefing';
  left.appendChild(el('span', 'header-title', title));
  header.appendChild(left);

  var recordId = data.record_id || (data.record && data.record.id);
  if (recordId) header.appendChild(ui.makeCopyBtn(recordId, 'ID: ' + String(recordId).slice(0, 8) + '…'));
  root.appendChild(header);

  if (data.partial && Array.isArray(data.section_errors) && data.section_errors.length > 0) {
    var warn = el('div', 'banner', 'Partial briefing — ' + data.section_errors.length + ' section(s) could not be loaded: ' + data.section_errors.join(' · '));
    root.appendChild(warn);
  }

  var people = Array.isArray(data.people) ? data.people : [];
  var deals = Array.isArray(data.deals) ? data.deals : [];
  var notes = Array.isArray(data.notes) ? data.notes : [];
  var threads = Array.isArray(data.threads) ? data.threads : [];
  var meetings = Array.isArray(data.meetings) ? data.meetings : [];

  var kpis = el('div', 'kpi-grid');
  [
    ['People', people.length],
    ['Deals', deals.length],
    ['Notes', notes.length],
    ['Threads', threads.length],
    ['Meetings', meetings.length]
  ].forEach(function(pair) {
    var card = el('div', 'kpi-card');
    card.appendChild(el('div', 'kpi-label', pair[0]));
    card.appendChild(el('div', 'kpi-value', ui.formatNumber(pair[1])));
    kpis.appendChild(card);
  });
  root.appendChild(kpis);

  var activeTab = 'overview';
  var filterText = '';
  var toolbar = el('div', 'toolbar');
  var tabsWrap = el('div', 'tabs');
  var tabDefs = [
    ['overview', 'Overview'],
    ['notes', 'Notes (' + notes.length + ')'],
    ['threads', 'Threads (' + threads.length + ')'],
    ['meetings', 'Meetings (' + meetings.length + ')']
  ];
  var search = el('input', 'search-input');
  search.type = 'search';
  search.placeholder = 'Filter briefing…';
  toolbar.appendChild(tabsWrap);
  toolbar.appendChild(search);
  root.appendChild(toolbar);

  var body = el('div', 'section');
  root.appendChild(body);

  function renderBody() {
    ui.clear(body);
    var q = filterText.trim().toLowerCase();
    function matches(str) { return !q || String(str || '').toLowerCase().indexOf(q) !== -1; }

    if (activeTab === 'overview') {
      var list = el('div', 'item-list');
      deals.forEach(function(d) {
        var label = d.name || d.title || d.id || 'Deal';
        if (!matches(label)) return;
        var row = el('div', 'item-row');
        var head = el('div', 'item-row-head');
        head.appendChild(el('span', 'item-row-title', label));
        if (d.stage) head.appendChild(el('span', 'pill pill-emerald', d.stage));
        row.appendChild(head);
        if (d.value !== undefined && d.value !== null) {
          row.appendChild(el('div', 'item-row-meta', 'Value: ' + ui.formatNumber(d.value)));
        }
        list.appendChild(row);
      });
      people.forEach(function(p) {
        var label = p.name || p.email || p.id || 'Person';
        if (!matches(label)) return;
        var row = el('div', 'item-row');
        var head = el('div', 'item-row-head');
        head.appendChild(el('span', 'item-row-title', label));
        head.appendChild(el('span', 'pill', 'Person'));
        row.appendChild(head);
        if (p.email) row.appendChild(el('div', 'item-row-meta', p.email));
        list.appendChild(row);
      });
      if (!list.childNodes.length) {
        body.appendChild(el('div', 'empty-state', 'No linked people or deals matched.'));
      } else {
        body.appendChild(list);
      }
    } else if (activeTab === 'notes') {
      var nList = el('div', 'item-list');
      notes.forEach(function(n) {
        var text = n.content_plaintext || n.content || n.preview || '';
        if (!matches((n.title || '') + ' ' + text)) return;
        var row = el('div', 'item-row');
        var head = el('div', 'item-row-head');
        head.appendChild(el('span', 'item-row-title', n.title || '(untitled note)'));
        if (n.created_at) head.appendChild(el('span', 'item-row-meta', String(n.created_at).slice(0, 10)));
        row.appendChild(head);
        if (text) row.appendChild(el('div', 'item-row-body', text));
        nList.appendChild(row);
      });
      body.appendChild(nList.childNodes.length ? nList : el('div', 'empty-state', 'No notes matched.'));
    } else if (activeTab === 'threads') {
      var tList = el('div', 'item-list');
      threads.forEach(function(t) {
        var preview = t.preview || t.latest_comment || t.thread_id || '';
        if (!matches(preview)) return;
        var row = el('div', 'item-row');
        var head = el('div', 'item-row-head');
        head.appendChild(el('span', 'item-row-title', 'Thread ' + String(t.thread_id || '').slice(0, 8)));
        head.appendChild(el('span', t.resolved ? 'pill' : 'pill pill-amber', t.resolved ? 'Resolved' : 'Open'));
        row.appendChild(head);
        if (preview) row.appendChild(el('div', 'item-row-body', preview));
        tList.appendChild(row);
      });
      body.appendChild(tList.childNodes.length ? tList : el('div', 'empty-state', 'No discussion threads matched.'));
    } else {
      var mList = el('div', 'item-list');
      meetings.forEach(function(m) {
        var label = m.title || m.meeting_id || 'Meeting';
        if (!matches(label)) return;
        var row = el('div', 'item-row');
        var head = el('div', 'item-row-head');
        head.appendChild(el('span', 'item-row-title', label));
        if (m.start) head.appendChild(el('span', 'item-row-meta', String(m.start).slice(0, 16)));
        row.appendChild(head);
        mList.appendChild(row);
      });
      body.appendChild(mList.childNodes.length ? mList : el('div', 'empty-state', 'No meetings matched.'));
    }
    ui.notifySize();
  }

  function renderTabs() {
    ui.clear(tabsWrap);
    tabDefs.forEach(function(def) {
      var btn = el('button', 'tab-btn' + (activeTab === def[0] ? ' active' : ''), def[1]);
      btn.type = 'button';
      btn.addEventListener('click', function() {
        activeTab = def[0];
        renderTabs();
        renderBody();
      });
      tabsWrap.appendChild(btn);
    });
  }

  search.addEventListener('input', function() {
    filterText = search.value;
    renderBody();
  });

  renderTabs();
  renderBody();
});
`;

const MERGE_DIFF_VIEW_JS = `
window.__attioUi.mount(function(root, data) {
  var ui = window.__attioUi;
  var el = ui.el;

  var header = el('div', 'app-header');
  var left = el('div', 'header-left');
  var isDryRun = data.dry_run !== false && data.status !== 'merged';
  left.appendChild(el('span', isDryRun ? 'pill pill-amber' : 'pill pill-emerald', isDryRun ? 'DRY RUN PREVIEW' : 'MERGED'));
  left.appendChild(el('span', 'header-title', 'Merge ' + (data.resource_type || 'records')));
  header.appendChild(left);

  if (data.plan_fingerprint) {
    header.appendChild(ui.makeCopyBtn(data.plan_fingerprint, 'Fingerprint: ' + String(data.plan_fingerprint).slice(0, 10) + '…'));
  }
  root.appendChild(header);

  var conflicts = Array.isArray(data.conflicts) ? data.conflicts : [];
  var fills = Array.isArray(data.leftover_fills) ? data.leftover_fills : (Array.isArray(data.fields) ? data.fields : []);
  var rows = [];
  conflicts.forEach(function(c) {
    rows.push({
      attribute: c.attribute || c.field || 'unknown',
      keep: c.keep_value !== undefined ? c.keep_value : c.survivor,
      leftover: c.leftover_value !== undefined ? c.leftover_value : c.duplicate,
      kind: c.dangerous ? 'dangerous' : 'conflict'
    });
  });
  fills.forEach(function(f) {
    rows.push({
      attribute: f.attribute || f.field || String(f),
      keep: f.keep_value !== undefined ? f.keep_value : '—',
      leftover: f.leftover_value !== undefined ? f.leftover_value : '—',
      kind: 'fill'
    });
  });

  var kpis = el('div', 'kpi-grid');
  [
    ['Survivor', String(data.keep_record_id || '—').slice(0, 12)],
    ['Leftover', String(data.leftover_record_id || '—').slice(0, 12)],
    ['Conflicts', conflicts.length],
    ['Leftover Fills', fills.length]
  ].forEach(function(pair) {
    var card = el('div', 'kpi-card');
    card.appendChild(el('div', 'kpi-label', pair[0]));
    card.appendChild(el('div', 'kpi-value mono', String(pair[1])));
    kpis.appendChild(card);
  });
  root.appendChild(kpis);

  var filterKind = 'all';
  var toolbar = el('div', 'toolbar');
  var tabsWrap = el('div', 'tabs');
  var body = el('div', 'section');
  toolbar.appendChild(tabsWrap);
  root.appendChild(toolbar);
  root.appendChild(body);

  function fmtVal(v) {
    if (v === null || v === undefined) return '—';
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
  }

  function renderTable() {
    ui.clear(body);
    var visible = rows.filter(function(r) { return filterKind === 'all' || r.kind === filterKind; });
    if (!visible.length) {
      body.appendChild(el('div', 'empty-state', 'No field differences in this view.'));
      return;
    }
    var table = el('table');
    var thead = el('thead');
    var htr = el('tr');
    ['Attribute', 'Status', 'Survivor (Keep)', 'Leftover'].forEach(function(col) {
      htr.appendChild(el('th', '', col));
    });
    thead.appendChild(htr);
    table.appendChild(thead);
    var tbody = el('tbody');
    visible.forEach(function(r) {
      var tr = el('tr');
      tr.appendChild(el('td', 'mono', r.attribute));
      var badgeTd = el('td');
      var badgeCls = r.kind === 'dangerous' ? 'pill pill-rose' : (r.kind === 'conflict' ? 'pill pill-amber' : 'pill pill-emerald');
      badgeTd.appendChild(el('span', badgeCls, r.kind));
      tr.appendChild(badgeTd);
      tr.appendChild(el('td', '', fmtVal(r.keep)));
      tr.appendChild(el('td', '', fmtVal(r.leftover)));
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    body.appendChild(table);
    ui.notifySize();
  }

  function renderTabs() {
    ui.clear(tabsWrap);
    [['all', 'All (' + rows.length + ')'], ['conflict', 'Conflicts'], ['dangerous', 'Dangerous'], ['fill', 'Fills']].forEach(function(t) {
      var btn = el('button', 'tab-btn' + (filterKind === t[0] ? ' active' : ''), t[1]);
      btn.type = 'button';
      btn.addEventListener('click', function() {
        filterKind = t[0];
        renderTabs();
        renderTable();
      });
      tabsWrap.appendChild(btn);
    });
  }

  renderTabs();
  renderTable();
});
`;

const REPORT_VIEW_JS = `
window.__attioUi.mount(function(root, data) {
  var ui = window.__attioUi;
  var el = ui.el;

  var header = el('div', 'app-header');
  var left = el('div', 'header-left');
  left.appendChild(el('span', 'pill pill-blue', String(data.target_type || 'object').toUpperCase()));
  left.appendChild(el('span', 'header-title', 'Report: ' + (data.target || 'Attio')));
  header.appendChild(left);
  header.appendChild(el('span', 'pill', 'Scanned ' + ui.formatNumber(data.scanned_count || 0) + ' / ' + ui.formatNumber(data.max_records || 0)));
  root.appendChild(header);

  if (data.truncated) {
    root.appendChild(el('div', 'banner', 'Truncated at max_records=' + data.max_records + ' — additional matching records exist in Attio.'));
  }

  var totals = data.totals && typeof data.totals === 'object' ? data.totals : {};
  var metricKeys = Object.keys(totals);
  var kpis = el('div', 'kpi-grid');
  metricKeys.forEach(function(k) {
    var card = el('div', 'kpi-card');
    card.appendChild(el('div', 'kpi-label', k));
    card.appendChild(el('div', 'kpi-value', ui.formatNumber(totals[k])));
    kpis.appendChild(card);
  });
  root.appendChild(kpis);

  var groups = Array.isArray(data.groups) ? data.groups.slice() : [];
  if (!groups.length) {
    root.appendChild(el('div', 'empty-state', 'No group breakdown requested (totals shown above).'));
    return;
  }

  var sortCol = metricKeys[0] || 'count';
  var sortAsc = false;
  var filterText = '';

  var toolbar = el('div', 'toolbar');
  toolbar.appendChild(el('span', 'header-sub', groups.length + ' of ' + (data.total_groups || groups.length) + ' group(s)'));
  var search = el('input', 'search-input');
  search.type = 'search';
  search.placeholder = 'Filter groups…';
  toolbar.appendChild(search);
  root.appendChild(toolbar);

  var body = el('div', 'section');
  root.appendChild(body);

  var primaryMetric = metricKeys[0] || null;

  function getVal(row, col) {
    if (col === 'group') return row.group;
    if (col === 'count') return row.count;
    return row.metrics ? row.metrics[col] : null;
  }

  function renderTable() {
    ui.clear(body);
    var q = filterText.trim().toLowerCase();
    var filtered = groups.filter(function(g) {
      return !q || String(g.group || '').toLowerCase().indexOf(q) !== -1;
    });
    filtered.sort(function(a, b) {
      var av = getVal(a, sortCol);
      var bv = getVal(b, sortCol);
      var dir = sortAsc ? 1 : -1;
      if (sortCol === 'group') return String(av || '').localeCompare(String(bv || '')) * dir;
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      return (Number(av) - Number(bv)) * dir;
    });

    var maxBar = 0;
    filtered.forEach(function(g) {
      var v = primaryMetric ? Number(g.metrics && g.metrics[primaryMetric]) : Number(g.count);
      if (Number.isFinite(v) && v > maxBar) maxBar = v;
    });

    var table = el('table');
    var thead = el('thead');
    var htr = el('tr');
    var cols = ['group', 'count'].concat(metricKeys);
    cols.forEach(function(col) {
      var label = col === 'group' ? 'Group' : (col === 'count' ? 'Records' : col);
      var arrow = sortCol === col ? (sortAsc ? ' ↑' : ' ↓') : '';
      var th = el('th', 'sortable' + (col !== 'group' ? ' num' : ''), label + arrow);
      th.addEventListener('click', function() {
        if (sortCol === col) sortAsc = !sortAsc;
        else { sortCol = col; sortAsc = col === 'group'; }
        renderTable();
      });
      htr.appendChild(th);
    });
    thead.appendChild(htr);
    table.appendChild(thead);

    var tbody = el('tbody');
    filtered.forEach(function(row) {
      var tr = el('tr');
      var gtd = el('td');
      var wrap = el('div', 'bar-wrap');
      wrap.appendChild(el('span', '', row.group));
      if (maxBar > 0) {
        var v = primaryMetric ? Number(row.metrics && row.metrics[primaryMetric]) : Number(row.count);
        var pct = Number.isFinite(v) && v > 0 ? Math.max(2, Math.round((v / maxBar) * 100)) : 0;
        var track = el('div', 'bar-track');
        var fill = el('div', 'bar-fill');
        fill.style.width = pct + '%';
        track.appendChild(fill);
        wrap.appendChild(track);
      }
      gtd.appendChild(wrap);
      tr.appendChild(gtd);
      tr.appendChild(el('td', 'num', ui.formatNumber(row.count)));
      metricKeys.forEach(function(k) {
        tr.appendChild(el('td', 'num', ui.formatNumber(row.metrics ? row.metrics[k] : null)));
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    body.appendChild(table);
    ui.notifySize();
  }

  search.addEventListener('input', function() {
    filterText = search.value;
    renderTable();
  });

  renderTable();
});
`;

export function buildBriefingAppHtml(): string {
  return wrapMcpAppHtml('Attio Record Briefing', BRIEFING_VIEW_JS);
}

export function buildMergeDiffAppHtml(): string {
  return wrapMcpAppHtml('Attio Merge Diff Preview', MERGE_DIFF_VIEW_JS);
}

export function buildReportAppHtml(): string {
  return wrapMcpAppHtml('Attio Aggregate Report', REPORT_VIEW_JS);
}
