import { state } from './state.js';
import { newId } from './util.js';

const STORAGE_KEY = 'WAHOO-Japan_v2';
const MAX_WALLPAPERS = 10;

const THEME_RE = /^theme-[\w-]+$/;
const IMAGE_RE = /^(?:data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+|https?:\/\/[^\s'"()\\]+)$/i;
const COLOR_RE = /^(?:#[0-9a-f]{3,8}|(?:rgba?|hsla?|linear-gradient)\([\w\s.,()%#\-]*\))$/i;

// A background value coming from a JSON file is only accepted in a known, harmless format.
export function isSafeBackground(value) {
    return typeof value === 'string'
        && value.length < 8_000_000
        && (THEME_RE.test(value) || COLOR_RE.test(value) || IMAGE_RE.test(value));
}

export function buildExport() {
    return {
        app: 'WAHOO-Japan',
        version: 2,
        exportedAt: new Date().toISOString(),
        background: state.background,
        customWallpapers: state.customWallpapers,
        clockEnabled: state.clockEnabled,
        cards: state.cards
    };
}

// Returns true when the data was written to the browser storage.
export function saveAll() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(buildExport()));
        return true;
    } catch (e) {
        console.warn('LocalStorage save failed:', e);
        alert('端末の保存容量がいっぱいです。画像を減らすか、エクスポートでバックアップしてください。');
        return false;
    }
}

function clamp01(n, fallback) {
    return (typeof n === 'number' && isFinite(n)) ? Math.min(1, Math.max(0, n)) : fallback;
}

// Validates and loads a data object (from localStorage or an imported JSON file) into the state.
// Returns false when the object is not a showcase export.
export function applyData(d) {
    if (!d || typeof d !== 'object' || !Array.isArray(d.cards)) return false;

    state.cards = d.cards
        .filter((c) => c && typeof c === 'object')
        .map((c, i) => ({
            id: String(c.id || newId()).replace(/[^\w-]/g, '') || newId(),
            text: typeof c.text === 'string' ? c.text.slice(0, 2000) : '',
            imageUrl: (typeof c.imageUrl === 'string' && IMAGE_RE.test(c.imageUrl)) ? c.imageUrl : '',
            xp: clamp01(c.xp, (15 + (i * 15) % 180) / 400),
            yp: clamp01(c.yp, (25 + (i * 15) % 350) / 750)
        }))
        .filter((c) => c.text || c.imageUrl);

    state.customWallpapers = Array.isArray(d.customWallpapers)
        ? d.customWallpapers.filter(isSafeBackground).slice(0, MAX_WALLPAPERS)
        : [];

    state.background = isSafeBackground(d.background) ? d.background : 'theme-pastel-pink';
    state.clockEnabled = d.clockEnabled === true;
    return true;
}

export function loadAll() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) applyData(JSON.parse(raw));
    } catch (e) {
        console.warn('LocalStorage load failed:', e);
    }
}
