import { describe, expect, it } from 'vitest'
import { richRunState } from './runLive'

const stage = (id: string, attempt = 1, maxAttempts?: number) => ({
  id,
  attempt,
  retry: maxAttempts ? { maxAttempts, on: [], delaySeconds: 0 } : null,
})

describe('Skyny siguiendo una ejecución', () => {
  it('elige un estado 3D rico según la fase activa', () => {
    expect(
      richRunState('running', { status: 'RUNNING', currentStageRunId: 'a' }, [
        { ...stage('a'), stageKey: 'build', command: './gradlew build' },
      ]),
    ).toBe('building')
    expect(
      richRunState('running', { status: 'RUNNING', currentStageRunId: 'a' }, [
        { ...stage('a'), stageKey: 'fanout', type: 'parallel' },
      ]),
    ).toBe('delegating')
    expect(
      richRunState('waiting', { status: 'RUNNING', currentStageRunId: 'a' }, [
        { ...stage('a'), stageKey: 'gate', approval: { id: 'ap1' } as never },
      ]),
    ).toBe('waiting-review')
  })

  it('sin fase en curso, sigue la que está en marcha', () => {
    expect(
      richRunState('running', { status: 'RUNNING', currentStageRunId: null }, [
        { ...stage('a'), stageKey: 'spec', status: 'SUCCEEDED' },
        { ...stage('b'), stageKey: 'tests', status: 'RUNNING' },
      ]),
    ).toBe('testing')
  })
})
