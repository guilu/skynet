// La cara de Skyny según lo que hace el agente ahora mismo: leer ficheros, buscar con grep, tirar
// de la memoria, pasar las pruebas, compilar… Cada `agent.tool.started` de la ejecución que sigue
// cambia su estado un rato (`TOOL_STATE_MS`); sin herramientas recientes vuelve al de la fase.
// Solo cambia la cara: no cuenta la orden en su pantalla (eso es el modo puente del scouter).
import type { SkynyState } from './three/states'

/** Cuánto manda la última herramienta sobre el estado de la fase. */
export const TOOL_STATE_MS = 8_000

/** La herramienta en curso de una ejecución y la cara que le toca. */
export interface ToolActivity {
  runId: string
  state: SkynyState
  at: number
}

/** Buscar secretos, inyecciones o ficheros sensibles: es auditar, no solo leer. */
const SENSITIVE =
  /secret|passw|token|api[_-]?key|credential|private[_-]?key|sk_live|\.env\b|dangerouslySetInnerHTML|innerHTML|eval\(|\bexec\(|select .* from|insert into|sql/i
/** Dependencias y escáneres de seguridad. */
const AUDIT = /\baudit\b|package-lock|yarn\.lock|pnpm-lock|osv|snyk|trivy|semgrep|gitleaks|bandit/i
const TESTS =
  /\b(vitest|jest|pytest|playwright|go test|cargo test|npm (run )?test|pnpm test|yarn test|mvn (\S+ )*test|gradlew? (\S+ )*(test|check))\b/i
const BUILD =
  /\b(tsc|vite build|npm run build|gradlew? (\S+ )*(build|assemble)|mvn (\S+ )*package|docker (build|compose)|make|cargo build|go build)\b/i

/** La cara para una orden de shell, o null si no dice nada claro. */
function shellState(command: string): SkynyState | null {
  const cmd = command.trim()
  if (TESTS.test(cmd)) return 'testing'
  if (BUILD.test(cmd)) return 'building'
  if (/\bgh pr create\b/.test(cmd)) return 'pr-open'
  if (/\bgit (push|merge|rebase|cherry-pick)\b/.test(cmd)) return 'merging'
  if (/\bgit (commit|stash)\b/.test(cmd)) return 'checkpoint'
  if (AUDIT.test(cmd) || SENSITIVE.test(cmd)) return 'auditing'
  if (/\b(curl|wget)\b/.test(cmd)) return 'web-search'
  if (/\bgit (status|diff|log|show|blame|ls-files)\b|\b(grep|rg|ag)\b/.test(cmd)) return 'reviewing'
  if (/^(cd \S+ && )?(find|ls|tree|cat|head|tail|wc|sed -n|du)\b/.test(cmd))
    return 'context-indexing'
  return null
}

const text = (v: unknown) => (typeof v === 'string' ? v : '')

/**
 * La cara de Skyny para una herramienta que empieza (`name` e `input` del evento), o null si no
 * hay una que la cuente mejor que la de la fase.
 */
export function toolState(name: string, input: unknown): SkynyState | null {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const n = name.toLowerCase()
  // La memoria (mcp__skynet_memoria__mem_*, memory…): guardar es aprender; buscar, recordar.
  if (/memor|(^|_)mem_/.test(n))
    return /save|store|create|add|write|summary|remember|update/.test(n) ? 'learning' : 'recalling'
  if (n === 'task' || n === 'agent' || /spawn|subagent|delegate/.test(n)) return 'delegating'
  if (/web_?search|web_?fetch|browse|fetch_url/.test(n)) return 'web-search'
  if (/^(edit|write|multiedit|notebookedit|apply_patch|write_file|edit_file|create_file)$/.test(n))
    return 'coding'
  if (/^(bash|shell|exec_command|run_command|run_shell_command|local_shell)$/.test(n)) {
    const cmd = text(i.command) || (Array.isArray(i.command) ? i.command.join(' ') : '')
    return cmd ? shellState(cmd) : null
  }
  const target = `${text(i.pattern)} ${text(i.file_path)} ${text(i.path)}`
  if (/^(grep|search|search_files|grep_search|codebase_search)$/.test(n))
    return SENSITIVE.test(target) ? 'auditing' : 'reviewing'
  if (/^(read|read_file|view|view_file|glob|ls|list_dir|list_directory|find_files)$/.test(n))
    return SENSITIVE.test(target) || AUDIT.test(target) ? 'auditing' : 'context-indexing'
  return null
}

/** La cara que manda ahora para la ejecución `runId`, o null si su última herramienta ya pasó. */
export function freshToolState(
  activity: ToolActivity | null | undefined,
  runId: string,
  now: number,
): SkynyState | null {
  if (!activity || activity.runId !== runId) return null
  return now - activity.at < TOOL_STATE_MS ? activity.state : null
}
