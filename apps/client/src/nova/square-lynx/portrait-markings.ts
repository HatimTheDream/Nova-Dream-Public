import { blend, dark, dot, group, light, line, oval, pair, path, tone, type Portrait } from './portrait-ink';

// Forehead and cheek motifs are shaped around the eyes. They finish inside
// the head mask rather than spilling onto the background, ears or clothes.
export function portraitMarkings(a: Portrait) {
  const motifs = pattern(a);
  const base = tone(a.fur);
  if (!motifs || Math.abs(base - tone(a.markings)) > 42) return motifs;
  // Close colors still read as a pattern through a soft raised edge.
  const rim = base < 134 ? light(a.markings, .51) : dark(a.markings, .44);
  return group(pattern({ ...a, markings: rim }), 'translate(1 4)') + motifs;
}

function pattern(a: Portrait) {
  const c = a.markings, soft = blend(c, a.fur, .38), deep = dark(c, .22);
  const wedge = 'M200 69Q225 96 200 126Q175 96 200 69Z';
  const spots = dot(80, 202, 7, c) + dot(65, 220, 5.5, c) + dot(89, 222, 4, c);
  switch (a.pattern) {
    case 'signature':
      return path('M199 64C221 83 215 107 200 133C183 108 178 84 199 64Z', c) +
        pair(path('M148 80Q182 81 185 115Q168 109 148 80ZM26 159Q56 176 90 157Q72 191 22 192ZM27 218Q36 192 89 192Q70 198 56 220L23 231ZM48 268Q59 215 111 215Q86 232 83 258L90 252L80 282Z', c));
    case 'freckles':
      return pair(spots + dot(116, 108, 5, c) + dot(132, 99, 8, c) +
        path('M56 254Q64 229 87 236Q97 243 79 256Z', soft)) + oval(200, 96, 9, 14, c);
    case 'blaze':
      return path('M202 66Q222 82 207 109L227 94Q225 120 200 140Q175 118 174 94L193 111Q184 87 202 66Z', c) +
        pair(path('M22 180Q60 179 92 144Q85 192 23 206ZM49 266Q60 218 110 213L78 239L103 231L74 275Z', c));
    case 'rosettes':
      return pair(line('M117 94C101 90 92 114 110 119M119 118Q129 113 125 104M75 173C54 166 46 193 68 198M76 197Q87 190 82 181M68 221C55 224 60 242 73 242Q89 241 85 226', c, 8) +
        dot(68, 185, 5, soft) + dot(113, 106, 4, soft)) +
        line('M192 83Q171 101 198 112M206 110C222 104 216 82 203 82', c, 8);
    case 'mask':
      return path('M167 69L185 114Q200 104 215 114L234 70Z', c) +
        pair(path('M28 164Q82 108 132 129Q181 147 188 184Q186 224 145 227Q91 223 44 257L58 222L26 225Z', c) +
          path('M60 169Q87 134 127 137L86 166L49 190Z', soft));
    case 'patches':
      return path('M34 135C62 79 139 96 152 126C157 145 189 146 171 190C161 216 105 247 77 231L52 254L31 222ZM235 78C266 50 308 66 292 93Q254 140 235 78ZM341 208Q291 201 288 243C294 280 337 269 379 243Z', c) +
        dot(315, 132, 11, soft);
    case 'bands':
      return path('M178 65L200 108L222 65ZM189 106L200 115L211 106L200 134Z', c) +
        pair(path('M129 75L152 89L166 114L144 106ZM28 133L94 157L80 171L26 160ZM22 181Q64 184 85 190L78 202L28 211ZM39 230L95 214L91 230L49 254ZM66 280L100 244L121 242L97 283Z', c));
    case 'solid':
      return '';
    case 'ticked':
      return pair(line('M130 88L143 102M151 83L164 99M176 80L184 93M85 140L71 146M81 158L63 167M74 180L53 193M87 193L72 205M69 215L54 230M81 227L70 244M99 238L91 255', c, 5)) +
        line('M200 83V97M191 108L195 116M209 108L205 116', c, 5);
    case 'lynx-spots':
      return pair(path('M176 70Q161 115 180 103L193 72ZM105 123Q137 82 147 104Q146 125 105 123ZM28 144Q38 195 77 172Q95 154 28 144Z', c) +
        oval(68, 195, 9, 12, deep) + dot(82, 217, 8, c) + oval(57, 233, 9, 8, c) + dot(95, 248, 7, deep)) + oval(200, 106, 7, 11, c);
    case 'chevrons':
      return path('M148 60L200 90L252 60L246 84L200 109L154 84ZM175 106L200 117L225 106L200 136Z', c) +
        pair(path('M21 150L65 177L88 157L83 179L66 195L15 171ZM19 189L60 215L86 195L79 219L62 235L19 212ZM61 252L104 224L85 264L72 271Z', c));
    case 'dappled': {
      const petal = (x: number, y: number) => group(dot(-8, 1, 10, soft) + dot(2, -7, 12, soft) +
        dot(8, 6, 10, soft) + oval(0, 10, 9, 8, soft) + dot(1, 3, 6, c), `translate(${x} ${y})`);
      return pair(petal(112, 108) + petal(66, 178) + petal(72, 227)) + petal(200, 91);
    }
    case 'contour':
      return line('M153 96Q200 61 247 96M176 104Q200 86 224 104M193 115Q200 109 207 115', c, 6) +
        pair(line('M26 195Q61 112 122 114M24 232Q75 129 83 192Q87 208 63 230Q42 257 88 267M76 253Q85 229 109 221', c, 6));
    case 'cap':
      return path('M33 81Q205 18 367 81L344 166L313 131L295 140L268 115L242 125L206 106L180 123L165 112L137 118L114 111L92 139L79 134L39 177Z', c) +
        path('M155 59L181 95L200 82L216 96L248 61Z', soft) +
        pair(path('M19 181L77 162L64 194L19 219ZM60 258L87 226L99 229L83 260Z', c));
    case 'tearline':
      return path(wedge, c) +
        pair(path('M171 191Q189 206 175 233L153 270L151 244L160 218ZM85 201Q72 245 85 260L67 245L62 216L50 171Z', c));
    case 'mosaic':
      return path('M200 70L221 87L205 108L184 86ZM193 111L207 111L200 125Z', c) +
        pair(path('M142 85L168 92L158 111L129 105ZM60 143L87 157L71 180L49 171ZM54 224L86 213L77 240L61 255Z', c) +
          path('M75 117L114 96L96 127ZM39 196L60 179L81 191L66 208Z', soft));
    case 'sable':
      return pair(path('M155 53Q149 118 85 152Q62 196 125 241L65 285L0 232L17 96Z', soft) +
        path('M81 114L109 101L101 133L73 152L67 212L35 231L22 156Z', c)) + path(wedge, soft);
    case 'ripple':
      return pair(line('M19 160Q48 182 80 159M28 191Q57 211 81 187M32 221Q51 245 92 216M65 256Q84 257 107 235', c, 10)) +
        line('M149 86Q172 99 190 86T244 86M168 105Q184 117 199 106T232 106', c, 8);
    case 'crown':
      return path('M150 76L180 90L200 62L220 90L250 76L229 119L200 132L171 119Z', c) + dot(200, 101, 9, light(c, .75)) +
        pair(path('M16 164L51 171L81 140L74 181L97 177L68 202L32 203ZM38 253L60 225L86 223L88 211L103 223L73 257Z', c));
    case 'pinstripe':
      return pair(line('M120 104L144 124M133 91L154 112M152 84L171 107M169 78L184 102M186 76L195 101M41 140L88 180M22 149L77 197M28 178L73 215M28 204L78 239M43 235L83 259M65 266L97 274', c, 4.5));
  }
}

// Headphones cover the outer cheek. A bob covers the temples as well as
// the forehead. Echo the motif just below the lenses in the remaining fur.
export function innerCheeks(a: Portrait) {
  const crowded = a.glasses !== 'none' && a.portrait.accessory === 'beret';
  const lowContrast = Math.abs(tone(a.fur) - tone(a.markings)) < 46;
  if (!crowded && !lowContrast && a.portrait.accessory !== 'headphones' && a.portrait.hair !== 'bob') return '';
  const c = a.markings;
  const soft = blend(c, a.fur, .32);
  const motif = () => {
    switch (a.pattern) {
      case 'solid': return '';
      case 'mask': return lowContrast ? path('M-5 -16L35 -8Q11 0 3 22L-4 17Z', c) : '';
      case 'patches': return lowContrast ? path('M-4 -8Q25 -12 27 5Q20 20 -4 21Z', c) : '';
      case 'sable': return lowContrast ? path('M-8 -6L18 3Q8 19 5 30L-9 28Z', soft) : '';
      case 'signature':
        return path('M-7 15Q5 -4 38 -2L12 7L6 18ZM7 29Q9 14 32 10L16 26Z', c);
      case 'freckles':
        return dot(2, 5, 5, c) + dot(15, 15, 4.5, c) + dot(28, 4, 4, c);
      case 'blaze':
        return path('M-8 26Q-4 5 27 -2L14 11L37 7Q15 18 13 29L11 17Z', c);
      case 'rosettes':
        return line('M16 1C0 -3 -3 21 12 23M21 21Q32 13 24 6', c, 6) + dot(14, 11, 4, soft);
      case 'bands':
        return path('M-9 4L37 -4L3 11ZM-5 20L30 9L2 28Z', c);
      case 'ticked':
        return line('M0 3L7 10M13 0L19 7M26 -2L31 4M8 19L13 24M20 15L24 20', c, 4);
      case 'lynx-spots':
        return oval(4, 7, 9, 7, c) + oval(22, 4, 5, 6, soft) + oval(16, 20, 6, 5, c);
      case 'chevrons':
        return path('M-4 -2L11 5L31 -3L13 13L-5 6ZM-5 12L11 19L27 11L13 27L-6 20Z', c);
      case 'dappled':
        return dot(7, 10, 9, soft) + dot(19, 6, 9, soft) + dot(20, 17, 8, soft) + dot(13, 12, 5, c);
      case 'contour':
        return line('M4 26Q-5 2 26 0M25 8Q7 8 13 21', c, 5);
      case 'cap':
        return path('M-6 3L21 0L11 9L25 13L-4 25Z', c);
      case 'tearline':
        return path('M10 -9Q28 0 6 30Q6 6 1 3Z', c);
      case 'mosaic':
        return path('M-3 5L11 -4L18 9L6 17ZM18 22L26 11L32 19L21 27Z', c);
      case 'ripple':
        return line('M-5 2Q12 13 32 -1M0 15Q11 25 25 15', c, 5);
      case 'crown':
        return path('M-4 18L-4 0L7 10L15 -3L19 8L32 0L24 22L5 24Z', c) + dot(13, 16, 3, soft);
      case 'pinstripe':
        return line('M-6 -1L9 25M4 -2L18 22M15 -4L28 18M24 -6L35 14', c, 4.5);
    }
  };
  const mark = motif();
  return mark ? pair(group(mark, 'translate(88 230) rotate(-6 14 12)')) : '';
}
