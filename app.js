'use strict';

(function () {
  const STORAGE_KEY = 'prod_planner_v1';

  // DOM references
  const ganttContainerSelector = '#gantt';
  const ganttContainer = document.querySelector(ganttContainerSelector);
  const table = document.getElementById('task-table');
  const tbody = table.querySelector('tbody');
  const statusBox = document.getElementById('status');
  const addBtn = document.getElementById('add-row');
  const delBtn = document.getElementById('delete-rows');
  const saveBtn = document.getElementById('save');
  const loadBtn = document.getElementById('load');
  const sampleBtn = document.getElementById('sample');
  const clearBtn = document.getElementById('clear');
  const viewModeSelect = document.getElementById('view-mode');

  /** @type {any} */
  let gantt = null;
  /** @type {string} */
  let currentViewMode = viewModeSelect ? viewModeSelect.value : 'Month';
  /** Guards to avoid feedback loops */
  let isUpdatingFromGantt = false;
  let isUpdatingFromTable = false;
  let repaintTimer = null;

  // ---------- Utilities ----------
  function showStatus(message, type = 'info', ttlMs = 2000) {
    if (!statusBox) return;
    statusBox.textContent = message;
    statusBox.dataset.type = type;
    if (ttlMs > 0) {
      setTimeout(() => {
        if (statusBox.textContent === message) statusBox.textContent = '';
      }, ttlMs);
    }
  }

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function formatDate(date) {
    if (!(date instanceof Date)) return '';
    const y = date.getFullYear();
    const m = pad2(date.getMonth() + 1);
    const d = pad2(date.getDate());
    return `${y}-${m}-${d}`;
  }
  function parseDateStrict(value) {
    // Expect YYYY-MM-DD; fallback to Date constructor
    if (!value) return null;
    const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(value);
    if (m) {
      const y = Number(m[1]);
      const mo = Number(m[2]);
      const d = Number(m[3]);
      const dt = new Date(Date.UTC(y, mo - 1, d));
      // convert to local date with same yyyy-mm-dd
      return new Date(y, mo - 1, d);
    }
    const dt2 = new Date(value);
    return isNaN(dt2.getTime()) ? null : dt2;
  }
  function today() {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }
  function addDays(date, days) {
    const d = new Date(date.getTime());
    d.setDate(d.getDate() + days);
    return d;
  }
  function clampProgress(p) {
    const n = Math.round(Number(p) || 0);
    if (n < 0) return 0; if (n > 100) return 100; return n;
  }
  function normalizeId(id) {
    if (!id) return '';
    return String(id).trim().replace(/\s+/g, '-').replace(/[^A-Za-z0-9_\-]/g, '').slice(0, 64);
  }
  function splitDeps(depStr) {
    if (!depStr) return [];
    return depStr.split(',').map(s => s.trim()).filter(Boolean);
  }
  function joinDeps(depArr) {
    return depArr.filter(Boolean).join(', ');
  }

  function nextId(existingIds) {
    let i = existingIds.length + 1;
    while (true) {
      const candidate = `T${i}`;
      if (!existingIds.includes(candidate)) return candidate;
      i++;
    }
  }

  function getAllIds() {
    return Array.from(tbody.querySelectorAll('tr')).map(tr => tr.dataset.taskId).filter(Boolean);
  }

  // ---------- Table helpers ----------
  function createRow(task) {
    const tr = document.createElement('tr');
    tr.dataset.taskId = task.id;

    const tdSel = document.createElement('td');
    tdSel.className = 'col-select';
    const sel = document.createElement('input');
    sel.type = 'checkbox'; sel.className = 'row-select';
    tdSel.appendChild(sel);

    const tdId = document.createElement('td');
    tdId.className = 'col-id';
    const idInput = document.createElement('input');
    idInput.type = 'text'; idInput.value = task.id; idInput.className = 'id-input'; idInput.placeholder = 'ID';
    tdId.appendChild(idInput);

    const tdName = document.createElement('td');
    const nameInput = document.createElement('input');
    nameInput.type = 'text'; nameInput.value = task.name || '';
    nameInput.placeholder = 'Наименование'; nameInput.className = 'name-input';
    tdName.appendChild(nameInput);

    const tdStart = document.createElement('td');
    const startInput = document.createElement('input');
    startInput.type = 'date'; startInput.value = task.start || '';
    startInput.className = 'start-input';
    tdStart.appendChild(startInput);

    const tdEnd = document.createElement('td');
    const endInput = document.createElement('input');
    endInput.type = 'date'; endInput.value = task.end || '';
    endInput.className = 'end-input';
    tdEnd.appendChild(endInput);

    const tdRes = document.createElement('td');
    const resInput = document.createElement('input');
    resInput.type = 'text'; resInput.value = task.resource || '';
    resInput.placeholder = 'Ресурс/линия'; resInput.className = 'resource-input';
    tdRes.appendChild(resInput);

    const tdDeps = document.createElement('td');
    const depsInput = document.createElement('input');
    depsInput.type = 'text'; depsInput.value = task.dependencies || '';
    depsInput.placeholder = 'ID через запятую'; depsInput.className = 'deps-input';
    tdDeps.appendChild(depsInput);

    const tdProg = document.createElement('td');
    const progInput = document.createElement('input');
    progInput.type = 'number'; progInput.min = '0'; progInput.max = '100'; progInput.step = '1';
    progInput.value = String(task.progress ?? 0); progInput.className = 'progress-input';
    tdProg.appendChild(progInput);

    tr.append(tdSel, tdId, tdName, tdStart, tdEnd, tdRes, tdDeps, tdProg);
    return tr;
  }

  function readRow(tr) {
    const id = normalizeId(tr.querySelector('.id-input').value) || tr.dataset.taskId || '';
    const name = String(tr.querySelector('.name-input').value || '').trim();
    const startStr = tr.querySelector('.start-input').value || '';
    const endStr = tr.querySelector('.end-input').value || '';
    const resource = String(tr.querySelector('.resource-input').value || '').trim();
    const depsStr = tr.querySelector('.deps-input').value || '';
    const progress = clampProgress(tr.querySelector('.progress-input').value || 0);

    let start = parseDateStrict(startStr);
    let end = parseDateStrict(endStr);
    if (!start) start = today();
    if (!end) end = addDays(start, 1);
    if (end < start) end = addDays(start, 1);

    return {
      id,
      name: name || id,
      start: formatDate(start),
      end: formatDate(end),
      resource,
      dependencies: joinDeps(splitDeps(depsStr)),
      progress
    };
  }

  function collectTasksFromTable() {
    const rows = Array.from(tbody.querySelectorAll('tr'));
    const tasks = rows.map(readRow);

    // Ensure unique IDs
    const seen = new Set();
    for (const t of tasks) {
      let base = t.id || 'T';
      base = normalizeId(base) || 'T';
      let uid = base;
      let i = 1;
      while (seen.has(uid)) { uid = `${base}-${i++}`; }
      if (uid !== t.id) {
        // Update table DOM to reflect enforced unique id
        const row = rows[tasks.indexOf(t)];
        row.dataset.taskId = uid;
        row.querySelector('.id-input').value = uid;
        // Replace in dependencies among tasks (in memory)
        tasks.forEach(other => {
          if (other === t) return;
          const deps = splitDeps(other.dependencies).map(d => d === t.id ? uid : d);
          other.dependencies = joinDeps(deps);
        });
      }
      seen.add(uid);
      t.id = uid;
    }
    // Remove self-dependencies and unknown deps
    const ids = tasks.map(t => t.id);
    for (const t of tasks) {
      const filtered = splitDeps(t.dependencies).filter(d => d !== t.id && ids.includes(d));
      t.dependencies = joinDeps(filtered);
    }
    return tasks;
  }

  function rebuildTable(tasks) {
    tbody.innerHTML = '';
    const ids = tasks.map(t => t.id);
    const uniqueIds = new Set();
    tasks.forEach((t, idx) => {
      let id = normalizeId(t.id) || nextId(Array.from(uniqueIds));
      while (uniqueIds.has(id)) { id = nextId(Array.from(uniqueIds)); }
      uniqueIds.add(id);
      const norm = {
        id,
        name: t.name || id,
        start: t.start || formatDate(today()),
        end: t.end || formatDate(addDays(today(), 1)),
        resource: t.resource || '',
        dependencies: joinDeps(splitDeps(t.dependencies).filter(d => d !== id && ids.includes(d))),
        progress: clampProgress(t.progress ?? 0)
      };
      const row = createRow(norm);
      tbody.appendChild(row);
    });
  }

  // ---------- Gantt ----------
  function makeGanttTasks() {
    const tasks = collectTasksFromTable();
    // Map to Frappe Gantt format
    return tasks.map(t => ({
      id: t.id,
      name: t.name,
      start: t.start,
      end: t.end,
      progress: t.progress,
      dependencies: t.dependencies,
      resource: t.resource
    }));
  }

  function highlightRow(taskId) {
    const rows = Array.from(tbody.querySelectorAll('tr'));
    rows.forEach(r => r.classList.toggle('active', r.dataset.taskId === taskId));
  }

  function buildGantt() {
    const tasks = makeGanttTasks();
    ganttContainer.innerHTML = '';
    gantt = new Gantt(ganttContainer, tasks, {
      view_mode: currentViewMode,
      bar_height: 26,
      padding: 20,
      // eslint-disable-next-line no-unused-vars
      custom_popup_html: function (task) {
        const start = task.start;
        const end = task.end;
        return `\
<div class="details-container">\
  <h5>${task.name}</h5>\
  <p>${start} → ${end}</p>\
  <p>Прогресс: ${task.progress}%</p>\
  ${task.resource ? `<p>Ресурс: ${task.resource}</p>` : ''}\
</div>`;
      },
      on_click: function (task) {
        highlightRow(task.id);
      },
      on_date_change: function (task, start, end) {
        if (isUpdatingFromTable) return;
        isUpdatingFromGantt = true;
        try {
          const row = Array.from(tbody.querySelectorAll('tr')).find(r => r.dataset.taskId === task.id);
          if (row) {
            const startInput = row.querySelector('.start-input');
            const endInput = row.querySelector('.end-input');
            startInput.value = formatDate(start);
            endInput.value = formatDate(end);
          }
        } finally {
          isUpdatingFromGantt = false;
        }
      },
      on_progress_change: function (task, progress) {
        if (isUpdatingFromTable) return;
        isUpdatingFromGantt = true;
        try {
          const row = Array.from(tbody.querySelectorAll('tr')).find(r => r.dataset.taskId === task.id);
          if (row) {
            const progInput = row.querySelector('.progress-input');
            progInput.value = String(clampProgress(progress));
          }
        } finally {
          isUpdatingFromGantt = false;
        }
      },
      on_view_change: function (mode) {
        currentViewMode = mode;
      }
    });
  }

  function scheduleRepaintGantt() {
    if (isUpdatingFromGantt) return; // user is dragging in gantt
    if (repaintTimer) clearTimeout(repaintTimer);
    repaintTimer = setTimeout(() => {
      isUpdatingFromTable = true;
      try {
        buildGantt();
      } catch (e) {
        console.error(e);
      } finally {
        isUpdatingFromTable = false;
      }
    }, 50);
  }

  // ---------- Persistence ----------
  function saveToStorage() {
    const tasks = collectTasksFromTable();
    const data = { version: 1, savedAt: new Date().toISOString(), viewMode: currentViewMode, tasks };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    showStatus('Сохранено');
  }
  function loadFromStorage() {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) { showStatus('Нет сохранённых данных', 'warn'); return; }
    try {
      const data = JSON.parse(raw);
      if (!data || !Array.isArray(data.tasks)) throw new Error('bad format');
      rebuildTable(data.tasks);
      if (data.viewMode) {
        currentViewMode = data.viewMode;
        if (viewModeSelect) viewModeSelect.value = currentViewMode;
      }
      buildGantt();
      showStatus('Загружено из хранилища');
    } catch (e) {
      console.error(e);
      showStatus('Ошибка загрузки данных', 'error', 3000);
    }
  }

  // ---------- Sample / Clear ----------
  function startOfMonth(date) {
    return new Date(date.getFullYear(), date.getMonth(), 1);
  }
  function sampleTasks() {
    const base = startOfMonth(today());
    const t = (offset, days) => ({
      start: formatDate(addDays(base, offset)),
      end: formatDate(addDays(base, offset + days)),
    });
    const a = t(0, 5);
    const b = t(3, 7);
    const c = t(7, 6);
    const d = t(14, 5);
    return [
      { id: 'T1', name: 'Линия A — Партия 1', ...a, resource: 'Линия A', dependencies: '', progress: 20 },
      { id: 'T2', name: 'Линия A — Партия 2', ...b, resource: 'Линия A', dependencies: 'T1', progress: 10 },
      { id: 'T3', name: 'Линия B — Партия 1', ...c, resource: 'Линия B', dependencies: '', progress: 50 },
      { id: 'T4', name: 'Линия C — Партия 1', ...d, resource: 'Линия C', dependencies: 'T2, T3', progress: 0 },
    ];
  }
  function loadSample() {
    rebuildTable(sampleTasks());
    buildGantt();
    showStatus('Загружен пример');
  }
  function clearAll() {
    tbody.innerHTML = '';
    const id = nextId([]);
    const d0 = formatDate(today());
    const d1 = formatDate(addDays(today(), 1));
    tbody.appendChild(createRow({ id, name: 'Новая задача', start: d0, end: d1, resource: '', dependencies: '', progress: 0 }));
    buildGantt();
    showStatus('Очищено');
  }

  // ---------- ID change and dependencies maintenance ----------
  function updateDependenciesOnIdChange(oldId, newId) {
    if (!oldId || !newId || oldId === newId) return;
    Array.from(tbody.querySelectorAll('tr')).forEach(tr => {
      const depsInput = tr.querySelector('.deps-input');
      const deps = splitDeps(depsInput.value).map(d => d === oldId ? newId : d);
      depsInput.value = joinDeps(deps);
    });
  }

  function removeDeletedIdsFromDependencies(deletedIds) {
    Array.from(tbody.querySelectorAll('tr')).forEach(tr => {
      const depsInput = tr.querySelector('.deps-input');
      const deps = splitDeps(depsInput.value).filter(d => !deletedIds.includes(d));
      depsInput.value = joinDeps(deps);
    });
  }

  // ---------- Event wiring ----------
  function onTableInput(e) {
    if (!(e.target instanceof HTMLElement)) return;
    const input = e.target;
    const tr = input.closest('tr');
    if (!tr) return;
    if (isUpdatingFromGantt) return; // avoid loops when gantt updates table

    // Special handling for ID changes
    if (input.classList.contains('id-input')) {
      const before = tr.dataset.taskId;
      let after = normalizeId(input.value);
      if (!after) after = before || nextId(getAllIds());
      // Ensure unique within current table
      const ids = getAllIds().filter(x => x !== before);
      let unique = after;
      let i = 1;
      while (ids.includes(unique)) unique = `${after}-${i++}`;
      if (unique !== input.value) input.value = unique;
      tr.dataset.taskId = unique;
      updateDependenciesOnIdChange(before, unique);
    }

    // Normalize inputs
    if (input.classList.contains('progress-input')) {
      input.value = String(clampProgress(input.value));
    }
    if (input.classList.contains('start-input') || input.classList.contains('end-input')) {
      // ensure end >= start
      const startInput = tr.querySelector('.start-input');
      const endInput = tr.querySelector('.end-input');
      const s = parseDateStrict(startInput.value) || today();
      let eDate = parseDateStrict(endInput.value) || addDays(s, 1);
      if (eDate < s) eDate = addDays(s, 1);
      startInput.value = formatDate(s);
      endInput.value = formatDate(eDate);
    }

    scheduleRepaintGantt();
  }

  function onAddRow() {
    const ids = getAllIds();
    const id = nextId(ids);
    const d0 = formatDate(today());
    const d1 = formatDate(addDays(today(), 1));
    const row = createRow({ id, name: 'Новая задача', start: d0, end: d1, resource: '', dependencies: '', progress: 0 });
    tbody.appendChild(row);
    scheduleRepaintGantt();
  }

  function onDeleteRows() {
    const rows = Array.from(tbody.querySelectorAll('tr'));
    const toDelete = rows.filter(r => r.querySelector('.row-select')?.checked);
    if (toDelete.length === 0) { showStatus('Ничего не выбрано', 'warn'); return; }
    const ids = toDelete.map(r => r.dataset.taskId);
    toDelete.forEach(r => r.remove());
    removeDeletedIdsFromDependencies(ids);
    scheduleRepaintGantt();
  }

  function onSave() { saveToStorage(); }
  function onLoad() { loadFromStorage(); }
  function onSample() { loadSample(); }
  function onClear() { clearAll(); }

  function onChangeViewMode() {
    const mode = viewModeSelect.value;
    currentViewMode = mode;
    if (gantt) {
      try { gantt.change_view_mode(mode); } catch (_) { buildGantt(); }
    }
  }

  // ---------- Init ----------
  function init() {
    // If table is empty, seed one row
    if (tbody.children.length === 0) {
      clearAll();
    } else {
      buildGantt();
    }

    // Delegated table events
    tbody.addEventListener('input', onTableInput);
    tbody.addEventListener('change', onTableInput);

    // Controls
    addBtn && addBtn.addEventListener('click', onAddRow);
    delBtn && delBtn.addEventListener('click', onDeleteRows);
    saveBtn && saveBtn.addEventListener('click', onSave);
    loadBtn && loadBtn.addEventListener('click', onLoad);
    sampleBtn && sampleBtn.addEventListener('click', onSample);
    clearBtn && clearBtn.addEventListener('click', onClear);
    viewModeSelect && viewModeSelect.addEventListener('change', onChangeViewMode);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

