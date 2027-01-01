import { describe, expect, it } from 'bun:test'
import { POLICY_VERSIONS } from '@openbookings/pricing'
import { buildInfo } from './build-info'

describe('build info', () => {
  it('names the release version, the commit and its date in UTC', () => {
    const info = buildInfo({
      RELEASE_VERSION: '2026.50.17',
      GIT_SHA: 'D71072A204E605DE78E6E475C93EC666C810EE1B',
      GIT_COMMIT_DATE: '2026-12-09T22:02:42+01:00',
    })
    expect(info).toEqual({
      service: 'OpenBookings support bot',
      version: '2026.50.17',
      commit: 'd71072a204e605de78e6e475c93ec666c810ee1b',
      commitDate: '2026-12-09T21:02:42.000Z',
      policyVersions: POLICY_VERSIONS,
      legalFromDatabase: [],
    })
  })

  it('reports null for what a local run does not know', () => {
    expect(buildInfo({}).policyVersions).toEqual([...POLICY_VERSIONS])
    expect(buildInfo({})).toMatchObject({ version: null, commit: null, commitDate: null })
    expect(buildInfo({ RELEASE_VERSION: 'dev', GIT_SHA: 'not-a-sha', GIT_COMMIT_DATE: 'not a date' })).toMatchObject({
      version: null,
      commit: null,
      commitDate: null,
    })
  })

  it('takes only YEAR.WEEK.N, the week without a leading zero', () => {
    for (const ok of ['2026.1.1', '2026.50.23', '2026.53.4']) expect(buildInfo({ RELEASE_VERSION: ok }).version).toBe(ok)
    for (const bad of ['2026.02.1', '2026.54.1', '2026.50.0', '0.1.0', '2026.50'])
      expect(buildInfo({ RELEASE_VERSION: bad }).version).toBeNull()
  })
})
