import { expect, test } from 'vitest'
import { extractOutline } from '../src/core/outline'

test('extracts Go funcs and types', () => {
  const src = 'package main\n\ntype Server struct{}\n\nfunc main() {}\nfunc (s *Server) Run() {}\n'
  const items = extractOutline('main.go', src)
  expect(items.map((i) => i.label)).toEqual(['Server (struct)', 'main()', '(s *Server) Run()'])
})

test('extracts TypeScript exports, classes, and functions', () => {
  const src = 'export interface User { id: string }\nexport class Store {}\nexport async function load() {}\n'
  expect(extractOutline('store.ts', src).map((i) => i.label)).toEqual(['User', 'Store', 'load()'])
})

test('extracts top-level JSON keys', () => {
  const src = '{\n  "name": "ethis",\n  "scripts": {\n    "dev": "vite"\n  },\n  "private": true\n}\n'
  expect(extractOutline('package.json', src).map((i) => i.label)).toEqual(['name', 'scripts', 'private'])
})

test('extracts YAML keys and TOML sections', () => {
  expect(extractOutline('ci.yml', 'name: CI\non:\n  push:\njobs:\n  build:\n').map((i) => i.label)).toEqual(['name', 'on', 'push', 'jobs', 'build'])
  expect(extractOutline('Cargo.toml', '[package]\nname = "x"\n[dependencies]\n').map((i) => i.label)).toEqual(['[package]', '[dependencies]'])
})
