import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The script CI runs to name each support-bot image (ci.yml, build-support).
const SCRIPT = fileURLToPath(new URL('../../../.github/scripts/release-version.sh', import.meta.url))

const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function run(cmd: string[], cwd: string, env: Record<string, string> = {}): string {
  const res = Bun.spawnSync(cmd, { cwd, env: { ...process.env, ...env } })
  if (res.exitCode !== 0) throw new Error(`${cmd.join(' ')}: ${res.stderr.toString()}`)
  return res.stdout.toString().trim()
}

/** A repo whose main line has one commit per date, committed at that date. */
function repo(dates: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'release-version-'))
  dirs.push(dir)
  run(['git', 'init', '-q', '-b', 'main'], dir)
  for (const date of dates) commit(dir, date)
  return dir
}

function commit(dir: string, date: string, message = date): void {
  run(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', message], dir, {
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  })
}

const version = (dir: string, rev = 'HEAD') => run(['bash', SCRIPT, rev], dir)

describe('release version', () => {
  it('is YEAR.WEEK.N: the ISO week, then which merge to main it is that week', () => {
    // Week 49 of 2026 ends Sunday 6 December; week 50 starts Monday the 7th.
    const dir = repo(['2026-12-04T12:00:00Z', '2026-12-06T23:59:59Z', '2026-12-07T00:00:00Z', '2026-12-11T09:00:00Z'])
    expect(version(dir)).toBe('2026.50.2')
    expect(version(dir, 'HEAD~1')).toBe('2026.50.1')
    expect(version(dir, 'HEAD~2')).toBe('2026.49.2')
  })

  it('reads the week in UTC, whatever offset the commit carries', () => {
    // 00:30 on Monday in Amsterdam is still Sunday in UTC.
    const dir = repo(['2026-12-05T12:00:00Z', '2026-12-07T00:30:00+01:00'])
    expect(version(dir)).toBe('2026.49.2')
  })

  it('writes the week without a leading zero, and takes the ISO year', () => {
    expect(version(repo(['2027-01-12T12:00:00Z']))).toBe('2027.2.1')
    // Thursday 31 December 2026 belongs to ISO week 53 of 2026; Monday
    // 4 January 2027 opens week 1 of 2027.
    expect(version(repo(['2026-12-31T12:00:00Z']))).toBe('2026.53.1')
    expect(version(repo(['2026-12-31T12:00:00Z', '2027-01-04T08:00:00Z']))).toBe('2027.1.1')
  })

  it('counts merges to main, not the commits inside a merged branch', () => {
    const dir = repo(['2026-12-07T09:00:00Z'])
    run(['git', 'checkout', '-q', '-b', 'feature'], dir)
    commit(dir, '2026-12-08T09:00:00Z', 'work')
    commit(dir, '2026-12-08T10:00:00Z', 'more work')
    run(['git', 'checkout', '-q', 'main'], dir)
    run(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-ff', '-m', 'merge', 'feature'], dir, {
      GIT_AUTHOR_DATE: '2026-12-08T11:00:00Z',
      GIT_COMMITTER_DATE: '2026-12-08T11:00:00Z',
    })
    expect(version(dir)).toBe('2026.50.2')
  })

  it('refuses a shallow clone, which would count too few', () => {
    const source = repo(['2026-12-07T09:00:00Z', '2026-12-08T09:00:00Z'])
    const shallow = mkdtempSync(join(tmpdir(), 'release-version-shallow-'))
    dirs.push(shallow)
    run(['git', 'clone', '-q', '--depth', '1', `file://${source}`, shallow], tmpdir())
    expect(() => version(shallow)).toThrow(/shallow clone/)
  })
})
