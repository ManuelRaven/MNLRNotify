import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const script = fileURLToPath(new URL('./plan-nightly-release.mjs', import.meta.url))

function repository(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'notify-release-'))
  t.after(() => rmSync(cwd, { force: true, recursive: true }))
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const write = (name, value) => writeFileSync(join(cwd, name), value)
  const run = (releases = 'v0.2.4') => spawnSync(process.execPath, [script, releases], { cwd, encoding: 'utf8' })
  const plan = (releases) => {
    const result = run(releases)
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout)
  }

  git('init', '-qb', 'main')
  git('config', 'user.name', 'Release Planner Test')
  git('config', 'user.email', 'test@example.invalid')
  write('package.json', '{"version":"0.2.4"}')
  git('add', 'package.json')
  git('commit', '-qm', 'Published release')
  git('tag', 'v0.2.4')
  return { git, write, plan, run }
}

test('skips an equal tree even when HEAD contains a later empty commit', t => {
  const { git, plan } = repository(t)
  git('commit', '--allow-empty', '-qm', 'Empty commit')
  assert.equal(plan().action, 'skip')
})

test('plans a patch for documentation changes and ignores prerelease entries', t => {
  const { git, write, plan } = repository(t)
  write('README.md', 'Changed')
  git('add', 'README.md')
  git('commit', '-qm', 'Docs')
  assert.deepEqual(plan('v0.2.5-rc.1\nv0.2.4'), { action: 'prepare', base: git('rev-parse', 'HEAD'), tag: 'v0.2.5' })
})

test('resumes the annotated nightly tag when newer work lands on the default branch', t => {
  const { git, write, plan } = repository(t)
  write('README.md', 'First change')
  git('add', 'README.md')
  git('commit', '-qm', 'Before release')
  const source = git('rev-parse', 'HEAD')
  write('package.json', '{"version":"0.2.5"}')
  git('commit', '-qam', 'Nightly version bump')
  const release = git('rev-parse', 'HEAD')
  git('tag', '-a', 'v0.2.5', '-m', 'MNLRNotify nightly release from ' + source)
  write('README.md', 'Second change')
  git('commit', '-qam', 'Concurrent work')
  assert.deepEqual(plan(), { action: 'resume', base: release, tag: 'v0.2.5' })
  assert.equal(plan('v0.2.4\nv0.2.5').tag, 'v0.2.6')
})

test('leaves a manual release tag and an unpublished manual version bump alone', t => {
  const { git, write, run } = repository(t)
  write('package.json', '{"version":"0.2.5"}')
  git('commit', '-qam', 'Manual version bump')
  assert.match(run().stderr, /Complete the manual version change/)
  git('tag', 'v0.2.5')
  assert.match(run().stderr, /not an unfinished nightly release/)
})
