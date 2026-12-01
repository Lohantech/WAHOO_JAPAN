import { freezeClock, unfreezeClock } from './clock.js';
import { downloadBlob, timestampForFilename } from './util.js';

const HTML2CANVAS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js';

let imageBlob = null;
let previewUrl = null;
let sessionId = 0;   // lets us ignore a capture that finishes after the window was closed

function $(id) { return document.getElementById(id); }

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

function canShareFiles(file) {
    return typeof navigator.share === 'function'
        && typeof navigator.canShare === 'function'
        && navigator.canShare({ files: [file] });
}

function setBusy(isBusy) {
    $('shareLoading').style.display = isBusy ? 'block' : 'none';
    $('shareImg').style.display = isBusy ? 'none' : 'block';
    $('saveImgBtn').disabled = isBusy;
    $('nativeShareBtn').disabled = isBusy;
}

async function captureShowcase() {
    const html2canvas = await loadHtml2Canvas();
    if (document.fonts && document.fonts.ready) await document.fonts.ready;

    const target = $('smartphoneContainer');
    const canvas = await html2canvas(target, {
        backgroundColor: null,
        scale: Math.min(3, Math.max(2, window.devicePixelRatio || 2)),
        useCORS: true,
        logging: false,
        onclone: (doc) => {
            const phone = doc.getElementById('smartphoneContainer');
            if (phone) {
                // Image of the content only: no phone frame, no rounded corners
                phone.style.boxShadow = 'none';
                phone.style.borderRadius = '0';
            }
            doc.querySelectorAll('.delete-btn').forEach((b) => b.remove());
        }
    });

    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('toBlob failed'))), 'image/png');
    });
}

export async function openShareModal() {
    const mySession = ++sessionId;

    // The date and time stop here, so what is shared is exactly what is on screen
    freezeClock();

    $('shareModal').classList.add('active');
    $('shareHint').textContent = '';
    setBusy(true);

    try {
        const blob = await captureShowcase();
        if (mySession !== sessionId) return;   // closed in the meantime

        imageBlob = blob;
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        previewUrl = URL.createObjectURL(blob);
        $('shareImg').src = previewUrl;
        setBusy(false);

        const file = new File([blob], 'jihanki.png', { type: 'image/png' });
        if (!canShareFiles(file)) {
            $('nativeShareBtn').disabled = true;
            $('shareHint').textContent = 'この端末・ブラウザでは共有メニューを使えません。「写真を保存」から画像を保存して、SNSやメッセージで送ってください。';
        }
    } catch (e) {
        console.error('Share capture error:', e);
        if (mySession !== sessionId) return;
        alert('画像の作成に失敗しました。ネットワーク接続を確認して、もう一度お試しください。');
        closeShareModal();
    }
}

export function closeShareModal() {
    sessionId++;
    $('shareModal').classList.remove('active');
    if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        previewUrl = null;
    }
    imageBlob = null;
    $('shareImg').removeAttribute('src');
    unfreezeClock();
}

export function saveShareImage() {
    if (!imageBlob) return;
    downloadBlob(imageBlob, `jihanki-${timestampForFilename()}.png`);
}

export async function shareImage() {
    if (!imageBlob) return;
    const file = new File([imageBlob], 'jihanki.png', { type: 'image/png' });
    if (!canShareFiles(file)) {
        alert('この端末では共有メニューを使えません。「写真を保存」をご利用ください。');
        return;
    }
    try {
        await navigator.share({ files: [file], title: 'WAHOO! Japan' });
    } catch (e) {
        if (e.name !== 'AbortError') {
            console.error('Share error:', e);
            alert('共有できませんでした。「写真を保存」をご利用ください。');
        }
    }
}
