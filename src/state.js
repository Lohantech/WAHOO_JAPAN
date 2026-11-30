export const state = {
    cards: [],
    background: 'theme-pastel-pink',   // theme name, image (data URI / URL), color or gradient
    customWallpapers: [],
    clockEnabled: false,                // date & time shown on the showcase
    clockFrozen: false,                 // true while the share window is open
    draggedCardId: null,
    dragOffset: { x: 0, y: 0 },
    isDeleteCircleMode: false
};
