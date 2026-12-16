import { clip, dark, group, light, line, mirror, pair, path, tone, type Portrait } from './portrait-ink';

type Frame = {
  // The left lens is mirrored around the center of the bridge.
  lens: string;
  bridge: string;
  width: number;
  brow?: string;
  rim?: string;
  metal?: boolean;
};
const round = 'M184 186C184 246 91 246 91 186C91 126 184 126 184 186Z';
const square = 'M102 150H173Q187 150 187 162V202Q187 219 170 219H102Q86 219 86 203V161Q86 146 102 146Z';
const arch = 'M184 177Q200 165 216 177';
const flat = 'M186 167H214';
const frames: Record<Exclude<Portrait['glasses'], 'none'>, Frame> = {
  round: { lens: round, bridge: arch, width: 7 },
  square: { lens: square, bridge: 'M187 174H213', width: 8 },
  browline: { lens: 'M85 162Q137 143 186 161L180 203Q173 228 128 222Q86 221 85 162Z',
    bridge: arch, width: 3.5, brow: 'M82 157Q133 137 191 156', metal: true },
  aviator: { lens: 'M85 175Q90 142 137 144Q192 143 183 176C176 214 142 236 111 222Q78 209 85 175Z',
    bridge: 'M168 147H232M184 168Q200 156 216 168', width: 5, metal: true },
  'cat-eye': { lens: 'M75 137Q126 153 156 151Q180 152 185 172Q182 223 133 220C86 218 91 175 75 137Z',
    width: 7, brow: 'M80 144Q113 153 146 153Q171 151 182 167', bridge: arch },
  oval: { lens: 'M85 184C85 135 188 136 188 184C188 230 85 230 85 184Z', bridge: arch, width: 5, metal: true },
  hexagon: { lens: 'M83 170L122 141L177 154L188 195L143 225L93 211Z', bridge: arch, width: 6 },
  octagon: { lens: 'M87 160L107 141H165L186 158V204L164 224H108L87 205Z', bridge: 'M186 176Q200 161 214 176', width: 7 },
  'club-round': { lens: round, width: 4.5, bridge: 'M183 176Q200 154 217 176', brow: 'M85 167Q117 121 169 152L182 166' },
  wayfarer: { lens: 'M80 153Q126 143 188 156L178 200Q173 223 131 219Q98 219 92 199Z', width: 9,
    brow: 'M80 155Q129 144 185 157', bridge: 'M181 159Q200 154 219 159' },
  rectangle: { lens: 'M92 156H180Q189 156 189 165V201Q189 208 180 208H90Q82 208 82 200V166Q82 156 92 156Z', bridge: 'M188 171H212', width: 6 },
  panto: { lens: 'M89 163Q103 141 137 141Q174 141 184 163C192 199 172 225 137 225C103 225 81 198 89 163Z',
    width: 7, bridge: 'M184 173C186 150 214 150 216 173' },
  navigator: { lens: 'M97 145H174Q188 145 184 168L178 202Q165 230 110 219Q87 216 86 193V161Q86 145 97 145Z',
    bridge: 'M166 145H234M185 172H215', width: 6, metal: true },
  rimless: { lens: square, bridge: 'M180 183Q200 163 220 183', width: 1.6, metal: true },
  'half-rim': { lens: 'M85 166Q139 149 186 165L177 205Q167 215 130 215Q98 215 93 195Z',
    bridge: flat, width: 1.7, rim: 'M87 179L85 166Q139 149 186 165L183 178' },
  sport: { lens: 'M76 153Q131 151 191 174L174 204Q141 224 103 202Z', bridge: 'M183 173L200 169L217 173',
    width: 5, rim: 'M77 155Q122 149 185 173' },
  shield: { lens: 'M78 154Q141 140 200 150V196L171 216Q124 234 92 206Z',
    width: 0, bridge: 'M79 153Q193 136 321 153', rim: 'M79 153L92 206Q124 234 171 216L200 196' },
  'horn-rim': { lens: 'M77 145Q120 153 141 149Q188 146 185 167L179 203Q172 223 136 223Q92 219 89 184Z',
    bridge: 'M183 168Q200 159 217 168', width: 10, brow: 'M78 147Q126 157 159 153Q178 151 181 166' },
  keyhole: { lens: 'M87 154Q119 139 160 147L179 157C183 194 171 217 134 217Q94 217 87 154Z',
    brow: 'M81 154Q133 131 178 156L181 165', metal: true,
    bridge: 'M180 179L191 174C179 147 221 147 209 174L220 179', width: 9 },
};

export function portraitGlasses(a: Portrait, id: string) {
  if (a.glasses === 'none') return '';
  const style = frames[a.glasses];
  const c = a.glassesColor, bright = light(c, .42), low = dark(c, .4);
  const clear = a.glasses === 'rimless', shield = a.glasses === 'shield';
  const bars = pair(line('M89 169L62 161', low, clear ? 4 : 7));
  const shine = path('M71 176L107 130H123L83 188ZM84 192L133 130H140L88 200Z', '#ffffff');
  const outline = (color: string, extra = 0) =>
    (style.width ? path(style.lens, 'none', color, style.width + extra) : '') +
    (style.brow ? line(style.brow, color, 13 + extra) : '') +
    (style.rim ? line(style.rim, color, (shield ? 5 : 8) + extra) : '');
  const value = tone(c);
  const closeToFur = Math.abs(tone(a.fur) - value) < 62;
  const masked = a.pattern === 'mask' || a.pattern === 'patches';
  const closeToPatch = masked && Math.abs(tone(a.markings) - value) < 52;
  const edge = closeToFur || closeToPatch ? (value > 142 ? dark(c, .56) : light(c, .48)) : '';
  const frame = outline(c);
  const border = edge && !clear ? outline(edge, 4.5) : '';
  const bridge = clear ? 4 : shield ? 9 : Math.max(4, style.width * .82);
  const rim = (right: boolean) => {
    const cut = clip(id + (right ? '-glass-r' : '-glass-l'), style.lens,
      `<g opacity="${shield ? .14 : .045}">${path(style.lens, c)}</g><g opacity=".43">${shine}</g>`);
    const hinge = clear ? line('M82 169H94M180 183H187', c, 5) :
      line('M83 164L88 165', style.metal ? '#ffe3a0' : bright, 3.5);
    const shadow = `<g opacity=".13">${group(frame, 'translate(0 4)')}</g>`;
    return shadow + cut + border + frame + hinge;
  };
  return bars + (edge ? line(style.bridge, edge, bridge + 4) : '') +
    rim(false) + mirror(rim(true)) + line(style.bridge, c, bridge);
}
