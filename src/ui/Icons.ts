const paths = {
  career:'<path d="M6 3h12v5c0 4-3 7-6 7S6 12 6 8zM6 5H2q0 7 6 7m10-7h4q0 7-6 7M12 15v6m-5 0h10"/>',
  roam:'<path d="m2 5 7-3 6 3 7-3v17l-7 3-6-3-7 3zM9 2v17m6-14v17"/>',
  circuit:
    '<path d="M3 22 6 3M6 4c5-4 10 4 16 0l-2 11c-6 4-10-4-16 0" stroke-width="2"/><path fill="currentColor" stroke="none" d="m6 4 4-1-.6 4-4 1zm3.4 3 4 .7-.6 3.8-4-.6zm4.6-3 4 1-.6 3.7-4-1zm3.4 4.7 4-.7-.6 3.6-4 .9zM5 11l3.8-.1-.5 3.7-4 .3zm7.8.5 4 1-.6 3.8-4-1z"/>',
  pursuit:
    '<path d="M5 18 6.5 10a5.6 5.6 0 0 1 11 0L19 18M3 18h18v3H3zM9 14l.5-3.5L11 9M12 1v1M2 5l1.4 1M22 5l-1.4 1M1 12h1M23 12h-1"/>',
  trial: '<circle cx="12" cy="14" r="8"/><path d="M10 2h4m-2 1v3m6 2 2-2m-8 8 3-4"/>',
  garage: '<path d="M2 21V8l10-5 10 5v13h-4V10H6v11zM6 14h12M6 18h12"/>',
  sound: '<path d="M3 9h4l5-4v14l-5-4H3zM16 8q4 4 0 8m3-11q7 7 0 14"/>',
  muted: '<path d="M3 9h4l5-4v14l-5-4H3zM16 10l5 5m0-5-5 5"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="m9.5 4 .8-2h3.4l.8 2 2.2 1.1 2.3-.3 1.9 3-1.4 2v3.6l1.4 2-1.9 3-2.4-.3-2.1 1.3-.8 2.6h-3.4l-.8-2.6-2.1-1.3-2.4.3-1.9-3 1.4-2V9.8l-1.4-2 1.9-3 2.3.3z"/>',
  expand: '<path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  prev: '<path d="m15 5-7 7 7 7"/>',
  go: '<path stroke-width="3" d="m4 6 6 6-6 6m10-12 6 6-6 6"/>',
  pin: '<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1116 0Z"/><circle cx="12" cy="10" r="2.8"/>',
  keyboard:
    '<rect x="1" y="5" width="22" height="14" rx="2"/><path d="M5 9h.1M8.5 9h.1M12 9h.1M15.5 9h.1M19 9h.1M5 12h.1M8.5 12h.1M12 12h.1M15.5 12h.1M19 12h.1M8.5 15h7"/>',
  close: '<path d="M5 5l14 14M19 5 5 19"/>',
  pause: '<path stroke-width="4" d="M8 5v14M16 5v14"/>',
  bolt: '<path fill="currentColor" d="M14 2 4 14h7l-1 8 10-13h-7z"/>',
  camera: '<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/>',
};
export const icon = (key: keyof typeof paths) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[key]}</svg>`;
