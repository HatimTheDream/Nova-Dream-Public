import { dark, dot, group, layer, light, line, oval, pair, palette, path, type Portrait } from './portrait-ink';

// Locks and curls sit above the brow line, with the fringe and back hair
// separated so an ear can sit in front of a side lock.
export function portraitHair(a: Portrait) {
  const { hair, hairLight, hairEdge, accessory } = palette(a);
  const shape = (d: string) => path(d, hair, hairEdge, 4);
  const gleam = (d: string) => path(d, hairLight);
  const curl = (x: number, y: number, r: number) => dot(x, y, r, hairEdge) +
    dot(x, y - 2, r - 3.5, hair) + dot(x - 5, y - 9, r * .38, light(hair, .12));
  const streak = (d: string) => line(d, hairLight, 5);
  const low = dark(hair, .36);
  let back = '', front = '';
  switch (a.portrait.hair) {
    case 'natural': break;
    case 'flick':
      // Let the tuft peek out below the left brim when the hat covers the crown.
      if (a.portrait.accessory === 'beret') {
        front = shape('M75 157Q62 119 100 89L150 87Q126 114 98 119L110 122Q95 134 83 129Z') +
          gleam('M79 130Q86 103 125 99Q95 113 79 130Z');
        break;
      }
      front = shape('M146 87Q159 57 189 54Q183 39 163 36Q193 26 219 49Q216 34 235 21Q233 44 249 59Q260 72 257 84Q239 79 223 83Q204 80 181 103L181 84Z') +
        gleam('M193 50Q214 57 219 72Q207 61 183 62L198 59Z') +
        line('M241 61L232 47', hairLight, 5);
      break;
    case 'sweep':
      front = shape('M61 140C61 89 98 42 156 41Q207 36 251 65Q298 56 331 125Q292 128 254 89C224 133 177 128 144 118Q178 115 188 98Q127 121 102 115Q89 139 61 140Z') +
        path('M84 120Q150 118 222 77Q201 105 170 115Q224 119 252 78Q277 114 314 120Q275 115 254 89Q224 133 150 119L188 98Q128 121 102 115Z', low) +
        gleam('M92 94Q131 34 212 64Q174 54 149 69L168 67Q125 72 92 94Z') + streak('M100 102Q132 87 155 84');
      break;
    case 'curls':
      front = [[96,101,27],[123,80,30],[167,67,36],[209,63,34],[250,70,32],[290,85,30],[311,110,20],
        [140,99,26],[190,93,27],[237,98,25],[275,104,20]].map(([x,y,r]) => curl(x,y,r)).join('') +
        line('M122 81Q105 91 117 104M155 61Q154 42 176 47M196 97Q201 76 178 83M218 53Q236 40 246 58M265 88Q269 73 282 78M127 89Q140 80 145 91', hairLight, 6);
      break;
    case 'bob':
      back = path('M62 270Q26 249 45 149C64 68 109 42 200 43S336 68 355 149Q374 249 338 270L289 262H111Z', low, hairEdge);
      front = shape('M48 236Q37 149 73 107C107 48 157 42 204 49Q293 37 338 134Q366 177 349 230L327 209L328 225Q300 190 305 129Q254 130 212 89Q170 131 101 126Q105 180 73 216L72 196Z') +
        pair(path('M59 185Q66 136 99 115L91 153L80 170L84 147Z', low)) +
        gleam('M94 103Q146 44 206 62L184 70L202 70Q148 78 94 103ZM226 60Q288 64 316 119L266 87L274 89Z') +
        line('M133 108Q167 104 188 85', hairLight, 5);
      break;
    case 'crest':
      if (a.portrait.accessory === 'beret') {
        front = shape('M171 90L245 69Q234 95 246 108L222 103L209 138L190 106L170 117Z') +
          gleam('M185 89L214 107L230 83L208 126Z');
        break;
      }
      front = shape('M155 82Q159 60 136 41Q155 39 174 53Q162 19 141 17Q185 8 211 32Q217 15 240 12Q228 33 240 49L269 33Q252 60 250 87L230 76L201 110L186 86L169 97Z') +
        path('M163 28Q191 44 199 82L208 62L218 79Q209 46 226 25L214 59Q202 40 163 28Z', hairLight) +
        path('M188 79L200 96L226 70L202 107Z', low);
      break;
    case 'bun':
      front = oval(211, 49, 59, 43, hairEdge) + oval(211, 48, 55, 39, hair) +
        path('M154 50Q184 95 258 39Q259 80 203 88Q164 84 154 50Z', low) +
        streak('M172 40Q191 10 231 25M186 49Q204 31 225 32') +
        line('M162 72Q217 64 240 70', dark(accessory), 15) + line('M166 69Q217 62 240 68', accessory, 9) +
        shape('M83 109Q133 68 191 75Q256 59 319 108Q268 122 206 86Q191 111 138 120L151 110Q118 117 83 109Z') +
        gleam('M108 104L169 84L157 93L180 90Q149 107 108 104ZM220 80Q267 73 296 99L271 92L283 101Z');
      break;
    case 'buns':
      front = pair(group(dot(123, 64, 43, hairEdge) + dot(123, 64, 39, hair) +
        path('M88 51Q109 92 161 56Q160 96 119 104Q81 94 88 51Z', low) +
        streak('M103 51Q113 31 139 44M120 58Q130 48 140 60') +
        line('M96 93L151 80', dark(accessory), 13) + line('M98 90L149 78', accessory, 8), 'translate(-2 -4)')) +
        shape('M90 109Q130 57 200 72Q270 57 310 109L284 106L282 122Q243 124 200 93Q152 123 117 122L113 104Z') +
        pair(gleam('M127 98Q155 73 186 82L158 91L175 90L136 105Z'));
      break;
  }
  if (a.portrait.hair === 'natural') return { back: '', front: '' };
  const highFringe = ['bob', 'sweep', 'curls'].includes(a.portrait.hair);
  return { back, front: layer('hair', highFringe ? group(front, 'translate(0 -8)') : front) };
}
