// 插件逻辑的自动化测试：不需要 YesPlayMusic，也不需要 NAS。
// 运行：npm test
//
// 流程：启动 mock 服务器 → 注入假 host → import 插件 → 逐条断言。

import assert from 'node:assert/strict'
import { createMockServer } from './mock-server.mjs'
import { createMockHost } from './mock-host.mjs'
import { AUTH } from './fixtures.mjs'

let passed = 0
let failed = 0

async function test(name, fn) {
  try {
    await fn()
    passed += 1
    console.log(`  \u2713 ${name}`)
  } catch (err) {
    failed += 1
    console.log(`  \u2717 ${name}`)
    console.log(`      ${err && err.message ? err.message : err}`)
  }
}

function section(title) {
  console.log(`\n${title}`)
}

async function main() {
  const mock = createMockServer()
  const { url, port } = await mock.listen(0)

  const { host, settings } = createMockHost({
    server: url,
    username: AUTH.username,
    password: AUTH.password,
    apiKey: '',
    original: ''
  })
  globalThis.host = host

  const app = await import('../index.js')

  section(`模拟服务器已启动：http://127.0.0.1:${port}`)

  section('连接与账号')
  await test('account 返回本地身份', async () => {
    const account = await app.account()
    assert.equal(account.name, AUTH.username)
  })

  await test('testConnection 用密码模式连上', async () => {
    const message = await app.testConnection({ settings: {} })
    assert.match(message, /已连接/)
  })

  await test('testConnection 用 API Key 模式连上', async () => {
    const message = await app.testConnection({
      settings: { username: '', password: '', apiKey: AUTH.apiKey }
    })
    assert.match(message, /已连接/)
  })

  await test('密码错误时抛出 signIn', async () => {
    await assert.rejects(
      () => app.testConnection({ settings: { password: 'wrong-password' } }),
      (err) => err.code === 'signIn'
    )
  })

  section('首页与浏览')
  await test('home 返回多个分区且带封面', async () => {
    const home = await app.home()
    assert.ok(home.sections.length >= 3, `分区数 ${home.sections.length}`)
    const albums = home.sections[0].albums
    assert.ok(albums.length > 0)
    assert.match(albums[0].imageUrl, /\/rest\/getCoverArt\.view\?/)
    assert.equal(albums[0].id.startsWith('al:'), true)
  })

  await test('browse 支持分页参数', async () => {
    const page = await app.browse({ page: 'alphabetic:50' })
    assert.ok(page.sections[0].albums.length > 0)
  })

  section('搜索')
  await test('按歌曲搜索命中', async () => {
    const result = await app.search({ query: 'Midnight', kind: 'tracks', offset: 0 })
    assert.equal(result.tracks.length, 1)
    assert.equal(result.tracks[0].name, 'Midnight Signal')
    assert.equal(result.more, false)
  })

  await test('按专辑搜索命中', async () => {
    const result = await app.search({ query: 'Night', kind: 'albums', offset: 0 })
    assert.ok(result.albums.some((a) => a.name === 'Night Drive'))
  })

  await test('空关键字返回空结果且不报错', async () => {
    const result = await app.search({ query: '   ', kind: 'tracks', offset: 0 })
    assert.equal(result.more, false)
  })

  section('专辑与歌手')
  await test('专辑详情把秒转成毫秒', async () => {
    const detail = await app.album({ id: 'al:al1' })
    assert.equal(detail.album.name, 'Night Drive')
    assert.equal(detail.tracks.length, 3)
    assert.equal(detail.tracks[0].duration, 214000)
  })

  await test('歌手详情包含热门歌曲与相关歌手', async () => {
    const detail = await app.artist({ id: 'ar:ar1' })
    assert.equal(detail.artist.name, 'Aurora Lane')
    assert.ok(detail.tracks.length > 0)
    assert.ok(detail.albums.length >= 2)
    assert.ok(detail.related.length > 0)
  })

  section('播放')
  await test('stream 返回可用的音频地址', async () => {
    const stream = await app.stream({ id: 'tr:s1', quality: 'high' })
    assert.equal(stream.type, 'audio/mpeg')
    const res = await fetch(stream.url)
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-type'), /audio/)
  })

  await test('音频地址支持 Range（拖进度条的前提）', async () => {
    const stream = await app.stream({ id: 'tr:s1', quality: 'high' })
    const res = await fetch(stream.url, { headers: { range: 'bytes=100-199' } })
    assert.equal(res.status, 206)
    assert.match(res.headers.get('content-range'), /bytes 100-199\//)
  })

  await test('原始文件模式下不带转码参数', async () => {
    settings.original = 'true'
    const stream = await app.stream({ id: 'tr:s3', quality: 'standard' })
    assert.equal(stream.type, 'audio/flac')
    assert.ok(!stream.url.includes('maxBitRate'))
    settings.original = ''
  })

  await test('ReplayGain 被映射到 AudioStream', async () => {
    const stream = await app.stream({ id: 'tr:s1', quality: 'standard' })
    assert.equal(stream.gain, -6.2)
    assert.equal(stream.albumPeak, 0.991)
  })

  await test('相似歌曲返回同歌手的其他歌', async () => {
    const list = await app.similar({ id: 'tr:s1' })
    assert.ok(list.length >= 2)
    assert.ok(!list.some((t) => t.id === 'tr:s1'))
  })

  await test('station 返回可续播的一批歌', async () => {
    const page = await app.station({ id: 'st:1', seed: 'tr:s1' })
    assert.ok(page.tracks.length > 0)
    assert.equal(page.more, true)
  })

  section('歌词')
  await test('结构化歌词优先，且时间戳为毫秒', async () => {
    const lyrics = await app.lyrics({ id: 'tr:s1' })
    assert.ok(Array.isArray(lyrics.lines))
    assert.equal(lyrics.lines.length, 7)
    assert.equal(lyrics.lines[1].start, 12400)
    assert.equal(lyrics.lines[1].text, '路灯把影子拉得很长')
  })

  await test('没有歌词的歌曲返回 null', async () => {
    const lyrics = await app.lyrics({ id: 'tr:s2' })
    assert.equal(lyrics, null)
  })

  section('收藏')
  await test('喜欢状态可以往返', async () => {
    assert.deepEqual(await app.isLiked({ ids: ['tr:s2'] }), { 'tr:s2': false })
    await app.like({ id: 'tr:s2', on: true })
    assert.deepEqual(await app.isLiked({ ids: ['tr:s2'] }), { 'tr:s2': true })
    assert.deepEqual(await app.isLiked({ ids: 'tr:s2' }), { 'tr:s2': true })
    const page = await app.liked({ offset: 0 })
    assert.ok(page.tracks.some((t) => t.id === 'tr:s2'))
    await app.like({ id: 'tr:s2', on: false })
    assert.deepEqual(await app.isLiked({ ids: ['tr:s2'] }), { 'tr:s2': false })
  })

  await test('批量查询喜欢状态返回对象映射', async () => {
    await app.like({ id: 'tr:s4', on: true })
    const flags = await app.isLiked({ ids: ['tr:s4', 'tr:s5'] })
    assert.deepEqual(flags, { 'tr:s4': true, 'tr:s5': false })
    await app.like({ id: 'tr:s4', on: false })
  })

  await test('专辑收藏出现在收藏专辑列表', async () => {
    await app.saveAlbum({ id: 'al:al2', on: true })
    const page = await app.savedAlbums({ offset: 0 })
    assert.ok(page.albums.some((a) => a.id === 'al:al2'))
    await app.saveAlbum({ id: 'al:al2', on: false })
  })

  section('曲库分页')
  await test('专辑翻页：第一页满 50 且 more 为真', async () => {
    const page = await app.library({ kind: 'albums', offset: 0 })
    assert.equal(page.albums.length, 50)
    assert.equal(page.more, true)
  })

  await test('专辑翻页：第二页收尾且 more 为假', async () => {
    const page = await app.library({ kind: 'albums', offset: 50 })
    assert.ok(page.albums.length > 0 && page.albums.length < 50)
    assert.equal(page.more, false)
  })

  await test('歌手列表可分页', async () => {
    const page = await app.library({ kind: 'artists', offset: 0 })
    assert.ok(page.artists.length >= 3)
    assert.equal(page.more, false)
  })

  await test('按歌曲浏览：首屏 50 首，可继续下一页', async () => {
    const page = await app.library({ kind: 'tracks', offset: 0 })
    assert.equal(page.tracks.length, 50)
    assert.equal(page.more, true)
    assert.equal(page.tracks[0].name, 'Filler Track 01')
  })

  await test('按歌曲浏览：第二页收尾且不重复', async () => {
    const page = await app.library({ kind: 'tracks', offset: 50 })
    assert.equal(page.tracks.length, 13)
    assert.equal(page.more, false)
    assert.ok(!page.tracks.some((t) => t.id === 'tr:f01s1'))
  })

  section('歌单')
  let createdId = null
  await test('创建歌单', async () => {
    const playlist = await app.createPlaylist({ name: '测试歌单', trackIds: ['tr:s1', 'tr:s2'] })
    assert.equal(playlist.name, '测试歌单')
    assert.equal(playlist.trackCount, 2)
    createdId = playlist.id
  })

  await test('往歌单追加歌曲', async () => {
    await app.addToPlaylist({ id: createdId, trackIds: ['tr:s5'] })
    const detail = await app.playlist({ id: createdId })
    assert.equal(detail.tracks.length, 3)
  })

  await test('从歌单移除歌曲', async () => {
    await app.removeFromPlaylist({ id: createdId, trackIds: ['tr:s2'] })
    const detail = await app.playlist({ id: createdId })
    assert.equal(detail.tracks.length, 2)
    assert.ok(!detail.tracks.some((t) => t.id === 'tr:s2'))
  })

  await test('重命名歌单', async () => {
    await app.renamePlaylist({ id: createdId, name: '改名后的歌单' })
    const detail = await app.playlist({ id: createdId })
    assert.equal(detail.name, '改名后的歌单')
  })

  await test('歌单列表包含新歌单', async () => {
    const list = await app.playlists()
    assert.ok(list.some((p) => p.id === createdId))
  })

  await test('删除歌单', async () => {
    await app.deletePlaylist({ id: createdId })
    const list = await app.playlists()
    assert.ok(!list.some((p) => p.id === createdId))
  })

  await test('调整顺序明确报不支持', async () => {
    await assert.rejects(
      () => app.movePlaylistTrack({ id: 'pl:pl1', from: 0, to: 2 }),
      (err) => err.code === 'unsupported'
    )
  })

  section('异常处理')
  await test('服务器地址为空时提示 setup', async () => {
    await assert.rejects(
      () => app.testConnection({ settings: { server: '' } }),
      (err) => err.code === 'setup'
    )
  })

  await test('连不上服务器时提示 unavailable', async () => {
    await assert.rejects(
      () => app.testConnection({ settings: { server: 'http://127.0.0.1:1' } }),
      (err) => err.code === 'unavailable'
    )
  })

  await test('不存在的歌曲提示 unavailable', async () => {
    await assert.rejects(
      () => app.stream({ id: 'tr:nope', quality: 'high' }),
      (err) => err.code === 'unavailable'
    )
  })

  await mock.close()

  console.log(`\n${passed} 通过，${failed} 失败`)
  if (failed > 0) process.exitCode = 1
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
