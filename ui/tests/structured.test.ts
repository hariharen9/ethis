import { expect, test } from 'vitest'
import { detectLogLevel } from '../src/editor/log'
import { formatJson, validateJson, validateYaml } from '../src/editor/structured'

test('validates JSON and reports error line', () => {
  expect(validateJson('{"a": 1}\n')).toBeNull()
  const err = validateJson('{\n  "a": 1,\n  "b": \n}')
  expect(err).not.toBeNull()
  expect(err!.line).toBeGreaterThanOrEqual(3)
})

test('formats JSON preserving indentation and trailing newline', () => {
  expect(formatJson('{"a":1,"b":2}\n')).toBe('{\n  "a": 1,\n  "b": 2\n}\n')
  expect(formatJson('{\n    "a":1,"b":2\n}')).toBe('{\n    "a": 1,\n    "b": 2\n}')
})

test('validates YAML conservatively', () => {
  expect(validateYaml('name: ethis\nitems:\n  - one\n  - two\n')).toBeNull()
  expect(validateYaml('a: 1\n\tb: 2\n')?.line).toBe(2)
  expect(validateYaml('a: "unclosed\n')?.line).toBe(1)
  expect(validateYaml('a: 1\nb: 2\na: 3\n')?.line).toBe(3)
})

test('detects common log levels', () => {
  expect(detectLogLevel('2026-12-29T10:00:00Z [ERROR] boom')).toBe('ERROR')
  expect(detectLogLevel('10:00:00 WARN disk almost full')).toBe('WARN')
  expect(detectLogLevel('level=info msg="ready"')).toBe('INFO')
  expect(detectLogLevel('Dec 29 10:00:00 host DEBUG trace')).toBe('DEBUG')
  expect(detectLogLevel('just a plain message')).toBeNull()
})
