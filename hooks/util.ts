// Small things several hooks share.

// A plain object: not null, and not a list.
export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

// The longest answer the dashboard takes to a decision, and to a step of
// hand work (about 40 lines of terminal output). The page's answer boxes
// take the same (server/page.html); server/limits.test.mjs checks that
// they agree.
export const MAX_ANSWER = 2000
export const MAX_STEP_ANSWER = 4000

// A line of tasks that run one at a time, in the order they were handed in.
// Each call gives the task's own promise; a task that fails rejects it and
// does not stop the tasks after it.
export const serially = (): (<T>(task: () => Promise<T>) => Promise<T>) => {
  let last: Promise<unknown> = Promise.resolve()

  return task => {
    const work = last.then(task)
    last = work.catch(() => {})

    return work
  }
}
