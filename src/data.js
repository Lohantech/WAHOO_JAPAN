import { buildExport, applyData, saveAll } from './storage.js';
import { downloadBlob, timestampForFilename } from './util.js';
import { renderBoard } from './cards.js';
import { showSavedWallpaper } from './wallpaper.js';
import { applyClockVisibility } from './clock.js';

const MAX_IMPORT_BYTES = 40 * 1024 * 1024;

export function exportJson() {
    const json = JSON.stringify(buildExport(), null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    downloadBlob(blob, `wahooooo-${timestampForFilename()}.json`);
}

export async function importJson(e) {
    const input = e.target;
    const file = input.files && input.files[0];
    input.value = '';   // allows choosing the same file again later
    if (!file) return;

    if (file.size > MAX_IMPORT_BYTES) {
        alert('ファイルが大きすぎます。');
        return;
    }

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
    saveAll();
    showSavedWallpaper();
    applyClockVisibility();
    renderBoard();
    alert('インポートが完了しました。');
}
