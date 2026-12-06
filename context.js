/**
 * Context Indicator for SillyTavern (Chat Completion).
 * A small floating bubble shows how full the context is: green is fine, yellow is getting full, red is almost full.
 * Tap it to see where the tokens go (chat history, lorebook, persona, and so on).
 * Drag it anywhere. The size and the colour limits are adjustable in the panel.
 *
 * Numbers come from SillyTavern's own prompt manager, measured the last time a prompt was built.
 */
import { promptManager } from '/scripts/openai.js';

const MODULE = 'context_indicator';
const DEFAULTS = Object.freeze({ size: 40, warn: 75, danger: 90, pos: null });
const REFRESH_EVENTS = ['CHAT_COMPLETION_PROMPT_READY', 'GENERATION_ENDED', 'MESSAGE_RECEIVED', 'CHAT_CHANGED', 'SETTINGS_UPDATED', 'OAI_PRESET_CHANGED_AFTER'];

// Which prompt-manager entries belong to which row of the breakdown. Anything else counts as "Preset prompts".
const GROUPS = [
    { label: 'Chat history', ids: ['chatHistory'] },
    { label: 'Lorebook', ids: ['worldInfoBefore', 'worldInfoAfter'] },
    { label: 'Persona', ids: ['personaDescription'] },
    { label: 'Character', ids: ['charDescription', 'charPersonality', 'scenario'] },
    { label: 'Dialogue examples', ids: ['dialogueExamples'] },
    { label: 'Summary & extensions', ids: ['summary', 'authorsNote', 'vectorsMemory', 'vectorsDataBank', 'smartContext'] },
];
const OTHER_LABEL = 'Preset prompts';
const COLORS = { ok: '#4caf7a', warn: '#e0b341', danger: '#d9534f', idle: '#8a8f98' };

const ctx = () => SillyTavern.getContext();
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function el(tag, className = '', text = '') {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
}

/* ---------- settings ---------- */
function getSettings() {
    const { extensionSettings } = ctx();
    extensionSettings[MODULE] ??= structuredClone(DEFAULTS);
    const s = extensionSettings[MODULE];
    for (const [key, value] of Object.entries(DEFAULTS)) {
        if (s[key] === undefined) s[key] = structuredClone(value);
    }
    return s;
}
const save = () => ctx().saveSettingsDebounced();

/* ---------- measuring ---------- */
let measuredAt = 0;

function measure() {
    const c = ctx();
    if (c.mainApi !== 'openai') return { supported: false };

    const live = c.chatCompletionSettings ?? {};
    const max = Number(live.openai_max_context) || 0;
    const reserve = Number(live.openai_max_tokens) || 0;
    const counts = promptManager?.tokenHandler?.getCounts?.() ?? {};

    const rows = new Map();
    let used = 0;
    for (const [id, value] of Object.entries(counts)) {
        const n = Number(value);
        if (!Number.isFinite(n) || n <= 0) continue;
        used += n;
        const label = GROUPS.find((g) => g.ids.includes(id))?.label ?? OTHER_LABEL;
        rows.set(label, (rows.get(label) ?? 0) + n);
    }
    if (used > 0) measuredAt = Date.now();
    return { supported: true, max, reserve, used, rows: [...rows].sort((a, b) => b[1] - a[1]) };
}

function level(percent) {
    const s = getSettings();
    if (percent >= s.danger) return 'danger';
    if (percent >= s.warn) return 'warn';
    return 'ok';
}

/* ---------- bubble ---------- */
let bubble, textNode, panel;

function sizePx() {
    return clamp(Number(getSettings().size) || DEFAULTS.size, 28, 72);
}

function placeBubble(left, top) {
    const size = sizePx();
    bubble.style.left = `${clamp(left, 4, Math.max(4, innerWidth - size - 4))}px`;
    bubble.style.top = `${clamp(top, 4, Math.max(4, innerHeight - size - 4))}px`;
}

function applyPosition() {
    const size = sizePx();
    const pos = getSettings().pos ?? { x: 0.88, y: 0.2 };
    placeBubble(pos.x * (innerWidth - size), pos.y * (innerHeight - size));
}

function savePosition() {
    const size = sizePx();
    const room = (total) => Math.max(1, total - size);
    getSettings().pos = {
        x: clamp(bubble.offsetLeft / room(innerWidth), 0, 1),
        y: clamp(bubble.offsetTop / room(innerHeight), 0, 1),
    };
    save();
}

function enableDrag() {
    let start = null;
    bubble.addEventListener('pointerdown', (e) => {
        bubble.setPointerCapture(e.pointerId);
        start = { x: e.clientX, y: e.clientY, left: bubble.offsetLeft, top: bubble.offsetTop, moved: false };
    });
    bubble.addEventListener('pointermove', (e) => {
        if (!start) return;
        const dx = e.clientX - start.x;
        const dy = e.clientY - start.y;
        if (!start.moved && Math.hypot(dx, dy) < 6) return;
        start.moved = true;
        placeBubble(start.left + dx, start.top + dy);
        if (isOpen()) placePanel();
    });
    bubble.addEventListener('pointerup', () => {
        if (!start) return;
        const moved = start.moved;
        start = null;
        if (moved) savePosition();
        else toggle();
    });
    bubble.addEventListener('pointercancel', () => { start = null; });
    bubble.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
    });
}

function buildBubble() {
    bubble = el('div', 'qci-bubble');
    bubble.id = 'qci_bubble';
    bubble.tabIndex = 0;
    bubble.setAttribute('role', 'button');
    bubble.title = 'Context';
    textNode = el('span', 'qci-text', '--');
    bubble.append(textNode);
    document.body.append(bubble);
    enableDrag();
}

function updateBubble(data) {
    const size = sizePx();
    bubble.style.setProperty('--qci-size', `${size}px`);

    let percent = 0;
    let state = 'idle';
    let label = '--';
    if (data.supported && data.max > 0 && data.used > 0) {
        percent = (data.used / data.max) * 100;
        state = level(percent);
        label = `${Math.round(percent)}%`;
    }
    bubble.style.setProperty('--qci-p', String(clamp(percent, 0, 100)));
    bubble.style.setProperty('--qci-color', COLORS[state]);
    textNode.textContent = label;
    bubble.title = data.supported ? (data.used ? `Context ${label}` : 'Context: not measured yet') : 'Context indicator works with Chat Completion only';
}

/* ---------- panel ---------- */
const fmt = (n) => Math.round(n).toLocaleString();

function placePanel() {
    const rect = bubble.getBoundingClientRect();
    const width = Math.min(320, innerWidth - 16);
    panel.style.width = `${width}px`;
    panel.style.left = `${clamp(rect.left + rect.width / 2 - width / 2, 8, innerWidth - width - 8)}px`;

    const below = innerHeight - rect.bottom - 8;
    const above = rect.top - 8;
    if (below >= above) {
        panel.style.top = `${rect.bottom + 8}px`;
        panel.style.bottom = 'auto';
        panel.style.maxHeight = `${Math.max(160, below - 8)}px`;
    } else {
        panel.style.bottom = `${innerHeight - rect.top + 8}px`;
        panel.style.top = 'auto';
        panel.style.maxHeight = `${Math.max(160, above - 8)}px`;
    }
}

function barRow(label, tokens, max, extra = '') {
    const percent = max > 0 ? (tokens / max) * 100 : 0;
    const row = el('div', 'qci-row');
    const head = el('div', 'qci-row-head');
    head.append(el('span', 'qci-row-label', label), el('span', 'qci-row-value', `${fmt(tokens)} · ${percent < 10 ? percent.toFixed(1) : Math.round(percent)}%`));
    const track = el('div', 'qci-track');
    const fill = el('div', `qci-fill ${extra}`);
    fill.style.width = `${clamp(percent, 0, 100)}%`;
    track.append(fill);
    row.append(head, track);
    return row;
}

function numberField(label, value, min, max, onChange) {
    const wrap = el('label', 'qci-field');
    const input = el('input', 'text_pole');
    input.type = 'number';
    input.min = String(min);
    input.max = String(max);
    input.value = String(value);
    input.addEventListener('change', () => {
        const n = Number(input.value);
        if (Number.isFinite(n)) onChange(clamp(Math.round(n), min, max));
    });
    wrap.append(el('span', '', label), input);
    return wrap;
}

function renderPanel(data = measure()) {
    if (!panel) return;
    const s = getSettings();
    panel.replaceChildren();

    const header = el('div', 'qci-header');
    const close = el('button', 'menu_button qci-close fa-solid fa-xmark');
    close.type = 'button';
    close.title = 'Close';
    close.addEventListener('click', closePanel);
    header.append(el('b', '', 'Context'), close);
    panel.append(header);

    if (!data.supported) {
        panel.append(el('p', 'qci-note', 'The context indicator works with Chat Completion only.'));
    } else if (!data.used) {
        panel.append(el('p', 'qci-note', 'Nothing measured yet. Send a message and this fills in.'));
    } else {
        const percent = data.max ? (data.used / data.max) * 100 : 0;
        const summary = el('div', 'qci-summary');
        summary.style.setProperty('--qci-color', COLORS[level(percent)]);
        summary.append(el('span', 'qci-big', `${Math.round(percent)}%`), el('span', 'qci-small', `${fmt(data.used)} of ${fmt(data.max)} tokens`));
        panel.append(summary);

        const list = el('div', 'qci-rows');
        for (const [label, tokens] of data.rows) list.append(barRow(label, tokens, data.max));
        if (data.reserve > 0) list.append(barRow('Reply reserve', data.reserve, data.max, 'qci-reserve'));
        panel.append(list);

        const when = measuredAt ? new Date(measuredAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
        panel.append(el('p', 'qci-note', `Measured from the last prompt${when ? ` at ${when}` : ''}. Percent is of your context size setting.`));
    }

    const settings = el('div', 'qci-settings');
    const size = el('input');
    size.type = 'range';
    size.min = '28';
    size.max = '72';
    size.step = '2';
    size.value = String(sizePx());
    const sizeLabel = el('label', 'qci-field');
    sizeLabel.append(el('span', '', 'Bubble size'), size);
    size.addEventListener('input', () => {
        s.size = Number(size.value);
        save();
        applyPosition();
        updateBubble(measure());
        placePanel();
    });
    settings.append(
        sizeLabel,
        numberField('Yellow from %', s.warn, 1, 99, (v) => { s.warn = Math.min(v, s.danger - 1); save(); refresh(); }),
        numberField('Red from %', s.danger, 2, 100, (v) => { s.danger = Math.max(v, s.warn + 1); save(); refresh(); }),
    );
    panel.append(settings);
}

function buildPanel() {
    panel = el('div', 'qci-panel');
    panel.id = 'qci_panel';
    panel.hidden = true;
    document.body.append(panel);

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && isOpen()) closePanel();
    });
    document.addEventListener('mousedown', (e) => {
        if (isOpen() && !panel.contains(e.target) && !bubble.contains(e.target) && !e.target.closest?.('.qol-hub-ui')) closePanel();
    });
}

function openPanel() {
    renderPanel();
    panel.hidden = false;
    placePanel();
}

function closePanel() {
    panel.hidden = true;
}

/* ---------- refresh ---------- */
let timer = null;

function refresh() {
    const data = measure();
    updateBubble(data);
    if (isOpen()) {
        // Do not rebuild the panel while a field in it is being edited.
        if (!panel.contains(document.activeElement)) renderPanel(data);
        placePanel();
    }
}

function scheduleRefresh() {
    clearTimeout(timer);
    timer = setTimeout(refresh, 300);
}

/* ---------- public ---------- */
export function init() {
    if (document.querySelector('#qci_bubble')) return;
    getSettings();
    buildBubble();
    buildPanel();
    applyPosition();
    refresh();

    const { eventSource, eventTypes } = ctx();
    for (const name of REFRESH_EVENTS) {
        if (eventTypes[name]) eventSource.on(eventTypes[name], scheduleRefresh);
    }
    // Catches changes that fire no event, such as the context size slider.
    setInterval(() => { if (!document.hidden) refresh(); }, 3000);
    window.addEventListener('resize', () => { applyPosition(); if (isOpen()) placePanel(); });
}

export const isOpen = () => Boolean(panel) && !panel.hidden;
export const close = () => { if (panel) closePanel(); };
export const toggle = () => { if (panel) (panel.hidden ? openPanel() : closePanel()); };
