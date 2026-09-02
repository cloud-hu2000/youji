#!/usr/bin/env node

const fs = require('fs')
const os = require('os')
const path = require('path')
const CloudBase = require('@cloudbase/manager-node')

const envId = process.env.CLOUDBASE_ENV_ID || 'cloud1-d2gyif1dgd2d9cd14'
const csvPath = process.env.SECRET_KEY_CSV || path.join(os.homedir(), 'Downloads', 'SecretKey.csv')
const collections = [
  'users',
  'styles',
  'orders',
  'entitlements',
  'uploads',
  'generation_jobs',
  'artworks',
]

function readCredentials(filePath) {
  const rows = fs.readFileSync(filePath, 'utf8')
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n/)

  if (rows.length < 2 || rows[0].replace(/\s/g, '') !== 'SecretId,SecretKey') {
    throw new Error(`密钥文件格式无效：${filePath}`)
  }

  const [secretId, secretKey] = rows[1]
    .split(',')
    .map((value) => value.trim().replace(/^"|"$/g, ''))

  if (!secretId || !secretKey) {
    throw new Error(`密钥文件中缺少 SecretId 或 SecretKey：${filePath}`)
  }

  return { secretId, secretKey }
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

async function createWithRetry(database, collectionName) {
  const attempts = 3

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await database.createCollectionIfNotExists(collectionName)
      console.log(`✓ ${collectionName}`)
      return
    } catch (error) {
      const message = error?.message || String(error)
      if (attempt === attempts) {
        throw new Error(`${collectionName} 创建失败：${message}`)
      }

      console.warn(`! ${collectionName} 创建失败（第 ${attempt}/${attempts} 次），5 秒后重试：${message}`)
      await wait(5000)
    }
  }
}

async function main() {
  const { secretId, secretKey } = readCredentials(csvPath)
  const { database } = new CloudBase({ secretId, secretKey, envId })

  console.log(`开始初始化 CloudBase 环境：${envId}`)
  for (const collectionName of collections) {
    await createWithRetry(database, collectionName)
  }
  console.log('数据库集合初始化完成。')
}

main().catch((error) => {
  console.error(`\n初始化失败：${error.message || error}`)
  process.exitCode = 1
})
