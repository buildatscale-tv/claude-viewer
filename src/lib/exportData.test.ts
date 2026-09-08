import { describe, expect, it } from 'vitest'
import { memoryPointerTokens, normalizeMemories } from './exportData'

describe('normalizeMemories', () => {
  it('reads the current object spelling, including memory files', () => {
    const normalized = normalizeMemories({
      conversations_memory: 'Prefers short replies.',
      project_memories: { 'proj-1': 'Uses Vite.' },
      memory_files: [
        { path: '/profile.md', content: 'Name: Alex' },
        { path: '/areas/build-at-scale.md', content: 'Keep the list small.' },
        { path: '/broken.md', content: 12 as unknown as string },
      ],
    })
    expect(normalized.wrapped).toBe(false)
    expect(normalized.conversations_memory).toBe('Prefers short replies.')
    expect(normalized.project_memories).toEqual({ 'proj-1': 'Uses Vite.' })
    expect(normalized.memory_files).toEqual([
      { path: '/profile.md', content: 'Name: Alex' },
      { path: '/areas/build-at-scale.md', content: 'Keep the list small.' },
    ])
  })

  it('reads the older one-element array spelling', () => {
    const normalized = normalizeMemories([
      {
        conversations_memory: 'Older export.',
        project_memories: { 'proj-9': 'Legacy.' },
      },
    ])
    expect(normalized.wrapped).toBe(true)
    expect(normalized.conversations_memory).toBe('Older export.')
    expect(normalized.project_memories).toEqual({ 'proj-9': 'Legacy.' })
    expect(normalized.memory_files).toEqual([])
  })

  it('gives empty fields for a missing or empty file', () => {
    expect(normalizeMemories(null)).toEqual({
      conversations_memory: '',
      project_memories: {},
      memory_files: [],
      wrapped: false,
    })
    expect(normalizeMemories([])).toMatchObject({
      conversations_memory: '',
      project_memories: {},
      memory_files: [],
      wrapped: true,
    })
  })
})

describe('memoryPointerTokens', () => {
  it('prefixes the array index only when the file is wrapped', () => {
    expect(memoryPointerTokens(true, 'project_memories', 'proj-1')).toEqual([
      0,
      'project_memories',
      'proj-1',
    ])
    expect(memoryPointerTokens(false, 'memory_files', 3)).toEqual(['memory_files', 3])
  })
})
