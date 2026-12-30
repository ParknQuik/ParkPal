import { readFileSync, writeFileSync } from 'node:fs'

const [apiBaseUrl, templatePath, outputPath] = process.argv.slice(2)
if (!apiBaseUrl || !templatePath || !outputPath) {
  throw new Error('API base URL, template path, and output path are required')
}

const apiUrl = new URL(apiBaseUrl)
if (apiUrl.protocol !== 'https:' || apiUrl.username || apiUrl.password || apiUrl.port) {
  throw new Error('API base URL must be an HTTPS origin without credentials or a custom port')
}

const template = readFileSync(templatePath, 'utf8')
const marker = '__VITE_API_ORIGIN__'
if (template.split(marker).length !== 2) {
  throw new Error('CSP template must contain exactly one API origin marker')
}
writeFileSync(outputPath, template.replace(marker, apiUrl.origin))
