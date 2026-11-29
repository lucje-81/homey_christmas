'use strict';

// Named colours (Dutch + English) for the "cycle" card.
const NAMED = {
  rood: '#FF0000', red: '#FF0000',
  groen: '#00FF00', green: '#00FF00',
  blauw: '#0000FF', blue: '#0000FF',
  geel: '#FFFF00', yellow: '#FFFF00',
  oranje: '#FF7F00', orange: '#FF7F00',
  paars: '#8000FF', purple: '#8000FF',
  roze: '#FF3C96', pink: '#FF3C96',
  magenta: '#FF00FF',
  cyaan: '#00FFFF', cyan: '#00FFFF', turquoise: '#00FFC8', turkoois: '#00FFC8',
  goud: '#FFB000', gold: '#FFB000',
  wit: '#FFFFFF', white: '#FFFFFF',
  warmwit: 'WARM', warmwhite: 'WARM', 'warm wit': 'WARM', 'warm white': 'WARM',
};

function hexToHs(hex) {
  if (typeof hex !== 'string') return null;
  let h = hex.trim().replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let hue = 0;
  if (d !== 0) {
    if (max === r) hue = ((g - b) / d) % 6;
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    hue /= 6;
    if (hue < 0) hue += 1;
  }
  const sat = max === 0 ? 0 : d / max;
  return { hue: round(hue), saturation: round(sat) };
}

function round(v) {
  return Math.round(v * 1000) / 1000;
}

/**
 * Parse a colour: hex string, or a name. Returns
 *  { hue, saturation }  or  { warm: true }  or null.
 */
function parseColor(input) {
  if (!input) return null;
  const s = String(input).trim().toLowerCase();
  if (NAMED[s] === 'WARM') return { warm: true };
  if (NAMED[s]) return hexToHs(NAMED[s]);
  return hexToHs(s);
}

function parsePalette(text) {
  return String(text || '')
    .split(/[,;\n]+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map(parseColor)
    .filter(Boolean);
}

module.exports = { parseColor, parsePalette, hexToHs };
