// YesPlayMusic · OpenSubsonic 插件
// 把自建音乐服务器（Navidrome / Gonic / Airsonic / Ampache / Funkwhale …）接入为音乐源。
//
// 约定：模块顶层不做网络请求（文档要求），所有请求都发生在导出的函数被调用时。

import { createClient, pluginError } from './lib/client.js'
import { makeMappers, parseId, mapStructuredLyrics, linesToLrc, typeFromSuffix } from './lib/map.js'

const PAGE_SIZE = 50
const SHELF_SIZE = 20
const STARRED_TTL = 15000

let starredCache = { at: 0, ids: null }

function t(text) {
  try {
    return host.t(text) || text
  } catch {
    return text
  }
}

function readSettings() {
  return {
    server: String(host.setting('server') || '').trim(),
    username: String(host.setting('username') || '').trim(),
    password: String(host.setting('password') || ''),
    apiKey: String(host.setting('apiKey') || '').trim(),
    // 勾选「总是播放原始文件」时为 "true"
    original: String(host.setting('original') || '') === 'true'
  }
}

function connect(overrides) {
  const merged = { ...readSettings(), ...(overrides || {}) }
  if (merged.original !== undefined) {
    merged.original = merged.original === true || merged.original === 'true'
  }
  return createClient(merged)
}

function getAlbumList2(client, type, size, offset) {
  return client.call('getAlbumList2', { type, size, offset }).then((r) => {
    const list = (r.albumList2 && r.albumList2.album) || []
    return list
  })
}

/** 多取一条来判断还有没有下一页，比依赖 total 更可靠。 */
async function pagedAlbums(client, type, offset, size) {
  const raw = await getAlbumList2(client, type, size + 1, offset)
  const hasMore = raw.length > size
  return { albums: raw.slice(0, size), more: hasMore }
}

function paginate(list, offset, size) {
  const start = Number(offset) || 0
  return {
    items: list.slice(start, start + size),
    more: start + size < list.length
  }
}

// ---------------------------------------------------------------- 账号

export async function account() {
  const s = readSettings()
  if (!s.server) return null
  const name = s.username || 'OpenSubsonic'
  return { id: s.username || s.server, name }
}

export async function testConnection({ settings }) {
  const client = connect(settings || {})
  const res = await client.call('ping', {}, { timeout: 8000 })
  const version = res.version ? `Subsonic ${res.version}` : 'Subsonic'
  return `已连接 ${client.base}（${version}）`
}

// ---------------------------------------------------------------- 发现

export async function home() {
  const client = connect()
  const m = makeMappers(client.coverUrl)
  const plans = [
    { key: 'newest', type: 'newest', title: '最近添加', style: 'shelf' },
    { key: 'recent', type: 'recent', title: '最近播放', style: 'shelf' },
    { key: 'frequent', type: 'frequent', title: '最常播放', style: 'shelf' },
    { key: 'random', type: 'random', title: '随机专辑', style: 'grid' }
  ]

  const results = await Promise.allSettled(
    plans.map((plan) => getAlbumList2(client, plan.type, SHELF_SIZE, 0))
  )

  const sections = []
  results.forEach((result, index) => {
    if (result.status !== 'fulfilled') return
    const albums = result.value.map(m.album).filter(Boolean)
    if (!albums.length) return
    const plan = plans[index]
    sections.push({
      title: t(plan.title),
      style: plan.style,
      albums,
      morePage: plan.key
    })
  })

  return { title: t('我的音乐库'), sections }
}

const BROWSE_PAGES = {
  newest: { type: 'newest', title: '最近添加' },
  recent: { type: 'recent', title: '最近播放' },
  frequent: { type: 'frequent', title: '最常播放' },
  random: { type: 'random', title: '随机专辑' },
  alphabetic: { type: 'alphabeticalByName', title: '全部专辑' },
  starred: { type: 'starred', title: '收藏的专辑' }
}

export async function browse({ page }) {
  const [key, rawOffset] = String(page || 'newest').split(':')
  const plan = BROWSE_PAGES[key]
  if (!plan) throw pluginError('unsupported', `未知页面：${key}`)

  const offset = Number(rawOffset) || 0
  const client = connect()
  const m = makeMappers(client.coverUrl)
  const { albums, more } = await pagedAlbums(client, plan.type, offset, PAGE_SIZE)

  const section = {
    title: t(plan.title),
    style: 'grid',
    albums: albums.map(m.album).filter(Boolean)
  }
  if (more) section.morePage = `${key}:${offset + PAGE_SIZE}`

  return { title: t(plan.title), sections: albums.length ? [section] : [{ empty: t('这里还没有内容') }] }
}

// ---------------------------------------------------------------- 搜索

export async function search({ query, kind, offset }) {
  const keyword = String(query || '').trim()
  if (!keyword) return { more: false }

  const client = connect()
  const m = makeMappers(client.coverUrl)
  const start = Number(offset) || 0

  if (kind === 'playlists') {
    const payload = await client.call('getPlaylists')
    const all = ((payload.playlists && payload.playlists.playlist) || []).filter((p) =>
      String(p.name || '').toLowerCase().includes(keyword.toLowerCase())
    )
    const { items, more } = paginate(all, start, PAGE_SIZE)
    return { playlists: items.map(m.playlist).filter(Boolean), more }
  }

  const params = { query: keyword }
  if (kind === 'albums') {
    params.albumCount = PAGE_SIZE + 1
    params.albumOffset = start
  } else if (kind === 'artists') {
    params.artistCount = PAGE_SIZE + 1
    params.artistOffset = start
  } else {
    params.songCount = PAGE_SIZE + 1
    params.songOffset = start
  }

  const res = await client.call('search3', params)
  const result = res.searchResult3 || {}

  if (kind === 'albums') {
    const list = (result.album || []).slice(0, PAGE_SIZE)
    return { albums: list.map(m.album).filter(Boolean), more: (result.album || []).length > PAGE_SIZE }
  }
  if (kind === 'artists') {
    const list = (result.artist || []).slice(0, PAGE_SIZE)
    return { artists: list.map(m.artist).filter(Boolean), more: (result.artist || []).length > PAGE_SIZE }
  }

  const songs = (result.song || []).slice(0, PAGE_SIZE)
  return { tracks: songs.map(m.track).filter(Boolean), more: (result.song || []).length > PAGE_SIZE }
}

// ---------------------------------------------------------------- 音乐库

/** 限并发地跑一组异步任务。家用服务器扛不住几十个并发请求，所以不直接 Promise.all。 */
async function mapLimit(items, limit, fn) {
  const results = []
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await fn(items[index])
    }
  })
  await Promise.all(workers)
  return results
}

/**
 * 按「歌曲」浏览曲库。
 * Subsonic 没有「列出全部歌曲」的端点，但专辑列表里带 songCount，
 * 所以可以用累计数把「第 N 首歌」定位到具体哪几张专辑，只拉这几张的详情，
 * 代价是和当前这一页相关的若干次 getAlbum，而不是整库 N+1。
 */
async function libraryTracks(client, m, offset, size) {
  const ALBUM_PAGE = 200
  const target = offset + size
  const picked = []
  let seen = 0
  let finished = false
  let albumOffset = 0

  while (true) {
    const albums = await getAlbumList2(client, 'alphabeticalByName', ALBUM_PAGE, albumOffset)
    if (!albums.length) {
      finished = true
      break
    }
    for (const album of albums) {
      const count = Number(album.songCount) || 0
      if (count > 0 && seen + count > offset && seen < target) {
        picked.push({ album, startAt: seen })
      }
      seen += count
      if (seen >= target) break
    }
    if (seen >= target) break
    if (albums.length < ALBUM_PAGE) {
      finished = true
      break
    }
    albumOffset += ALBUM_PAGE
  }

  const details = await mapLimit(picked, 6, (entry) =>
    client
      .call('getAlbum', { id: entry.album.id })
      .then((res) => ({ entry, songs: (res.album && res.album.song) || [] }))
      // 单张专辑取失败不该拖垮整页。
      .catch(() => ({ entry, songs: [] }))
  )

  const tracks = []
  for (const { entry, songs } of details) {
    songs.forEach((song, index) => {
      const position = entry.startAt + index
      if (position >= offset && position < target) tracks.push(m.track(song))
    })
  }

  // 空页却报「还有下一页」会让宿主一直请求下去，这里是硬性兜底。
  return { tracks: tracks.filter(Boolean), more: !finished && tracks.length > 0 }
}

export async function library({ kind, offset }) {
  const client = connect()
  const m = makeMappers(client.coverUrl)
  const start = Number(offset) || 0

  if (kind === 'tracks') {
    return libraryTracks(client, m, start, PAGE_SIZE)
  }

  if (kind === 'artists') {
    const res = await client.call('getArtists')
    const groups = (res.artists && res.artists.index) || []
    const all = groups.flatMap((group) => group.artist || [])
    const { items, more } = paginate(all, start, PAGE_SIZE)
    return { artists: items.map(m.artist).filter(Boolean), more }
  }

  if (kind === 'playlists') {
    const res = await client.call('getPlaylists')
    const all = (res.playlists && res.playlists.playlist) || []
    const { items, more } = paginate(all, start, PAGE_SIZE)
    return { playlists: items.map(m.playlist).filter(Boolean), more }
  }

  if (kind === 'albums') {
    const { albums, more } = await pagedAlbums(client, 'alphabeticalByName', start, PAGE_SIZE)
    return { albums: albums.map(m.album).filter(Boolean), more }
  }

  // 未知分类不要抛错，否则整个页面会变成一条报错。返回空即可。
  return { more: false }
}

export async function liked({ offset }) {
  const client = connect()
  const m = makeMappers(client.coverUrl)
  const res = await client.call('getStarred2')
  const all = (res.starred2 && res.starred2.song) || []
  const { items, more } = paginate(all, Number(offset) || 0, PAGE_SIZE)
  return { tracks: items.map(m.track).filter(Boolean), more }
}

export async function savedAlbums({ offset }) {
  const client = connect()
  const m = makeMappers(client.coverUrl)
  const { albums, more } = await pagedAlbums(client, 'starred', Number(offset) || 0, PAGE_SIZE)
  return { albums: albums.map(m.album).filter(Boolean), more }
}

export async function isLiked({ ids }) {
  const list = Array.isArray(ids) ? ids : [ids]
  const now = Date.now()
  if (!starredCache.ids || now - starredCache.at > STARRED_TTL) {
    const res = await connect().call('getStarred2')
    const songs = (res.starred2 && res.starred2.song) || []
    starredCache = { at: now, ids: new Set(songs.map((s) => String(s.id))) }
  }
  const set = starredCache.ids
  // 用 { [id]: boolean } 这种形状：即使调用方传进来的顺序被打乱也不会对错位。
  return Object.fromEntries(list.map((id) => [id, set.has(parseId(id).id)]))
}

export async function like({ id, on }) {
  const client = connect()
  const raw = parseId(id).id
  await client.call(on ? 'star' : 'unstar', { id: raw })
  starredCache = { at: 0, ids: null }
}

export async function saveAlbum({ id, on }) {
  const client = connect()
  await client.call(on ? 'star' : 'unstar', { id: parseId(id).id })
}

// ---------------------------------------------------------------- 专辑与歌手

export async function album({ id }) {
  const client = connect()
  const m = makeMappers(client.coverUrl)
  const res = await client.call('getAlbum', { id: parseId(id).id })
  const payload = res.album || {}
  const songs = (payload.song || []).slice().sort((a, b) => Number(a.track || 0) - Number(b.track || 0))
  return {
    album: m.album(payload),
    tracks: songs.map(m.track).filter(Boolean)
  }
}

export async function artist({ id }) {
  const client = connect()
  const m = makeMappers(client.coverUrl)
  const raw = parseId(id).id

  const res = await client.call('getArtist', { id: raw })
  const payload = res.artist || {}

  const [infoResult, topResult] = await Promise.allSettled([
    client.call('getArtistInfo2', { id: raw }),
    client.call('getTopSongs', { artist: payload.name || '', count: 20 })
  ])

  const info = infoResult.status === 'fulfilled' ? infoResult.value.artistInfo2 || {} : {}
  const top = topResult.status === 'fulfilled' ? (topResult.value.topSongs || {}).song || [] : []

  return {
    artist: {
      ...m.artist(payload),
      imageUrl: info.largeImageUrl || info.mediumImageUrl || undefined
    },
    tracks: top.map(m.track).filter(Boolean),
    albums: (payload.album || []).map(m.album).filter(Boolean),
    related: (info.similarArtist || []).map(m.artist).filter(Boolean)
  }
}

// ---------------------------------------------------------------- 播放

export async function stream({ id, quality }) {
  const client = connect()
  const s = readSettings()
  const raw = parseId(id).id

  let song
  try {
    const res = await client.call('getSong', { id: raw })
    song = res.song
  } catch (err) {
    throw pluginError('unavailable', `这首歌在服务器上取不到：${err.message}`)
  }
  if (!song) throw pluginError('unavailable', '这首歌在服务器上不存在')

  const params = {}
  let type = typeFromSuffix(song.suffix)

  if (!s.original) {
    if (quality === 'standard') {
      params.maxBitRate = 128
      params.format = 'mp3'
      type = 'audio/mpeg'
    } else if (quality === 'high') {
      params.maxBitRate = 320
      params.format = 'mp3'
      type = 'audio/mpeg'
    }
  }

  const out = {
    url: client.streamUrl(raw, params),
    type,
    quality: quality || 'high',
    size: Number(song.size) || undefined
  }
  if (params.maxBitRate) out.bitRate = params.maxBitRate

  const rg = song.replayGain
  if (rg) {
    if (Number.isFinite(Number(rg.trackGain))) out.gain = Number(rg.trackGain)
    if (Number.isFinite(Number(rg.trackPeak))) out.peak = Number(rg.trackPeak)
    if (Number.isFinite(Number(rg.albumGain))) out.albumGain = Number(rg.albumGain)
    if (Number.isFinite(Number(rg.albumPeak))) out.albumPeak = Number(rg.albumPeak)
  }

  return out
}

export async function lyrics({ id }) {
  const client = connect()
  const raw = parseId(id).id

  // 优先走 OpenSubsonic 的结构化歌词（能带逐字），失败再退回老接口。
  try {
    const res = await client.call('getLyricsBySongId', { id: raw })
    const list = (res.lyricsList && res.lyricsList.structuredLyrics) || []
    const entry = list.find((item) => Array.isArray(item.line) && item.line.length) || list[0]
    const lines = mapStructuredLyrics(entry)
    if (lines) return { lines, lrc: linesToLrc(lines) }
  } catch {
    // 老服务器没有这个端点，继续往下走。
  }

  let song = {}
  try {
    const res = await client.call('getSong', { id: raw })
    song = res.song || {}
  } catch {
    song = {}
  }

  if (!song.artist || !song.title) return null

  try {
    const res = await client.call('getLyrics', { artist: song.artist, title: song.title })
    const value = res.lyrics && res.lyrics.value
    if (value) return { lrc: value }
  } catch {
    // 没有歌词不算错误。
  }
  return null
}

export async function similar({ id }) {
  const client = connect()
  const m = makeMappers(client.coverUrl)
  const res = await client.call('getSimilarSongs2', { id: parseId(id).id, count: 20 })
  const songs = (res.similarSongs2 && res.similarSongs2.song) || []
  return songs.map(m.track).filter(Boolean)
}

export async function station({ id, seed }) {
  const client = connect()
  const m = makeMappers(client.coverUrl)
  // 只有拿到「种子歌曲」才能算相似；否则说明这个 id 不是歌曲，直接回空。
  const anchorSource = seed || (parseId(id).kind === 'track' ? id : null)
  if (!anchorSource) return { tracks: [], more: false }

  const res = await client.call('getSimilarSongs2', { id: parseId(anchorSource).id, count: 20 })
  const songs = (res.similarSongs2 && res.similarSongs2.song) || []
  return { tracks: songs.map(m.track).filter(Boolean), more: songs.length > 0 }
}

// ---------------------------------------------------------------- 歌单

export async function playlists() {
  const client = connect()
  const m = makeMappers(client.coverUrl)
  const res = await client.call('getPlaylists')
  return ((res.playlists && res.playlists.playlist) || []).map(m.playlist).filter(Boolean)
}

export async function playlist({ id }) {
  const client = connect()
  const m = makeMappers(client.coverUrl)
  const res = await client.call('getPlaylist', { id: parseId(id).id })
  return m.playlist(res.playlist)
}

export async function createPlaylist({ name, trackIds }) {
  const client = connect()
  const m = makeMappers(client.coverUrl)
  const ids = (trackIds || []).map((trackId) => parseId(trackId).id)
  const res = await client.call('createPlaylist', { name, songId: ids })
  return m.playlist(res.playlist) || { name }
}

export async function renamePlaylist({ id, name }) {
  await connect().call('updatePlaylist', { playlistId: parseId(id).id, name })
}

export async function deletePlaylist({ id }) {
  await connect().call('deletePlaylist', { id: parseId(id).id })
}

export async function addToPlaylist({ id, trackIds }) {
  const client = connect()
  const ids = (trackIds || []).map((trackId) => parseId(trackId).id)
  if (!ids.length) return
  await client.call('updatePlaylist', { playlistId: parseId(id).id, songIdToAdd: ids })
}

export async function removeFromPlaylist({ id, trackIds }) {
  const client = connect()
  const target = parseId(id).id
  const removeIds = new Set((trackIds || []).map((trackId) => parseId(trackId).id))

  const res = await client.call('getPlaylist', { id: target })
  const entries = (res.playlist && res.playlist.entry) || []
  const indexes = []
  entries.forEach((entry, index) => {
    if (removeIds.has(String(entry.id))) indexes.push(index)
  })
  if (!indexes.length) return

  // Subsonic 按位置删除，且删完后续位置会前移，所以从后往前删。
  for (const index of indexes.sort((a, b) => b - a)) {
    await client.call('updatePlaylist', { playlistId: target, songIndexToRemove: index })
  }
}

export async function movePlaylistTrack() {
  // Subsonic 协议只支持「追加到末尾」和「按位置删除」，没有插入到指定位置。
  // 要模拟只能删除+重建歌单，那会换掉歌单 id，代价比收益大。
  throw pluginError('unsupported', '服务器不支持调整歌单内歌曲顺序，请在服务器网页端操作')
}
