import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'

const versionPattern = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const tagMarker = 'MNLRNotify nightly release from '

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim()
}

function version(tag) {
  return versionPattern.exec(tag)?.slice(1).map(BigInt)
}

function compareVersions(a, b) {
  const left = version(a)
  const right = version(b)
  for (const [index, part] of left.entries()) {
    if (part > right[index]) return -1
    if (part < right[index]) return 1
  }
  return 0
}

function isAncestor(base, head) {
  const { status, error, stderr } = spawnSync('git', ['merge-base', '--is-ancestor', base, head], { encoding: 'utf8' })
  if (error) throw error
  if (status !== 0 && status !== 1) throw new Error(stderr || 'Could not compare release ancestry')
  return status === 0
}

function packageVersion(ref) {
  return JSON.parse(git('show', ref + ':package.json')).version
}

const previous = (process.argv[2] ?? '').split(/\s+/).filter(tag => versionPattern.test(tag)).sort(compareVersions)[0]
if (!previous) throw new Error('No published stable GitHub release found')

const previousCommit = git('rev-parse', 'refs/tags/' + previous + '^{commit}')
const head = git('rev-parse', 'HEAD')
if (!isAncestor(previousCommit, head)) {
  throw new Error('Published release ' + previous + ' is not in the default branch history')
}

const [major, minor, patch] = version(previous)
const tag = 'v' + [major, minor, patch + 1n].join('.')
const nextVersion = tag.slice(1)
let action = 'prepare'
let base = head

if (git('tag', '--list', tag)) {
  const tagged = git('rev-parse', 'refs/tags/' + tag + '^{commit}')
  const source = git('rev-parse', tagged + '^')
  const subject = git('tag', '--list', tag, '--format=%(contents:subject)')
  if (
    subject !== tagMarker + source ||
    !isAncestor(previousCommit, source) ||
    !isAncestor(tagged, head) ||
    packageVersion(tagged) !== nextVersion
  ) {
    throw new Error('Tag ' + tag + ' is not an unfinished nightly release. Use the existing manual tag workflow for manual releases.')
  }
  action = 'resume'
  base = tagged
} else if (git('rev-parse', previousCommit + '^{tree}') === git('rev-parse', head + '^{tree}')) {
  action = 'skip'
} else if (packageVersion(head) !== previous.slice(1)) {
  throw new Error('The default-branch version differs from ' + previous + '. Complete the manual version change before the nightly release.')
}

const plan = { action, base, tag }
console.log(JSON.stringify(plan))
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(plan).map(([key, value]) => key + '=' + value).join('\n') + '\n')
}
