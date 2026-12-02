/* Single script (no modules): also works when index.html is opened directly */
(function () {
'use strict';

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
const HTML2CANVAS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js';

let busy = false;

function loadHtml2Canvas() {
    if (window.html2canvas) return Promise.resolve(window.html2canvas);
    return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = HTML2CANVAS_URL;
        script.onload = () => resolve(window.html2canvas);
        script.onerror = () => reject(new Error('html2canvas could not be loaded'));
        document.head.appendChild(script);
    });
}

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

// html2canvas shrinks background images to the on-screen size (blurry result),
// so the wallpaper is drawn here from the original image, like "cover" + "center".
function drawOnWallpaper(img, content) {
    const out = document.createElement('canvas');
    out.width = content.width;
    out.height = content.height;
    const ctx = out.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const ratio = Math.max(out.width / img.naturalWidth, out.height / img.naturalHeight);
    const w = img.naturalWidth * ratio;
    const h = img.naturalHeight * ratio;
    ctx.drawImage(img, (out.width - w) / 2, (out.height - h) / 2, w, h);
    ctx.drawImage(content, 0, 0);
    return out;
}

// html2canvas stretches images that use object-fit: cover, so each widget image
// is cropped here ("cover" + "center") at its on-screen size and swapped in the clone.
function cropImageToCover(img, scale) {
    const cw = img.clientWidth, ch = img.clientHeight;
    const nw = img.naturalWidth, nh = img.naturalHeight;
    if (!cw || !ch || !nw || !nh) return null;

    const ratio = Math.max(cw / nw, ch / nh);
    const srcW = cw / ratio, srcH = ch / ratio;
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.min(Math.round(cw * scale), nw));
    out.height = Math.max(1, Math.round(out.width * ch / cw));
    const ctx = out.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, (nw - srcW) / 2, (nh - srcH) / 2, srcW, srcH, 0, 0, out.width, out.height);
    try {
        return out.toDataURL('image/png');
    } catch (e) {
        return null;
    }
}

async function captureShowcase() {
    const html2canvas = await loadHtml2Canvas();
    if (document.fonts && document.fonts.ready) await document.fonts.ready;

    const target = document.getElementById('smartphoneContainer');
    const wallpaper = await loadWallpaperImage(state.background);
    const scale = EXPORT_WIDTH / target.offsetWidth;
    const content = await html2canvas(target, {
        backgroundColor: null,
        scale,
        useCORS: true,
        logging: false,
        onclone: (doc) => {
            const phone = doc.getElementById('smartphoneContainer');
            if (phone) {
                // Image of the content only: no phone frame, no rounded corners
                phone.classList.add('is-export');   // keeps the original clock position in the image
                phone.style.boxShadow = 'none';
                phone.style.borderRadius = '0';
                if (wallpaper) phone.style.background = 'transparent';
            }
            doc.querySelectorAll('.delete-btn').forEach((b) => b.remove());

            // html2canvas reads the image size right after this callback: wait until
            // every cropped image is loaded, otherwise it sees an empty image.
            const loads = [];
            doc.querySelectorAll('.postit-card').forEach((card) => {
                const clone = card.querySelector('.postit-image');
                const original = document.querySelector('.postit-card[data-id="' + card.dataset.id + '"] .postit-image');
                if (!clone || !original) return;
                const cropped = cropImageToCover(original, scale);
                if (!cropped) return;
                loads.push(new Promise((resolve) => {
                    clone.onload = resolve;
                    clone.onerror = resolve;
                    clone.removeAttribute('onerror');
                    clone.style.objectFit = 'fill';
                    clone.src = cropped;
                }));
            });
            return Promise.all(loads);
        }
    });

    const canvas = wallpaper ? drawOnWallpaper(wallpaper, content) : content;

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
        alert('画像の作成に失敗しました。ネットワーク接続を確認して、もう一度お試しください。');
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