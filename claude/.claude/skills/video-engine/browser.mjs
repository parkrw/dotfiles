import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'

// The skill lives outside any project, so resolve Playwright from the caller's tree first
// to match the browser build that project already installed.
function loadChromium() {
  const fromCwd = createRequire(join(process.cwd(), 'noop.js'))
  for (const id of ['@playwright/test', 'playwright', 'playwright-core']) {
    try {
      return fromCwd(id).chromium
    } catch {}
  }
  try {
    const globalRoot = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim()
    const fromCli = createRequire(join(globalRoot, '@playwright/cli/noop.js'))
    return fromCli('playwright-core').chromium
  } catch {}
  console.error('Playwright not found: run from a project with @playwright/test installed, or npm i -g @playwright/cli')
  process.exit(2)
}

// A Playwright newer than the downloaded browser builds can still drive the installed Chrome.
export async function launch() {
  const chromium = loadChromium()
  try {
    return await chromium.launch()
  } catch (e) {
    if (!/Executable doesn't exist/.test(e.message)) throw e
    return chromium.launch({ channel: 'chrome' })
  }
}
