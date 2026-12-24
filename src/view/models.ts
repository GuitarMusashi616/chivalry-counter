import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import kitUrl from '../../assets/yard.glb?url'

const kit = (await new GLTFLoader().loadAsync(kitUrl)).scene
const liveries = new Map<number, THREE.Material>()

/** Share geometry and finishes across rigs, including repeated scenery. */
export function model(name: string, color?: number) {
  const source = kit.getObjectByName(name)
  if (!source) throw new Error(`Missing Blender model: ${name}`)
  const part = source.clone()
  part.traverse(child => {
    if (!(child instanceof THREE.Mesh)) return
    child.castShadow = child.receiveShadow = true
    if (color !== undefined && child.material.name === 'livery') {
      if (!liveries.has(color)) {
        const fabric = child.material.clone()
        fabric.color.setHex(color)
        liveries.set(color, fabric)
      }
      child.material = liveries.get(color)
    }
  })
  return part
}

// Shared, tileable scuffs break up the reflected sky on polished surfaces.
function wearMap(wood: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const ctx = canvas.getContext('2d')!
  let seed = 19
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const image = ctx.createImageData(256, 256)
  for (let x = 0; x < 256; x++) {
    const grain = wood ? random() * 65 : 0
    for (let y = 0; y < 256; y++) {
      const value = 255 - grain - random() * 65
      image.data.set([value, value, value, 255], (y * 256 + x) * 4)
    }
  }
  ctx.putImageData(image, 0, 0)
  ctx.strokeStyle = '#40383166'
  ctx.lineWidth = .65
  for (let i = 0; i < 780; i++) {
    const x = random() * 256, y = random() * 256
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + (wood ? 0 : random() * 14), y + random() * (wood ? 65 : 12))
    ctx.stroke()
  }
  const map = new THREE.CanvasTexture(canvas)
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.anisotropy = 4
  return map
}

const scuffs = wearMap(false), grain = wearMap(true)
kit.traverse(node => {
  if (!(node instanceof THREE.Mesh)) return
  const m = node.material as THREE.MeshStandardMaterial
  m.map = m.name === 'oak' ? grain : scuffs
  m.bumpMap = m.map
  m.bumpScale = m.metalness > .5 ? .09 : .28
})
