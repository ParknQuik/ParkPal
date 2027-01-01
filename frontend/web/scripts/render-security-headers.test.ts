import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const script = join(process.cwd(), 'scripts/render-security-headers.mjs')
const template = join(process.cwd(), 'security-headers.conf')

describe('web CSP image rendering', () => {
  it('allows only the selected tagged API origin and removes the template marker', () => {
    const directory = mkdtempSync(join(tmpdir(), 'parkpal-csp-'))
    try {
      const output = join(directory, 'headers.conf')
      const origin = 'https://connection-abc123---parkpal-backend-dev-cxntrkjjmq-as.a.run.app'
      execFileSync(process.execPath, [script, `${origin}/api/v1`, template, output])
      const headers = readFileSync(output, 'utf8')
      expect(headers).toContain(`connect-src 'self' https://api.parkpal.com https://parkpal-backend-dev-cxntrkjjmq-as.a.run.app ${origin} `)
      expect(headers).not.toContain('__VITE_API_ORIGIN__')
      const imageSources = headers.match(/img-src ([^;]+)/)?.[1].split(/\s+/)
      expect(imageSources).toContain('blob:')
      expect(headers.match(/script-src ([^;]+)/)?.[1].split(/\s+/)).not.toContain('blob:')
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('rejects an insecure API base before generating a header', () => {
    const directory = mkdtempSync(join(tmpdir(), 'parkpal-csp-'))
    try {
      expect(() => execFileSync(process.execPath, [script, 'http://example.com/api/v1', template, join(directory, 'headers.conf')], { stdio: 'pipe' })).toThrow()
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
