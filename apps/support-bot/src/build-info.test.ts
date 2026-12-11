import { describe, expect, it } from 'bun:test'
import { buildInfo } from './build-info'

describe('build info', () => {
  it('names the version, the commit and its date in UTC', () => {
    const info = buildInfo(
      { GIT_SHA: 'D71072A204E605DE78E6E475C93EC666C810EE1B', GIT_COMMIT_DATE: '2026-12-09T22:02:42+01:00' },
      '0.1.0',
    )
    expect(info).toEqual({
      service: 'OpenBookings support bot',
      version: '0.1.0',
      commit: 'd71072a204e605de78e6e475c93ec666c810ee1b',
      commitDate: '2026-12-09T21:02:42.000Z',
    })
  })

  it('reports null for what a local run does not know', () => {
    expect(buildInfo({}, '0.1.0')).toMatchObject({ commit: null, commitDate: null })
    expect(buildInfo({ GIT_SHA: 'not-a-sha', GIT_COMMIT_DATE: 'not a date' }, '0.1.0')).toMatchObject({
      commit: null,
      commitDate: null,
    })
  })

  it('reads the version from the root package.json', () => {
    expect(buildInfo({}).version).toMatch(/^\d+\.\d+\.\d+/)
  })
})
