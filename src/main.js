/* Single script (no modules): also works when index.html is opened directly */
(function () {
'use strict';

console.info('WAHOO main.js v14');

/* ---- state ---- */
const state = {
    cards: [],
    background: 'theme-pastel-pink',   // theme name, image (data URI / URL), color or gradient
    customWallpapers: [],
    clockEnabled: false,
    clockFrozen: false,
    draggedCardId: null,
    dragOffset: { x: 0, y: 0 },
    isDeleteCircleMode: false
};

/* ---- util ---- */
function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/[&<>"']/g, (m) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;'
    }[m]));
}

// Escapes the text and turns http(s) URLs into clickable links.
const URL_RE = /https?:\/\/[A-Za-z0-9\-._~:/?#@!$&'*+,;=%()\[\]]+/g;
const TRAILING_PUNCT = /[.,;:!?)\]'*]$/;

function linkify(text) {
    if (!text) return '';
    let out = '';
    let last = 0;
    let m;
    URL_RE.lastIndex = 0;
    while ((m = URL_RE.exec(text)) !== null) {
        let url = m[0];
        let trail = '';
        while (TRAILING_PUNCT.test(url)) {
            trail = url.slice(-1) + trail;
            url = url.slice(0, -1);
        }
        out += escapeHtml(text.slice(last, m.index));
        out += `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>${escapeHtml(trail)}`;
        last = m.index + m[0].length;
    }
    out += escapeHtml(text.slice(last));
    return out;
}

function newId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function readAsDataUrl(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
    });
}

/**
 * Converts an image file into a data URI. NO size limit and NO resizing:
 * the original file is kept as is (quality, animation, everything).
 * Images are saved in IndexedDB (huge quota), not in localStorage (5 MB).
 * Returns null (after alerting) when the file is not an image.
 */
async function fileToDataUrl(file) {
    if (!file || !file.type.startsWith('image/')) {
        alert('画像ファイルを選択してください。');
        return null;
    }
    try {
        return await readAsDataUrl(file);
    } catch (e) {
        console.error('Image read error:', e);
        alert('画像を読み込めませんでした。');
        return null;
    }
}

function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function timestampForFilename() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

/* ---- storage ---- */
const STORAGE_KEY = 'WAHOO-Japan_v2';
const MAX_STORED_WALLPAPERS = 10;

const THEME_RE = /^theme-[\w-]+$/;
// Checked on the first characters only (images can be many MB: no regex over the whole string)
function isImageValue(v) {
    return typeof v === 'string'
        && (/^data:image\/[a-z0-9.+-]+;base64,/i.test(v.slice(0, 80)) || /^https?:\/\/[^\s'"()\\]+$/i.test(v));
}
const COLOR_RE = /^(?:#[0-9a-f]{3,8}|(?:rgba?|hsla?|linear-gradient)\([\w\s.,()%#\-]*\))$/i;

// A background value coming from a JSON file is only accepted in a known, harmless format.
function isSafeBackground(value) {
    return typeof value === 'string'
        && (isImageValue(value) || THEME_RE.test(value) || COLOR_RE.test(value));
}

function buildExport() {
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

/* IndexedDB: much bigger quota than localStorage (hundreds of MB, often GBs).
   - 'meta'   : the board (cards, positions, theme...) with images replaced by references
   - 'images' : every image, stored once, under its own key */
const DB_NAME = 'WAHOO-Japan';
const IMG_PREFIX = 'idb:';
let dbPromise = null;
const imageKeys = new Map();   // image data -> key already stored in IndexedDB
let saveChain = Promise.resolve();

function openDb() {
    if (!dbPromise) {
        dbPromise = new Promise((resolve, reject) => {
            if (!window.indexedDB) { reject(new Error('IndexedDB not available')); return; }
            const req = indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
                if (!db.objectStoreNames.contains('images')) db.createObjectStore('images');
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }
    return dbPromise;
}

function idbRequest(store, mode, fn) {
    return openDb().then((db) => new Promise((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const req = fn(tx.objectStore(store));
        tx.oncomplete = () => resolve(req ? req.result : undefined);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
    }));
}

function requestPersistentStorage() {
    try {
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
    } catch (e) { }
}

// Replaces every big image by a small reference, after storing it (once) in IndexedDB
async function externalizeImage(value) {
    if (typeof value !== 'string' || !value.startsWith('data:')) return value;
    let key = imageKeys.get(value);
    if (!key) {
        key = newId();
        await idbRequest('images', 'readwrite', (st) => st.put(value, key));
        imageKeys.set(value, key);
    }
    return IMG_PREFIX + key;
}

async function doSave() {
    const data = buildExport();
    const cards = [];
    for (const c of data.cards) cards.push({ ...c, imageUrl: await externalizeImage(c.imageUrl) });
    const wallpapers = [];
    for (const w of data.customWallpapers) wallpapers.push(await externalizeImage(w));
    const meta = {
        ...data,
        cards,
        customWallpapers: wallpapers,
        background: await externalizeImage(data.background)
    };
    await idbRequest('meta', 'readwrite', (st) => st.put(meta, 'main'));

        const used = new Set();
    const collect = (v) => { if (typeof v === 'string' && v.startsWith(IMG_PREFIX)) used.add(v.slice(IMG_PREFIX.length)); };
    cards.forEach((c) => collect(c.imageUrl));
    wallpapers.forEach(collect);
    collect(meta.background);
    const allKeys = await idbRequest('images', 'readonly', (st) => st.getAllKeys());
    const stale = allKeys.filter((k) => !used.has(k));
    if (stale.length) {
        await idbRequest('images', 'readwrite', (st) => { stale.forEach((k) => st.delete(k)); return null; });
        for (const [val, key] of imageKeys) if (stale.includes(key)) imageKeys.delete(val);
    }
}

// Returns a Promise<boolean>: true when the data was written to the device.
function saveAll() {
    saveChain = saveChain.then(doSave).then(() => true).catch((e) => {
        console.warn('IndexedDB save failed:', e);
        alert('保存できませんでした（端末の空き容量が足りない可能性があります）。エクスポートでバックアップしてください。');
        return false;
    });
    return saveChain;
}

function clamp01(n, fallback) {
    return (typeof n === 'number' && isFinite(n)) ? Math.min(1, Math.max(0, n)) : fallback;
}

// Validates and loads a data object (from localStorage or an imported JSON file) into the state.
// Returns false when the object is not a showcase export.
function applyData(d) {
    if (!d || typeof d !== 'object' || !Array.isArray(d.cards)) return false;

    state.cards = d.cards
        .filter((c) => c && typeof c === 'object')
        .map((c, i) => ({
            id: String(c.id || newId()).replace(/[^\w-]/g, '') || newId(),
            text: typeof c.text === 'string' ? c.text.slice(0, 2000) : '',
            imageUrl: isImageValue(c.imageUrl) ? c.imageUrl : '',
            xp: clamp01(c.xp, (15 + (i * 15) % 180) / 400),
            yp: clamp01(c.yp, (25 + (i * 15) % 350) / 750)
        }))
        .filter((c) => c.text || c.imageUrl);

    state.customWallpapers = Array.isArray(d.customWallpapers)
        ? d.customWallpapers.filter(isSafeBackground).slice(0, MAX_STORED_WALLPAPERS)
        : [];

    state.background = isSafeBackground(d.background) ? d.background : 'theme-pastel-pink';
    state.clockEnabled = d.clockEnabled === true;
    return true;
}

async function resolveImage(value) {
    if (typeof value !== 'string' || !value.startsWith(IMG_PREFIX)) return value;
    const key = value.slice(IMG_PREFIX.length);
    const data = await idbRequest('images', 'readonly', (st) => st.get(key));
    if (typeof data === 'string') {
        imageKeys.set(data, key);
        return data;
    }
    return '';
}

async function loadAll() {
    requestPersistentStorage();
    try {
        const meta = await idbRequest('meta', 'readonly', (st) => st.get('main'));
        if (meta && Array.isArray(meta.cards)) {
            for (const c of meta.cards) c.imageUrl = await resolveImage(c.imageUrl);
            meta.customWallpapers = await Promise.all((meta.customWallpapers || []).map(resolveImage));
            meta.background = await resolveImage(meta.background);
            applyData(meta);
            return;
        }
    } catch (e) {
        console.warn('IndexedDB load failed:', e);
    }

    // Old version: data was in localStorage. Move it to IndexedDB once.
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw && applyData(JSON.parse(raw))) {
            if (await saveAll()) localStorage.removeItem(STORAGE_KEY);
        }
    } catch (e) {
        console.warn('LocalStorage migration failed:', e);
    }
}

/* ---- clock ---- */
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

// The header clock always runs; the showcase clock stops while the image is being made.
function tick() {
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

function initClock() {
    tick();
    setInterval(tick, 1000);
}

function applyClockVisibility() {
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

function toggleClock() {
    state.clockEnabled = !state.clockEnabled;
    applyClockVisibility();
    saveAll();
}

function freezeClock() {
    tick();
    state.clockFrozen = true;
}

function unfreezeClock() {
    state.clockFrozen = false;
    tick();
}

/* ---- wallpaper ---- */
const MAX_WALLPAPERS = 10;
const LIMIT_MESSAGE = '⚠️ 保存上限（最大10個）に達しています。\n新しい背景を追加するには、不要な円を削除してください。';

let selectedColor1 = '#ffffff';
let selectedColor2 = '#ffd3e2';
let selectedColor3 = '#bce9ff';

function isImage(value) {
    return value.startsWith('http') || value.startsWith('data:');
}

function applyTheme(themeName) {
    const container = document.getElementById('smartphoneContainer');
    if (container) {
        container.style.background = '';
        container.className = `smartphone-container ${themeName}`;
    }
}

function setCustomThemeUrl(urlOrGradient) {
    const container = document.getElementById('smartphoneContainer');
    if (!container) return;

    if (isImage(urlOrGradient)) {
        container.style.background = `url("${urlOrGradient}")`;
        container.style.backgroundSize = 'cover';
        container.style.backgroundPosition = 'center';
    } else {
        container.style.background = urlOrGradient;
    }
}

function applyBackground(value) {
    if (typeof value === 'string' && value.startsWith('theme-')) {
        applyTheme(value);
    } else if (value) {
        setCustomThemeUrl(value);
    }
}

function activate(value) {
    state.background = value;
    applyBackground(value);
    saveAll();
}

function setTheme(themeName) {
    activate(themeName);
}

function toggleDeleteCircleMode() {
    state.isDeleteCircleMode = !state.isDeleteCircleMode;
    const btn = document.getElementById('toggleDeleteBtn');
    if (btn) btn.classList.toggle('active', state.isDeleteCircleMode);
    renderCustomWallpaperCircles();
}

function renderCustomWallpaperCircles() {
    const container = document.getElementById('customThemeContainer');
    if (!container) return;
    container.innerHTML = '';

    state.customWallpapers.forEach((bgValue, index) => {
        const circle = document.createElement('div');
        circle.className = 'custom-theme-circle';

        if (isImage(bgValue)) {
            circle.style.backgroundImage = `url("${bgValue}")`;
        } else {
            circle.style.background = bgValue;
        }

        circle.title = `カスタム背景 ${index + 1}`;

        circle.onclick = () => {
            if (!state.isDeleteCircleMode) activate(bgValue);
        };

        if (state.isDeleteCircleMode) {
            const deleteBtn = document.createElement('button');
            deleteBtn.className = 'circle-delete-btn';
            deleteBtn.textContent = '✕';
            deleteBtn.onclick = (e) => {
                e.stopPropagation();
                removeCustomWallpaper(index);
            };
            circle.appendChild(deleteBtn);
        }

        container.appendChild(circle);
    });
}

function removeCustomWallpaper(index) {
    state.customWallpapers.splice(index, 1);
    renderCustomWallpaperCircles();
    saveAll();
}

function showSavedWallpaper() {
    state.isDeleteCircleMode = false;
    const deleteBtn = document.getElementById('toggleDeleteBtn');
    if (deleteBtn) deleteBtn.classList.remove('active');

    applyBackground(state.background);
    renderCustomWallpaperCircles();
}

async function setCustomWallpaper() {
    const fileInput = document.getElementById('wallFile');
    if (!fileInput || !fileInput.files[0]) return;

    if (state.customWallpapers.length >= MAX_WALLPAPERS) {
        alert(LIMIT_MESSAGE);
        fileInput.value = '';
        return;
    }

    const dataUrl = await fileToDataUrl(fileInput.files[0]);
    fileInput.value = '';
    if (dataUrl === null) return;

    const previousBackground = state.background;
    state.customWallpapers.push(dataUrl);
    state.background = dataUrl;

    if (!(await saveAll())) {
        state.customWallpapers.pop();
        state.background = previousBackground;
        return;
    }
    applyBackground(dataUrl);
    renderCustomWallpaperCircles();
}

function openColorWheelModal() {
    if (state.customWallpapers.length >= MAX_WALLPAPERS) {
        alert(LIMIT_MESSAGE);
        return;
    }

    const modal = document.getElementById('colorPickerModal');
    if (modal) {
        modal.showModal();
        drawColorWheel('colorWheel1', (color) => { selectedColor1 = color; updatePreviewBox(); });
        drawColorWheel('colorWheel2', (color) => { selectedColor2 = color; updatePreviewBox(); });
        drawColorWheel('colorWheel3', (color) => { selectedColor3 = color; updatePreviewBox(); });
        updatePreviewBox();
    }
}

function closeColorWheelModal() {
    const modal = document.getElementById('colorPickerModal');
    if (modal) modal.close();
}

function changeColorMode(mode) {
    const group2 = document.getElementById('wheelGroup2');
    const group3 = document.getElementById('wheelGroup3');
    const angleGroup = document.getElementById('angleGroup');

    if (group2) group2.style.display = (mode === 'gradient2' || mode === 'gradient3') ? 'block' : 'none';
    if (group3) group3.style.display = (mode === 'gradient3') ? 'block' : 'none';
    if (angleGroup) angleGroup.style.display = (mode === 'gradient2' || mode === 'gradient3') ? 'block' : 'none';

    updatePreviewBox();
}

function drawColorWheel(canvasId, onColorSelect) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const radius = canvas.width / 2;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    for (let angle = 0; angle < 360; angle += 1) {
        const startAngle = (angle - 2) * Math.PI / 180;
        const endAngle = (angle + 2) * Math.PI / 180;
        ctx.beginPath();
        ctx.moveTo(radius, radius);
        ctx.arc(radius, radius, radius - 2, startAngle, endAngle);
        ctx.closePath();

        const gradient = ctx.createRadialGradient(radius, radius, 0, radius, radius, radius - 2);
        gradient.addColorStop(0, 'white');
        gradient.addColorStop(1, `hsl(${angle}, 100%, 50%)`);
        ctx.fillStyle = gradient;
        ctx.fill();
    }

    const pickColor = (e) => {
        const rect = canvas.getBoundingClientRect();
        const scaleX = canvas.width / rect.width;
        const scaleY = canvas.height / rect.height;
        const x = (e.clientX - rect.left) * scaleX;
        const y = (e.clientY - rect.top) * scaleY;

        if (x >= 0 && x <= canvas.width && y >= 0 && y <= canvas.height) {
            const pixel = ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data;
            // Ignore transparent pixels (outside the wheel)
            if (pixel[3] > 0) {
                const hex = `#${((1 << 24) + (pixel[0] << 16) + (pixel[1] << 8) + pixel[2]).toString(16).slice(1)}`;
                onColorSelect(hex);
            }
        }
    };

    let isPointerDown = false;

    canvas.onpointerdown = (e) => {
        isPointerDown = true;
        canvas.setPointerCapture(e.pointerId);
        pickColor(e);
    };
    canvas.onpointermove = (e) => { if (isPointerDown) pickColor(e); };
    canvas.onpointerup = (e) => {
        if (isPointerDown) {
            isPointerDown = false;
            canvas.releasePointerCapture(e.pointerId);
        }
    };
}

function hexToRgba(hex, opacity) {
    let c = hex.replace('#', '');
    if (c.length === 3) c = c.split('').map((x) => x + x).join('');
    const num = parseInt(c, 16);
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${opacity})`;
}

function updatePreviewBox() {
    const preview = document.getElementById('colorPreviewBox');
    const mode = document.querySelector('input[name="colorMode"]:checked')?.value || 'single';
    const opacity = parseFloat(document.getElementById('colorOpacity')?.value || 1);

    if (!preview) return;

    const rgba1 = hexToRgba(selectedColor1, opacity);

    if (mode === 'gradient3') {
        const rgba2 = hexToRgba(selectedColor2, opacity);
        const rgba3 = hexToRgba(selectedColor3, opacity);
        const angle = document.getElementById('gradientAngle')?.value || '135deg';
        preview.style.background = `linear-gradient(${angle}, ${rgba1}, ${rgba2}, ${rgba3})`;
    } else if (mode === 'gradient2') {
        const rgba2 = hexToRgba(selectedColor2, opacity);
        const angle = document.getElementById('gradientAngle')?.value || '135deg';
        preview.style.background = `linear-gradient(${angle}, ${rgba1}, ${rgba2})`;
    } else {
        preview.style.background = rgba1;
    }
}

function saveCustomColorCircle() {
    if (state.customWallpapers.length >= MAX_WALLPAPERS) {
        alert(LIMIT_MESSAGE);
        return;
    }

    const previewBox = document.getElementById('colorPreviewBox');
    if (!previewBox) return;

    const finalBackground = previewBox.style.background;

    state.customWallpapers.push(finalBackground);
    state.background = finalBackground;
    saveAll();
    applyBackground(finalBackground);
    renderCustomWallpaperCircles();
    closeColorWheelModal();
}

/* ---- cards ---- */
const PADDING = 10;
const CARD_WIDTH = 165;
const CARD_HEIGHT = 100;

const REF_W = 400;
const REF_H = 750;

// Positions are stored as fractions (0..1) of the board size: xp / yp.
function getCardFraction(card) {
    const xp = typeof card.xp === 'number' ? card.xp : PADDING / REF_W;
    const yp = typeof card.yp === 'number' ? card.yp : PADDING / REF_H;
    return { xp, yp };
}

// 1 unit = 1% of the board width. All sizes inside the board use it (--u),
// so the content scales with the phone and can also be captured as an image.
function updateUnit() {
    const corkboard = document.getElementById('corkboard');
    if (!corkboard) return;
    const w = corkboard.clientWidth || REF_W;
    corkboard.style.setProperty('--u', `${w / 100}px`);
}

function placeCard(cardElem, xp, yp) {
    const corkboard = document.getElementById('corkboard');
    if (!corkboard) return { xp, yp };
    const bw = corkboard.clientWidth || REF_W;
    const bh = corkboard.clientHeight || REF_H;
    const cw = cardElem.offsetWidth || CARD_WIDTH;
    const ch = cardElem.offsetHeight || CARD_HEIGHT;
    const pad = Math.max(4, PADDING * (bw / REF_W));

    const minXp = pad / bw;
    const minYp = pad / bh;
    const maxXp = Math.max(minXp, (bw - cw - pad) / bw);
    const maxYp = Math.max(minYp, (bh - ch - pad) / bh);

    const cxp = Math.min(Math.max(minXp, xp), maxXp);
    const cyp = Math.min(Math.max(minYp, yp), maxYp);

    cardElem.style.left = `${cxp * 100}%`;
    cardElem.style.top = `${cyp * 100}%`;
    return { xp: cxp, yp: cyp };
}

async function handleSaveCard(e) {
    e.preventDefault();

    const text = document.getElementById('cardText').value.trim();
    const imageFile = document.getElementById('cardImageFile').files[0];
    if (!text && !imageFile) return;

    const submitBtn = document.getElementById('cardSubmitBtn');
    if (submitBtn) submitBtn.disabled = true;

    try {
        let imageUrl = '';
        if (imageFile) {
            imageUrl = await fileToDataUrl(imageFile);
            if (imageUrl === null) return;
        }

        const defaultXp = (15 + (state.cards.length * 15) % 180) / REF_W;
        const defaultYp = (25 + (state.cards.length * 15) % 350) / REF_H;

        const newCard = { id: newId(), text, imageUrl, xp: defaultXp, yp: defaultYp };
        state.cards.push(newCard);

        if (!(await saveAll())) {
            state.cards.pop();
            return;
        }
        renderBoard();
        closeCardModal();
    } finally {
        if (submitBtn) submitBtn.disabled = false;
    }
}

function deleteCard(id, e) {
    if (e) e.stopPropagation();
    state.cards = state.cards.filter((c) => c.id !== id);
    saveAll();
    renderBoard();
}

function renderBoard() {
    const corkboard = document.getElementById('corkboard');
    if (!corkboard) return;

    updateUnit();
    corkboard.querySelectorAll('.postit-card').forEach((n) => n.remove());

    state.cards.forEach((card) => {
        const cardElem = document.createElement('div');
        cardElem.className = 'postit-card';
        cardElem.dataset.id = card.id;

        const { xp, yp } = getCardFraction(card);

        let html = `<button class="delete-btn" aria-label="削除">✕</button>`;
        if (card.imageUrl) {
            html += `<img src="${escapeHtml(card.imageUrl)}" class="postit-image" alt="添付画像" onerror="this.style.display='none'">`;
        }
        if (card.text) {
            html += `<div class="postit-text">${linkify(card.text)}</div>`;
        }
        cardElem.innerHTML = html;

        cardElem.querySelector('.delete-btn').onclick = (e) => deleteCard(card.id, e);

        corkboard.appendChild(cardElem);

        placeCard(cardElem, xp, yp);
        const img = cardElem.querySelector('.postit-image');
        if (img) {
            // The height can change once the image has loaded: re-place the card
            img.addEventListener('load', () => placeCard(cardElem, xp, yp));
        }
    });
}

function observeBoardSize() {
    const corkboard = document.getElementById('corkboard');
    if (!corkboard || !window.ResizeObserver) {
        window.addEventListener('resize', renderBoard);
        return;
    }
    let timer = null;
    let lastW = corkboard.clientWidth;
    new ResizeObserver(() => {
        if (corkboard.clientWidth === lastW) return;
        lastW = corkboard.clientWidth;
        updateUnit();
        clearTimeout(timer);
        timer = setTimeout(renderBoard, 100);
    }).observe(corkboard);
}

function openCardModal() {
    const modal = document.getElementById('cardModal');
    if (modal) modal.classList.add('active');
}

function closeCardModal() {
    const modal = document.getElementById('cardModal');
    if (modal) modal.classList.remove('active');
    const cardText = document.getElementById('cardText');
    const cardImg = document.getElementById('cardImageFile');
    const fileNameDisplay = document.getElementById('fileNameDisplay');
    if (cardText) cardText.value = '';
    if (cardImg) cardImg.value = '';
    if (fileNameDisplay) fileNameDisplay.textContent = '選択されていません';
}

function handleDragStart(e) {
    const target = e.target.closest('.postit-card');
    if (!target || e.target.closest('.delete-btn')) return;
    // A tap on a link must open the link, not start a drag
    if (e.target.closest('a')) return;

    state.draggedCardId = target.dataset.id;
    const rect = target.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;

    state.dragOffset.x = clientX - rect.left;
    state.dragOffset.y = clientY - rect.top;

    if (e.type === 'touchstart') {
        e.stopPropagation();
    }
}

function handleDragMove(e) {
    if (!state.draggedCardId) return;

    const corkboard = document.getElementById('corkboard');
    if (!corkboard) return;

    const boardRect = corkboard.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;

    const newX = clientX - boardRect.left - state.dragOffset.x;
    const newY = clientY - boardRect.top - state.dragOffset.y;

    const cardElem = corkboard.querySelector('[data-id="' + state.draggedCardId + '"]');

    if (cardElem && boardRect.width > 0 && boardRect.height > 0) {
        const placed = placeCard(cardElem, newX / boardRect.width, newY / boardRect.height);
        const card = state.cards.find((c) => c.id === state.draggedCardId);
        if (card) {
            card.xp = placed.xp;
            card.yp = placed.yp;
        }
    }

    if (e.type === 'touchmove') e.preventDefault();
}

function handleDragEnd() {
    if (state.draggedCardId) {
        state.draggedCardId = null;
        saveAll();
    }
}

/* ---- share ---- */
let busy = false;

const EXPORT_WIDTH = 1600;   // width of the downloaded image, in pixels (height follows: 3000)

function loadWallpaperImage(value) {
    if (!value || !isImage(value)) return Promise.resolve(null);
    return new Promise((resolve) => {
        const img = new Image();
        if (value.startsWith('http')) img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = value;
    });
}

/* The image is drawn directly on a canvas, from the exact positions, sizes and styles
   of the elements on screen. No screenshot library: what you see is what is exported. */

function addRoundRect(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    if (ctx.roundRect) {
        ctx.roundRect(x, y, w, h, r);
        return;
    }
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

// Draws an image like CSS "object-fit: cover" + "center" inside a box
function drawCover(ctx, img, x, y, w, h) {
    const ratio = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    const sw = w / ratio;
    const sh = h / ratio;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
}

function splitTopLevel(str) {
    const parts = [];
    let depth = 0;
    let current = '';
    for (const ch of str) {
        if (ch === '(') depth++;
        if (ch === ')') depth--;
        if (ch === ',' && depth === 0) {
            parts.push(current.trim());
            current = '';
        } else {
            current += ch;
        }
    }
    if (current.trim()) parts.push(current.trim());
    return parts;
}

// Paints the board background (theme, color or gradient) from its computed CSS
function paintBackground(ctx, phone, w, h) {
    const cs = getComputedStyle(phone);
    const gradient = /^linear-gradient\((.*)\)$/s.exec(cs.backgroundImage);

    if (gradient) {
        const parts = splitTopLevel(gradient[1]);
        let angle = 180;
        const first = parts[0];
        const deg = /^(-?[\d.]+)deg$/.exec(first);
        const toDir = /^to (top|bottom|left|right)$/.exec(first);
        if (deg) {
            angle = parseFloat(deg[1]);
            parts.shift();
        } else if (toDir) {
            angle = { top: 0, right: 90, bottom: 180, left: 270 }[toDir[1]];
            parts.shift();
        }

        const rad = angle * Math.PI / 180;
        const dx = Math.sin(rad);
        const dy = -Math.cos(rad);
        const len = Math.abs(w * dx) + Math.abs(h * dy);
        const grad = ctx.createLinearGradient(
            w / 2 - dx * len / 2, h / 2 - dy * len / 2,
            w / 2 + dx * len / 2, h / 2 + dy * len / 2
        );
        parts.forEach((part, i) => {
            const m = /^(.*?)(?:\s+(-?[\d.]+)%)?$/s.exec(part);
            const pos = m[2] !== undefined ? parseFloat(m[2]) / 100 : (parts.length > 1 ? i / (parts.length - 1) : 0);
            grad.addColorStop(Math.min(1, Math.max(0, pos)), m[1]);
        });
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
    } else {
        ctx.fillStyle = cs.backgroundColor;
        ctx.fillRect(0, 0, w, h);
    }
}

const graphemeSplitter = (window.Intl && Intl.Segmenter) ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

function splitGraphemes(str) {
    if (graphemeSplitter) {
        return Array.from(graphemeSplitter.segment(str), (g) => ({ text: g.segment, index: g.index }));
    }
    const out = [];
    let index = 0;
    for (const ch of str) {
        out.push({ text: ch, index });
        index += ch.length;
    }
    return out;
}

// Draws every character of the text inside `root` where the browser put it on screen,
// so line breaks, spacing and fonts are identical to the page.
function drawTextIn(ctx, root, origin, scale) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let node;

    while ((node = walker.nextNode())) {
        const cs = getComputedStyle(node.parentElement);
        const size = parseFloat(cs.fontSize) * scale;

        ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${size}px ${cs.fontFamily}`;
        ctx.fillStyle = cs.color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        const ascent = ctx.measureText('M').fontBoundingBoxAscent || size * 0.9;
        const underline = cs.textDecorationLine.includes('underline');

        const shadow = /^(rgba?\([^)]*\))\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+([\d.]+)px/.exec(cs.textShadow);
        if (shadow) {
            ctx.shadowColor = shadow[1];
            ctx.shadowOffsetX = parseFloat(shadow[2]) * scale;
            ctx.shadowOffsetY = parseFloat(shadow[3]) * scale;
            ctx.shadowBlur = parseFloat(shadow[4]) * scale;
        }

        for (const g of splitGraphemes(node.data)) {
            if (!/\S/.test(g.text)) continue;
            range.setStart(node, g.index);
            range.setEnd(node, g.index + g.text.length);
            const rect = range.getClientRects()[0];
            if (!rect || !rect.width) continue;

            const x = (rect.left - origin.left) * scale;
            const baseline = (rect.top - origin.top) * scale + ascent;
            ctx.fillText(g.text, x, baseline);
            if (underline) ctx.fillRect(x, baseline + size * 0.1, rect.width * scale, Math.max(1, size * 0.06));
        }

        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
    }
}

function drawCard(ctx, card, origin, scale, W, H) {
    const cs = getComputedStyle(card);
    const r = card.getBoundingClientRect();
    const x = (r.left - origin.left) * scale;
    const y = (r.top - origin.top) * scale;
    const w = r.width * scale;
    const h = r.height * scale;
    const radius = parseFloat(cs.borderTopLeftRadius) * scale;
    const borderWidth = parseFloat(cs.borderTopWidth) * scale;

    // Soft shadow, only outside of the card (like CSS box-shadow)
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    addRoundRect(ctx, x, y, w, h, radius);
    ctx.clip('evenodd');
    ctx.shadowColor = 'rgba(149, 157, 165, 0.2)';
    ctx.shadowOffsetY = 8 * scale;
    ctx.shadowBlur = 24 * scale;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    addRoundRect(ctx, x, y, w, h, radius);
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    addRoundRect(ctx, x, y, w, h, radius);
    ctx.fillStyle = cs.backgroundColor;
    ctx.fill();

    if (borderWidth > 0) {
        ctx.beginPath();
        addRoundRect(ctx, x + borderWidth / 2, y + borderWidth / 2, w - borderWidth, h - borderWidth, radius - borderWidth / 2);
        ctx.strokeStyle = cs.borderTopColor;
        ctx.lineWidth = borderWidth;
        ctx.stroke();
    }

    const img = card.querySelector('.postit-image');
    if (img && img.complete && img.naturalWidth && getComputedStyle(img).display !== 'none') {
        const ir = img.getBoundingClientRect();
        const ix = (ir.left - origin.left) * scale;
        const iy = (ir.top - origin.top) * scale;
        ctx.save();
        ctx.beginPath();
        addRoundRect(ctx, ix, iy, ir.width * scale, ir.height * scale, parseFloat(getComputedStyle(img).borderTopLeftRadius) * scale);
        ctx.clip();
        drawCover(ctx, img, ix, iy, ir.width * scale, ir.height * scale);
        ctx.restore();
    }

    const text = card.querySelector('.postit-text');
    if (text) drawTextIn(ctx, text, origin, scale);
}

// Everything is measured and drawn in one synchronous pass, so the board cannot change in between.
function renderShowcase(phone, wallpaper, scale) {
    const W = Math.round(phone.offsetWidth * scale);
    const H = Math.round(phone.offsetHeight * scale);
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // Same layout as the image has always had: the date & time ignore the fake phone frame
    phone.classList.add('is-export');
    try {
        const origin = phone.getBoundingClientRect();

        if (wallpaper) drawCover(ctx, wallpaper, 0, 0, W, H);
        else paintBackground(ctx, phone, W, H);

        phone.querySelectorAll('.postit-card').forEach((card) => drawCard(ctx, card, origin, scale, W, H));

        const clock = document.getElementById('phoneClock');
        if (clock && !clock.hidden) drawTextIn(ctx, clock, origin, scale);
    } finally {
        phone.classList.remove('is-export');
    }
    return canvas;
}

async function captureShowcase() {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;

    const phone = document.getElementById('smartphoneContainer');
    const wallpaper = await loadWallpaperImage(state.background);
    const canvas = renderShowcase(phone, wallpaper, EXPORT_WIDTH / phone.offsetWidth);

    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('toBlob failed'))), 'image/png');
    });
}

// One tap = the image of the showcase is downloaded right away (no window).
// The showcase date & time are frozen while the image is being made.
async function shareShowcase() {
    if (busy) return;
    busy = true;

    const btn = document.getElementById('shareBtn');
    const originalLabel = btn ? btn.textContent : '';
    if (btn) {
        btn.disabled = true;
        btn.textContent = '⏳ 画像を作成中…';
    }

    freezeClock();
    try {
        const blob = await captureShowcase();
        downloadBlob(blob, `ワフー${timestampForFilename()}.png`);
    } catch (e) {
        console.error('Share capture error:', e);
        alert('画像の作成に失敗しました。もう一度お試しください。');
    } finally {
        unfreezeClock();
        if (btn) {
            btn.disabled = false;
            btn.textContent = originalLabel;
        }
        busy = false;
    }
}

/* ---- data ---- */

function exportJson() {
    const json = JSON.stringify(buildExport(), null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    downloadBlob(blob, 'マイバックアップ.json');
}

async function importJson(e) {
    const input = e.target;
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;

    let data;
    try {
        data = JSON.parse(await file.text());
    } catch (err) {
        alert('JSONファイルを読み込めませんでした。');
        return;
    }

    if (!data || !Array.isArray(data.cards)) {
        alert('このファイルはWAHOO!のデータではありません。');
        return;
    }

    if (!confirm('現在のWAHOO!の内容は、読み込んだデータで置き換えられます。よろしいですか？')) return;

    applyData(data);
    await saveAll();
    showSavedWallpaper();
    applyClockVisibility();
    renderBoard();
    alert('インポートが完了しました。');
}

/* ---- main ---- */
const App = {
    async init() {
        this.bindEvents();
        initClock();

        await loadAll();
        showSavedWallpaper();
        applyClockVisibility();
        renderBoard();
        observeBoardSize();
    },

    bindEvents() {
        const corkboard = document.getElementById('corkboard');
        if (!corkboard) return;

        corkboard.addEventListener('mousedown', (e) => handleDragStart(e));
        document.addEventListener('mousemove', (e) => handleDragMove(e));
        document.addEventListener('mouseup', () => handleDragEnd());

        corkboard.addEventListener('touchstart', (e) => handleDragStart(e), { passive: false });
        document.addEventListener('touchmove', (e) => handleDragMove(e), { passive: false });
        document.addEventListener('touchend', () => handleDragEnd());
    },

    setTheme,
    setCustomWallpaper,
    toggleDeleteCircleMode,
    openColorWheelModal,
    closeColorWheelModal,
    changeColorMode,
    updatePreviewBox,
    saveCustomColorCircle,

    handleSaveCard,
    openCardModal,
    closeCardModal,

    toggleClock,

    shareShowcase,

    exportJson,
    importJson
};

window.App = App;

window.addEventListener('DOMContentLoaded', () => {
    App.init();
});

})();