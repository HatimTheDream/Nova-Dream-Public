import type { MascotAppearance, PortraitDetails } from '../../../../../packages/domain/mascot-appearance';

export type Portrait = MascotAppearance & { portrait: PortraitDetails };
export const ink = '#282635';
export const cream = '#fffdf6';
export const tip = '#fff6e4';

// All colors here have already passed the appearance validator. All drawing
// instructions are authored locally in a common 400 × 400 coordinate system.
export function blend(from: string, to: string, amount: number) {
  const channel = (hex: string, n: number) => parseInt(hex.slice(n, n + 2), 16);
  return '#' + [1, 3, 5].map(i =>
    Math.round(channel(from, i) * (1 - amount) + channel(to, i) * amount).toString(16).padStart(2, '0')).join('');
}

// Approximate brightness for the drawing's highlights and outlines only.
// The colors a person chose are always kept in the underlying recipe.
export function tone(color: string) {
  const rgb = parseInt(color.slice(1), 16);
  return (rgb >> 16) * .299 + ((rgb >> 8) & 255) * .587 + (rgb & 255) * .114;
}
export const dark = (color: string, amount = .32) => blend(color, ink, amount);
export const light = (color: string, amount = .34) => blend(color, cream, amount);

export const path = (d: string, color: string, edge?: string, width = 4) =>
  `<path d="${d}" fill="${color}"${edge ? ` stroke="${edge}" stroke-width="${width}" stroke-linejoin="round"` : ''}/>`;
export const line = (d: string, edge: string, width = 4) =>
  `<path d="${d}" fill="none" stroke="${edge}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
export const oval = (x: number, y: number, rx: number, ry: number, fill: string) =>
  `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}"/>`;
export const dot = (x: number, y: number, radius: number, fill: string) => oval(x, y, radius, radius, fill);
export const group = (content: string, transform: string) => `<g transform="${transform}">${content}</g>`;
export const mirror = (content: string) => group(content, 'translate(400 0) scale(-1 1)');
export const pair = (left: string) => left + mirror(left);
export const layer = (name: string, content: string) => `<g class="lynx-${name}">${content}</g>`;
export const paint = (id: string) => `url(#${id})`;
export const shade = (id: string, top: string, bottom: string) =>
  `<linearGradient id="${id}" x2="0" y2="1"><stop stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>`;
export const clip = (id: string, contour: string, content: string) =>
  `<defs><clipPath id="${id}"><path d="${contour}"/></clipPath></defs><g clip-path="${paint(id)}">${content}</g>`;

export function palette(a: Portrait) {
  const trim = a.markings;
  const hair = a.portrait.hairColor ?? dark(trim, .2);
  return {
    trim, hair, hairEdge: tone(hair) < 62 ? light(hair, .21) : dark(hair, .52),
    hairLight: tone(hair) > 219 ? dark(hair, .13) : light(hair, .2),
    fur: a.fur, edge: dark(trim, .48), muzzle: light(a.fur, .7),
    shade: blend(a.fur, dark(trim, .2), .21), ear: blend(light(trim, .52), '#ffa18e', .55),
    accessory: a.portrait.accessoryColor ?? a.accent,
  };
}
