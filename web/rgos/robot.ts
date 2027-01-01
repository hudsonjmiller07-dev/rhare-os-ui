import { photoLimit, robotParts } from './preferences'

// Each palette defines a deep backdrop, bright backdrop, shell, shadow,
// light and display ink. Only locally defined colors and paths are rendered.
const palettes = {
  lagoon: ['#103466', '#21ced9', '#cefffc', '#51bcca', '#70ffec', '#0a2346'],
  orchid: ['#351364', '#b883fc', '#f0d9ff', '#9c71d8', '#faafff', '#240e48'],
  tangerine: ['#9a311e', '#ffd886', '#ffd378', '#ea7832', '#fff678', '#3c1934'],
  lemon: ['#11605c', '#a9ead0', '#fff491', '#e8ad31', '#fffa9a', '#113840'],
  rose: ['#a71f5c', '#ffbec8', '#ffd7e1', '#f3779d', '#ffa8d2', '#421941'],
  mint: ['#145359', '#62e7be', '#c8ffdc', '#49bfa1', '#85ffb1', '#073a40'],
  cobalt: ['#1e1b79', '#64b5ff', '#e0eeff', '#6784f3', '#73edff', '#151952'],
  ember: ['#64112d', '#ff9571', '#ff8c6c', '#cc294c', '#ffcf70', '#41122d'],
  midnight: ['#171331', '#5257ab', '#898be9', '#4c4996', '#eff687', '#120e32'],
  pearl: ['#444967', '#b6cdde', '#f9faff', '#90adc6', '#7ffff2', '#13263c'],
  copper: ['#422d40', '#f79975', '#ffd3ac', '#b55c48', '#ffd989', '#3f202c'],
  jade: ['#0b343a', '#8bee9c', '#60f9b7', '#18ae8b', '#fdf98b', '#062c37'],
  graphite: ['#09090d', '#858a95', '#eff1f5', '#7a8496', '#ffffff', '#0c0f16'],
  aurora: ['#143456', '#13dfad', '#61ffd3', '#1a9baf', '#b2fffe', '#03253f'],
  sand: ['#6c3027', '#ffce85', '#fff1d7', '#f79343', '#ffe388', '#371c26'],
  iris: ['#311860', '#f082d9', '#b1acff', '#694ad9', '#f5fbff', '#1b0e49'],
} as const

export function renderRobot(value: unknown) {
  const d = robotParts(value)
  if (!d) throw Error('Invalid robot design.')
  const [dark, bright, shell, shade, light, ink] = palettes[d.palette as keyof typeof palettes]
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 160
  const c = canvas.getContext('2d')!
  type Paint = string | CanvasGradient
  function gradient(y: number, h: number, ...colors: string[]) {
    const g = c.createLinearGradient(0, y, 0, y + h)
    colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color))
    return g
  }
  function paint(color: Paint) {
    c.fillStyle = color
    c.fill()
  }
  function stroke(color: Paint, width: number) {
    c.strokeStyle = color
    c.lineWidth = width
    c.lineJoin = c.lineCap = 'round'
    c.stroke()
  }
  function dot(x: number, y: number, rx: number, ry: number, color: Paint) {
    c.beginPath()
    c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2)
    paint(color)
  }
  function box(x: number, y: number, w: number, h: number, r: number, color: Paint) {
    c.beginPath()
    c.roundRect(x, y, w, h, r)
    paint(color)
  }
  function star(x: number, y: number, size: number, color: Paint) {
    c.beginPath()
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI) / 4,
        r = i % 2 ? size * 0.36 : size
      c.lineTo(x + Math.cos(angle) * r, y + Math.sin(angle) * r)
    }
    c.closePath()
    paint(color)
  }
  function polygon(points: number[][], color: Paint) {
    c.beginPath()
    for (const [x, y] of points) c.lineTo(x, y)
    c.closePath()
    paint(color)
  }

  box(0, 0, 160, 160, 0, gradient(0, 160, dark, bright))
  if (d.pattern === 'rays') {
    for (let i = 0; i < 16; i++) {
      c.save()
      c.translate(80, 80)
      c.rotate((i * Math.PI) / 8)
      polygon(
        [
          [0, 0],
          [-10, -120],
          [10, -120],
        ],
        '#ffffff21',
      )
      c.restore()
    }
  }
  if (d.pattern === 'stars') {
    for (let i = 1; i < 48; i++) {
      const r = i % 4 ? 1.2 : 2.3
      dot((i * 37) % 157, (i * 53) % 149, r, r, '#ffffffac')
    }
    star(45, 26, 7, light)
    star(128, 112, 9, light)
  }
  if (d.pattern === 'grid') {
    c.beginPath()
    for (let i = 8; i < 160; i += 16) {
      c.moveTo(i, 0)
      c.lineTo(i, 160)
      c.moveTo(0, i)
      c.lineTo(160, i)
    }
    stroke('#ffffff40', 1.5)
  }
  if (d.pattern === 'orbit') {
    c.beginPath()
    c.ellipse(80, 80, 83, 42, -0.73, 0, Math.PI * 2)
    stroke('#ffffff78', 3)
    dot(119, 22, 8, 8, light)
    dot(41, 138, 6, 6, light)
  }
  if (d.pattern === 'sun') dot(80, 86, 69, 69, '#ffffff3b')
  if (d.pattern === 'stripes') {
    for (let i = -160; i < 160; i += 26) {
      c.beginPath()
      c.moveTo(i, 160)
      c.lineTo(i + 160, 0)
      stroke('#ffffff1a', 10)
    }
  }
  if (d.pattern === 'bubbles') {
    for (const [x, y, r] of [
      [23, 83, 18],
      [126, 39, 15],
      [52, 32, 6],
      [117, 135, 25],
      [37, 115, 23],
    ]) {
      dot(x, y, r, r, '#ffffff18')
      stroke('#ffffff40', 1)
    }
  }
  if (d.pattern === 'sparkles') {
    for (const [x, y, r] of [
      [23, 62, 6],
      [29, 112, 4],
      [117, 29, 5],
      [126, 127, 7],
      [48, 27, 3],
      [138, 53, 3],
    ])
      star(x, y, r, '#ffffffc0')
  }
  // Rounded shoulders and a small stamped badge.
  box(38, 123, 84, 65, 29, ink)
  box(41, 124, 78, 61, 26, gradient(130, 28, shade, shell))
  box(63, 112, 34, 20, 8, ink)
  dot(80, 143, 12, 12, ink)
  if (d.badge === 'heart') {
    c.beginPath()
    c.moveTo(80, 150)
    c.bezierCurveTo(62, 137, 79, 134, 80, 140)
    c.bezierCurveTo(81, 134, 98, 137, 80, 150)
    paint(light)
  } else if (d.badge === 'signal') {
    for (const [x, h] of [
      [73, 6],
      [78.5, 14],
      [84, 9],
    ])
      box(x, 143 - h / 2, 3, h, 1.5, light)
  } else if (d.badge === 'code') {
    c.beginPath()
    c.moveTo(77, 139)
    c.lineTo(73, 143)
    c.lineTo(77, 147)
    c.moveTo(83, 139)
    c.lineTo(87, 143)
    c.lineTo(83, 147)
    stroke(light, 2.5)
  } else if (d.badge === 'plus') {
    box(73, 141, 14, 4, 1, light)
    box(78, 136, 4, 14, 1, light)
  } else if (d.badge === 'moon') {
    dot(80, 143, 7, 7, light)
    dot(84, 140, 6, 6, ink)
  } else if (d.badge === 'bolt') {
    c.beginPath()
    for (const [x, y] of [
      [82, 135],
      [73, 144],
      [79, 144],
      [77, 151],
      [87, 141],
      [81, 141],
    ])
      c.lineTo(x, y)
    paint(light)
  } else if (d.badge === 'diamond') {
    c.save()
    c.translate(80, 143)
    c.rotate(Math.PI / 4)
    box(-5, -5, 10, 10, 2, light)
    c.restore()
  } else star(80, 143, 9, light)

  if (d.crown === 'fin') {
    polygon(
      [
        [65, 46],
        [79, 11],
        [84, 11],
        [96, 46],
      ],
      gradient(13, 32, light, shade),
    )
    stroke(ink, 3)
    polygon(
      [
        [81, 18],
        [85, 44],
        [92, 44],
      ],
      shade,
    )
  }
  if (d.crown === 'antenna') {
    c.beginPath()
    c.moveTo(94, 46)
    c.lineTo(110, 19)
    stroke(ink, 5)
    dot(110, 19, 7, 7, light)
    stroke(ink, 2.5)
    dot(108, 17, 2, 2, '#fff')
  }
  if (d.crown === 'tiara') {
    c.beginPath()
    c.moveTo(60, 50)
    c.lineTo(55, 21)
    c.lineTo(69, 30)
    c.lineTo(80, 13)
    c.lineTo(91, 30)
    c.lineTo(105, 21)
    c.lineTo(100, 50)
    paint(gradient(14, 30, '#ffe87a', '#f69f3a'))
    stroke(ink, 3)
    star(80, 32, 7, '#fff')
  }
  if (d.crown === 'satellite') {
    c.beginPath()
    c.moveTo(74, 46)
    c.lineTo(63, 20)
    c.moveTo(86, 46)
    c.lineTo(97, 20)
    stroke(ink, 5)
    for (const x of [63, 97]) {
      dot(x, 20, 7.5, 7.5, light)
      stroke(ink, 2.5)
    }
  }
  if (d.crown === 'beacon') {
    box(77, 24, 6, 28, 3, ink)
    dot(80, 25, 10, 10, ink)
    dot(80, 25, 7, 7, light)
    dot(78, 23, 2, 2, '#fff')
  }
  if (d.crown === 'halo') {
    dot(80, 26, 29, 7, 'transparent')
    stroke(light, 4)
    stroke('#fff', 1.2)
  }
  if (d.crown === 'sprout') {
    box(78, 28, 4, 22, 2, ink)
    for (const dir of [-1, 1]) {
      c.save()
      c.translate(80, 37)
      c.scale(dir, 1)
      c.rotate(dir * 0.18)
      c.beginPath()
      c.moveTo(0, 0)
      c.quadraticCurveTo(0, -20, 23, -20)
      c.quadraticCurveTo(21, 3, 0, 0)
      paint(dir === 1 ? '#a4f379' : '#67e6b8')
      stroke(ink, 2.6)
      c.restore()
    }
  }
  for (const dir of [-1, 1]) {
    c.save()
    c.translate(80, 0)
    c.scale(dir, 1)
    if (d.shell === 'fox') {
      c.beginPath()
      c.moveTo(10, 46)
      c.quadraticCurveTo(26, 19, 48, 22)
      c.quadraticCurveTo(56, 39, 49, 72)
      paint(gradient(25, 39, ink, shade))
      stroke(ink, 3)
      polygon(
        [
          [20, 46],
          [43, 30],
          [46, 56],
        ],
        shell,
      )
      polygon(
        [
          [25, 49],
          [41, 37],
          [42, 53],
        ],
        light,
      )
    }
    if (d.shell === 'panda') {
      dot(39, 45, 21, 21, ink)
      dot(39, 45, 12, 12, shade)
    }
    if (d.shell === 'frog') {
      dot(29, 48, 21, 21, shell)
      stroke(ink, 3)
      dot(29, 44, 11, 11, shade)
      dot(29, 43, 7, 7, ink)
      dot(27, 40, 2.7, 2.7, '#fff')
    }
    if (d.shell === 'bear') {
      dot(38, 47, 18, 18, shell)
      stroke(ink, 3)
      dot(38, 47, 11, 11, shade)
    }
    if (d.shell === 'bunny') {
      c.save()
      c.translate(31, 37)
      c.rotate(0.32)
      dot(0, 0, 11, 26, shell)
      stroke(ink, 3)
      dot(0, 2, 6, 20, shade)
      c.restore()
    }
    if (d.shell === 'headset') {
      c.beginPath()
      c.moveTo(54, 84)
      c.quadraticCurveTo(58, 30, 0, 30)
      stroke(ink, 10)
      stroke(shade, 4)
      box(46, 57, 19, 48, 9, ink)
      box(53, 63, 9, 35, 4, light)
    }
    if (d.shell === 'cat') {
      c.beginPath()
      c.moveTo(14, 50)
      c.lineTo(39, 29)
      c.quadraticCurveTo(46, 28, 46, 66)
      paint(shell)
      stroke(ink, 3)
      c.beginPath()
      c.moveTo(25, 48)
      c.lineTo(38, 37)
      c.lineTo(40, 55)
      paint(shade)
    }
    if (d.crown === 'wings') {
      for (const y of [44, 53]) {
        c.beginPath()
        c.moveTo(38, 74)
        c.quadraticCurveTo(58, 70, 65, y)
        c.quadraticCurveTo(50, y, 38, 56)
        paint(light)
        stroke(ink, 2.5)
      }
    }
    box(39, 64, 21, 36, 10, ink)
    box(40, 67, 17, 29, 7, shade)
    box(51, 73, 3, 16, 2, light)
    c.restore()
  }
  const radius = {
    capsule: 29,
    box: 15,
    cat: 24,
    dome: 36,
    bubble: 40,
    bunny: 30,
    bear: 33,
    headset: 24,
    retro: 11,
    panda: 36,
    frog: 30,
    fox: 21,
    armor: 12,
  }[d.shell]!
  const y = d.shell === 'dome' ? 35 : d.shell === 'frog' ? 50 : 42
  const frame = gradient(y, 80, '#ffffff', shell, shell, shade)
  if (d.shell === 'armor') {
    polygon(
      [
        [26, 62],
        [47, 39],
        [113, 39],
        [134, 62],
        [128, 102],
        [101, 123],
        [59, 123],
        [32, 102],
      ],
      frame,
    )
    stroke(ink, 3)
    polygon(
      [
        [35, 68],
        [49, 55],
        [111, 55],
        [125, 68],
        [116, 101],
        [99, 110],
        [61, 110],
        [44, 101],
      ],
      ink,
    )
    polygon(
      [
        [63, 40],
        [97, 40],
        [92, 48],
        [68, 48],
      ],
      shade,
    )
    for (const x of [74, 79, 84]) box(x, 114, 2.5, 5, 1, ink)
  } else {
    box(28, y, 104, 121 - y, radius, frame)
    stroke(ink, 3)
    box(39, 57, 82, 53, Math.max(10, radius - 9), shade)
    box(39, 59, 82, 49, Math.max(10, radius - 9), ink)
    if (d.shell === 'retro') {
      for (const x of [35, 125]) {
        for (const y of [50, 113]) dot(x, y, 2.5, 2.5, ink)
      }
      for (let x = 60; x <= 100; x += 6) box(x, 111, 3, 6, 1.5, ink)
      box(66, 47, 28, 5, 2.5, shade)
    } else if (d.shell !== 'frog') {
      c.beginPath()
      c.moveTo(51, 54)
      c.quadraticCurveTo(58, 48, 69, 48)
      stroke('#ffffffbd', 3)
    }
    if (d.shell === 'panda') {
      for (const x of [61, 99]) dot(x, 80, 25, 24, ink)
      dot(80, 54, 4, 3, shade)
    }
  }
  if (d.crown === 'flower') {
    for (let i = 0; i < 5; i++) {
      const a = i * 0.4 * Math.PI
      dot(111 + 10 * Math.sin(a), 45 - 10 * Math.cos(a), 7, 7, '#fffaf2')
      stroke(ink, 1.8)
    }
    dot(111, 45, 7, 7, '#ffc942')
    stroke(ink, 1.8)
  }
  for (const dir of [-1, 1]) {
    const x = 80 + dir * 19
    c.save()
    c.shadowColor = light
    c.shadowBlur = 6
    if (d.eyes === 'visor') {
      box(x - 15, 76, 30, 9, 4, light)
      box(x - 10, 78, 20, 2, 1, '#fff')
    } else if (d.eyes === 'pixel') {
      box(x - 7, 72, 14, 16, 1, light)
      box(x - 4, 75, 5, 5, 0, '#fff')
    } else if (d.eyes === 'rings') {
      dot(x, 80, 8, 8, 'transparent')
      stroke(light, 4)
    } else if (d.eyes === 'arrows') {
      c.beginPath()
      c.moveTo(x + dir * 6, 73)
      c.lineTo(x - dir * 6, 80)
      c.lineTo(x + dir * 6, 87)
      stroke(light, 4)
    } else if (d.eyes === 'heart') {
      c.beginPath()
      c.moveTo(x, 89)
      c.bezierCurveTo(x - 23, 73, x - 4, 66, x, 76)
      c.bezierCurveTo(x + 4, 66, x + 23, 73, x, 89)
      paint(light)
    } else if (d.eyes === 'curious') {
      const r = dir === 1 ? 11 : 8
      dot(x, 80, r, r, light)
      dot(x + 1, 80, r * 0.54, r * 0.54, ink)
      dot(x + 3, 78, 2, 2, '#fff')
    } else if (d.eyes === 'sleepy') {
      c.beginPath()
      c.moveTo(x - 7, 78)
      c.quadraticCurveTo(x, 88, x + 7, 78)
      stroke(light, 4)
    } else if (d.eyes === 'happy' || (d.eyes === 'wink' && dir === 1)) {
      c.beginPath()
      c.moveTo(x - 7, 83)
      c.quadraticCurveTo(x, 69, x + 7, 83)
      stroke(light, 4)
    } else if (d.eyes === 'star') star(x, 80, 12, light)
    else if (d.eyes === 'focused') box(x - 8, 76, 16, 7, 3.5, light)
    else {
      dot(x, 80, 6, 10, light)
      dot(x - 1, 76, 2.5, 3, '#fff')
    }
    c.restore()
    if (d.shell !== 'armor' && d.shell !== 'retro') dot(x + dir * 5, 94, 5, 2, '#f887b7b0')
  }
  if (d.mouth === 'speaker') {
    for (const x of [74, 80, 86]) box(x - 1.5, x === 80 ? 90 : 92, 3, x === 80 ? 9 : 5, 1.5, light)
  }
  if (d.mouth === 'surprised') dot(80, 94, 4, 4, light)
  if (d.mouth === 'grin') {
    c.beginPath()
    c.arc(80, 91, 8, 0, Math.PI)
    paint(light)
  }
  if (['flat', 'smile', 'wave'].includes(d.mouth)) {
    c.beginPath()
    c.moveTo(73, 92)
    if (d.mouth === 'flat') c.lineTo(87, 92)
    if (d.mouth === 'smile') c.quadraticCurveTo(80, 100, 87, 92)
    if (d.mouth === 'wave') {
      c.quadraticCurveTo(76, 98, 80, 92)
      c.quadraticCurveTo(84, 98, 87, 92)
    }
    stroke(light, 2.7)
  }
  const photo = canvas.toDataURL('image/jpeg', 0.94)
  if (!photo.startsWith('data:image/jpeg;base64,') || photo.length > photoLimit)
    throw Error('Couldn’t draw the robot.')
  return photo
}
