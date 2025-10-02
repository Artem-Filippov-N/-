/* eslint-disable no-undef */
(function () {
	/** @typedef {{ id: string; name: string; line: string; start: string; end: string; progress: number; dependencies?: string[] }} Task */

	const ganttContainer = document.getElementById('gantt');
	const tableBody = document.querySelector('#task-table tbody');
	const addTaskBtn = document.getElementById('add-task');
	const sortBySelect = document.getElementById('sort-by');
	const viewModeSelect = document.getElementById('view-mode');
	const legendEl = document.getElementById('legend');

	/** @type {Record<string,string>} */
	const lineToColor = {};
	const palette = ['#60a5fa', '#34d399', '#fbbf24', '#f87171', '#a78bfa', '#f472b6', '#22d3ee', '#f59e0b'];

	/** @type {Task[]} */
	let tasks = [
		{ id: 'A-100', name: 'Сборка корпуса', line: 'Линия 1', start: addDays(new Date(), -2), end: addDays(new Date(), 2), progress: 30, dependencies: [] },
		{ id: 'B-210', name: 'Пайка платы', line: 'Линия 2', start: addDays(new Date(), -1), end: addDays(new Date(), 1), progress: 60, dependencies: ['A-100'] },
		{ id: 'C-330', name: 'Тестирование', line: 'Линия 1', start: addDays(new Date(), 2), end: addDays(new Date(), 5), progress: 10, dependencies: ['B-210'] },
	];

	/** @type {Gantt | null} */
	let gantt = null;

	function addDays(date, delta) {
		const d = new Date(date);
		d.setDate(d.getDate() + delta);
		return d.toISOString().slice(0, 10);
	}

	function ensureColors() {
		const lines = Array.from(new Set(tasks.map(t => t.line)));
		lines.forEach((line, idx) => {
			if (!lineToColor[line]) lineToColor[line] = palette[idx % palette.length];
		});
	}

	function renderLegend() {
		ensureColors();
		legendEl.innerHTML = '';
		Object.entries(lineToColor).forEach(([line, color]) => {
			const item = document.createElement('div');
			item.className = 'legend-item';
			item.innerHTML = `<span class="legend-swatch" style="background:${color}"></span><span>${escapeHtml(line)}</span>`;
			legendEl.appendChild(item);
		});
	}

	function escapeHtml(s) {
		return String(s)
			.replaceAll('&', '&amp;')
			.replaceAll('<', '&lt;')
			.replaceAll('>', '&gt;')
			.replaceAll('"', '&quot;')
			.replaceAll("'", '&#39;');
	}

	function normalizeTaskForGantt(task) {
		return {
			id: task.id,
			name: `${task.name} (${task.line})`,
			start: task.start,
			end: task.end,
			progress: task.progress,
			dependencies: (task.dependencies || []).join(','),
			custom_class: `line-${cssClassFromText(task.line)}`,
		};
	}

	function cssClassFromText(text) {
		return text.toLowerCase().replace(/[^a-zа-я0-9]+/gi, '-');
	}

	function sortTasks() {
		const mode = sortBySelect.value;
		if (mode === 'start') {
			tasks.sort((a, b) => a.start.localeCompare(b.start));
		} else if (mode === 'line') {
			tasks.sort((a, b) => a.line.localeCompare(b.line) || a.start.localeCompare(b.start));
		}
	}

	function renderTable() {
		tableBody.innerHTML = '';
		tasks.forEach((task) => {
			const tr = document.createElement('tr');
			tr.dataset.id = task.id;
			tr.innerHTML = [
				`<td><input data-field="id" value="${escapeHtml(task.id)}"/></td>`,
				`<td><input data-field="name" value="${escapeHtml(task.name)}"/></td>`,
				`<td><input data-field="line" value="${escapeHtml(task.line)}"/></td>`,
				`<td><input type="date" data-field="start" value="${task.start}"/></td>`,
				`<td><input type="date" data-field="end" value="${task.end}"/></td>`,
				`<td><input type="number" min="0" max="100" step="1" data-field="progress" value="${task.progress}"/></td>`,
				`<td><input data-field="dependencies" placeholder="A-100, B-210" value="${escapeHtml((task.dependencies||[]).join(', '))}"/></td>`,
				`<td class="actions"><button data-action="delete" class="danger">Удалить</button></td>`,
			].join('');
			tableBody.appendChild(tr);
		});
	}

	function rebindTableEvents() {
		tableBody.oninput = (e) => {
			const target = e.target;
			if (!(target instanceof HTMLInputElement)) return;
			const tr = target.closest('tr');
			if (!tr) return;
			const id = tr.dataset.id;
			const field = target.dataset.field;
			const task = tasks.find(t => t.id === id);
			if (!task || !field) return;
			if (field === 'dependencies') {
				task.dependencies = target.value.split(',').map(s => s.trim()).filter(Boolean);
			} else if (field === 'progress') {
				task.progress = clampNumber(parseInt(target.value || '0', 10), 0, 100);
			} else if (field === 'start' || field === 'end') {
				// Keep as YYYY-MM-DD
				task[field] = target.value;
			} else if (field === 'id' || field === 'name' || field === 'line') {
				task[field] = target.value;
			}
			ensureColors();
			renderLegend();
			renderGantt();
		};

		tableBody.onclick = (e) => {
			const target = e.target;
			if (!(target instanceof HTMLButtonElement)) return;
			const tr = target.closest('tr');
			if (!tr) return;
			const id = tr.dataset.id;
			if (target.dataset.action === 'delete') {
				const idx = tasks.findIndex(t => t.id === id);
				if (idx >= 0) {
					tasks.splice(idx, 1);
					renderTable();
					rebindTableEvents();
					renderLegend();
					renderGantt();
				}
			}
		};
	}

	function clampNumber(n, min, max) {
		return Math.max(min, Math.min(max, Number.isFinite(n) ? n : min));
	}

	function renderGantt() {
		ensureColors();
		sortTasks();
		const ganttTasks = tasks.map(normalizeTaskForGantt);
		ganttContainer.innerHTML = '';
		gantt = new Gantt(ganttContainer, ganttTasks, {
			view_mode: viewModeSelect.value,
			language: 'ru',
			custom_popup_html: (task) => {
				return `\n<div class="details">\n  <strong>${escapeHtml(task.name)}</strong><br/>\n  ${task.start} → ${task.end}<br/>\n  Прогресс: ${task.progress}%\n</div>`;
			},
			on_date_change: (task, start, end) => {
				const model = tasks.find(t => t.id === task.id);
				if (!model) return;
				model.start = toIsoDate(start);
				model.end = toIsoDate(end);
				renderTable();
				rebindTableEvents();
			},
			on_progress_change: (task, progress) => {
				const model = tasks.find(t => t.id === task.id);
				if (!model) return;
				model.progress = clampNumber(Math.round(progress), 0, 100);
				renderTable();
				rebindTableEvents();
			}
		});

		// Apply per-line colors via CSS classes
		Object.entries(lineToColor).forEach(([line, color]) => {
			const styleId = `style-${cssClassFromText(line)}`;
			if (!document.getElementById(styleId)) {
				const style = document.createElement('style');
				style.id = styleId;
				style.textContent = `.gantt .bar-wrapper .bar.line-${cssClassFromText(line)} { fill: ${color}; }`;
				document.head.appendChild(style);
			}
		});
	}

	function toIsoDate(d) {
		const iso = new Date(d).toISOString();
		return iso.slice(0, 10);
	}

	function addTask() {
		const baseId = `T-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
		const today = new Date();
		/** @type {Task} */
		const t = {
			id: baseId,
			name: 'Новое задание',
			line: 'Линия 1',
			start: addDays(today, 0),
			end: addDays(today, 2),
			progress: 0,
			dependencies: [],
		};
		tasks.push(t);
		renderTable();
		rebindTableEvents();
		renderLegend();
		renderGantt();
	}

	function bindTopControls() {
		addTaskBtn.onclick = addTask;
		sortBySelect.onchange = () => {
			renderGantt();
		};
		viewModeSelect.onchange = () => {
			if (gantt) gantt.change_view_mode(viewModeSelect.value);
		};
	}

	function init() {
		ensureColors();
		renderLegend();
		renderTable();
		rebindTableEvents();
		bindTopControls();
		renderGantt();
	}

	document.addEventListener('DOMContentLoaded', init);
})();

