import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const failures = []
let checks = 0

function read(relativePath) {
  try {
    return readFileSync(path.join(root, relativePath), 'utf8')
  } catch (error) {
    failures.push(`${relativePath}: cannot read (${error.message})`)
    return ''
  }
}

function expect(relativePath, pattern, description) {
  checks++
  const content = read(relativePath)
  if (content && !pattern.test(content)) {
    failures.push(`${relativePath}: ${description} (expected ${pattern})`)
  }
}

function expectAbsent(relativePath, pattern, description) {
  checks++
  const content = read(relativePath)
  if (content && pattern.test(content)) {
    failures.push(`${relativePath}: ${description} (unexpected ${pattern})`)
  }
}

// Skills are enabled by default for every agent; upstream's local-agent-only fallback must stay gone.
expect(
  'src/main/data/services/AgentGlobalSkillService.ts',
  /isEnabled:\s*enabledMap\.get\(s\.id\)\s*\?\?\s*true/,
  'all skills default to enabled'
)
expectAbsent('src/main/data/services/AgentGlobalSkillService.ts', /\bisLocalAgent\b/, 'upstream local-agent default')
expect(
  'src/main/ai/skills/__tests__/SkillService.test.ts',
  /every skill when agentId has no skill rows/,
  'fork skill test'
)

// Offline-by-default automatic network and all of its call-site guards.
expect(
  'src/shared/data/preference/preferenceSchemas.ts',
  /'app\.network\.automatic_requests\.enabled':\s*false/,
  'default off'
)
expect('src/main/utils/automaticNetwork.ts', /CHERRY_STUDIO_AUTOMATIC_NETWORK/, 'runtime env override')
expect('src/main/utils/automaticNetwork.ts', /MAIN_VITE_AUTOMATIC_NETWORK/, 'build-time env override')
expect('src/main/services/analytics/config.ts', /isAutomaticNetworkAllowed\(\)/, 'analytics offline gate')
for (const file of [
  'src/main/services/AppUpdaterService.ts',
  'src/main/services/ProviderRegistryUpdaterService.ts',
  'src/main/services/RegionService.ts',
  'src/main/services/errorReporting/sentry.ts'
]) {
  expect(file, /isAutomaticNetworkAllowed\(\)/, 'offline gate')
}
expect(
  'tests/__mocks__/main/PreferenceService.ts',
  /'app\.network\.automatic_requests\.enabled':\s*true/,
  'test mock opt-in'
)

// CI / release workflow deviations.
expect(
  'scripts/validation/plan.mjs',
  /ABANDONED_RUNNER_GROUPS\s*=\s*new Set\(\['platform'\]\)/,
  'abandoned platform runner'
)
expect(
  '.github/workflows/release-target.yml',
  /runs-on:\s*\$\{\{\s*fromJSON\(inputs\.target\)\.os\s*\}\}/,
  'hosted runner'
)
expectAbsent('.github/workflows/release-target.yml', /WIN_SIGN:\s*true/, 'self-hosted signing')
expect('.github/workflows/ci.yml', /FEISHU_WEBHOOK_URL is not configured/, 'missing Feishu secret skip')
expect('README.md', /\.\/README\.zh-CN\.md/, 'Chinese README entry')

// Guard the fork-owned Desktop Packages workflow against upstream removing scripts it calls.
checks++
for (const match of read('.github/workflows/desktop-packages.yml').matchAll(
  /scripts\/[A-Za-z0-9._/-]+\.(?:js|mjs|cjs)\b/g
)) {
  const scriptPath = match[0]
  if (!existsSync(path.join(root, scriptPath))) {
    failures.push(`.github/workflows/desktop-packages.yml: missing script ${scriptPath}`)
  }
}

// Linux packaging deviations (Kylin glibc floor).
expect(
  'scripts/packaging/before-pack.js',
  /const modulesUnavailableOnLinux = \['selection-hook'\]/,
  'Kylin module exclusion'
)
expect(
  'scripts/__tests__/package-contents.test.ts',
  /matchesTarget && platform !== 'linux'/,
  'selection-hook Linux assertion'
)
expect('native/external-app/build.cjs', /LINUX_GLIBC_BASELINE = '2\.31'/, 'external-app glibc floor')
expect(
  'scripts/packaging/before-pack.js',
  /!\*\*\/node_modules\/@cursor\/sdk-linux-\*\/bin\/cursorsandbox/,
  'cursor sandbox glibc exclusion'
)
expect(
  'scripts/packaging/before-pack.js',
  /!\$\{MXC_BIN_DIR\}\/\*\/\{libmxc_ffi\.so,lxc-exec\}/,
  'mxc linux glibc exclusion'
)
expect(
  'src/main/ai/mcp/servers/__tests__/agentConfigTools.integration.test.ts',
  /upsertJoin\('target', USER_SKILL, false\)/,
  'fork-safe skill approval test'
)
expect(
  'src/main/services/remoteAccess/__tests__/agentControls.test.ts',
  /agentId: 'agent-builtin', skillId: 'skill-1', isEnabled: false/,
  'fork-safe remote agent skill test'
)
expect(
  'packages/file-preview/src/__tests__/PreviewOptions.test.tsx',
  /await waitFor\(\(\) => expect\(screen\.getByTestId\('docx-preview-zoom-value'\)\)\.toHaveTextContent\('38%'\)\)/,
  'fit-width effect settling assertion'
)

checks++
const envLines = read('.env.example').split(/\r?\n/)
const seenEnvLines = new Map()
for (const [index, line] of envLines.entries()) {
  if (!/^\s*#?\s*[A-Z][A-Z0-9_]*\s*=/.test(line)) continue
  const trimmed = line.trim()
  if (seenEnvLines.has(trimmed)) {
    failures.push(`.env.example: duplicate entry on lines ${seenEnvLines.get(trimmed)} and ${index + 1}`)
  }
  seenEnvLines.set(trimmed, index + 1)
}

checks++
try {
  const unmerged = execFileSync('git', ['diff', '--name-only', '--diff-filter=U'], {
    cwd: root,
    encoding: 'utf8'
  }).trim()
  if (unmerged) failures.push(`unmerged paths:\n${unmerged}`)
} catch (error) {
  failures.push(`git unmerged check failed: ${error.message}`)
}

if (failures.length > 0) {
  console.error(`FAILED: ${failures.length} problem(s) found`)
  for (const failure of failures) console.error(` - ${failure}`)
  process.exitCode = 1
} else {
  console.log(`PASS: ${checks} fork-customization checks`)
}
