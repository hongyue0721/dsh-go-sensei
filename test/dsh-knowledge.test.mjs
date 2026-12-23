// 可选的真实 DSH 加载和调度测试。使用临时技能根和仓库棋谱，无需模型或 API 密钥。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, stat, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { apply } from '../index.mjs'

let runtime
try {
  runtime = await Promise.all([
    import('@deepseek-ai/cordis'), import('@deepseek-ai/dsh-tools'),
    import('@deepseek-ai/dsh-skill'), import('@deepseek-ai/dsh-skill-filesystem'),
  ])
} catch (err) {
  if (err.code !== 'ERR_MODULE_NOT_FOUND') throw err
}

test('DSH 实际发现并加载流程，调度术语检索、书例与指定手讲解', {
  skip: !runtime && '未安装可选 DSH 测试依赖，安装方法见 README',
}, async t => {
  const [{ Context }, { ToolRuntime, ToolRegistry }, { SkillRegistry, renderSkillContent }, { FileSystemSkillProvider }] = runtime
  const root = await mkdtemp(join(tmpdir(), 'sensei-runtime-'))
  const old = process.env.DSH_HOME
  process.env.DSH_HOME = join(root, '.dsh')
  t.after(async () => {
    if (old === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = old
    await rm(root, { recursive: true, force: true })
  })
  const ctx = new Context()
  const systemPrompt = { tools() {}, section() {}, getSectionOrder: () => 0 }
  ctx.provide('systemPrompt')
  ctx.set('systemPrompt', systemPrompt)
  const tools = new (ToolRuntime ?? ToolRegistry)(ctx)
  const skills = new SkillRegistry(ctx)
  apply({
    tools, systemPrompt, get: () => undefined, effect: fn => fn(), on: () => () => {},
    fs: {
      resolve: displayPath => ({ displayPath }),
      stat: target => stat(target.displayPath).then(() => ({ type: 'file' })).catch(() => undefined),
      readBytes: target => readFile(target.displayPath),
    },
  }, { engineDir: join(root, 'no-engine') })

  const dispose = skills.registerProvider(control => new FileSystemSkillProvider(ctx, control, {
    includeDefaultRoots: false, customSkillDirs: [join(process.env.DSH_HOME, 'skills')], watch: false,
  }))
  try {
    const skill = await skills.get('go-detailed-explanation')
    assert.equal(skill?.invocation.modelInvocable, true)
    assert.match(renderSkillContent(skill), /go_knowledge/)
    let n = 0
    const run = async (name, args) => {
      const result = await tools.execute({ name, arguments: args, callId: String(++n), signal: AbortSignal.timeout(15000) })
      assert.equal(result.isError, false, result.content[0].text)
      return result.content[0].text
    }
    assert.match(await run('go_knowledge', { query: '空三角' }), /愚形三角.*204 页/)
    assert.match(await run('go_knowledge', { query: '空三角', kind: 'example' }), /SG-004/)
    const path = join(import.meta.dirname, 'fixtures', 'real-analysis.sgf')
    const args = { path, moveNumber: 22, point: 'F16', explain: true }
    const answer = await run('go_position_context', args)
    assert.match(answer, /F16.*1 气增至 3 气/)
    assert.match(answer, /A17 提掉 2 子/)
    assert.doesNotMatch(answer, /SG-004/)
    const after = await run('go_position_context', { ...args, mode: 'next', point: 'E16' })
    assert.match(after, /指定点 E16.*共 2 气/)
  } finally {
    await dispose()
  }
})
