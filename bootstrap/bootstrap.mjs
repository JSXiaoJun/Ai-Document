import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const currentFile = fileURLToPath(import.meta.url)
const bootstrapRoot = path.dirname(currentFile)
const contentRoot = path.join(bootstrapRoot, 'content')

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

export function wikiAssetFilename(filename) {
  return path.basename(filename)
    .toLowerCase()
    .replace(/[\s,;#]+/g, '_')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/[. ]+$/g, '')
}

export function rewriteAssetLinks(markdown) {
  return markdown.replace(
    /\]\((?:\.\/)?图片和附件\/([^)]+)\)/g,
    (match, encodedFilename) => {
      let decodedFilename = encodedFilename
      try {
        decodedFilename = decodeURIComponent(encodedFilename)
      } catch {
        // Keep the original value when an exported URL contains an invalid escape.
      }
      return `](/${wikiAssetFilename(decodedFilename)})`
    }
  )
}

function requiredEnv(name) {
  const value = process.env[name]?.trim()
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`)
  }
  return value
}

function normalizeSiteUrl(address) {
  if (/^https?:\/\//i.test(address)) return address.replace(/\/$/, '')
  if (address.startsWith(':')) return `http://localhost${address}`
  return `https://${address}`
}

async function waitForWiki(baseUrl, expectSetup = null) {
  for (let attempt = 1; attempt <= 120; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/`)
      const html = await response.text()
      const isSetup = html.includes('<title>Wiki.js Setup</title>')
      if (response.ok && (expectSetup === null || isSetup === expectSetup)) {
        return { isSetup, html }
      }
    } catch {
      // Wiki.js restarts once after /finalize. Retry until it is ready again.
    }
    if (attempt % 10 === 0) console.log(`Waiting for Wiki.js (${attempt}/120)...`)
    await sleep(2000)
  }
  throw new Error('Wiki.js did not become ready within 4 minutes')
}

async function graph(baseUrl, query, variables = {}, token = '') {
  const response = await fetch(`${baseUrl}/graphql`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify({ query, variables })
  })
  if (!response.ok) throw new Error(`GraphQL HTTP ${response.status}`)
  const payload = await response.json()
  if (payload.errors?.length) {
    throw new Error(payload.errors.map(error => error.message).join('; '))
  }
  return payload.data
}

async function login(baseUrl, email, password) {
  const data = await graph(baseUrl, `
    mutation Login($username: String!, $password: String!, $strategy: String!) {
      authentication {
        login(username: $username, password: $password, strategy: $strategy) {
          responseResult { succeeded message }
          jwt
        }
      }
    }
  `, { username: email, password, strategy: 'local' })
  const result = data.authentication.login
  if (!result.responseResult.succeeded || !result.jwt) {
    throw new Error(`Administrator login failed: ${result.responseResult.message}`)
  }
  return result.jwt
}

async function walkFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name)
    if (entry.isDirectory()) files.push(...await walkFiles(fullPath))
    if (entry.isFile()) files.push(fullPath)
  }
  return files.sort((left, right) => left.localeCompare(right))
}

async function uploadAssets(baseUrl, token) {
  const data = await graph(baseUrl, `
    query RootAssets {
      assets { list(folderId: 0, kind: ALL) { filename } }
    }
  `, {}, token)
  const existing = new Set(data.assets.list.map(asset => asset.filename))
  const assetDirectory = path.join(contentRoot, '图片和附件')
  const files = (await walkFiles(assetDirectory)).filter(file => !file.endsWith('.md'))

  for (const file of files) {
    const filename = wikiAssetFilename(file)
    if (existing.has(filename)) {
      console.log(`Asset already exists, skipping: ${filename}`)
      continue
    }
    const form = new FormData()
    form.append('mediaUpload', JSON.stringify({ folderId: 0 }))
    form.append('mediaUpload', new Blob([await readFile(file)]), path.basename(file))
    const response = await fetch(`${baseUrl}/u`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: form
    })
    if (!response.ok) {
      throw new Error(`Upload failed for ${file}: HTTP ${response.status} ${await response.text()}`)
    }
    existing.add(filename)
    console.log(`Uploaded asset: ${filename}`)
  }
}

async function createPageIfMissing(baseUrl, token, page) {
  let existing = { pages: { singleByPath: null } }
  try {
    existing = await graph(baseUrl, `
      query PageByPath($path: String!, $locale: String!) {
        pages { singleByPath(path: $path, locale: $locale) { id path } }
      }
    `, { path: page.path, locale: 'en' }, token)
  } catch (error) {
    // Wiki.js 2.x returns a GraphQL error instead of null for a missing page.
    if (!/this page does not exist/i.test(error.message)) throw error
  }
  if (existing.pages.singleByPath) {
    console.log(`Page already exists, skipping: /${page.path}`)
    return
  }

  const source = await readFile(path.join(contentRoot, page.source), 'utf8')
  const content = rewriteAssetLinks(source)
  const data = await graph(baseUrl, `
    mutation CreatePage(
      $content: String!, $description: String!, $editor: String!,
      $isPublished: Boolean!, $isPrivate: Boolean!, $locale: String!,
      $path: String!, $tags: [String]!, $title: String!
    ) {
      pages {
        create(
          content: $content, description: $description, editor: $editor,
          isPublished: $isPublished, isPrivate: $isPrivate, locale: $locale,
          path: $path, tags: $tags, title: $title
        ) {
          responseResult { succeeded message }
          page { id path }
        }
      }
    }
  `, {
    content,
    description: page.description,
    editor: 'markdown',
    isPublished: true,
    isPrivate: false,
    locale: 'en',
    path: page.path,
    tags: page.tags,
    title: page.title
  }, token)
  const result = data.pages.create
  if (!result.responseResult.succeeded) {
    throw new Error(`Page creation failed: ${result.responseResult.message}`)
  }
  console.log(`Created page: /${result.page.path}`)
}

async function importSeed(baseUrl, email, password) {
  const token = await login(baseUrl, email, password)
  await uploadAssets(baseUrl, token)
  const pages = [
    {
      path: 'home',
      title: '公益配置大全',
      description: 'AI 服务配置与使用文档',
      source: '公益配置大全.md',
      tags: ['documentation']
    },
    {
      path: 'video-api',
      title: '视频接口接入文档',
      description: 'OpenAI Videos 兼容接口说明',
      source: path.join('图片和附件', '最新视频对接文档.md'),
      tags: ['documentation', 'video-api']
    }
  ]
  for (const page of pages) await createPageIfMissing(baseUrl, token, page)
}

async function main() {
  const baseUrl = requiredEnv('WIKI_BASE_URL').replace(/\/$/, '')
  const siteUrl = requiredEnv('SITE_URL')
  const email = requiredEnv('WIKI_ADMIN_EMAIL').toLowerCase()
  const password = requiredEnv('WIKI_ADMIN_PASSWORD')
  const postgresPassword = requiredEnv('POSTGRES_PASSWORD')
  const forceImport = process.env.BOOTSTRAP_IMPORT?.toLowerCase() === 'true'

  const state = await waitForWiki(baseUrl)
  let initializedNow = false

  if (state.isSetup) {
    if (/server_ip|example\.com/i.test(siteUrl)) {
      throw new Error('SITE_URL still contains an example value; replace it with the server IP or public domain')
    }
    if (!email.includes('@')) throw new Error('WIKI_ADMIN_EMAIL is invalid')
    if (password.length < 12 || /replace|change.?me/i.test(password)) {
      throw new Error('WIKI_ADMIN_PASSWORD must be a non-placeholder password of at least 12 characters')
    }
    if (postgresPassword.length < 12 || /replace|change.?me/i.test(postgresPassword)) {
      throw new Error('POSTGRES_PASSWORD must be a non-placeholder password of at least 12 characters')
    }

    console.log('Fresh Wiki.js database detected. Creating the administrator...')
    const response = await fetch(`${baseUrl}/finalize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        siteUrl: normalizeSiteUrl(siteUrl),
        adminEmail: email,
        adminPassword: password,
        telemetry: false
      })
    })
    const result = await response.json()
    if (!response.ok || !result.ok) {
      throw new Error(`Wiki.js initialization failed: ${result.error || response.status}`)
    }
    await waitForWiki(baseUrl, false)
    initializedNow = true
    console.log('Wiki.js initialization completed.')
  } else {
    console.log('Existing Wiki.js database detected. Initialization skipped.')
  }

  if (initializedNow || forceImport) {
    await importSeed(baseUrl, email, password)
    console.log('Seed content import completed.')
  } else {
    console.log('Seed import skipped to preserve online edits.')
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch(error => {
    console.error(error.stack || error.message)
    process.exit(1)
  })
}
