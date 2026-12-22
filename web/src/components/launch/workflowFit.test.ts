import { describe, expect, it } from 'vitest'
import type { WorkflowSummary, WorkItemType } from '../../api'
import { fitOf, groupByFit, mismatchText, preferredWorkflow } from './workflowFit'

const wf = (key: string, workItemTypes?: WorkItemType[]) =>
  ({ key, name: key, overview: workItemTypes ? { workItemTypes } : null }) as WorkflowSummary

const adhoc = wf('adhoc', [])
const bug = wf('corregir-bug', ['BUG', 'INCIDENT'])
const feature = wf('implementar-tarea', ['FEATURE', 'REFACTOR'])
const old = wf('sin-resumen')
const all = [adhoc, bug, feature, old]

describe('workflowFit', () => {
  it('sin tipos, o sin resumen, un workflow vale para cualquier trabajo', () => {
    expect(fitOf(adhoc, 'BUG')).toBe('any')
    expect(fitOf(old, 'BUG')).toBe('any')
    expect(fitOf(bug, 'INCIDENT')).toBe('suits')
    expect(fitOf(bug, 'FEATURE')).toBe('other')
  })

  it('agrupa: los del tipo, los de cualquiera y el resto, sin grupos vacíos', () => {
    const groups = groupByFit(all, 'BUG')
    expect(groups.map((g) => g.label)).toEqual([
      'Para un bug',
      'Para cualquier trabajo',
      'Para otros tipos',
    ])
    expect(groups[0].workflows.map((w) => w.key)).toEqual(['corregir-bug'])
    expect(groupByFit(all, 'SECURITY_REVIEW').map((g) => g.fit)).toEqual(['any', 'other'])
  })

  it('elige de entrada el primero del tipo; si no hay, adhoc', () => {
    expect(preferredWorkflow(all, 'BUG', 'adhoc')).toBe('corregir-bug')
    expect(preferredWorkflow(all, 'SECURITY_REVIEW', 'adhoc')).toBe('adhoc')
    expect(preferredWorkflow([feature], 'BUG', 'adhoc')).toBe('implementar-tarea')
  })

  it('el aviso dice para qué es el workflow y qué es el trabajo', () => {
    expect(mismatchText(bug, 'FEATURE')).toBe(
      'Este workflow es para: bug, incidente. El trabajo es una funcionalidad; puedes lanzarlo igual.',
    )
  })
})
