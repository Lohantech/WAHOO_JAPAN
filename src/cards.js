import { state } from './state.js';
import { saveAll } from './storage.js';
import { linkify, escapeHtml, newId, fileToDataUrl } from './util.js';

const PADDING = 10;
const CARD_WIDTH = 165;
const CARD_HEIGHT = 100;

// Reference size of the fake smartphone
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
export function updateUnit() {
    const corkboard = document.getElementById('corkboard');
    if (!corkboard) return;
    const w = corkboard.clientWidth || REF_W;
    corkboard.style.setProperty('--u', `${w / 100}px`);
}

// Places a card in % and keeps it inside the board (based on its real size)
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

export async function handleSaveCard(e) {
    e.preventDefault();

    const text = document.getElementById('cardText').value.trim();
    const imageFile = document.getElementById('cardImageFile').files[0];
    if (!text && !imageFile) return;

    const submitBtn = document.getElementById('cardSubmitBtn');
    if (submitBtn) submitBtn.disabled = true;

    try {
        let imageUrl = '';
        if (imageFile) {
            imageUrl = await fileToDataUrl(imageFile, 800);
            if (imageUrl === null) return;
        }

        const defaultXp = (15 + (state.cards.length * 15) % 180) / REF_W;
        const defaultYp = (25 + (state.cards.length * 15) % 350) / REF_H;

        const newCard = { id: newId(), text, imageUrl, xp: defaultXp, yp: defaultYp };
        state.cards.push(newCard);

        if (!saveAll()) {
            state.cards.pop();   // not saved (storage full): do not keep it on screen either
            return;
        }
        renderBoard();
        closeCardModal();
    } finally {
        if (submitBtn) submitBtn.disabled = false;
    }
}

export function deleteCard(id, e) {
    if (e) e.stopPropagation();
    state.cards = state.cards.filter((c) => c.id !== id);
    saveAll();
    renderBoard();
}

export function renderBoard() {
    const corkboard = document.getElementById('corkboard');
    if (!corkboard) return;

    updateUnit();
    // Only the cards are rebuilt: the date/time widget stays in place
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

// Re-places the cards when the board size changes (rotation, window resize)
export function observeBoardSize() {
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

export function openCardModal() {
    const modal = document.getElementById('cardModal');
    if (modal) modal.classList.add('active');
}

export function closeCardModal() {
    const modal = document.getElementById('cardModal');
    if (modal) modal.classList.remove('active');
    const cardText = document.getElementById('cardText');
    const cardImg = document.getElementById('cardImageFile');
    const fileNameDisplay = document.getElementById('fileNameDisplay');
    if (cardText) cardText.value = '';
    if (cardImg) cardImg.value = '';
    if (fileNameDisplay) fileNameDisplay.textContent = '選択されていません';
}

export function handleDragStart(e) {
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

export function handleDragMove(e) {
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

export function handleDragEnd() {
    if (state.draggedCardId) {
        state.draggedCardId = null;
        saveAll();
    }
}
