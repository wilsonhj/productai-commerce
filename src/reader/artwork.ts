// Decorative category studies. Use only local geometry, never product fields, in SVG markup.
const gradients = {
  alloy: ['#828897', '#f3f8ff', '#8d9197', '#353842', '#d3d4d5', '#fff', '#777e8c'],
  black: ['#242835', '#07090c', '#252630', '#0c0d0e', '#454952', '#13161c'],
  red: ['#6d1019', '#f14949', '#ff6664', '#bf1422', '#840515', '#da0b20'],
  face: ['#353942', '#191c23', '#0c0d13'],
  glass: ['#92e2fd', '#20404a', '#a082c7', '#244468', '#3475ab'],
  ivory: ['#d6d8db', '#fbfcff', '#dedfe3'],
};

function controls(xs: number[], radius: number) {
  return xs.map(x => `<g transform="translate(${x} 0)">
    <circle cy="5" r="${radius + 4}" fill="#07080c"/>
    <circle r="${radius + 2}" fill="url(#alloy)"/>
    <circle r="${radius}" fill="url(#black)"/>
    <circle r="${radius - 4}" fill="url(#face)" stroke="#08090c"/>
    <path d="M0 ${5 - radius}v7" stroke="#fff" stroke-width="2" transform="rotate(-35)"/>
  </g>`).join('');
}

function audio(solo: boolean) {
  return `<g transform="translate(${solo ? 56 : 16} 125) rotate(${solo ? 10 : -10})">
    <rect x="-6" y="-110" width="486" height="180" rx="22" fill="url(#red)"/>
    <rect x="-4" y="-68" width="482" height="138" rx="19" fill="#ff544d"/>
    <rect x="0" y="-64" width="474" height="130" rx="16" fill="url(#face)" stroke="#23010b" stroke-width="3"/>
    <g fill="none" stroke="#62ffbf" stroke-width="4">
      <circle cx="86" r="33"/>${solo ? '' : '<circle cx="168" r="33"/>'}
    </g>
    ${controls(solo ? [86] : [86, 168], 26)}
    ${controls([345], 43)}
    ${[35, solo ? 170 : 224, 435].map(x => `<g transform="translate(${x} 12)">
      <circle r="14" fill="url(#alloy)"/><circle r="10" fill="#030509" stroke="#706f70"/>
    </g>`).join('')}
    <g fill="#06070a" stroke="#565862">
      <rect x="257" y="-30" width="26" height="14" rx="7"/>
      <rect x="257" y="-7" width="26" height="14" rx="7"/>
      <rect x="257" y="16" width="26" height="14" rx="7"/>
    </g>
    <path d="M266 -23h8M266 0h8M266 23h8" stroke="#f5d7a1" stroke-width="2"/>
    <path d="M85 -42h4M166 -42h5M338 -53h12M31 -10h7" stroke="#eee" stroke-width="2"/>
  </g>`;
}

function camera(id: string) {
  const angle = id === 'sony-a7-v' ? -11 : id === 'canon-r6-iii' ? 9 : -4;
  const ring = id === 'sony-a7-v' ? '#cd652c' : '#b8bfcb';
  return `<g transform="translate(${id === 'canon-r6-iii' ? 238 : 285} 149) rotate(${angle})">
    <rect x="-208" y="-118" width="78" height="42" rx="10" fill="url(#black)"/>
    <rect x="76" y="-120" width="66" height="26" rx="5" fill="url(#black)"/>
    <path d="M-211 -85Q-211 -102 -190 -102H-76L-48 -144H46L73 -102H135Q156 -102 156 -77V109H-211Z" fill="url(#face)" stroke="#10131b" stroke-width="4"/>
    <path d="M-204 -95H-74L-46 -136H45L74 -95H143" fill="none" stroke="#707481" stroke-width="2"/>
    <rect x="-224" y="-91" width="87" height="199" rx="28" fill="url(#black)"/>
    <rect x="-213" y="-85" width="72" height="190" rx="26" fill="url(#face)"/>
    <circle cx="-160" cy="-95" r="14" fill="url(#black)" stroke="#747985"/>
    <circle cx="116" cy="-70" r="9" fill="url(#glass)" stroke="#07080a" stroke-width="6"/>
    <circle r="107" fill="url(#black)"/>
    <circle r="98" fill="url(#alloy)" stroke="${ring}" stroke-width="5"/>
    <circle r="91" fill="none" stroke="#505059" stroke-width="4" stroke-dasharray="4 91.3"/>
    <circle r="85" fill="#090a10" stroke="#2f3037" stroke-width="4"/>
    <circle r="73" fill="url(#face)" stroke="#61636c"/>
    <rect x="-57" y="-39" width="114" height="78" rx="4" fill="url(#glass)" stroke="#050608" stroke-width="10"/>
    <path d="M-50 -32H50L-50 4Z" fill="#fff" opacity=".1"/>
    <path d="M-45 72Q0 53 45 72" stroke="#888995" fill="none" stroke-width="4" stroke-dasharray="5 4"/>
    <circle cy="-110" r="3" fill="#fff"/>
  </g>`;
}

function keyboard() {
  return `<g transform="translate(-45 115) rotate(-12)">
    <rect y="-66" width="715" height="297" rx="12" fill="url(#red)"/>
    <rect x="15" y="-48" width="670" height="112" fill="#85101b"/>
    ${controls([58, 106, 154, 202, 340, 388, 436, 484, 532], 12)}
    <rect x="238" y="-24" width="68" height="45" rx="4" fill="#131927" stroke="#241724" stroke-width="5"/>
    <path d="M248 -13h34m-34 8h46m-46 7h38" stroke="#5fc2ff" stroke-width="2"/>
    ${Array.from({ length: 18 }, (_, i) => `<rect x="${22 + i * 36}" y="45" width="36" height="173" rx="3" fill="url(#ivory)" stroke="#242426"/>`).join('')}
    ${[1, 2, 4, 5, 6, 8, 9, 11, 12, 13, 15, 16].map(i => `<rect x="${11 + i * 36}" y="45" width="22" height="110" rx="3" fill="url(#face)" stroke="#0b0d12" stroke-width="3"/>`).join('')}
  </g>`;
}

// Define shared finishes once per document so all fragment IDs are unique.
export function artworkDefinitions() {
  return `<svg width="0" height="0" class="finishes" aria-hidden="true" focusable="false"><defs>
    ${Object.entries(gradients).map(([id, colors]) => `<linearGradient id="${id}" x2="95%" y2="38%">
      ${colors.map((color, i) => `<stop offset="${i / (colors.length - 1)}" stop-color="${color}"/>`).join('')}
    </linearGradient>`).join('')}
  </defs></svg>`;
}

export function artwork(id: string) {
  const audioGear = id === 'scarlett-solo' || id === 'scarlett-2i2';
  const drawing = audioGear ? audio(id === 'scarlett-solo')
    : id === 'nord-electro-7-hp' ? keyboard()
    : ['sony-a7-v', 'canon-r6-iii', 'nikon-z6-iii'].includes(id) ? camera(id)
    : '';
  if (!drawing) return '';
  return `<div class="hero-art" aria-hidden="true">
    <svg class="${audioGear ? 'interface-drawing' : 'product-drawing'}" viewBox="0 0 520 248" preserveAspectRatio="xMidYMid slice" focusable="false">${drawing}</svg>
  </div>`;
}
