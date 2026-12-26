#!/usr/bin/env node
require('dotenv').config()
const { execSync } = require('child_process')
const https = require('https')

const token = process.env.GH_TOKEN
const owner = '3andahalfman'
const repo = 'RETIAS'
const version = require('../package.json').version
const outputDir = `release-v${version.replace(/\./g, '')}`

async function checkPublishSettings() {
  if (!token) throw new Error('Set GH_TOKEN for the RETIAS repository before publishing.')
  for (const key of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']) {
    if (!process.env[key]?.trim() || process.env[key].startsWith('your_')) {
      throw new Error(`Missing ${key}. Configure Google sign-in before publishing.`)
    }
  }
  const repository = await apiRequest('GET', `/repos/${owner}/${repo}`)
  if (repository.permissions?.push === false) throw new Error('GitHub account lacks repository write access.')
}

function buildAndUpload() {
  // Use a versioned output dir so stale win-unpacked locks in release/ do not block builds.
  const builderArgs = [
    '--win',
    '--publish always',
    `--config.directories.output=${outputDir}`,
  ].join(' ')
  execSync(`node_modules\\.bin\\electron-builder.cmd ${builderArgs}`, {
    stdio: 'inherit',
    env: process.env,
  })
}

// Generate release notes from git log since last tag
function getReleaseNotes() {
  try {
    const lastTag = execSync('git describe --tags --abbrev=0 HEAD^', { encoding: 'utf-8' }).trim()
    const log = execSync(
      `git log ${lastTag}..HEAD --pretty=format:"- %s" --no-merges`,
      { encoding: 'utf-8' }
    ).trim()
    return log || '- Minor improvements and bug fixes'
  } catch {
    // No previous tag — use last 10 commits
    try {
      const log = execSync(
        'git log --pretty=format:"- %s" --no-merges -10',
        { encoding: 'utf-8' }
      ).trim()
      return log || '- Initial release'
    } catch {
      return '- See commit history for changes'
    }
  }
}

function apiRequest(method, path, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null
    const req = https.request(
      {
        hostname: 'api.github.com',
        path,
        method,
        headers: {
          'User-Agent': 'retias-publish',
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}),
        },
      },
      (res) => {
        let d = ''
        res.on('data', (c) => (d += c))
        res.on('error', reject)
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`GitHub ${method} ${path} failed (HTTP ${res.statusCode})`))
            return
          }
          try {
            resolve(JSON.parse(d))
          } catch {
            reject(new Error(`GitHub returned invalid JSON for ${method} ${path}`))
          }
        })
      }
    )
    req.on('error', reject)
    if (data) req.write(data)
    req.end()
  })
}

async function publishRelease() {
  // Find the draft release for this version
  const releases = await apiRequest('GET', `/repos/${owner}/${repo}/releases?per_page=10`)
  const draft = releases.find((r) => r.tag_name === `v${version}` && r.draft)

  if (!draft) {
    console.error(`[publish] Could not find draft release for v${version}`)
    process.exit(1)
  }

  for (const name of ['RETIAS-Setup.exe', 'latest.yml']) {
    if (!draft.assets?.some(asset => asset.name === name && asset.state === 'uploaded' && asset.size > 0)) {
      throw new Error(`Missing or incomplete release asset: ${name}`)
    }
  }

  const notes = getReleaseNotes()
  console.log(`\n[publish] Release notes for v${version}:\n${notes}\n`)

  const updated = await apiRequest('PATCH', `/repos/${owner}/${repo}/releases/${draft.id}`, {
    draft: false,
    make_latest: 'true',
    body: `## What's new in v${version}\n\n${notes}\n`,
  })

  if (updated.draft !== false || !updated.published_at || !updated.html_url) {
    throw new Error('GitHub did not confirm publication.')
  }

  console.log(`[publish] ✅ v${version} published — ${updated.html_url}`)
}

async function main() {
  await checkPublishSettings()
  buildAndUpload()
  await publishRelease()
}

main().catch((err) => {
  console.error('[publish] Failed to publish release:', err.message)
  process.exit(1)
})
