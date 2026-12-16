import { dark, dot, group, ink, layer, light, line, oval, pair, palette, path, tip, type Portrait } from './portrait-ink';

// Pieces that wrap around the head use two layers. No hat or headphone
// selection modifies hair, fur or ear choices.
export function portraitAccessories(a: Portrait) {
  const color = palette(a).accessory;
  const lightEdge = light(color, .52), edge = dark(color, .56), low = dark(color, .3);
  const spark = (cx: number, cy: number, radius: number) =>
    group(path('M0 -14Q1 -2 12 0Q2 2 0 14Q-1 2 -12 0Q-1 -2 0 -14', tip),
      `translate(${cx} ${cy}) scale(${radius / 14})`);
  let back = '', front = '';
  switch (a.portrait.accessory) {
    case 'none': break;
    case 'headphones': {
      const arc = 'M31 196C17 -26 383 -26 369 196';
      back = line(arc, ink, 24) + line(arc, color, 14);
      const pad = path('M31 145Q51 133 64 152L79 221Q81 235 60 241Q24 244 14 209Q4 166 31 145Z', dark(a.clothing, .6), ink, 5) +
        path('M42 143Q31 177 56 239L37 234Q13 209 21 160Z', color, edge, 4) +
        oval(31, 191, 25, 36, edge) + oval(30, 187, 20, 31, color) +
        line('M17 183Q17 161 32 161', lightEdge, 4) + line('M29 179L34 198', low, 6);
      front = pair(group(pad, 'rotate(-9 47 197)'));
      break;
    }
    case 'bow':
      front = group(pair(path('M204 90Q174 49 150 52Q131 65 142 110Q154 124 200 99Z', color, edge, 5) +
        path('M190 92L151 76Q164 95 153 101Z', low) +
        line('M148 70Q147 52 169 66', lightEdge, 6)) +
        path('M187 80Q200 73 213 80Q220 93 211 109Q202 114 189 109Q181 97 187 80Z', color, edge, 4) +
        line('M193 85L198 84', lightEdge, 5), 'translate(85 -6) rotate(18 200 90) scale(.99)');
      break;
    case 'flower': {
      const petals = Array.from({ length: 6 }, (_, i) =>
        group(oval(0, -24, 19, 24, edge) + oval(0, -24, 16, 20, color) +
          path('M-11 -26Q-10 -42 5 -40Q-6 -36 -11 -26', lightEdge), `rotate(${i * 60})`)).join('');
      front = group(path('M-21 17Q-55 10 -54 47Q-24 54 -21 17M4 31Q6 64 40 55Q34 33 4 31Z', '#429480', '#236c61', 3) +
        petals + dot(0, 0, 18, '#9d5931') + dot(0, 0, 15, '#ffc555') + dot(-5, -5, 5, tip),
        'translate(100 98) rotate(-15) scale(.87)');
      break;
    }
    case 'star':
      front = group(line('M-44 4L14 -12', edge, 14) + line('M-44 2L14 -14', color, 8) +
        path('M0 -35L10 -12L36 -10L16 7L22 32L0 19L-22 32L-16 7L-36 -10L-10 -12Z', color, edge, 4) +
        path('M0 -26L0 3L-20 -6L-7 -7Z', lightEdge) + spark(28, -24, 13),
        'translate(298 96) rotate(13)');
      break;
    case 'beret':
      front = group(path('M99 85C65 41 111 9 203 12C305 13 341 65 291 93L221 92L108 109Z', color, edge, 5) +
        line('M184 20L177 6', edge, 11) +
        path('M98 83Q196 49 293 85L286 104Q201 81 104 108Z', low, edge, 4) +
        path('M101 63Q106 20 193 25Q120 35 101 63Z', lightEdge) +
        path('M274 40Q301 49 292 76L238 68Z', low) +
        dot(261, 78, 16, '#ffce5e') + spark(261, 78, 13), 'rotate(-9 200 71)');
      break;
    case 'sprout':
      front = layer('sprout',
        line('M211 82Q219 50 244 40', '#18594c', 8) +
        path('M216 53Q182 58 164 15Q205 8 216 53Z', '#77bc72', '#23644c', 4) +
        path('M221 54Q230 8 282 19Q272 64 221 54Z', '#299275', '#1e6255', 4) +
        line('M230 45Q242 30 264 28', '#9fd280', 5) +
        line('M199 68L226 73', edge, 14) + line('M199 66L226 71', color, 9));
      break;
    case 'hoops': {
      const x = a.portrait.cheeks === 'tapered' ? 90 : a.portrait.cheeks === 'smooth' ? 79 : 65;
      const ring = line('M6 2C-18 -16 -27 50 0 47Q18 44 16 18', edge, 14) +
        line('M6 2C-18 -16 -27 50 0 47Q18 44 16 18', color, 8) +
        line('M-12 18Q-17 31 -9 36', lightEdge, 4) +
        dot(6, 3, 10, edge) + dot(6, 3, 7, color) + spark(-12, 36, 8);
      front = pair(group(ring, `translate(${x} 238) rotate(12)`));
      break;
    }
  }
  return { back, front: front ? layer('accessory', front) : '' };
}
