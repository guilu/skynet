import { describe, expect, it } from 'vitest'
import { freshToolState, TOOL_STATE_MS, toolState } from './toolState'

describe('toolState', () => {
  it('la memoria: guardar es aprender, buscar es recordar', () => {
    expect(toolState('mcp__skynet_memoria__mem_session_summary', {})).toBe('learning')
    expect(toolState('mcp__skynet_memoria__mem_search', { query: 'x' })).toBe('recalling')
  })

  it('leer y listar ficheros: indexa el contexto', () => {
    expect(toolState('read_file', { file_path: 'src/App.tsx' })).toBe('context-indexing')
    expect(toolState('Glob', { pattern: '**/*.ts' })).toBe('context-indexing')
    expect(toolState('Bash', { command: 'find . -name "*.java"' })).toBe('context-indexing')
  })

  it('buscar y mirar git: revisa', () => {
    expect(toolState('Grep', { pattern: 'useEffect' })).toBe('reviewing')
    expect(toolState('Bash', { command: 'git status' })).toBe('reviewing')
    expect(toolState('Bash', { command: 'grep -rn "fetch(" src' })).toBe('reviewing')
  })

  it('buscar secretos, inyecciones o dependencias: audita', () => {
    expect(toolState('Bash', { command: 'grep -rn "sk_live" .' })).toBe('auditing')
    expect(toolState('Bash', { command: 'grep -rn dangerouslySetInnerHTML web' })).toBe('auditing')
    expect(toolState('Bash', { command: 'git ls-files .env' })).toBe('auditing')
    expect(
      toolState('Bash', {
        command: 'python3 -c "import json; json.load(open(\'package-lock.json\'))"',
      }),
    ).toBe('auditing')
    expect(toolState('Grep', { pattern: 'password' })).toBe('auditing')
    expect(toolState('Read', { file_path: '.env' })).toBe('auditing')
  })

  it('pruebas, compilar, escribir, la web, subagentes y git', () => {
    expect(toolState('Bash', { command: 'cd web && npx vitest run' })).toBe('testing')
    expect(toolState('Bash', { command: './gradlew test' })).toBe('testing')
    expect(toolState('Bash', { command: './gradlew build' })).toBe('building')
    expect(toolState('Edit', { file_path: 'a.ts' })).toBe('coding')
    expect(toolState('apply_patch', {})).toBe('coding')
    expect(toolState('WebFetch', { url: 'https://x' })).toBe('web-search')
    expect(toolState('Task', {})).toBe('delegating')
    expect(toolState('Bash', { command: 'git push origin main' })).toBe('merging')
    expect(toolState('Bash', { command: 'git commit -m x' })).toBe('checkpoint')
    expect(toolState('Bash', { command: 'gh pr create --fill' })).toBe('pr-open')
  })

  it('lo que no dice nada claro deja la cara de la fase', () => {
    expect(toolState('Bash', { command: 'echo hola' })).toBeNull()
    expect(toolState('TodoWrite', {})).toBeNull()
    expect(toolState('Bash', null)).toBeNull()
  })
})

describe('freshToolState', () => {
  const activity = { runId: 'r1', state: 'testing' as const, at: 1_000 }
  it('manda un rato y solo en su ejecución', () => {
    expect(freshToolState(activity, 'r1', 1_000 + TOOL_STATE_MS - 1)).toBe('testing')
    expect(freshToolState(activity, 'r1', 1_000 + TOOL_STATE_MS)).toBeNull()
    expect(freshToolState(activity, 'r2', 1_500)).toBeNull()
    expect(freshToolState(null, 'r1', 1_500)).toBeNull()
  })
})
