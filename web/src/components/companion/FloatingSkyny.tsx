import { Suspense, useEffect, useRef, useState, type PointerEvent } from 'react'
import type { QuotaWarning } from '../../api'
import { useMediaQuery } from '../../useMediaQuery'
import { useNow } from '../../useNow'
import { Icon } from '../icons/Icon'
import { useNavigate } from 'react-router'
import { useCompanion } from './context'
import { Skyny3D } from './load3d'
import { can3D } from './look'
import { setCompanionPrefs, useCompanionPrefs } from './prefs'
import { useSettledState } from './settle'
import { FLOAT_ENTER_MS, FLOAT_EXIT_MS } from '../chat/curtainSequence'
import {
  FLY_MS,
  FLY_SCALE,
  floatBox,
  floatGesture,
  floatPos,
  flyOffset,
  orbitAfter,
  skynyKey,
  type FloatGesture,
} from './float'
import { sayOnScouter, useScouterText, useSkynyMicro } from './scouter'
import { richRunState } from './runLive'
import { freshToolState } from './toolState'
import { CONFETTI_MS, useAchievements } from './achievements'
import { Celebration } from './Celebration'
import { useDaySummary } from './daySummary'
import { YAWN_MS, moodOf, takeMoodQuip } from './mood'
import { askSkyny } from '../chat/ask'
import type { SkynyAction } from './commands'
import { SkynyApproval } from './SkynyApproval'
import { SkynyCommands } from './SkynyCommands'
import { SkynyOrbit } from './SkynyOrbit'
import {
  awaySummary,
  costStep,
  focusRun,
  noticeLine,
  phaseLine,
  quotaKey,
  quotaLine,
  runFill,
  runKey,
  tightestQuota,
} from './runWatch'
import type { MicroType } from './three/Skyny3D'

/** Lo que mide Skyny flotando, y el margen con los bordes de la pantalla. */
const SIZE = 240
const SIZE_MOBILE = 168
/**
 * Con texto en el scouter, Skyny entero crece hasta este tanto (sin recortarlo) para que se lea.
 * Se pinta siempre a ese tamaño y se encoge con CSS: así crecer es suave y no se ve borroso.
 */
const GROW = 1.75
/** En el móvil, la barra de navegación de abajo: Skyny no se mete debajo. */
const MOBILE_NAV = 84
/** Lo que espera tras irse volando antes de desmontarlo (sin gastar GPU mientras no se ve). */
const LEAVE_MS = FLOAT_EXIT_MS + 200
/** Menos que esto (px y ms) es un toque (¡boop!), no un arrastre. */
const CLICK_PX = 6
const CLICK_MS = 320
/** Lo que se queda a la vista el botón de girar (móvil) tras tocar o arrastrar a Skyny. */
const ROTATE_SHOW_MS = 3_000
/** Los avisos por los que vuela a la campana. */
const FLY_KINDS = new Set(['approval', 'input', 'success', 'error'])
const NO_WARNINGS: QuotaWarning[] = []
/** El resumen del día es largo: se queda más rato en la pantalla. */
const DAY_SAY_MS = 12_000

function useViewport() {
  const read = () => ({ w: window.innerWidth, h: window.innerHeight })
  const [view, setView] = useState(read)
  useEffect(() => {
    const onResize = () => setView(read())
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return view
}

/**
 * Skyny flotando por encima de la web, en su propia capa: entra volando al cargar, cuenta con su
 * cara el estado global, sigue con los ojos al puntero y al foco, y reacciona cuando lo tocas
 * (¡boop!). Se arrastra a cualquier sitio dentro de la pantalla para quitarlo de en medio, y
 * recuerda dónde lo dejaste. Solo él recibe clics: el resto de la capa deja pasar todo a la web.
 * Lo que dice Skyny (`sayOnScouter`) sale en el cristal del scouter si lo lleva puesto (si no dice
 * nada, el estado) y, sin él, pasa por su visor de derecha a izquierda, como en el login.
 *
 * Con workflows en marcha, sigue a la ejecución que arrancó la última: hace lo que hace su fase
 * (pensar, programar, probar, delegar…), cuenta en su pantalla lo que pasa (cambio de fase,
 * aprobaciones, fallos, cuando termina) y debajo lleva un tubo de cristal que se va llenando de
 * líquido según avanza. Al volver a la pestaña, resume lo que ha pasado mientras no estabas.
 *
 * Con más de una ejecución en marcha, las demás orbitan a su alrededor como mini Skyny (cada una
 * con la cara de su estado; tocarla abre su ejecución) y, al terminar, se despiden: la que falla
 * cae en rojo y la que sale bien salta y se va.
 *
 * La primera vez que sale cada día saluda y resume cómo han ido las últimas 24 horas y lo que te
 * espera ahora.
 *
 * Habla también del gasto: si la que sigue pasa de 1, 2, 5, 10… US$ lo dice; al terminar una
 * ejecución dice lo que ha costado (dinero y cuota); avisa cuando una se pausa por la cuota y, si
 * un CLI empieza a ir justo de cuota, lo dice con un suspiro. Tocarlo sin nada en marcha cuenta
 * cómo va la cuota más apurada.
 *
 * Si algo espera tu aprobación, tocarlo abre un panel a su lado para aprobarlo sin salir de la
 * página (o abrirlo para verlo entero).
 *
 * Celebra los logros: la ejecución número 100 (o 10, 25, 50…), una racha sin fallos (con confeti)
 * o la primera del día.
 *
 * Tiene su humor según la hora (`mood.ts`): lo que dice al tocarlo sin nada que contar y cada cuánto
 * bosteza cambian de la mañana a la noche, el viernes por la tarde y el fin de semana.
 *
 * Atajos de teclado (sin estar escribiendo): «S» lo esconde o lo trae, «.» le hace decir por
 * dónde va y «/» (o doble clic en él) abre a su lado una línea para escribirle órdenes («estado»,
 * «ir a workflows», «aprobaciones»…); lo que no entiende se lo pregunta al chat.
 *
 * Con `away` (la cortina del chat abierta) se va volando y se desmonta; al cerrarla vuelve.
 * Sin WebGL o con movimiento reducido no sale (el 2D de la barra ya cuenta lo mismo).
 */
export function FloatingSkyny({ away: hidden = false }: { away?: boolean }) {
  // «S» lo esconde (se va volando, como con la cortina) o lo trae.
  const [tucked, setTucked] = useState(false)
  const away = hidden || tucked
  const prefs = useCompanionPrefs()
  const [three, setThree] = useState(can3D)
  const {
    expression,
    activeRuns,
    notices,
    pendingApprovals = 0,
    quotaWarnings = NO_WARNINGS,
    toolActivity,
  } = useCompanion()
  // Con algo esperando tu aprobación, tocarlo abre el panel para aprobar desde aquí.
  const [approvalOpen, setApprovalOpen] = useState(false)
  // Los comandos: doble clic en Skyny o «/» abren una línea para escribirle órdenes.
  const [commandsOpen, setCommandsOpen] = useState(false)
  const navigate = useNavigate()
  const root = useRef<HTMLDivElement>(null)
  const [fly, setFly] = useState<{ dx: number; dy: number } | null>(null)
  if (approvalOpen && (pendingApprovals === 0 || away)) setApprovalOpen(false)
  if (commandsOpen && away) setCommandsOpen(false)
  // La ejecución que sigue: su fase decide el estado (pensando, programando, probando…).
  const run = focusRun(activeRuns)
  const now = useNow(run !== null, 2_000)
  // Lo que hace el agente ahora (leer, buscar, probar…) manda sobre la fase un rato; si te
  // necesita o falla, manda eso.
  const tool =
    run && (expression === 'running' || expression === 'thinking')
      ? freshToolState(toolActivity, run.id, now)
      : null
  const state = useSettledState(
    tool ?? (run ? richRunState(expression, run, run.stages) : expression),
  )
  const mobile = useMediaQuery('(max-width: 720px)')
  const size = mobile ? SIZE_MOBILE : SIZE
  const bottom = mobile ? MOBILE_NAV : 0
  const view = useViewport()
  const scouter = useScouterText()
  // Sin el scouter, lo que dice pasa por el visor de derecha a izquierda, como en el login.
  const [visor, setVisor] = useState({ text: '', key: 0 })
  if (scouter !== visor.text) setVisor({ text: scouter, key: visor.key + (scouter ? 1 : 0) })

  // Montado mientras se ve o mientras se va volando.
  const [mounted, setMounted] = useState(!away)
  const [moves, setMoves] = useState(1)
  const [shownAway, setShownAway] = useState(away)
  if (away !== shownAway) {
    setShownAway(away)
    setMoves((n) => n + 1)
    if (!away) setMounted(true)
  }
  useEffect(() => {
    if (!away) return
    const timer = window.setTimeout(() => setMounted(false), LEAVE_MS)
    return () => window.clearTimeout(timer)
  }, [away])

  // Arrastrar para moverlo: mientras dura, la posición va en px; al soltar se guarda en fracciones.
  // Arrastrar para girarlo: cambia su orientación, que se queda al moverlo después.
  const [dragBox, setDragBox] = useState<{ left: number; top: number } | null>(null)
  const [orbit, setOrbit] = useState({ yaw: 0, pitch: 0 })
  const [rotateMode, setRotateMode] = useState(false)
  // En el móvil, el botón de girar solo sale (sin texto) un rato después de tocarlo o arrastrarlo.
  const [rotateShown, setRotateShown] = useState(0)
  const revealRotate = () => setRotateShown((n) => n + 1)
  useEffect(() => {
    if (!rotateShown) return
    const timer = window.setTimeout(() => setRotateShown(0), ROTATE_SHOW_MS)
    return () => window.clearTimeout(timer)
  }, [rotateShown])
  /** El gesto en marcha, cuando ya es un arrastre (para el cursor). */
  const [active, setActive] = useState<FloatGesture | null>(null)
  const drag = useRef<{
    gesture: FloatGesture
    /** Botón con el que empezó: solo el izquierdo (o un toque) sin arrastrar hace «pop». */
    button: number
    dx: number
    dy: number
    x: number
    y: number
    lastX: number
    lastY: number
    at: number
    moved: boolean
  }>(null)
  // Tras arrastrar con el botón derecho, el menú del navegador puede salir al soltar, también si
  // se suelta fuera de Skyny: se descarta solo el de ese gesto.
  const blockMenu = useRef<() => void>(null)
  useEffect(() => () => blockMenu.current?.(), [])
  const touch = useMediaQuery('(pointer: coarse)')
  const cyber = prefs.face === 'cyber'
  const [boop, setBoop] = useState(0)
  const [micro, setMicro] = useState<{ type: MicroType; key: number } | null>(null)
  const extMicro = useSkynyMicro()
  const react = (type: MicroType) => setMicro((m) => ({ type, key: (m?.key ?? 0) + 1 }))
  // Si llega una microexpresión externa desde otra página (p. ej. aprobar), la reproducimos.
  const [lastExtKey, setLastExtKey] = useState(0)
  if (extMicro && extMicro.key !== lastExtKey) {
    setLastExtKey(extMicro.key)
    setMicro((m) => ({ type: extMicro.type, key: (m?.key ?? 0) + 1 }))
  }

  // Saluda al volver a la pestaña tras más de un minuto fuera, y cuenta lo que ha pasado.
  const noticesNow = useRef(notices)
  useEffect(() => {
    noticesNow.current = notices
  })
  useEffect(() => {
    let hiddenAt = 0
    const onVis = () => {
      if (document.hidden) {
        hiddenAt = Date.now()
      } else if (hiddenAt && Date.now() - hiddenAt >= 60_000 && !away) {
        setMicro((m) => ({ type: 'wave', key: (m?.key ?? 0) + 1 }))
        const summary = awaySummary(noticesNow.current, hiddenAt)
        if (summary) sayOnScouter(summary)
      }
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [away])

  /**
   * Lo que dice al tocarlo o con «.»: por dónde va la ejecución que sigue, lo que te espera, cómo
   * va la cuota más apurada o, sin nada de eso, una frase de su humor o un truco.
   */
  const statusLine = () => {
    const tight = tightestQuota(quotaWarnings)
    return (
      (run && phaseLine(run)) ||
      (pendingApprovals > 0 &&
        (pendingApprovals === 1
          ? 'Te espera 1 aprobación'
          : `Te esperan ${pendingApprovals} aprobaciones`)) ||
      (tight && quotaLine(tight, Date.now())) ||
      takeMoodQuip(new Date())
    )
  }
  const tell = useRef(statusLine)
  useEffect(() => {
    tell.current = statusLine
  })
  // Atajos: «S» lo esconde o lo trae y «.» le hace decir por dónde va (y hace «pop»).
  const canShow = prefs.floating && three && !hidden
  useEffect(() => {
    if (!canShow) return
    const onKey = (e: KeyboardEvent) => {
      const key = skynyKey(e)
      if (key === 'toggle') setTucked((t) => !t)
      if (key === 'commands') {
        e.preventDefault()
        setTucked(false)
        setApprovalOpen(false)
        setCommandsOpen(true)
      }
      if (key === 'tell') {
        setTucked(false)
        setBoop((n) => n + 1)
        sayOnScouter(tell.current())
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canShow])

  // Logros (la ejecución número 100, una racha sin fallos, la primera del día): los dice en su
  // pantalla y, los grandes, con confeti a pantalla completa un momento.
  const confetti = useAchievements(notices, prefs.floating && three && !away)
  const [party, setParty] = useState(0)
  useEffect(() => {
    if (!confetti) return
    const on = window.setTimeout(() => setParty(confetti), 0)
    const off = window.setTimeout(() => setParty(0), CONFETTI_MS)
    return () => {
      window.clearTimeout(on)
      window.clearTimeout(off)
    }
  }, [confetti])

  // El primer rato de cada día, al llegar, saluda y resume las últimas 24 h y lo que hay ahora.
  const day = useDaySummary(prefs.floating && three && !away, pendingApprovals, activeRuns.length)
  const { line: dayLine, done: dayDone } = day
  useEffect(() => {
    if (!dayLine) return
    const timer = window.setTimeout(() => {
      sayOnScouter(dayLine, DAY_SAY_MS, 'wave')
      dayDone()
    }, FLOAT_ENTER_MS + 400)
    return () => window.clearTimeout(timer)
  }, [dayLine, dayDone])

  // Bosteza suavemente de vez en cuando si lleva rato en reposo: más a menudo cuanto más tarde.
  useEffect(() => {
    if (state !== 'calm' || away) return
    let timer = 0
    const next = () => {
      timer = window.setTimeout(() => {
        if (!document.hidden) setMicro((m) => ({ type: 'yawn', key: (m?.key ?? 0) + 1 }))
        next()
      }, YAWN_MS[moodOf(new Date())])
    }
    next()
    return () => window.clearTimeout(timer)
  }, [state, away])

  // Lo que pasa en los workflows lo cuenta en su pantalla, con un gesto: un aviso nuevo (arranca,
  // te necesita, termina, falla) o que la ejecución que sigue pasa a otra fase.
  const newest = notices[0]
  const [toldNotice, setToldNotice] = useState(newest?.id)
  const [firstNotice] = useState(newest?.id)
  if (newest && newest.id !== toldNotice) {
    setToldNotice(newest.id)
    const line = noticeLine(newest)
    if (line && !away) sayOnScouter(line.text, undefined, line.micro)
  }
  const stageKey = run ? `${run.id}:${run.currentStageRunId ?? ''}` : ''
  const [toldStage, setToldStage] = useState(stageKey)
  if (stageKey !== toldStage) {
    setToldStage(stageKey)
    const sameRun = run !== null && toldStage.startsWith(`${run.id}:`)
    const line = run && sameRun ? phaseLine(run) : null
    if (line && !away) sayOnScouter(line, undefined, 'nod')
  }

  // Si la ejecución que sigue pasa de 1, 2, 5, 10… US$ mientras la miras, lo dice sudando un poco.
  const spend = run ? `${run.id}:${costStep(run.totals?.costUsd)}` : ''
  const [toldSpend, setToldSpend] = useState(spend)
  if (spend !== toldSpend) {
    setToldSpend(spend)
    const step = run ? costStep(run.totals?.costUsd) : 0
    const sameRun = run !== null && toldSpend.startsWith(`${run.id}:`)
    if (run && sameRun && step > 0 && !away)
      sayOnScouter(`${runKey(run)} va por ${step} US$`, undefined, 'sigh')
  }

  // Una cuota que empieza a ir justa (no las que ya iban al cargar): lo dice con un suspiro.
  const [toldQuota, setToldQuota] = useState(() => new Set(quotaWarnings.map(quotaKey)))
  const freshQuota = quotaWarnings.filter((w) => !toldQuota.has(quotaKey(w)))
  if (freshQuota.length > 0) {
    setToldQuota(new Set([...toldQuota, ...freshQuota.map(quotaKey)]))
    const worst = tightestQuota(freshQuota)
    if (worst && !away) sayOnScouter(quotaLine(worst, now), undefined, 'sigh')
  }

  // El tubo: lo que lleva la ejecución; al terminar bien se queda lleno mientras lo celebra.
  const [steps, setSteps] = useState(0)
  if (run && run.stages.length !== steps) setSteps(run.stages.length)
  const tube = run
    ? { value: Math.round(runFill(run, now) * 200) / 200, steps: run.stages.length }
    : expression === 'success' && steps > 0
      ? { value: 1, steps }
      : null

  // Con algo importante (te necesita, termina o falla), vuela hasta la campana, se queda un
  // momento señalándola (la campana se menea) y vuelve a su sitio.
  const flyFor =
    newest && newest.id !== firstNotice && FLY_KINDS.has(newest.kind) && !away ? newest.id : null
  // Cada aviso vuela una sola vez (aunque se vaya y vuelva con la cortina).
  const flown = useRef<string | null>(null)
  useEffect(() => {
    if (!flyFor || flown.current === flyFor) return
    flown.current = flyFor
    const bell = document.querySelector<HTMLElement>('.bell-btn')
    const me = root.current
    const target = bell?.getBoundingClientRect()
    // En el móvil la campana va plegada tras «…»: sin ella a la vista, no vuela.
    if (!bell || !me || !target?.width) return
    const go = window.setTimeout(() => {
      setFly(flyOffset(me.getBoundingClientRect(), target, window.innerWidth))
      bell.dataset.skyny = 'true'
    }, 0)
    const back = window.setTimeout(() => {
      setFly(null)
      delete bell.dataset.skyny
    }, FLY_MS)
    return () => {
      window.clearTimeout(go)
      window.clearTimeout(back)
      delete bell.dataset.skyny
      setFly(null)
    }
  }, [flyFor])

  const runCommand = (action: SkynyAction) => {
    if (action.kind === 'go') void navigate(action.to)
    else if (action.kind === 'status') {
      setBoop((n) => n + 1)
      sayOnScouter(statusLine())
    } else if (action.kind === 'approve') setApprovalOpen(true)
    else if (action.kind === 'hide') setTucked(true)
    else askSkyny(action.text)
  }

  if (!prefs.floating || !three || !mounted) return null

  const box = dragBox ?? floatBox(prefs.floatAt, view, size, bottom)
  // Crece hacia el centro de la pantalla: desde la esquina o el borde donde está.
  const at = dragBox ? floatPos(box.left, box.top, view, size, bottom) : prefs.floatAt
  const big = Math.round(size * GROW)
  const zoomed = scouter !== '' && prefs.face === 'cyber' && !away

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    const gesture = floatGesture(e.pointerType, e.button, rotateMode)
    if (!gesture || drag.current) return
    if (touch) revealRotate()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = {
      gesture,
      button: e.button,
      dx: e.clientX - box.left,
      dy: e.clientY - box.top,
      x: e.clientX,
      y: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      at: performance.now(),
      moved: false,
    }
    if (e.button === 2) {
      blockMenu.current?.()
      const stop = (ev: Event) => ev.preventDefault()
      window.addEventListener('contextmenu', stop, true)
      blockMenu.current = () => {
        window.removeEventListener('contextmenu', stop, true)
        blockMenu.current = null
      }
    }
  }
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < CLICK_PX) return
    if (!d.moved && d.gesture === 'move') react('startle')
    if (!d.moved) {
      // Desde donde empezó el gesto, no desde que pasó el umbral: no da un salto.
      d.lastX = d.x
      d.lastY = d.y
      setActive(d.gesture)
    }
    d.moved = true
    if (d.gesture === 'rotate') {
      const dx = e.clientX - d.lastX
      const dy = e.clientY - d.lastY
      d.lastX = e.clientX
      d.lastY = e.clientY
      setOrbit((o) => orbitAfter(o, dx, dy))
      return
    }
    const p = floatPos(e.clientX - d.dx, e.clientY - d.dy, view, size, bottom)
    setDragBox(floatBox(p, view, size, bottom))
  }
  /** Fin del gesto: al soltar (dentro o fuera de Skyny), si se cancela o si pierde el puntero. */
  const finish = (e: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = drag.current
    drag.current = null
    if (!d) return
    setActive(null)
    if (d.button === 2) {
      // El menú sale justo después de soltar: se deja un momento y se vuelve a permitir.
      const release = blockMenu.current
      window.setTimeout(() => {
        if (blockMenu.current === release) release?.()
      }, 400)
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId)
    if (!d.moved) {
      if (!cancelled && d.button === 0 && performance.now() - d.at < CLICK_MS) {
        setBoop((n) => n + 1)
        if (pendingApprovals > 0) {
          // Te necesita: el panel para aprobar sin salir de la página.
          setApprovalOpen((open) => !open)
          return
        }
        sayOnScouter(statusLine())
      }
      return
    }
    if (touch) revealRotate()
    if (d.gesture === 'rotate') return
    if (!cancelled)
      setCompanionPrefs({
        floatAt: floatPos(e.clientX - d.dx, e.clientY - d.dy, view, size, bottom),
      })
    setDragBox(null)
    if (!cancelled) react('nod')
  }

  return (
    <>
      {party > 0 && <Celebration key={party} />}
      <div
        ref={root}
        className="floating-skyny"
        data-flying={fly ? true : undefined}
        data-dragging={dragBox ? true : undefined}
        data-away={away || undefined}
        data-gesture={active ?? undefined}
        style={{
          left: box.left,
          top: box.top,
          width: size,
          height: size,
          transform: fly ? `translate(${fly.dx}px, ${fly.dy}px) scale(${FLY_SCALE})` : undefined,
        }}
      >
        <div
          className="floating-skyny-zoom"
          data-zoom={zoomed || undefined}
          aria-hidden="true"
          style={{
            width: big,
            height: big,
            left: -(big - size) * at.x,
            top: -(big - size) * at.y,
            transformOrigin: `${at.x * 100}% ${at.y * 100}%`,
            transform: zoomed ? undefined : `scale(${1 / GROW})`,
          }}
        >
          <Suspense fallback={null}>
            <Skyny3D
              state={state}
              size={big}
              scouterZoom={false}
              boop={boop}
              micro={micro}
              orbit={orbit}
              tube={away ? null : tube}
              scouter={cyber ? scouter : ''}
              say={
                !cyber && visor.text
                  ? { text: visor.text.toUpperCase(), key: visor.key, scroll: true }
                  : null
              }
              stage={{
                mode: away ? 'exit' : 'enter',
                key: moves,
                duration: away ? FLOAT_EXIT_MS : FLOAT_ENTER_MS,
              }}
              onFail={() => setThree(false)}
            />
          </Suspense>
        </div>
        {/*
        Solo su cuerpo se toca y se arrastra: el resto del cuadrado deja pasar los clics. Con ratón,
        el botón izquierdo lo gira y el derecho lo mueve; con el dedo, lo mueve (o lo gira, con
        «Girar» activado). Un clic o un toque sin arrastrar hace «pop».
      */}
        <div
          className="floating-skyny-hit"
          aria-hidden="true"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={(e) => finish(e, false)}
          onPointerCancel={(e) => finish(e, true)}
          onLostPointerCapture={(e) => finish(e, false)}
          onContextMenu={(e) => e.preventDefault()}
          onDoubleClick={() => {
            setApprovalOpen(false)
            setCommandsOpen(true)
          }}
        />
        {!away && (
          <SkynyOrbit
            runs={activeRuns.filter((r) => r.id !== run?.id)}
            notices={notices}
            now={now}
            toward={(Math.atan2(0.5 - at.y, 0.5 - at.x) * 180) / Math.PI}
          />
        )}
        {commandsOpen && (
          <SkynyCommands
            side={at.x > 0.5 ? 'right' : 'left'}
            above={at.y > 0.4}
            context={{
              runs: activeRuns.map((r) => ({ id: r.id, key: runKey(r) })),
              focus: run ? runKey(run) : null,
              pendingApprovals,
            }}
            onRun={runCommand}
            onClose={() => setCommandsOpen(false)}
          />
        )}
        {approvalOpen && (
          <SkynyApproval
            side={at.x > 0.5 ? 'right' : 'left'}
            above={at.y > 0.4}
            onClose={() => setApprovalOpen(false)}
          />
        )}
        {touch && !away && rotateShown > 0 && (
          <button
            type="button"
            className="floating-skyny-rotate"
            aria-pressed={rotateMode}
            aria-label="Girar"
            title="Girar"
            onClick={() => {
              setRotateMode((on) => !on)
              revealRotate()
            }}
          >
            <Icon name="refresh" size={16} />
          </button>
        )}
      </div>
    </>
  )
}
