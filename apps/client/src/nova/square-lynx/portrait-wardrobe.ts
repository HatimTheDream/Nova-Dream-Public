import { blend, clip, cream, dark, dot, group, ink, layer, light, line, pair, paint, path, tone, type Portrait } from './portrait-ink';

type Build = { body: string; sleeves: string; seam: string; neck: string };
const builds: Record<Portrait['portrait']['build'], Build> = {
  balanced: {
    body: 'M148 283H252L312 309Q353 322 364 406H36Q47 322 88 309Z',
    sleeves: 'M108 325L95 414H27Q46 315 92 310Z',
    seam: 'M100 338L95 404',
    neck: 'M141 263H259V311L200 346L141 311Z',
  },
  slim: {
    body: 'M163 295H237L281 319Q319 337 323 406H77Q81 337 119 319Z',
    sleeves: 'M134 331L115 414H73Q73 342 111 313Z',
    seam: 'M125 345L116 405',
    neck: 'M151 264H249V323L200 351L151 323Z',
  },
  broad: {
    body: 'M120 282H280L357 303Q396 312 406 400L406 410H-6V400Q4 312 43 303Z',
    sleeves: 'M92 312L67 414H-6V303L63 293Z',
    seam: 'M87 327L68 406',
    neck: 'M127 263H273V304L200 337L127 304Z',
  },
  round: {
    body: 'M19 410Q13 330 74 302Q200 247 326 302Q387 330 381 410Z',
    sleeves: 'M93 320Q109 366 78 417H13Q1 328 68 294Z',
    seam: 'M94 345Q101 366 79 401',
    neck: 'M136 264H264Q295 337 200 340Q105 337 136 264Z',
  },
};

function suit(a: Portrait) {
  const high = tone(a.clothing) > 205 ? dark(a.clothing, .16) : light(a.clothing, .22);
  return path('M120 288L187 414H213L280 288Z', cream) +
    path('M177 326L200 313L223 326L212 350H188ZM190 348H210L225 408H175Z', a.accent, tone(a.accent) > 213 ? dark(a.accent, .32) : undefined, 3) +
    path('M190 351H210L219 385L192 359Z', dark(a.accent, .24)) +
    pair(path('M113 302L146 282L190 409H168L106 344L127 335L98 327Z', high) +
      line('M126 310L152 342L171 330', '#d3ced2', 3)) +
    path('M257 360L278 347L290 361Z', cream) + line('M254 363H297', dark(a.clothing, .58), 6);
}

function outfit(a: Portrait) {
  const c = a.clothing, trim = a.accent;
  const high = tone(c) > 214 ? dark(c, .12) : light(c, .2);
  const low = dark(c, .39), edge = tone(c) < 60 ? light(c, .34) : dark(c, .54);
  const piping = light(trim, .33), deep = dark(trim, .24);
  const collar = pair(path('M145 289L200 317L167 350L121 305Z', high, low, 3));
  const neck = 'M129 294Q200 346 271 294';
  const buttons = (x: number, y: number, count: number, color: string) =>
    Array.from({length:count}, (_,i) => dot(x, y + 22 * i, 5.4, edge) + dot(x, y + 22 * i - 1, 4, color)).join('');
  const lapels = pair(path('M105 311L136 286L183 404H160L100 348L120 335Z', high, low, 3) +
    line('M122 309L138 315L159 359', light(c, .37), 3));
  const pocket = path('M244 353L297 349L294 385L270 396L247 387Z', high, low, 3) + line('M248 364L293 361', trim, 3.5);
  const rib = (x: number) => line(`M${x} 356l-4 48`, high, 4);
  const stripes = pair(path('M102 288L46 417H29L75 295Z', high));
  const tabs = pair(path('M72 318L128 297L135 309L80 331Z', high, low, 3) + dot(121, 308, 4, trim));

  switch (a.outfit) {
    case 'suit':
      return suit(a);
    case 'knit':
      return pair([83,109,135,161,187].map(rib).join('')) +
        pair(path('M117 348L128 367L138 347L149 347L128 389L106 348Z', light(c, .11))) +
        line(neck, low, 39) + line(neck, trim, 30) + line('M131 296Q200 348 269 296', deep, 6) +
        line('M116 340Q200 379 284 340', high, 5);
    case 'shirt':
      return path('M163 290H237L200 349Z', light(a.fur, .3)) + collar +
        line('M200 343V404', low, 4) + buttons(212, 358, 2, cream) + pocket;
    case 'hoodie':
      return pair(path('M71 339Q78 294 152 280L204 329L200 360L134 336L98 363Z', high, low, 4) +
        path('M107 310L145 299L193 337L166 335Z', low) +
        dot(164, 339, 8, edge) + line('M164 339L157 385', trim, 6) +
        line('M157 382L156 392', piping, 8)) + line('M182 376Q200 365 218 376', low, 3);
    case 'cardigan':
      return path('M126 284H274L214 377H186Z', trim) + line(neck, deep, 10) +
        pair(path('M129 286L150 289L211 362V414H188V370Z', high, low, 3)) +
        buttons(200, 368, 2, piping) + pair(line('M99 392L145 380', high, 9));
    case 'vest':
      return pair(path('M95 282Q144 329 100 405H27V278Z', trim) + line('M97 313Q128 373 97 403', low, 7)) +
        path('M133 290L200 355L267 290', cream) +
        pair(path('M135 288L147 294L208 351L200 413H189L191 355Z', high, low, 3)) +
        buttons(200, 363, 2, trim) + line('M250 353H277', trim, 8);
    case 'turtleneck':
      return pair([97,125,153,181].map(x => line(`M${x} 339V406`, high, 3)).join('')) +
        path('M122 289Q200 316 278 289L269 337Q202 367 131 337Z', high, edge, 4) +
        line('M131 311Q200 337 269 311M133 327Q201 352 267 327', low, 4) +
        line('M106 319Q200 420 294 319', trim, 3.5) + path('M200 362L212 374L200 390L188 374Z', trim);
    case 'utility':
      return tabs + collar + line('M200 324V405', trim, 7) +
        pair(path('M90 348H167V399H90Z', low) + path('M85 345H172V361L129 373L85 361Z', high, edge, 3) +
          dot(129, 361, 6, trim) + line('M103 380V397M152 380V397', high, 4));
    case 'polo':
      return path('M177 311H223V381H177Z', low) + buttons(200, 339, 2, cream) +
        pair(path('M144 284L194 314L155 352L106 295Z', high, edge, 3) +
          line('M119 309L156 344L182 318', trim, 6)) +
        path('M254 355H286V373Q281 388 270 389Q254 381 254 372Z', trim) +
        path('M269 359L272 367L280 370L272 373L269 380L266 373L258 370L266 367Z', c);
    case 'bomber':
      return line(neck, edge, 34) + line(neck, trim, 22) + line(neck, c, 7) +
        line('M200 335V406', low, 16) + line('M200 336V404', piping, 5) +
        path('M192 336H208L213 358L201 363L188 359Z', trim, deep, 2) +
        pair(line('M148 361L108 382', low, 12) + line('M148 358L108 379', high, 6)) +
        path('M282 334L310 326V366L282 372Z', edge) + line('M294 337V358', trim, 4);
    case 'henley':
      return line(neck, high, 22) + line(neck, low, 5) +
        path('M183 317H217V390L200 400L183 390Z', high, edge, 2.5) + buttons(200, 339, 3, trim) +
        pair(line('M98 309L72 370M106 309L80 368', low, 4));
    case 'denim':
      return pair(path('M72 342Q145 339 193 365L192 409H76Z', light(c, .1)) +
        line('M84 342L190 366M107 346V406M176 363V405', piping, 2.5) +
        path('M110 347L175 361L173 375L138 386L105 362Z', high, low, 3) + dot(139, 373, 5, trim)) +
        path('M190 317H210V410H190Z', high) + buttons(200, 351, 3, trim) + collar;
    case 'varsity':
      return pair(path('M88 290Q125 332 95 406H10V304Z', cream) +
        line('M62 345L100 359M55 362L95 378', c, 7)) +
        line(neck, low, 32) + line(neck, trim, 20) + line(neck, c, 7) +
        line('M200 330V411', high, 17) + buttons(200, 343, 3, cream) +
        path('M242 347H260L279 373V347H295V392H278L258 366V392H242Z', trim, cream, 3);
    case 'blazer':
      return path('M138 287H262L223 404H177Z', trim) + line(neck, deep, 15) + lapels +
        line('M258 349L301 348', low, 10) + line('M263 346L294 344', cream, 4);
    case 'vneck':
      return path('M124 289L200 355L276 289Z', trim) + collar +
        line('M116 294L200 369L284 294', edge, 24) +
        line('M116 294L200 369L284 294', high, 18) + line('M116 294L200 369L284 294', trim, 5);
    case 'raincoat':
      return pair(path('M60 316Q113 270 168 287L199 333L134 344L85 335Z', high, low, 4) +
        path('M108 340L156 353L145 368L101 353Z', high) + line('M130 381L112 403', low, 8)) +
        path('M179 318H221V410H179Z', low) + path('M181 320H210V408H181Z', high) +
        buttons(195, 339, 3, trim);
    case 'scarf':
      return path('M220 337L281 325L310 408H248Z', deep, edge, 4) +
        line('M249 368L290 356M260 392L299 380', piping, 9) +
        path('M89 290Q202 325 309 280L317 328Q252 372 89 337Z', trim, deep, 4) +
        path('M88 294Q152 325 273 330L254 361Q127 368 83 330Z', trim, deep, 4) +
        line('M119 313L105 340M139 318L126 347M256 301L273 333M277 297L293 325', piping, 9);
    case 'tuxedo':
      return path('M121 287H279L224 410H176Z', cream) + lapels +
        buttons(200, 365, 2, ink) +
        pair(path('M200 328Q153 298 144 314Q134 349 150 357L201 339Z', trim, deep, 4) +
          path('M192 332L160 329L188 339Z', deep)) +
        path('M187 321Q202 316 213 321V344Q202 351 187 344Z', trim, deep);
    case 'track':
      return stripes + pair(line('M88 296L46 403M103 301L66 407', trim, 8)) +
        path('M118 283H282L268 325L200 349L132 325Z', high, edge, 4) +
        line('M128 310L200 334L272 310', trim, 7) + line('M200 306V407', edge, 8) +
        line('M200 308V406', piping, 3) + path('M194 343H206L209 369H191Z', trim);
    case 'overalls':
      return path('M0 263H400V414H0Z', trim) + line(neck, deep, 15) +
        pair(path('M95 286L138 284L155 380H101Z', c, low, 4) +
          line('M106 303L113 365M130 306L141 365', high, 3) +
          path('M102 321L147 318L150 352L105 354Z', 'none', '#ffe09b', 7)) +
        path('M100 346Q200 367 300 346L312 409H88Z', c, low, 3) +
        line('M160 389Q200 394 240 389', high, 7) + pair(dot(130, 365, 9, '#f5c869') + dot(128, 362, 4, '#ffedc8'));
  }
}

export function portraitWardrobe(a: Portrait, id: string) {
  const b = builds[a.portrait.build];
  const edge = blend(a.clothing, ink, .62);
  const sleeve = pair(path(b.sleeves, dark(a.clothing, .12)) + line(b.seam, dark(a.clothing, .34), 4));
  const cut = a.portrait.build === 'slim' ? 'translate(32 9) scale(.84 1)' :
    a.portrait.build === 'broad' ? 'translate(-20 -2) scale(1.1 1.02)' : '';
  const collar = outfit(a);
  const shadow = '<path d="M40 254H360V290Q200 355 40 290Z" fill="#20182f" opacity=".14"/>';
  return layer('torso',
    path(b.neck, dark(a.fur, .26), edge) + path(b.body, paint(id + '-cloth')) +
    clip(id + '-body', b.body, sleeve + (cut ? group(collar, cut) : collar) + shadow) +
    path(b.body, 'none', edge, 4.5));
}
