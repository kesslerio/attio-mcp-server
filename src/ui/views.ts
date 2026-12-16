/**
 * Direction B (Compact RevOps Table) Attio-styled MCP App views (#1430):
 * 1. Meeting Prep Briefing (`account_brief`, `deal_brief`, `person_brief`)
 * 2. Merge Diff Preview (`records_merge`)
 * 3. Sales Pipeline & Aggregate Report (`reports_run`)
 */

import { wrapMcpAppHtml } from '@/ui/attio-theme.js';

const BRIEFING_VIEW_JS = `
window.__attioUi.mount(function(root, data) {
  var ui = window.__attioUi;
  var el = ui.el;
  var openIds = {};

  function getSectionItems(sec) {
    if (Array.isArray(sec)) return sec;
    if (sec && Array.isArray(sec.items)) return sec.items;
    return [];
  }

  var sections = data.sections || {};
  var record = data.person || data.company || data.deal || data.record || {};
  var primary = record.item || record;
  var company = sections.company && sections.company.item;
  var deals = getSectionItems(sections.deals || data.deals);
  if (!deals.length && data.deal) deals = [primary];
  var people = getSectionItems(sections.people || data.people);
  var notes = getSectionItems(sections.notes || data.notes);
  var threads = getSectionItems(sections.threads || data.threads);
  var meetings = getSectionItems(sections.meetings || data.meetings);
  var recordings = getSectionItems(sections.call_recordings || data.call_recordings);
  var failedSections = Object.keys(sections).filter(function(k) { return sections[k] && sections[k].status === 'error'; });
  var errorCount = Math.max(failedSections.length, Object.keys(data.section_errors || {}).length);

  var timeline = [];
  meetings.forEach(function(m, idx) {
    timeline.push({
      id: 'm-' + idx,
      date: String(m.start || m.created_at || '').slice(0, 10),
      type: 'Call',
      icon: 'phone',
      cls: 'pill-purple',
      title: m.title || 'Meeting',
      summary: (m.participants && m.participants.length) ? ('Participants: ' + m.participants.join(', ')) : '',
      full: (m.participants && m.participants.length ? 'Participants: ' + m.participants.join(', ') + '\\n' : '') + (m.description || m.title || '')
    });
  });
  recordings.forEach(function(r, idx) {
    var rTitle = r.title || r.meeting_title || ('Call recording ' + String(r.call_recording_id || r.id || '').slice(0, 8));
    var rSummary = [r.status, r.duration_seconds ? (Math.max(1, Math.round(r.duration_seconds / 60)) + 'm') : null].filter(Boolean).join(' · ');
    timeline.push({
      id: 'r-' + idx,
      date: String(r.created_at || r.started_at || '').slice(0, 10),
      type: 'Recording',
      icon: 'phone',
      cls: 'pill-purple',
      title: rTitle,
      summary: rSummary,
      full: [rTitle, rSummary, r.web_url || ''].filter(Boolean).join('\\n')
    });
  });
  notes.forEach(function(n, idx) {
    var body = n.preview || n.content_plaintext || n.content || '';
    timeline.push({
      id: 'n-' + idx,
      date: String(n.created_at || '').slice(0, 10),
      type: 'Note',
      icon: 'note',
      cls: 'pill-blue',
      title: n.title || '(untitled note)',
      summary: body.slice(0, 90),
      full: body || '(empty note)'
    });
  });
  threads.forEach(function(t, idx) {
    var body = t.latest_comment_preview || t.opening_comment_preview || t.preview || '';
    timeline.push({
      id: 't-' + idx,
      date: String(t.created_at || '').slice(0, 10),
      type: t.is_resolved ? 'Thread' : 'Open Thread',
      icon: 'thread',
      cls: t.is_resolved ? '' : 'pill-amber',
      title: 'Thread (' + (t.comment_count || 1) + ' comment' + ((t.comment_count || 1) === 1 ? '' : 's') + ')',
      summary: body.slice(0, 90),
      full: body || '(no comment preview)'
    });
  });
  var interactions = data.interactions || {};
  var lastEmail = interactions.last_email || interactions.last_email_interaction;
  if (lastEmail) {
    timeline.push({
      id: 'e-0',
      date: String(lastEmail).slice(0, 10),
      type: 'Email',
      icon: 'mail',
      cls: 'pill-green',
      title: 'Last email interaction',
      summary: String(lastEmail),
      full: 'Recorded email interaction at ' + String(lastEmail)
    });
  }
  [['last_meeting', 'Last meeting'], ['next_meeting', 'Next meeting']].forEach(function(pair) {
    if (!interactions[pair[0]]) return;
    var date = String(interactions[pair[0]]);
    timeline.push({ id: pair[0], date: date.slice(0, 10), type: 'Meeting', icon: 'clock', cls: 'pill-purple', title: pair[1], summary: date, full: date });
  });
  timeline.sort(function(a, b) { return b.date.localeCompare(a.date); });
  if (timeline.length > 0) openIds[timeline[0].id] = true;

  function render() {
    ui.clear(root);

    var header = el('div', 'app-header');
    var hl = el('div', 'header-left');
    var titleText = primary.name || data.title || 'Attio Briefing';
    var safeWebUrl = ui.safeHttpsUrl(primary.web_url);
    if (safeWebUrl) {
      var tl = el('a', 'title-link');
      tl.href = safeWebUrl; tl.target = '_blank'; tl.rel = 'noopener noreferrer';
      tl.appendChild(ui.attioLogo());
      tl.appendChild(document.createTextNode(titleText));
      hl.appendChild(tl);
    } else {
      var ts = el('span', 'title-link');
      ts.appendChild(ui.attioLogo());
      ts.appendChild(document.createTextNode(titleText));
      hl.appendChild(ts);
    }
    var domain = Array.isArray(primary.domains) && primary.domains[0] ? primary.domains[0] : null;
    if (domain) {
      var dUrl = ui.safeHttpsUrl(domain);
      if (dUrl) {
        var wc = el('a', 'icon-btn');
        wc.href = dUrl; wc.target = '_blank'; wc.rel = 'noopener noreferrer';
        wc.appendChild(ui.icon('globe')); wc.appendChild(document.createTextNode(domain));
        hl.appendChild(wc);
      }
    }
    if (company) hl.appendChild(ui.recordLink(company.name || company.record_id || 'Company', company.web_url));
    if (primary.location) hl.appendChild(el('span', 'muted', primary.location));
    header.appendChild(hl);

    var hr = el('div', 'header-right');
    var recId = primary.record_id || data.record_id;
    if (recId) hr.appendChild(ui.makeCopyBtn(recId, String(recId).slice(0, 8) + '…'));
    header.appendChild(hr);
    root.appendChild(header);

    if (data.partial || errorCount > 0) {
      root.appendChild(el('div', 'banner', errorCount > 0 ? 'Partial briefing — ' + errorCount + ' section(s) unavailable.' : 'Partial briefing — some sections are unavailable.'));
    }

    var strip = el('div', 'sub-strip num');
    var stripItems = [['Deals', deals.length], ['People', people.length], ['Notes', notes.length], ['Threads', threads.length], ['Meetings', meetings.length]];
    if (recordings.length > 0) stripItems.push(['Recordings', recordings.length]);
    stripItems.forEach(function(p) {
      var sp = el('span');
      sp.appendChild(document.createTextNode(p[0] + ' '));
      sp.appendChild(el('strong', '', String(p[1])));
      strip.appendChild(sp);
    });
    root.appendChild(strip);

    if (deals.length > 0) {
      var shD = el('div', 'sec-hd');
      var shDl = el('span', 'sec-hd-left'); shDl.appendChild(ui.icon('briefcase')); shDl.appendChild(document.createTextNode('Deals (' + deals.length + ')'));
      shD.appendChild(shDl);
      root.appendChild(shD);

      var dt = el('table');
      var dthead = el('thead'); var dhtr = el('tr');
      ['Deal', 'Stage', 'Days in Stage', 'Owner', 'Value'].forEach(function(c, i) {
        dhtr.appendChild(el('th', (i === 2 || i === 4) ? 'num' : '', c));
      });
      dthead.appendChild(dhtr); dt.appendChild(dthead);
      var dtb = el('tbody');
      deals.forEach(function(d) {
        var tr = el('tr');
        var td0 = el('td'); td0.appendChild(ui.recordLink(d.name || d.record_id || 'Deal', d.web_url)); tr.appendChild(td0);
        var td1 = el('td'); td1.appendChild(d.stage ? ui.dotPill('var(--green)', 'pill-green', d.stage) : el('span', 'muted', '—')); tr.appendChild(td1);
        var td2 = el('td', 'num');
        if (typeof d.days_in_stage === 'number') {
          td2.appendChild(el('span', d.days_in_stage > 30 ? 'pill pill-amber' : 'muted', d.days_in_stage + 'd' + (d.days_in_stage > 30 ? ' · stale' : '')));
        } else {
          td2.appendChild(el('span', 'muted', '—'));
        }
        tr.appendChild(td2);
        tr.appendChild(el('td', 'muted', d.owner || '—'));
        tr.appendChild(el('td', 'num', ui.formatNumber(d.value)));
        dtb.appendChild(tr);
      });
      dt.appendChild(dtb);
      root.appendChild(dt);
    }

    if (people.length > 0) {
      var shP = el('div', 'sec-hd');
      var shPl = el('span', 'sec-hd-left'); shPl.appendChild(ui.icon('users')); shPl.appendChild(document.createTextNode('People (' + people.length + ')'));
      shP.appendChild(shPl);
      root.appendChild(shP);

      var pt = el('table');
      var pthead = el('thead'); var phtr = el('tr');
      ['Person', 'Email', 'Phone', ''].forEach(function(c) { phtr.appendChild(el('th', '', c)); });
      pthead.appendChild(phtr); pt.appendChild(pthead);
      var ptb = el('tbody');
      people.forEach(function(p) {
        var tr = el('tr');
        var td0 = el('td');
        td0.appendChild(ui.recordLink(p.name || p.record_id || 'Person', p.web_url));
        if (p.job_title) {
          var jt = el('div', 'muted', p.job_title); jt.style.fontSize = '11px'; jt.style.paddingLeft = '20px';
          td0.appendChild(jt);
        }
        tr.appendChild(td0);

        var tdE = el('td');
        var email = Array.isArray(p.emails) ? p.emails[0] : p.email;
        if (email) {
          var ae = el('a', 'action-link mono'); ae.href = 'mailto:' + email;
          ae.appendChild(ui.icon('mail')); ae.appendChild(document.createTextNode(email));
          tdE.appendChild(ae);
        } else tdE.appendChild(el('span', 'muted', '—'));
        tr.appendChild(tdE);

        var tdPh = el('td');
        var phone = Array.isArray(p.phones) ? p.phones[0] : p.phone;
        if (phone) {
          var ap = el('a', 'action-link mono'); ap.href = 'tel:' + String(phone).replace(/[^+0-9]/g, '');
          ap.appendChild(ui.icon('phone')); ap.appendChild(document.createTextNode(phone));
          tdPh.appendChild(ap);
        } else tdPh.appendChild(el('span', 'muted', '—'));
        tr.appendChild(tdPh);

        var tdLi = el('td', 'num');
        var liUrl = ui.safeHttpsUrl(p.linkedin);
        if (liUrl) {
          var al = el('a', 'icon-btn icon-btn-sq icon-btn-li');
          al.href = liUrl; al.target = '_blank'; al.rel = 'noopener noreferrer'; al.title = 'LinkedIn';
          al.appendChild(ui.icon('linkedin'));
          tdLi.appendChild(al);
        }
        tr.appendChild(tdLi);
        ptb.appendChild(tr);
      });
      pt.appendChild(ptb);
      root.appendChild(pt);
    }

    var shT = el('div', 'sec-hd');
    var shTl = el('span', 'sec-hd-left'); shTl.appendChild(ui.icon('clock')); shTl.appendChild(document.createTextNode('Recent Timeline (' + timeline.length + ')'));
    shT.appendChild(shTl);
    root.appendChild(shT);

    if (timeline.length === 0) {
      root.appendChild(el('div', 'empty-state', 'No recent notes, threads, or meetings recorded.'));
    } else {
      var tt = el('table');
      var ttb = el('tbody');
      timeline.slice(0, 12).forEach(function(item) {
        var isOpen = Boolean(openIds[item.id]);
        var tr = el('tr', 'clickable');
        tr.addEventListener('click', function() { openIds[item.id] = !openIds[item.id]; render(); });
        tr.appendChild(el('td', 'muted mono', item.date || '—'));
        var tdType = el('td'); tdType.appendChild(ui.iconPill(item.icon, item.cls, item.type)); tr.appendChild(tdType);
        var tdTitle = el('td');
        var spT = el('span', '', item.title); spT.style.fontWeight = '500';
        tdTitle.appendChild(spT);
        if (!isOpen && item.summary) tdTitle.appendChild(el('span', 'muted', ' — ' + item.summary));
        tr.appendChild(tdTitle);
        var tdChev = el('td', 'num'); tdChev.appendChild(ui.icon('chevron', 'chevron-svg' + (isOpen ? ' open' : ''))); tr.appendChild(tdChev);
        ttb.appendChild(tr);

        if (isOpen) {
          var er = el('tr', 'expand-row');
          var etd = el('td'); etd.colSpan = 4;
          etd.appendChild(el('div', 'expand-box', item.full));
          er.appendChild(etd);
          ttb.appendChild(er);
        }
      });
      tt.appendChild(ttb);
      root.appendChild(tt);
    }
    ui.notifySize();
  }

  render();
});
`;

const MERGE_DIFF_VIEW_JS = `
window.__attioUi.mount(function(root, data) {
  var ui = window.__attioUi;
  var el = ui.el;

  var plan = data.plan || {};
  var fingerprint = plan.fingerprint || data.plan_fingerprint;
  var header = el('div', 'app-header');
  var left = el('div', 'header-left');
  var isDryRun = data.mode ? data.mode === 'dry_run' : data.dry_run !== false && data.status !== 'merged';
  var isWaiting = data.mode === 'wait';
  left.appendChild(ui.dotPill(isDryRun ? 'var(--amber)' : 'var(--green)', isDryRun ? 'pill-amber' : 'pill-green', isDryRun ? 'Dry Run Preview' : (isWaiting ? 'Merge in progress' : 'Merged')));
  left.appendChild(el('span', 'header-title', 'Merge ' + (data.resource_type || 'records')));
  header.appendChild(left);
  if (fingerprint) {
    header.appendChild(ui.makeCopyBtn(fingerprint, 'Fingerprint: ' + String(fingerprint).slice(0, 10) + '…'));
  }
  root.appendChild(header);

  if (data.message) root.appendChild(el('div', 'banner', data.message));
  var conflicts = Array.isArray(plan.conflicts) ? plan.conflicts : (data.conflicts || []);
  var fills = Array.isArray(plan.fills) ? plan.fills : (data.leftover_fills || data.fields || []);
  var dangerous = Array.isArray(plan.dangerous_fills) ? plan.dangerous_fills : [];
  var linked = Array.isArray(plan.linked_mismatches) ? plan.linked_mismatches : [];
  var rows = [];
  function addRows(items, kind) {
    items.forEach(function(c) {
      if (typeof c === 'string') c = { attribute: c };
      rows.push({
        attribute: c.attribute || c.field || 'unknown',
        keep: c.primary_value !== undefined ? c.primary_value : (c.keep_value !== undefined ? c.keep_value : c.survivor),
        leftover: c.leftover_value !== undefined ? c.leftover_value : c.duplicate,
        kind: c.dangerous ? 'dangerous' : kind
      });
    });
  }
  addRows(conflicts, 'conflict');
  addRows(dangerous, 'dangerous');
  addRows(fills, 'fill');
  addRows(linked, 'linked');

  var strip = el('div', 'sub-strip num');
  [['Survivor', data.new_record_id || plan.primary_record_id || data.keep_record_id || '—'], ['Leftover', plan.leftover_record_id || data.leftover_record_id || '—'], ['Conflicts', conflicts.length], ['Fills', fills.length], ['Dangerous', dangerous.length], ['Linked', linked.length]].forEach(function(p) {
    var sp = el('span'); sp.appendChild(document.createTextNode(p[0] + ' ')); sp.appendChild(el('strong', 'mono', String(p[1]))); strip.appendChild(sp);
  });
  root.appendChild(strip);

  var filterKind = 'all';
  var toolbar = el('div', 'toolbar');
  var tabsWrap = el('div', 'tabs');
  var body = el('div');
  toolbar.appendChild(tabsWrap);
  root.appendChild(toolbar);
  root.appendChild(body);

  function fmtVal(v) {
    if (v === null || v === undefined) return '—';
    if (Array.isArray(v)) return v.length ? v.map(fmtVal).join(', ') : '—';
    if (typeof v === 'object') {
      var text = v.value ?? v.email_address ?? v.phone_number ?? v.domain ?? v.full_name ?? (v.option && v.option.title) ?? (v.status && v.status.title) ?? v.currency_value ?? v.target_record_id ?? v.interacted_at;
      if (text !== undefined && text !== null) return typeof text === 'object' ? JSON.stringify(text) : String(text);
      if (v.referenced_actor_type) return v.referenced_actor_type + ':' + v.referenced_actor_id;
      return JSON.stringify(v);
    }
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
    var thead = el('thead'); var htr = el('tr');
    ['Attribute', 'Severity', 'Survivor (Keep)', 'Leftover'].forEach(function(col) { htr.appendChild(el('th', '', col)); });
    thead.appendChild(htr); table.appendChild(thead);
    var tbody = el('tbody');
    visible.forEach(function(r) {
      var tr = el('tr');
      tr.appendChild(el('td', 'mono', r.attribute));
      var btd = el('td');
      var cls = r.kind === 'dangerous' ? 'pill-rose' : (r.kind === 'conflict' ? 'pill-amber' : 'pill-green');
      var dot = r.kind === 'dangerous' ? 'var(--rose)' : (r.kind === 'conflict' ? 'var(--amber)' : 'var(--green)');
      btd.appendChild(ui.dotPill(dot, cls, r.kind));
      tr.appendChild(btd);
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
    [['all', 'All (' + rows.length + ')'], ['conflict', 'Conflicts'], ['dangerous', 'Dangerous'], ['fill', 'Fills'], ['linked', 'Linked']].forEach(function(t) {
      var btn = el('button', 'tab-btn' + (filterKind === t[0] ? ' active' : ''), t[1]);
      btn.type = 'button';
      btn.addEventListener('click', function() { filterKind = t[0]; renderTabs(); renderTable(); });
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
  left.appendChild(ui.iconPill('briefcase', 'pill-blue', String(data.target_type || 'object').toUpperCase()));
  left.appendChild(el('span', 'header-title', 'Report: ' + (data.target || 'Attio')));
  header.appendChild(left);
  header.appendChild(ui.dotPill(data.truncated ? 'var(--amber)' : 'var(--green)', data.truncated ? 'pill-amber' : 'pill-green', 'Scanned ' + ui.formatNumber(data.scanned_count || 0) + ' / ' + ui.formatNumber(data.max_records || 0) + (data.truncated ? ' (Truncated)' : ' (Complete)')));
  root.appendChild(header);

  if (data.truncated || data.groups_truncated) {
    var notes = [];
    if (data.truncated) notes.push('Truncated at max_records=' + data.max_records + ' — additional matching records exist in Attio.');
    if (data.groups_truncated) notes.push('Showing top ' + (Array.isArray(data.groups) ? data.groups.length : 0) + ' of ' + (data.total_groups || 0) + ' groups.');
    root.appendChild(el('div', 'banner', notes.join(' ')));
  }

  var totals = data.totals && typeof data.totals === 'object' ? data.totals : {};
  var metricKeys = Object.keys(totals);
  var extraMetricKeys = metricKeys.filter(function(k) { return k !== 'count'; });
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
  var primaryMetric = metricKeys[0] || null;
  var totalPrimary = primaryMetric && typeof totals[primaryMetric] === 'number' && totals[primaryMetric] > 0 ? totals[primaryMetric] : 0;
  var primaryNameLower = primaryMetric ? String(primaryMetric).toLowerCase() : '';
  var isNonAdditiveName = /^(avg|min|max)(_|$)/.test(primaryNameLower);
  var groupPrimarySum = 0;
  groups.forEach(function(g) {
    var gv = primaryMetric ? Number(g.metrics && g.metrics[primaryMetric]) : Number(g.count);
    if (Number.isFinite(gv) && gv > 0) groupPrimarySum += gv;
  });
  var showShare = !isNonAdditiveName && totalPrimary > 0 && groupPrimarySum <= totalPrimary * 1.01;

  var toolbar = el('div', 'toolbar');
  toolbar.appendChild(el('span', 'muted', groups.length + ' of ' + (data.total_groups || groups.length) + ' group(s)'));
  var search = el('input', 'search-input');
  search.type = 'search';
  search.placeholder = 'Filter groups…';
  toolbar.appendChild(search);
  root.appendChild(toolbar);

  var body = el('div');
  root.appendChild(body);

  function getVal(row, col) {
    if (col === 'group') return row.group;
    if (col === 'count') return row.count;
    return row.metrics ? row.metrics[col] : null;
  }

  function renderTable() {
    ui.clear(body);
    var q = filterText.trim().toLowerCase();
    var filtered = groups.filter(function(g) { return !q || String(g.group || '').toLowerCase().indexOf(q) !== -1; });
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
    var thead = el('thead'); var htr = el('tr');
    var cols = ['group', 'count'].concat(extraMetricKeys);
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
    thead.appendChild(htr); table.appendChild(thead);

    var tbody = el('tbody');
    filtered.forEach(function(row) {
      var tr = el('tr');
      var gtd = el('td');
      var wrap = el('div', 'bar-wrap');
      wrap.appendChild(el('span', row.group === '(empty)' ? 'muted' : '', row.group));
      if (maxBar > 0) {
        var v = primaryMetric ? Number(row.metrics && row.metrics[primaryMetric]) : Number(row.count);
        var pct = Number.isFinite(v) && v > 0 ? Math.max(2, Math.round((v / maxBar) * 100)) : 0;
        var share = showShare && Number.isFinite(v) ? Math.round((v / totalPrimary) * 100) + '%' : '';
        var track = el('div', 'bar-track');
        var fill = el('div', 'bar-fill'); fill.style.width = pct + '%';
        track.appendChild(fill);
        wrap.appendChild(track);
        if (share) wrap.appendChild(el('span', 'muted num', share));
      }
      gtd.appendChild(wrap);
      tr.appendChild(gtd);
      tr.appendChild(el('td', 'num', ui.formatNumber(row.count)));
      extraMetricKeys.forEach(function(k) { tr.appendChild(el('td', 'num', ui.formatNumber(row.metrics ? row.metrics[k] : null))); });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    body.appendChild(table);
    ui.notifySize();
  }

  search.addEventListener('input', function() { filterText = search.value; renderTable(); });
  renderTable();
});
`;

export function buildBriefingAppHtml(): string {
  return wrapMcpAppHtml('Attio Meeting Prep Briefing', BRIEFING_VIEW_JS);
}

export function buildMergeDiffAppHtml(): string {
  return wrapMcpAppHtml('Attio Merge Diff Preview', MERGE_DIFF_VIEW_JS);
}

export function buildReportAppHtml(): string {
  return wrapMcpAppHtml('Attio Pipeline & Aggregate Report', REPORT_VIEW_JS);
}
