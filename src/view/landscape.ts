import * as THREE from 'three'

export const haze = 0xd6dfdf

export function skyTexture() {
  const sky = document.createElement('canvas')
  sky.width = 1024
  sky.height = 512
  const ctx = sky.getContext('2d')!
  const gradient = ctx.createLinearGradient(0, 0, 0, 512)
  for (const [offset, color] of [
    [0, '#35577d'], [.28, '#6499bd'], [.44, '#b3ccdb'], [.5, '#d6dfdf'],
    [.57, '#a48d6f'], [1, '#45382b'],
  ] as const) gradient.addColorStop(offset, color)
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 1024, 512)

  // Broad streaks of high cloud wrap continuously across the panorama.
  for (let i = 0; i < 160; i++) {
    const x = i * 137 % 1024
    const y = 165 + 29 * Math.sin(x * .022) + 18 * Math.cos(i * 14)
    for (const u of [x - 1024, x, x + 1024]) {
      ctx.save()
      ctx.translate(u, y)
      ctx.scale(5, 1)
      const cloud = ctx.createRadialGradient(0, 0, 0, 0, 0, 14)
      cloud.addColorStop(0, '#fffaf327')
      cloud.addColorStop(1, '#fffaf300')
      ctx.fillStyle = cloud
      ctx.fillRect(-14, -14, 28, 28)
      ctx.restore()
    }
  }
  const glow = ctx.createRadialGradient(608, 116, 2, 608, 116, 155)
  glow.addColorStop(0, '#fffbed')
  glow.addColorStop(.14, '#ffefd6a0')
  glow.addColorStop(1, '#ffefd600')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, 1024, 512)
  const env = new THREE.CanvasTexture(sky)
  env.mapping = THREE.EquirectangularReflectionMapping
  env.colorSpace = THREE.SRGBColorSpace
  return env
}

export function landscape(scene: THREE.Scene, sand: THREE.Texture) {
  let seed = 47
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const floor = new THREE.PlaneGeometry(12000, 12000, 200, 200).rotateX(-Math.PI / 2)
  const points = floor.attributes.position
  const colors: number[] = []
  const meadow = new THREE.Color(0x819254)
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i), z = points.getZ(i)
    const radius = Math.hypot(x, z) + 28 * Math.sin(x / 63) + 20 * Math.cos(z / 55)
    const grass = THREE.MathUtils.smoothstep(radius, 1040, 1240)
    const track = Math.exp(-(((radius - 880) / 88) ** 2))
    const color = new THREE.Color(0xfff6e1).lerp(meadow, grass)
    color.multiplyScalar(.96 + random() * .14 - track * .24).toArray(colors, i * 3)
  }
  floor.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  const ground = new THREE.Mesh(floor, new THREE.MeshStandardMaterial({
    map: sand, bumpMap: sand, bumpScale: 1.3, vertexColors: true, roughness: 1,
  }))
  ground.receiveShadow = true
  scene.add(ground)

  // Clumps along the fence share one draw call.
  const blades = [], shades = []
  for (let i = 0; i < 1800; i++) {
    const a = random() * 2 * Math.PI, r = 1110 + 460 * random()
    const x = r * Math.cos(a), z = r * Math.sin(a)
    const color = new THREE.Color().setHSL(.18 + random() * .07, .36, .09 + random() * .09)
    for (let j = 0; j < 7; j++) {
      const dx = random() * 32 - 16, dz = random() * 32 - 16
      blades.push(x+dx-2, 0, z+dz, x+dx+2, 0, z+dz+2, x+dx*1.5, 6+random()*24, z+dz*1.5)
      shades.push(...color, ...color, ...color.clone().multiplyScalar(1.8))
    }
  }
  const tufts = new THREE.BufferGeometry()
  tufts.setAttribute('position', new THREE.Float32BufferAttribute(blades, 3))
  tufts.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3))
  scene.add(new THREE.Mesh(tufts, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })))

  // A shallow bank of mist at the tree line fades out above the trunks.
  const bank = new THREE.CylinderGeometry(2370, 2370, 520, 96, 12, true)
  const mist = []
  const positions = bank.attributes.position
  for (let i = 0; i < positions.count; i++) {
    const angle = Math.atan2(positions.getX(i), positions.getZ(i))
    const height = positions.getY(i) + 260
    const depth = 330 + 60 * Math.sin(7 * angle) + 35 * Math.cos(13 * angle)
    mist.push(1, 1, 1, .38 * (1 - THREE.MathUtils.smoothstep(height, 0, depth)))
  }
  bank.setAttribute('color', new THREE.Float32BufferAttribute(mist, 4))
  const veil = new THREE.Mesh(bank, new THREE.MeshBasicMaterial({
    color: haze, vertexColors: true, transparent: true, depthWrite: false, side: THREE.BackSide,
  }))
  veil.position.y = 259
  scene.add(veil)

  // Folded ridgelines rise out of paler foothills behind the tree line.
  for (let layer = 0; layer < 2; layer++) {
    const geo = new THREE.PlaneGeometry(1, 1, 256, 8)
    const tints: number[] = []
    for (let i = 0; i <= 256; i++) {
      const a = i * Math.PI / 128
      const peak = 950 + 810 * layer + 320 * Math.sin(7*a+layer) + 210 * Math.cos(13*a) + 130 * Math.sin(31*a)
      for (let j = 0; j <= 8; j++) {
        const n = i + 257*j
        const noise = Math.sin(i%256 * 57 + j * 113)
        const r = 4400 + layer*1700 - j*140 + 100 * noise
        const y = (peak + noise*92) * (1-j/8) - 65
        geo.attributes.position.setXYZ(n, r*Math.sin(a), y, r*Math.cos(a))
        const tint = new THREE.Color(layer ? 0x526077 : 0x374f48)
        tint.lerp(new THREE.Color(haze), .56 * (j/8) ** 2)
        if (y > 1680 + noise*130) tint.lerp(new THREE.Color(0xe6e8e6), .85)
        tint.toArray(tints, n*3)
      }
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(tints, 3))
    scene.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      vertexColors: true, flatShading: true, side: THREE.DoubleSide,
    })))
  }
}
