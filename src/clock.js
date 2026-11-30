import { state } from './state.js';
import { saveAll } from './storage.js';

const TZ = 'Asia/Tokyo';
const DAYS = ['日', '月', '火', '水', '木', '金', '土'];

const timeFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
});

function format() {
    const now = new Date();
    const ld = new Date(now.toLocaleString('en-US', { timeZone: TZ }));
    return {
        time: timeFormatter.format(now),
        date: `${ld.getFullYear()}年${ld.getMonth() + 1}月${ld.getDate()}日 （${DAYS[ld.getDay()]}）`
    };
}

function setText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
}

// The header clock always runs; the showcase clock stops while the share window is open.
export function tick() {
    try {
        const { time, date } = format();
        setText('nav-time', time);
        setText('nav-date', date);
        if (!state.clockFrozen) {
            setText('phone-time', time);
            setText('phone-date', date);
        }
    } catch (e) {
        console.warn('Clock error:', e);
    }
}

export function initClock() {
    tick();
    setInterval(tick, 1000);
}

export function applyClockVisibility() {
    const clock = document.getElementById('phoneClock');
    const btn = document.getElementById('clockToggleBtn');
    if (clock) clock.hidden = !state.clockEnabled;
    if (btn) {
        btn.classList.toggle('active', state.clockEnabled);
        btn.setAttribute('aria-pressed', String(state.clockEnabled));
        btn.textContent = state.clockEnabled ? '🕒 日時: ON' : '🕒 日時: OFF';
    }
    tick();
}

export function toggleClock() {
    state.clockEnabled = !state.clockEnabled;
    applyClockVisibility();
    saveAll();
}

export function freezeClock() {
    tick();                    // make sure the displayed value is current, then stop updating it
    state.clockFrozen = true;
}

export function unfreezeClock() {
    state.clockFrozen = false;
    tick();
}
