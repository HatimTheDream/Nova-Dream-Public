import { blend, clip, dark, layer, light, line, mirror, paint, palette, path, type Portrait } from './portrait-ink';

// The ears attach behind the head. A full pair can move without displacing a lens.
type Ear = { rim: string; inner: string; light: string; brush?: string };
const ears: Record<Portrait['portrait']['ears'], Ear> = {
  lynx: {
    rim: 'M57 157C30 135 25 76 53 30Q60 19 76 27C117 40 139 64 158 98Z',
    inner: 'M60 131Q39 93 66 46Q115 65 127 96L94 122L88 103L80 124L71 114Z',
    light: 'M49 80Q51 52 63 36Q84 41 105 57',
    brush: 'M49 49Q48 24 52 17L63 32L70 11Q79 20 83 37L70 34Q58 29 49 49Z',
  },
  round: {
    rim: 'M68 158C1 140 19 39 79 37C125 34 150 67 148 114Z',
    inner: 'M70 136C27 119 38 58 79 56Q124 54 127 101Z',
    light: 'M44 69Q69 30 110 55',
  },
  tall: {
    rim: 'M65 158C32 132 41 54 75 16Q82 8 92 17Q144 62 145 113Z',
    inner: 'M73 130Q48 105 83 37Q111 63 124 101L94 113L89 94Z',
    light: 'M58 76Q65 44 83 24L99 41',
  },
  folded: {
    rim: 'M61 161Q27 153 22 121Q24 82 73 66Q112 52 151 98L122 148Z',
    inner: 'M50 146Q32 142 37 125Q56 90 99 96L103 126Z',
    light: 'M34 113Q53 75 100 77',
    brush: 'M101 70C76 63 33 68 17 117Q39 134 68 131Q70 93 101 70Z',
  },
  wide: {
    rim: 'M70 172Q20 151 12 70Q11 57 24 58C73 53 128 73 145 104Z',
    inner: 'M76 148Q46 138 31 76Q91 77 119 103L84 114L67 110Z',
    light: 'M28 102L20 67Q51 64 72 71',
  },
  notched: {
    rim: 'M58 153Q34 130 34 99L52 88L35 82Q38 53 58 27Q69 14 88 33L146 97Z',
    inner: 'M73 121L58 101L71 87L54 73L67 43L116 96Z',
    light: 'M46 71Q48 52 64 34L91 49',
  },
  kit: {
    rim: 'M70 129Q51 96 75 52Q85 34 106 48Q144 72 150 110Z',
    inner: 'M81 112Q76 89 93 62L126 97Z',
    light: 'M73 83Q77 63 90 52L107 59',
  },
  // The right ear folds independently.
  tilted: {
    rim: 'M63 160Q28 105 51 36Q54 17 73 25Q129 51 145 108Z',
    inner: 'M72 137Q49 102 65 44Q111 71 120 102Z',
    light: 'M49 92L59 35L78 40',
  },
};

export function portraitEars(a: Portrait) {
  const { trim, edge, ear, fur } = palette(a);
  function draw(shape: keyof typeof ears) {
    const e = ears[shape];
    const fluff = ['folded', 'kit', 'notched'].includes(shape) ? '' : path(
      'M52 125Q59 108 78 98L74 111L93 97L92 110L118 105L80 134Z', light(fur, .25));
    return path(e.rim, trim, edge, 5) + path(e.inner, ear, dark(trim, .2), 5) +
      line(e.light, light(trim, .38), 5) + fluff +
      (e.brush ? path(e.brush, shape === 'lynx' ? edge : blend(fur, trim, .68), edge, 4) : '');
  }
  const left = a.portrait.ears;
  return layer('ear-left', draw(left)) + mirror(layer('ear-right', draw(left === 'tilted' ? 'folded' : left)));
}

// The outline itself varies. Markings are clipped to the actual fur contour.
const crown = 'M55 186C55 106 115 66 200 66C285 66 345 106 345 186';
const cheeks: Record<Portrait['portrait']['cheeks'], string> = {
  tufted: 'L369 175Q373 209 347 227L364 232Q348 262 314 269L322 282Q272 302 200 302Q128 302 78 282L86 269Q52 262 36 232L53 227Q27 209 31 175Z',
  smooth: 'C345 259 295 302 200 302S55 259 55 186Z',
  round: 'C387 253 320 308 200 308S13 253 55 186Z',
  ruff: 'L379 164Q378 203 360 219L385 213Q376 254 335 269L349 287Q318 295 286 291L299 308Q257 312 200 303Q143 312 101 308L114 291Q82 295 51 287L65 269Q24 254 15 213L40 219Q22 203 21 164Z',
  swept: 'Q359 200 381 195L360 225L381 226Q310 303 200 303Q90 303 19 226L40 225L19 195Q41 200 55 186Z',
  cloud: 'C388 201 379 260 344 263Q341 296 298 294Q274 319 235 301Q193 317 165 301Q126 319 102 294Q59 296 56 263C21 260 12 201 55 186Z',
  square: 'L355 246Q355 301 295 301H105Q45 301 45 246L55 186Z',
  tapered: 'Q349 239 299 264L240 295Q200 316 160 295L101 264Q51 239 55 186Z',
};

export function portraitHead(a: Portrait, id: string, markings: string) {
  const colors = palette(a);
  const contour = crown + cheeks[a.portrait.cheeks];
  const lower = 'M13 156Q53 229 125 232Q200 288 275 232Q347 229 387 156V318H13Z';
  const cheeksLight = 'M48 258C97 216 137 255 174 222L226 222C263 255 303 216 352 258L276 312H124Z';
  return path(contour, paint(id + '-coat')) +
    clip(id + '-face', contour,
      line('M65 165C84 42 316 42 335 165', light(colors.fur, .83), 15) +
      path(lower, colors.shade) + markings +
      path(cheeksLight, light(colors.fur, .62)) +
      `<g opacity=".28">${path(contour, 'none', colors.trim, 17)}</g>`) +
    path(contour, 'none', colors.edge, 5.4);
}
