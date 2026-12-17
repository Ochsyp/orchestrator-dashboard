import { expect, test } from 'claude-code/testing'

import { queueOf } from './order'
import type { ClassifiedStep, Plan, StepState, WaitsFor } from '../types'

type Short = [name: string, state: StepState, waitsFor?: WaitsFor | WaitsFor[]]

// A plan and its classified steps from one short description per project.
const world = (projects: Record<string, Short[]>) => {
  const plan: Plan = {
    owner: 'o',
    clones: 'C:/clones',
    projects: Object.entries(projects).map(([repo, steps]) => ({
      repo,
      steps: steps.map(([name, , waitsFor]) => (waitsFor === undefined ? { name } : { name, waitsFor })),
    })),
  }
  const classified: Record<string, ClassifiedStep[]> = Object.fromEntries(
    Object.entries(projects).map(([repo, steps]) => [
      repo,
      steps.map(([name, state]) => ({ name, state, pr: null })),
    ]),
  )

  return { plan, classified }
}

const order = (projects: Record<string, Short[]>, priorities = {}) => {
  const { plan, classified } = world(projects)

  return queueOf(plan, classified, priorities)
}

test('a step waits while the step it names is not merged', () => {
  const waiting = order({
    standard: [['Phase 2', 'active']],
    pilot: [['Adopt', 'planned', { repo: 'standard', step: 'Phase 2' }]],
  })
  const free = order({
    standard: [['Phase 2', 'done']],
    pilot: [['Adopt', 'planned', { repo: 'standard', step: 'Phase 2' }]],
  })

  expect(waiting.entries.find(one => one.repo === 'pilot')).toMatchObject({
    left: 1,
    workable: 0,
    waitsOn: 'standard: Phase 2',
    group: 'waiting',
  })
  expect(free.entries.find(one => one.repo === 'pilot')).toMatchObject({
    left: 1,
    workable: 1,
    waitsOn: null,
    group: 'auto',
  })
})

test('a step that waits is skipped, not a wall: the project can still work on the others', () => {
  const { entries } = order({
    standard: [['Phase 2', 'planned']],
    app: [
      ['Phase 1', 'done'],
      ['Phase 2', 'active'],
      ['Adopt', 'planned', { repo: 'standard', step: 'Phase 2' }],
      ['Phase 3', 'planned'],
    ],
  })

  // The waiting step is skipped, not a wall: the project still has work.
  expect(entries.find(one => one.repo === 'app')).toMatchObject({
    left: 3,
    workable: 2,
    waitsOn: 'standard: Phase 2',
    group: 'auto',
  })
})

test('steps left counts every open step, and workable only those no wait holds back', () => {
  const { entries } = order({
    standard: [['Release 2.0', 'active']],
    // A later step waits: the project goes on with the others meanwhile.
    some: [
      ['Phase 1', 'done'],
      ['Phase 2', 'active'],
      ['Adopt', 'planned', { repo: 'standard', step: 'Release 2.0' }],
      ['Phase 3', 'planned'],
    ],
    // Every open step waits.
    all: [
      ['Phase 1', 'done'],
      ['Adopt', 'planned', { repo: 'standard', step: 'Release 2.0' }],
      ['Phase 2', 'planned', { repo: 'all', step: 'Adopt' }],
    ],
  })

  expect(entries.find(one => one.repo === 'some')).toMatchObject({
    left: 3,
    workable: 2,
    waitsOn: 'standard: Release 2.0',
    group: 'auto',
  })
  expect(entries.find(one => one.repo === 'all')).toMatchObject({
    left: 2,
    workable: 0,
    waitsOn: 'standard: Release 2.0',
    group: 'waiting',
  })
})

test('the order goes by the steps that can be worked, not by the steps left', () => {
  const { entries } = order({
    standard: [['Release 2.0', 'active'], ['Release 2.1', 'planned']],
    // Four steps left, of which one can be worked now.
    many: [
      ['Phase 1', 'planned'],
      ['Phase 2', 'planned', { repo: 'standard', step: 'Release 2.0' }],
      ['Phase 3', 'planned', { repo: 'standard', step: 'Release 2.0' }],
      ['Phase 4', 'planned', { repo: 'standard', step: 'Release 2.0' }],
    ],
    few: [['Phase 1', 'planned'], ['Phase 2', 'planned']],
  })

  expect(entries.map(one => [one.repo, one.left, one.workable])).toEqual([
    ['many', 4, 1],
    ['standard', 2, 2],
    ['few', 2, 2],
  ])
})

test('a step with several waits is free only when all of them are merged', () => {
  const both = [
    { repo: 'a', step: 'One' },
    { repo: 'b', step: 'Two' },
  ]
  const { entries } = order({
    a: [['One', 'done']],
    b: [['Two', 'planned']],
    c: [['Three', 'planned', both]],
  })

  expect(entries.find(one => one.repo === 'c')).toMatchObject({ left: 1, workable: 0, waitsOn: 'b: Two' })
})

test('the order is do first, then fewest steps left, then waiting, hold and finished', () => {
  const { entries } = order(
    {
      big: [
        ['One', 'planned'],
        ['Two', 'planned'],
        ['Three', 'planned'],
      ],
      finished: [['One', 'done']],
      held: [['One', 'planned']],
      waits: [['One', 'planned', { repo: 'big', step: 'Three' }]],
      small: [['One', 'active']],
      urgent: [
        ['One', 'planned'],
        ['Two', 'planned'],
      ],
    },
    { held: 'hold', urgent: 'first' },
  )

  expect(entries.map(one => one.repo)).toEqual(['urgent', 'small', 'big', 'waits', 'held', 'finished'])
  expect(entries.map(one => one.group)).toEqual(['first', 'auto', 'auto', 'waiting', 'hold', 'finished'])
})

test('ties keep the order of the plan', () => {
  const { entries } = order({
    zeta: [['One', 'planned']],
    alpha: [['One', 'planned']],
    mid: [['One', 'planned']],
  })

  expect(entries.map(one => one.repo)).toEqual(['zeta', 'alpha', 'mid'])
})

test('a finished project stays last whatever its priority', () => {
  const { entries } = order(
    { done: [['One', 'done']], open: [['One', 'planned']] },
    { done: 'first' },
  )

  expect(entries.map(one => one.repo)).toEqual(['open', 'done'])
  expect(entries[1]?.group).toBe('finished')
})

test('each waiting step is named with what it waits for', () => {
  const { stepWaits } = order({
    standard: [['Phase 2', 'active']],
    app: [
      ['Phase 1', 'done'],
      ['Adopt', 'planned', { repo: 'standard', step: 'Phase 2' }],
      ['Release', 'planned', { repo: 'app', step: 'Adopt' }],
      ['Phase 3', 'planned'],
    ],
  })

  expect(stepWaits).toEqual({
    app: { Adopt: 'standard: Phase 2', Release: 'app: Adopt' },
  })
})

test('a wait on an unknown project or step is reported and does not hold the step', () => {
  const { entries, problems } = order({
    app: [
      ['One', 'planned', { repo: 'nowhere', step: 'X' }],
      ['Two', 'planned', { repo: 'other', step: 'Missing' }],
    ],
    other: [['Real', 'planned']],
  })

  expect(entries.find(one => one.repo === 'app')).toMatchObject({ left: 2, waitsOn: null })
  expect(problems).toEqual([
    'app: "One" waits for the unknown project "nowhere"',
    'app: "Two" waits for "Missing", which other does not plan',
  ])
})

test('a step that waits for itself is reported and does not wait', () => {
  const { entries, problems } = order({
    app: [['One', 'planned', { repo: 'app', step: 'One' }]],
  })

  expect(entries[0]).toMatchObject({ left: 1, waitsOn: null })
  expect(problems).toEqual(['app: "One" waits for itself'])
})

test('steps that wait for each other in a circle are reported and none of them waits', () => {
  const { entries, problems } = order({
    a: [['One', 'planned', { repo: 'b', step: 'Two' }]],
    b: [['Two', 'planned', { repo: 'c', step: 'Three' }]],
    c: [['Three', 'planned', { repo: 'a', step: 'One' }]],
    d: [['Four', 'planned', { repo: 'a', step: 'One' }]],
  })

  expect(entries.filter(one => one.repo !== 'd').every(one => one.left === 1)).toBe(true)
  // A step outside the circle that waits for one inside it still waits.
  expect(entries.find(one => one.repo === 'd')).toMatchObject({ left: 1, workable: 0, waitsOn: 'a: One' })
  expect(problems).toEqual([
    'a: "One" is part of a circle of waiting steps',
    'b: "Two" is part of a circle of waiting steps',
    'c: "Three" is part of a circle of waiting steps',
  ])
})

test('a project the classified steps do not cover counts as finished, without throwing', () => {
  const { plan } = world({ app: [['One', 'planned']] })

  expect(queueOf(plan, {}, {}).entries[0]).toMatchObject({ repo: 'app', left: 0, group: 'finished' })
})

// A plan from `world` whose steps named here are its final check.
const withVerify = (projects: Record<string, Short[]>, names: string[], priorities = {}) => {
  const { plan, classified } = world(projects)
  const marked: Plan = {
    ...plan,
    projects: plan.projects.map(project => ({
      ...project,
      steps: project.steps.map(step => (names.includes(step.name) ? { ...step, verify: true } : step)),
    })),
  }

  return queueOf(marked, classified, priorities)
}

test('a final check that is the only open step leaves no work: the plan is finished', () => {
  const { entries } = withVerify(
    {
      checked: [['Phase 1', 'done'], ['Final check', 'planned']],
      busy: [['Phase 1', 'planned'], ['Final check', 'planned']],
      plain: [['Phase 1', 'done'], ['Phase 2', 'planned']],
    },
    ['Final check'],
  )

  expect(entries.map(one => one.repo)).toEqual(['busy', 'plain', 'checked'])
  expect(entries[2]).toMatchObject({ repo: 'checked', group: 'finished', left: 0 })
  expect('isVerified' in (entries[2] ?? {})).toBe(false)
  // Its final check is not counted as work left either while other steps are open.
  expect(entries[0]).toMatchObject({ repo: 'busy', group: 'auto', left: 1 })
  // The user's priority does not take a finished plan out of the finished group.
  const first = withVerify({ checked: [['Phase 1', 'done'], ['Final check', 'active']] }, ['Final check'], {
    checked: 'first',
  })
  expect(first.entries[0]).toMatchObject({ group: 'finished', left: 0 })
})

test('a plan whose final check is done too is verified; one with another step open is not', () => {
  const { entries } = withVerify(
    {
      verified: [['Phase 1', 'done'], ['Final check', 'done']],
      early: [['Phase 1', 'planned'], ['Final check', 'done']],
    },
    ['Final check'],
  )

  expect(entries.find(one => one.repo === 'verified')).toMatchObject({ group: 'finished', left: 0, isVerified: true })
  expect(entries.find(one => one.repo === 'early')).toMatchObject({ group: 'auto', left: 1 })
  expect('isVerified' in (entries.find(one => one.repo === 'early') ?? {})).toBe(false)
})

test('a plan without a final check is never verified, however complete', () => {
  const { entries } = order({ done: [['One', 'done']] })

  expect(entries[0]).toMatchObject({ group: 'finished', left: 0 })
  expect('isVerified' in (entries[0] ?? {})).toBe(false)
})

test('a second final check, or one that is not the last step, is reported', () => {
  const { problems } = withVerify(
    {
      twice: [['Check A', 'planned'], ['Check B', 'planned']],
      early: [['Final check', 'planned'], ['Phase 2', 'planned']],
    },
    ['Check A', 'Check B', 'Final check'],
  )

  expect(problems).toEqual([
    'twice: more than one step is marked verify ("Check A", "Check B")',
    'early: the verify step "Final check" is not the last step',
  ])
})

test('the next open step decides: while it waits, the project waits, also with later steps left', () => {
  const projects = (standard: StepState): Record<string, Short[]> => ({
    standard: [['Release 2.0', standard]],
    app: [
      ['Phase 1', 'done'],
      ['Phase 2', 'planned', { repo: 'standard', step: 'Release 2.0' }],
      ['Phase 3', 'planned'],
      ['Phase 4', 'planned'],
    ],
    // Only a later step waits: the next one can be worked now.
    tool: [
      ['Phase 1', 'planned'],
      ['Phase 2', 'planned', { repo: 'standard', step: 'Release 2.0' }],
    ],
  })
  const waiting = order(projects('active')).entries

  expect(waiting.find(one => one.repo === 'app')).toEqual({
    repo: 'app',
    priority: 'auto',
    group: 'waiting',
    left: 3,
    workable: 2,
    waitsOn: 'standard: Release 2.0',
    isNextWaiting: true,
  })
  expect(waiting.find(one => one.repo === 'tool')).toMatchObject({ group: 'auto', left: 2, workable: 1, waitsOn: 'standard: Release 2.0' })
  expect('isNextWaiting' in (waiting.find(one => one.repo === 'tool') ?? {})).toBe(false)
  // Waiting projects go after those that can be worked.
  expect(waiting.map(one => one.repo)).toEqual(['standard', 'tool', 'app'])
  // Once the step is merged the wait is gone, with nobody reporting anything.
  const free = order(projects('done')).entries.find(one => one.repo === 'app')
  expect(free).toEqual({ repo: 'app', priority: 'auto', group: 'auto', left: 3, workable: 3, waitsOn: null })
})

test('the next step does not decide for a project with an open pull request, or by a wait that is not certain', () => {
  const { plan, classified } = world({
    standard: [['Release 2.0', 'active']],
    app: [
      ['Phase 2', 'planned', { repo: 'standard', step: 'Release 2.0' }],
      ['Phase 3', 'planned'],
    ],
  })

  // Its pull request decides what the card says.
  const withPr = queueOf(plan, classified, {}, new Set(), new Set(['app'])).entries.find(one => one.repo === 'app')
  expect(withPr).toMatchObject({ group: 'auto', left: 2, workable: 1, waitsOn: 'standard: Release 2.0' })
  expect('isNextWaiting' in (withPr ?? {})).toBe(false)
  // Whether the step it waits for is merged is not known.
  const unsure = queueOf(plan, classified, {}, new Set(['standard'])).entries.find(one => one.repo === 'app')
  expect(unsure).toMatchObject({ group: 'auto', left: 2, workable: 1, isWaitUnsure: true })
  expect('isNextWaiting' in (unsure ?? {})).toBe(false)
})

test('a next step that waits for certain outweighs a later wait that is not', () => {
  const { plan, classified } = world({
    standard: [['Release 2.0', 'active']],
    later: [['Core', 'planned']],
    app: [
      ['Phase 2', 'planned', { repo: 'standard', step: 'Release 2.0' }],
      ['Phase 3', 'planned', { repo: 'later', step: 'Core' }],
    ],
  })
  const app = queueOf(plan, classified, {}, new Set(['later'])).entries.find(one => one.repo === 'app')

  expect(app).toMatchObject({ group: 'waiting', left: 2, workable: 0, waitsOn: 'standard: Release 2.0' })
  expect('isWaitUnsure' in (app ?? {})).toBe(false)
})
