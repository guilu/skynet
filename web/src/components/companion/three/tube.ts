// El tubo de progreso de Skyny: un tubo de cristal debajo de él que se va llenando de líquido
// brillante según avanza la ejecución que sigue. El líquido llega con un muelle (se pasa un poco y
// vuelve, como si chapoteara), su frente ondula, suben burbujas por dentro y cada fase tiene su
// anillo en el cristal, que se enciende cuando el líquido lo pasa. Va en la escena de Skyny, que lo
// libera con todo lo demás.
import * as THREE from 'three'
import { clamp01, smoothstep } from './math'

/** Largo, radio del cristal y del líquido, y dónde va (debajo de Skyny, por delante de la sombra). */
const LENGTH = 1.36
const GLASS_R = 0.1
const LIQUID_R = 0.076
const Y = -1.14
const Z = 0.38
const BUBBLES = 6
/** Como mucho tantas marcas: con más fases se juntan demasiado. */
const MAX_MARKS = 11

export interface TubeColors {
  liquid: string
  ring: string
  /** Los remates de los extremos (el color de las manos). */
  collar: string
  dark: boolean
}

export class ProgressTube {
  readonly group = new THREE.Group()
  private readonly liquid: THREE.Mesh
  private readonly front: THREE.Mesh
  private readonly back: THREE.Mesh
  private readonly bubbles: THREE.Mesh[] = []
  private readonly marks = new THREE.Group()
  private readonly glassMat: THREE.MeshPhysicalMaterial
  private readonly liquidMat: THREE.MeshPhysicalMaterial
  private readonly ringMat: THREE.MeshStandardMaterial
  private readonly collarMat: THREE.MeshStandardMaterial
  private readonly ringLitMat: THREE.MeshStandardMaterial
  private readonly bubbleMat: THREE.MeshStandardMaterial
  private target: number | null = null
  private steps = 0
  private fill = 0
  private speed = 0
  private presence = 0
  private last = 0
  private glassOpacity = 0.28

  constructor(colors: TubeColors) {
    this.group.name = 'progressTube'
    this.group.position.set(0, Y, Z)
    this.group.visible = false

    this.glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.04,
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    const glass = new THREE.Mesh(
      new THREE.CylinderGeometry(GLASS_R, GLASS_R, LENGTH, 40, 1, true),
      this.glassMat,
    )
    glass.rotation.z = Math.PI / 2
    glass.renderOrder = 2
    this.group.add(glass)

    // Remates en los extremos, como las tapas de un tubo de laboratorio.
    this.collarMat = new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0.6 })
    for (const side of [-1, 1]) {
      const collar = new THREE.Mesh(
        new THREE.CylinderGeometry(GLASS_R * 1.12, GLASS_R * 1.12, 0.07, 32),
        this.collarMat,
      )
      collar.rotation.z = Math.PI / 2
      collar.position.x = side * (LENGTH / 2 + 0.035)
      this.group.add(collar)
      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(GLASS_R * 1.12, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2),
        this.collarMat,
      )
      cap.rotation.z = -side * (Math.PI / 2)
      cap.scale.set(1, 0.45, 1)
      cap.position.x = side * (LENGTH / 2 + 0.07)
      this.group.add(cap)
    }
    this.ringMat = new THREE.MeshStandardMaterial({
      roughness: 0.35,
      transparent: true,
      opacity: 0.45,
    })
    this.ringLitMat = new THREE.MeshStandardMaterial({ roughness: 0.2, emissiveIntensity: 0.9 })
    // Un brillo en el cristal, a lo largo: lo que hace que se lea como un tubo.
    const shine = new THREE.Mesh(
      new THREE.BoxGeometry(LENGTH * 0.9, 0.008, 0.002),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 }),
    )
    shine.position.set(0, GLASS_R * 0.62, GLASS_R * 0.7)
    this.group.add(shine)
    this.group.add(this.marks)

    this.liquidMat = new THREE.MeshPhysicalMaterial({
      roughness: 0.3,
      metalness: 0,
      clearcoat: 0.5,
      clearcoatRoughness: 0.1,
      envMapIntensity: 0.35,
      emissiveIntensity: 0.22,
    })
    this.liquid = new THREE.Mesh(
      new THREE.CylinderGeometry(LIQUID_R, LIQUID_R, 1, 28),
      this.liquidMat,
    )
    this.liquid.rotation.z = Math.PI / 2
    this.front = new THREE.Mesh(new THREE.SphereGeometry(LIQUID_R, 24, 16), this.liquidMat)
    this.back = new THREE.Mesh(new THREE.SphereGeometry(LIQUID_R, 24, 16), this.liquidMat)
    this.back.position.x = -LENGTH / 2
    this.group.add(this.liquid, this.front, this.back)

    this.bubbleMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffffff,
      emissiveIntensity: 0.4,
      transparent: true,
      opacity: 0.8,
    })
    for (let i = 0; i < BUBBLES; i++) {
      const b = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), this.bubbleMat)
      b.userData = {
        phase: i / BUBBLES,
        lane: ((i * 7) % 5) / 4 - 0.5,
        size: 0.008 + (i % 3) * 0.004,
      }
      this.bubbles.push(b)
      this.group.add(b)
    }
    this.setColors(colors)
  }

  setColors(colors: TubeColors) {
    // Algo más oscuro que el brillo de los ojos: en el tema claro, sobre blanco, se lee mejor.
    this.liquidMat.color.set(colors.liquid).multiplyScalar(0.78)
    this.liquidMat.emissive.set(colors.liquid)
    this.ringMat.color.set(colors.ring)
    this.collarMat.color.set(colors.collar)
    this.ringLitMat.color.set(colors.liquid)
    this.ringLitMat.emissive.set(colors.liquid)
    this.glassOpacity = colors.dark ? 0.2 : 0.28
  }

  /** Lo lleno que está (0 a 1) y en cuántas fases se parte; con null se vacía y se esconde. */
  set(value: number | null, steps = 0) {
    this.target = value === null ? null : clamp01(value)
    if (value !== null && steps !== this.steps) this.buildMarks(steps)
  }

  private buildMarks(steps: number) {
    this.steps = steps
    for (const m of [...this.marks.children]) {
      ;(m as THREE.Mesh).geometry.dispose()
      this.marks.remove(m)
    }
    if (steps < 2 || steps > MAX_MARKS) return
    for (let i = 1; i < steps; i++) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(GLASS_R * 1.02, 0.007, 8, 32),
        this.ringMat,
      )
      ring.rotation.y = Math.PI / 2
      ring.position.x = -LENGTH / 2 + (LENGTH * i) / steps
      ring.userData = { at: i / steps }
      this.marks.add(ring)
    }
  }

  /** En cada fotograma. `x` y `scale` siguen a Skyny cuando entra o se va volando. */
  update(now: number, animate: boolean, x: number, scale: number) {
    const dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 0.016
    this.last = now
    const want = this.target === null ? 0 : 1
    this.presence = animate ? this.presence + (want - this.presence) * Math.min(1, dt * 6) : want
    if (this.presence < 0.01 && this.target === null) {
      this.group.visible = false
      this.fill = 0
      this.speed = 0
      return
    }
    this.group.visible = true
    const goal = this.target ?? this.fill
    if (animate) {
      // Un muelle poco amortiguado: el líquido se pasa un pelín y vuelve, como si chapoteara.
      this.speed += ((goal - this.fill) * 26 - this.speed * 5.5) * dt
      this.fill = clamp01(this.fill + this.speed * dt)
    } else {
      this.fill = goal
      this.speed = 0
    }

    const pop = smoothstep(this.presence)
    this.group.position.x = x
    this.group.scale.setScalar(Math.max(1e-4, scale * (0.6 + 0.4 * pop)))
    this.glassMat.opacity = this.glassOpacity * pop
    const t = now / 1000

    const start = -LENGTH / 2
    const len = Math.max(0.0001, LENGTH * this.fill)
    const shown = this.fill > 0.004
    this.liquid.visible = shown
    this.front.visible = shown
    this.back.visible = shown
    this.liquid.scale.set(1, len, 1)
    this.liquid.position.x = start + len / 2
    // El frente ondula: más cuanto más rápido llega el líquido, y siempre un poco.
    const slosh = Math.min(1, Math.abs(this.speed) * 6)
    const wobble = animate ? 0.08 * Math.sin(t * 5.2) + slosh * 0.35 * Math.sin(t * 13) : 0
    this.front.position.x = start + len
    this.front.scale.set(0.55 + wobble, 1 - Math.abs(wobble) * 0.25, 1 - Math.abs(wobble) * 0.25)
    this.liquidMat.emissiveIntensity = 0.18 + (animate ? 0.08 * Math.sin(t * 2.4) : 0) + slosh * 0.3

    this.bubbles.forEach((b) => {
      const { phase, lane, size } = b.userData as { phase: number; lane: number; size: number }
      const k = animate ? (t * 0.22 + phase) % 1 : phase
      const inside = shown && len > 0.08
      b.visible = inside
      if (!inside) return
      b.position.set(
        start + 0.03 + k * (len - 0.05),
        lane * LIQUID_R * 1.1 + (animate ? Math.sin(t * 3 + phase * 9) * 0.008 : 0),
        Math.cos(phase * 11) * LIQUID_R * 0.5,
      )
      const fade = smoothstep(k / 0.15) * (1 - smoothstep((k - 0.8) / 0.2))
      b.scale.setScalar(Math.max(1e-4, size * fade))
    })

    for (const m of this.marks.children) {
      const ring = m as THREE.Mesh
      ring.material =
        this.fill >= (ring.userData.at as number) - 0.002 ? this.ringLitMat : this.ringMat
    }
  }
}
