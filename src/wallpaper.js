import { state } from './state.js';
import { saveAll } from './storage.js';
import { fileToDataUrl } from './util.js';

const MAX_WALLPAPERS = 10;
const LIMIT_MESSAGE = '⚠️ 保存上限（最大10個）に達しています。\n新しい背景を追加するには、不要な円を削除してください。';

// Selected colors (color wheel modal)
let selectedColor1 = '#ffffff';
let selectedColor2 = '#ffd3e2';
let selectedColor3 = '#bce9ff';

/* ========================================================
   BACKGROUND
   ======================================================== */

function isImage(value) {
    return value.startsWith('http') || value.startsWith('data:');
}

// Visually applies a built-in theme class
function applyTheme(themeName) {
    const container = document.getElementById('smartphoneContainer');
    if (container) {
        container.style.background = '';
        container.className = `smartphone-container ${themeName}`;
    }
}

// Visually applies an image (data URI / URL) or a CSS color / gradient
export function setCustomThemeUrl(urlOrGradient) {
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

// Applies any background value: built-in theme name OR image / color / gradient
export function applyBackground(value) {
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

export function setTheme(themeName) {
    activate(themeName);
}

/* ========================================================
   CUSTOM WALLPAPER CIRCLES
   ======================================================== */

export function toggleDeleteCircleMode() {
    state.isDeleteCircleMode = !state.isDeleteCircleMode;
    const btn = document.getElementById('toggleDeleteBtn');
    if (btn) btn.classList.toggle('active', state.isDeleteCircleMode);
    renderCustomWallpaperCircles();
}

export function renderCustomWallpaperCircles() {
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

export function removeCustomWallpaper(index) {
    state.customWallpapers.splice(index, 1);
    renderCustomWallpaperCircles();
    saveAll();
}

// Used at start-up and after an import: shows what is in the state
export function showSavedWallpaper() {
    state.isDeleteCircleMode = false;
    const deleteBtn = document.getElementById('toggleDeleteBtn');
    if (deleteBtn) deleteBtn.classList.remove('active');

    applyBackground(state.background);
    renderCustomWallpaperCircles();
}

/* ========================================================
   IMAGE WALLPAPER UPLOAD
   ======================================================== */

export async function setCustomWallpaper() {
    const fileInput = document.getElementById('wallFile');
    if (!fileInput || !fileInput.files[0]) return;

    if (state.customWallpapers.length >= MAX_WALLPAPERS) {
        alert(LIMIT_MESSAGE);
        fileInput.value = '';
        return;
    }

    const dataUrl = await fileToDataUrl(fileInput.files[0], 900);
    fileInput.value = '';
    if (dataUrl === null) return;

    const previousBackground = state.background;
    state.customWallpapers.push(dataUrl);
    state.background = dataUrl;

    if (!saveAll()) {
        // Storage full: undo
        state.customWallpapers.pop();
        state.background = previousBackground;
        return;
    }
    applyBackground(dataUrl);
    renderCustomWallpaperCircles();
}

/* ========================================================
   COLOR WHEEL & GRADIENT LOGIC (real-time, up to 3 colors)
   ======================================================== */

export function openColorWheelModal() {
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

export function closeColorWheelModal() {
    const modal = document.getElementById('colorPickerModal');
    if (modal) modal.close();
}

export function changeColorMode(mode) {
    const group2 = document.getElementById('wheelGroup2');
    const group3 = document.getElementById('wheelGroup3');
    const angleGroup = document.getElementById('angleGroup');

    if (group2) group2.style.display = (mode === 'gradient2' || mode === 'gradient3') ? 'block' : 'none';
    if (group3) group3.style.display = (mode === 'gradient3') ? 'block' : 'none';
    if (angleGroup) angleGroup.style.display = (mode === 'gradient2' || mode === 'gradient3') ? 'block' : 'none';

    updatePreviewBox();
}

// Draws a color wheel and wires Pointer Events for smooth desktop & mobile interaction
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

export function updatePreviewBox() {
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

export function saveCustomColorCircle() {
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
