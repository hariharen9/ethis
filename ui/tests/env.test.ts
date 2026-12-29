import { expect, test } from 'vitest'
import { appendEnvPair, deleteEnvEntry, editEnvValue, isEnvFile, isSecretKey, parseEnv, type EnvPair } from '../src/core/env'

const apply = (text: string, c: { from: number; to: number; insert: string }) => text.slice(0, c.from) + c.insert + text.slice(c.to)

test('detects env, ini, and properties filenames', () => {
  expect(isEnvFile('.env')).toBe(true)
  expect(isEnvFile('.env.local')).toBe(true)
  expect(isEnvFile('.env.production')).toBe(true)
  expect(isEnvFile('app.ini')).toBe(true)
  expect(isEnvFile('config.properties')).toBe(true)
  expect(isEnvFile('main.go')).toBe(false)
})

test('classifies secret keys accurately', () => {
  expect(isSecretKey('API_KEY')).toBe(true)
  expect(isSecretKey('GITHUB_TOKEN')).toBe(true)
  expect(isSecretKey('DB_PASSWORD')).toBe(true)
  expect(isSecretKey('SESSION_SECRET')).toBe(true)
  expect(isSecretKey('PORT')).toBe(false)
  expect(isSecretKey('NODE_ENV')).toBe(false)
})

test('editing one value preserves comments, quotes, spacing, and untouched lines', () => {
  const text = '# App config\nPORT = 3000 # local\nAPI_KEY="sk-old"\nDEBUG=true\n'
  const entries = parseEnv(text)
  expect(entries.length).toBe(3)
  const port = entries[0] as EnvPair
  const key = entries[1] as EnvPair
  expect(port.secret).toBe(false)
  expect(port.value).toBe('3000')
  expect(key.secret).toBe(true)
  expect(key.value).toBe('sk-old')
  expect(key.quoted).toBe('"')

  expect(apply(text, editEnvValue(port, '8080')!)).toBe('# App config\nPORT = 8080 # local\nAPI_KEY="sk-old"\nDEBUG=true\n')
  expect(apply(text, editEnvValue(key, 'sk-new')!)).toBe('# App config\nPORT = 3000 # local\nAPI_KEY="sk-new"\nDEBUG=true\n')
})

test('supports INI sections, append, and delete', () => {
  const text = '[db]\nhost=localhost\npassword=secret\n'
  const entries = parseEnv(text)
  expect(entries[0]).toMatchObject({ kind: 'section', name: 'db' })
  expect((entries[1] as EnvPair).section).toBe('db')
  expect(apply(text, appendEnvPair(text, 'port', '5432'))).toBe('[db]\nhost=localhost\npassword=secret\nport=5432\n')
  expect(apply(text, deleteEnvEntry(text, entries[1] as EnvPair))).toBe('[db]\npassword=secret\n')
})
