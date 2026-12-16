import { innerCheeks } from './portrait-markings';
import type { MascotExpression } from './mascot-art';
import { blend, clip, cream, dark, dot, group, ink, layer, light, line, mirror, oval, paint, pair, palette, path, tone, type Portrait } from './portrait-ink';

type Eye = 'open' | 'big' | 'soft' | 'rest' | 'sharp' | 'laugh' | 'sleep' | 'wide' | 'sly' | 'wink';
type Mouth = 'smile' | 'grin' | 'fang' | 'pout' | 'smirk' | 'beam' | 'small' | 'curious' | 'laugh' | 'pensive';
type Mood = {
  eyes: Eye;
  right?: Eye;
  brows: [number, number, number?, number?];
  mouth: Mouth;
  gaze?: [number, number];
  blush?: boolean;
};

// Each pair uses local left-eye coordinates, mirrored independently. A common
// focus point keeps both pupils looking in the same direction.
const moods: Record<Portrait['face'], Mood> = {
  classic:     { eyes: 'open', brows: [-2, 0], mouth: 'smile' },
  bright:      { eyes: 'big', brows: [-4, -4], mouth: 'grin', blush: true },
  calm:        { eyes: 'rest', brows: [3, 4], mouth: 'small' },
  focused:     { eyes: 'sharp', brows: [15, 9], mouth: 'pout' },
  curious:     { eyes: 'big', right: 'open', brows: [-10, -7, 8, 5], mouth: 'curious', gaze: [5, -4] },
  cheerful:    { eyes: 'laugh', brows: [-5, 1], mouth: 'grin', blush: true },
  gentle:      { eyes: 'soft', brows: [-8, 5], mouth: 'small', blush: true },
  confident:   { eyes: 'sly', right: 'rest', brows: [10, 3, -4, -3], mouth: 'smirk' },
  alert:       { eyes: 'wide', brows: [1, -9], mouth: 'curious' },
  dreamy:      { eyes: 'rest', brows: [-9, -1], mouth: 'smile', gaze: [-7, -6], blush: true },
  playful:     { eyes: 'wink', right: 'big', brows: [8, 5, -5, -6], mouth: 'fang', blush: true },
  thoughtful:  { eyes: 'soft', right: 'open', brows: [7, 3, -9, -5], mouth: 'pensive', gaze: [-8, -5] },
  determined:  { eyes: 'sharp', brows: [23, 11], mouth: 'smirk', gaze: [0, -2] },
  warm:        { eyes: 'soft', brows: [0, -2], mouth: 'beam', blush: true },
  skeptical:   { eyes: 'rest', right: 'open', brows: [15, 9, -9, -7], mouth: 'pensive', gaze: [9, 1] },
  bashful:     { eyes: 'open', brows: [-13, 7], mouth: 'small', gaze: [8, 5], blush: true },
  delighted:   { eyes: 'laugh', brows: [1, -7], mouth: 'laugh', blush: true },
  serene:      { eyes: 'sleep', brows: [-5, 4], mouth: 'smile', blush: true },
  mischievous: { eyes: 'sly', brows: [18, 7, 8, 3], mouth: 'fang', gaze: [-7, 0] },
  adventurous: { eyes: 'open', right: 'soft', brows: [4, -7, 12, 2], mouth: 'grin', gaze: [7, -2] },
};

type OpenEye = Exclude<Eye, 'laugh' | 'sleep' | 'wink'>;
const eyes: Record<OpenEye, [string, string, number, number]> = {
  // Upper lid, return curve, iris radius and pupil radius.
  open:  ['M98 184C99 138 172 131 177 184', 'C179 230 95 231 98 184Z', 30, 19],
  big:   ['M96 184C97 129 177 129 179 184', 'C181 234 95 235 96 184Z', 34, 23],
  soft:  ['M97 183Q135 123 178 184', 'Q147 241 97 183Z', 28, 19],
  rest:  ['M98 178Q139 168 176 180', 'C179 226 98 223 98 178Z', 28, 18],
  sharp: ['M95 159Q127 165 178 183', 'Q167 224 119 207Q96 196 95 159Z', 26, 16],
  wide:  ['M99 182C99 125 176 125 177 182', 'C177 235 98 236 99 182Z', 25, 15],
  sly:   ['M96 165Q126 170 178 184', 'Q172 217 129 212Q103 210 96 165Z', 28, 18],
};

function eye(a: Portrait, id: string, shape: Eye, side: 0 | 1, x: number, y: number, lid: string) {
  const shut = line('M104 186Q138 203 171 185', lid, 8);
  if (shape === 'sleep') return shut + line('M106 187L98 183', lid, 5);
  if (shape === 'laugh') return line('M100 191Q136 142 173 191', lid, 10) +
    line('M110 202Q138 213 161 202', dark(a.fur, .17), 4);
  if (shape === 'wink') return line('M102 188Q134 169 173 189M105 186L95 178', lid, 9) +
    line('M116 201Q136 191 157 201', dark(a.fur, .2), 4);
  const [upper, bottom, iris, pupil] = eyes[shape];
  const contour = upper + bottom;
  const cx = 141 + (side ? -x : x);
  const cy = (shape === 'rest' ? 184 : 181) + y;
  const pupilArt = dot(cx, cy, iris, dark(a.eyes, .58)) +
    dot(cx, cy, iris - 3, paint(id + '-iris')) +
    dot(cx, cy, pupil, ink) +
    dot(cx + (side ? 9 : -9), cy - 12, 7, '#fff') +
    dot(cx + (side ? -8 : 8), cy + 8, 3.1, light(a.eyes, .78));
  const open = path(contour, '#fffefa', dark(a.fur, .18), 3.6) +
    clip(id + '-eye-' + side, contour, layer('pupil', pupilArt) +
      line(upper, dark(a.fur, .13), 13)) +
    line(upper, ink, 7.2) + (shape === 'sharp' || shape === 'sly' ? '' : line('M99 180Q93 174 92 167', ink, 4));
  return layer('blink', open) + `<g class="lynx-lid" opacity="0">${shut}</g>`;
}

function mouth(style: Mouth) {
  const small = 'M200 239V246Q190 260 179 251M200 246Q210 260 221 251';
  switch (style) {
    case 'small': return line(small, ink, 5);
    case 'smile': return line('M200 237V246C193 262 174 259 166 247M200 246C207 262 226 259 234 247', ink, 6);
    case 'smirk': return line('M200 238V247Q191 258 177 252M200 247Q220 262 237 243', ink, 6);
    case 'pout': return line('M200 238V247M180 256Q200 246 220 256', ink, 6);
    case 'pensive': return line('M200 237V247M179 258Q195 244 218 253', ink, 6);
    case 'curious': return oval(200, 254, 10, 9, ink) + oval(200, 258, 5, 3, '#f2958d');
    case 'fang': return path('M173 246Q204 259 233 241Q225 270 202 269Q183 267 173 246', ink) +
      path('M211 252L223 249L218 260Z', cream);
    case 'grin':
    case 'laugh':
    case 'beam': {
      const deep = style === 'laugh';
      const shape = deep ? 'M165 244Q199 260 235 244C233 293 166 293 165 244Z' :
        style === 'beam' ? 'M172 245Q199 263 228 245C226 281 174 281 172 245Z' :
          'M164 246Q200 263 236 246C228 283 174 283 164 246Z';
      return path(shape, ink, ink, 4) +
        path('M175 251Q200 260 225 251L221 258Q200 266 179 258Z', cream) +
        (deep ? path('M181 272Q199 258 219 272Q200 285 181 272Z', '#ef8481') : '');
    }
  }
}

export function portraitFace(a: Portrait, pose: MascotExpression, id: string) {
  const mood = moods[a.face];
  const { muzzle, fur, trim } = palette(a);
  const excited = pose === 'celebrate';
  const [gx, gy] = mood.gaze ?? [0, 0];
  const [angle, lift, otherAngle = angle, otherLift = lift] = mood.brows;
  const listening = pose === 'listening';
  const eyes = ([0, 1] as const).map(side => {
    const normal = side ? mood.right ?? mood.eyes : mood.eyes;
    const closed = normal === 'laugh' || normal === 'sleep' || normal === 'wink';
    const kind = excited ? 'laugh' : pose === 'wink' && !side ? 'wink' :
      (pose === 'wink' || listening) && closed ? 'open' : normal;
    const tilt = side ? otherAngle : angle;
    const offset = (side ? otherLift : lift) - (listening ? 6 : 0) - (a.glasses === 'none' ? 0 : 7);
    const onPatch = a.pattern === 'mask' || (a.pattern === 'patches' && !side);
    const ground = onPatch ? trim : fur;
    const lid = tone(ground) < 97 ? light(ground, .82) : ink;
    const browInk = tone(fur) < 97 ? light(fur, .74) : ink;
    const brow = group(path('M101 136Q131 111 166 131Q171 136 166 140Q134 128 104 142Q97 144 101 136Z', browInk),
      `translate(0 ${offset}) rotate(${tilt} 135 134)`);
    const eyeArt = eye(a, id, kind, side, gx, gy - (listening ? 4 : 0), lid) + layer('brow', brow);
    return side ? mirror(eyeArt) : eyeArt;
  }).join('');
  const nose = path('M177 224C177 214 222 214 223 224Q223 232 205 242Q200 245 195 242Q177 232 177 224Z', ink) +
    line('M187 223Q195 221 204 222', light(ink, .27), 4);
  const muzzleShape = 'M200 215C167 205 133 217 119 249L129 246Q119 264 146 278L148 271Q162 287 200 289Q238 287 252 271L254 278Q281 264 271 246L281 249C267 217 233 205 200 215Z';
  const smile = pose === 'speaking' ? layer('jaw', path('M179 247Q201 253 221 247C220 285 180 285 179 247Z', ink) +
    oval(200, 268, 12, 5, '#ee8782')) : mouth(excited ? 'laugh' : pose === 'wink' ? 'smirk' : mood.mouth);
  const dots = pair(dot(145, 233, 3.5, dark(muzzle, .19)) + dot(155, 243, 3, dark(muzzle, .22)) + dot(159, 230, 2.6, dark(muzzle, .2)));
  const blush = mood.blush || excited ? pair(oval(102, 224, 18, 7, blend(fur, '#f67b6b', .48))) : '';
  return path(muzzleShape, muzzle) + blush + innerCheeks(a) + dots + eyes + nose + smile;
}
