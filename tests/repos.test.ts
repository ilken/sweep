import { describe, expect, it } from 'vitest'
import { cwdFromTranscriptHead, projectPathsFromClaudeJson } from '../src/main/core/repos'

describe('projectPathsFromClaudeJson', () => {
  it('returns the project folders Claude Code knows', () => {
    const text = JSON.stringify({ numStartups: 3, projects: { '/Users/a/app': {}, '/Users/a/api': {} } })
    expect(projectPathsFromClaudeJson(text)).toEqual(['/Users/a/app', '/Users/a/api'])
  })

  it('tolerates a missing or broken file', () => {
    expect(projectPathsFromClaudeJson('')).toEqual([])
    expect(projectPathsFromClaudeJson('{"projects": null}')).toEqual([])
  })
})

describe('cwdFromTranscriptHead', () => {
  it('reads the first cwd, unescaping it', () => {
    const head =
      '{"type":"summary"}\n' +
      '{"type":"user","cwd":"/Users/a/my \\"quoted\\" repo","sessionId":"x"}\n' +
      '{"type":"user","cwd":"/Users/a/other"'
    expect(cwdFromTranscriptHead(head)).toBe('/Users/a/my "quoted" repo')
  })

  it('returns undefined when no line has a cwd yet', () => {
    expect(cwdFromTranscriptHead('{"type":"summary"}\n')).toBeUndefined()
  })
})
