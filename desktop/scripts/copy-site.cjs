// Builds the website (frontend/) and copies it into desktop/site, which the app serves.
const { execSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const frontend = path.join(__dirname, '..', '..', 'frontend')
const site = path.join(__dirname, '..', 'site')
const run = (cmd, cwd) => execSync(cmd, { cwd, stdio: 'inherit', shell: true })

if (!fs.existsSync(path.join(frontend, 'node_modules'))) run('npm install', frontend)
run('npm run build', frontend)
fs.rmSync(site, { recursive: true, force: true })
fs.cpSync(path.join(frontend, 'dist'), site, { recursive: true })
console.log('desktop: site copied')
