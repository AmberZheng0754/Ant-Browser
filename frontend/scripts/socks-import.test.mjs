import test from 'node:test'
import assert from 'node:assert/strict'
import { buildDirectImportCandidatesFromText, parseDirectProxyURL } from '../src/modules/browser/pages/proxyPool/helpers.direct.ts'

test('SOCKS share links keep the complete password and URL-decoded label', () => {
  const user = 'demo_user'
  const pass = '=a:b@c/#%?中文'
  const bytes = Buffer.from(user + ':' + pass)
  for (const token of [bytes.toString('base64'), bytes.toString('base64url'), encodeURIComponent(bytes.toString('base64'))]) {
    const link = 'socks://' + token + '@proxy.example:8001#Test-%E7%BE%8E%E5%9B%BD%20ISP'
    const { candidates } = buildDirectImportCandidatesFromText(link)
    assert.equal(candidates[0].proxyName, 'Test-美国 ISP')
    const parsed = parseDirectProxyURL(candidates[0].proxyConfig)
    assert.equal(parsed.username, user)
    assert.equal(parsed.password, pass)
    assert.equal(parsed.server, 'proxy.example')
    assert.equal(parsed.port, '8001')
  }
})

test('escaped scheme and unpadded Base64 work in batch and JSON imports', () => {
  const token = Buffer.from('sample:=password').toString('base64').replace(/=+$/, '')
  const link = 'socks\\://' + token + '@proxy.example:8001#Sample'
  const { candidates } = buildDirectImportCandidatesFromText(link + '\nhttp://plain:pass@example.org:8080')
  assert.equal(candidates.length, 2)
  assert.equal(parseDirectProxyURL(candidates[0].proxyConfig).password, '=password')
  const named = buildDirectImportCandidatesFromText(JSON.stringify({ url: link, name: 'Override' }))
  assert.equal(named.candidates[0].proxyName, 'Override')
})

test('plain credentials, username-only and anonymous proxies keep existing behavior', () => {
  const token = Buffer.from('sample:password').toString('base64url')
  const plain = parseDirectProxyURL('socks5://' + token + ':p%40ss@example.org:8001')
  assert.equal(plain.username, token)
  assert.equal(plain.password, 'p@ss')
  assert.equal(parseDirectProxyURL('http://' + token + '@example.org:8080').username, token)
  assert.equal(parseDirectProxyURL('socks5://demo@example.org:8001').username, 'demo')
  assert.equal(parseDirectProxyURL('socks5://example.org:8001').password, '')
})
