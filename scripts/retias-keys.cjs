// Run with Node 20.12+ on the machine holding the original RETIAS folders.
// Default mode only checks local files. --upload needs a signed-in Supabase CLI.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { parseEnv } = require('node:util')

const project = 'ygvqhvqplgljrksquwsr'
const keys = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'DEEPGRAM_API_KEY']
const desktop = path.join(os.homedir(), 'RETIAS', '.env')
const web = path.join(os.homedir(), 'RETIAS-Web', '.env.local')

function inspectFile(file) {
  const found = fs.existsSync(file) && fs.statSync(file).isFile()
  console.log(found ? 'Found' : 'Missing', file)
  return found
}

function upload(values) {
  const localCli = path.join(os.homedir(), 'supabase-cli', 'supabase.exe')
  const cli = process.platform === 'win32' && fs.existsSync(localCli) ? localCli : 'supabase'
  const help = spawnSync(cli, ['secrets', 'set', '--help'], { encoding: 'utf8' })
  if (help.status !== 0) throw new Error('Install the Supabase CLI and run supabase login first.')
  const target = help.stdout.includes('--remote') ? ['--remote=' + project] : ['--project-ref', project]
  const run = args => {
    const result = spawnSync(cli, ['secrets', ...args, ...target], { encoding: 'utf8' })
    if (result.status !== 0) throw new Error('Supabase CLI failed. Check login and project access.')
    return result.stdout
  }
  function configuredNames() {
    const list = JSON.parse(run(['list', '-o', 'json']))
    if (!Array.isArray(list) || list.some(item => !item.name)) throw new Error('Unexpected secret list.')
    return new Set(list.map(item => item.name))
  }
  const existing = configuredNames()
  const missing = Object.keys(values).filter(name => !existing.has(name))
  if (!missing.length) {
    console.log('No new provider keys to add.')
    return
  }
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'retias-secrets-'))
  const file = path.join(temp, '.env')
  try {
    fs.writeFileSync(file, missing.map(name => name + '=' + values[name]).join('\n'), {
      flag: 'wx', mode: 0o600,
    })
    run(['set', '--env-file', file])
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
  const saved = configuredNames()
  if (missing.some(name => !saved.has(name))) throw new Error('Some keys could not be verified in Supabase.')
  console.log('Added and verified in RETIAS Supabase', missing.join(', '))
}

function main() {
  const hasDesktop = inspectFile(desktop)
  inspectFile(web)
  if (!hasDesktop) return
  if (!parseEnv) throw new Error('Use Node.js 20.12+ or 22+ to check the provider keys.')
  const env = parseEnv(fs.readFileSync(desktop, 'utf8'))
  const values = {}
  for (const name of keys) {
    const value = env[name]?.trim()
    if (value && !/^your_|placeholder/i.test(value) && /^[A-Za-z0-9_.+=/-]+$/.test(value)) {
      values[name] = value
    }
    console.log(name, values[name] ? 'present' : 'missing or invalid')
  }
  if (process.argv[2] === '--upload' && Object.keys(values).length) upload(values)
}

try {
  main()
} catch (error) {
  console.error(error.code || error instanceof SyntaxError ? 'Check file access, format and CLI configuration.' : error.message)
  process.exitCode = 1
}
