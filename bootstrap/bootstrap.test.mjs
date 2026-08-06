import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { rewriteAssetLinks, wikiAssetFilename } from './bootstrap.mjs'

test('Wiki.js asset filenames match upload sanitization', () => {
  assert.equal(wikiAssetFilename('image 23.png'), 'image_23.png')
  assert.equal(wikiAssetFilename('Example,File.PNG'), 'example_file.png')
})

test('exported Feishu asset links are rewritten to Wiki.js URLs', () => {
  const source = '![image](图片和附件/image%2023.png)'
  assert.equal(rewriteAssetLinks(source), '![image](/image_23.png)')
})

test('all asset links in the initial main document are rewritten', async () => {
  const source = await readFile(new URL('./content/公益配置大全.md', import.meta.url), 'utf8')
  const result = rewriteAssetLinks(source)
  assert.ok(!result.includes('](图片和附件/'))
  assert.match(result, /\]\(\/image_23\.png\)/)
})
