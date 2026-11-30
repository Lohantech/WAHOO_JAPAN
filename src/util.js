export function escapeHtml(str) {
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

export function linkify(text) {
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

export function newId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

const KEEP_AS_IS_MAX = 1.5 * 1024 * 1024; // animated GIF / WebP kept untouched under 1.5 MB

function readAsDataUrl(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
    });
}

function loadImage(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
    });
}

/**
 * Converts an image file into a data URI that can live in localStorage.
 * - GIF / WebP up to 1.5 MB: kept as is (animation preserved)
 * - everything else: resized (max side = maxSize) and re-encoded
 * Returns null (after alerting) when the image cannot be used.
 */
export async function fileToDataUrl(file, maxSize = 800) {
    if (!file || !file.type.startsWith('image/')) {
        alert('画像ファイルを選択してください。');
        return null;
    }

    const isAnimatedCandidate = file.type === 'image/gif' || file.type === 'image/webp';
    if (isAnimatedCandidate && file.size <= KEEP_AS_IS_MAX) {
        return readAsDataUrl(file);
    }
    if (file.type === 'image/gif') {
        alert('GIFは1.5MB以下のファイルを選んでください（端末内に保存するため）。');
        return null;
    }

    const objectUrl = URL.createObjectURL(file);
    try {
        const img = await loadImage(objectUrl);
        const ratio = Math.min(1, maxSize / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * ratio));
        const h = Math.max(1, Math.round(img.naturalHeight * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);

        let data = canvas.toDataURL('image/webp', 0.85);
        if (!data.startsWith('data:image/webp')) data = canvas.toDataURL('image/jpeg', 0.85);
        return data;
    } catch (e) {
        console.error('Image processing error:', e);
        alert('画像を読み込めませんでした。');
        return null;
    } finally {
        URL.revokeObjectURL(objectUrl);
    }
}

export function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function timestampForFilename() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
