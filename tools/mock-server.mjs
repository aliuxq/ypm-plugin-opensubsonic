// 一个零依赖的 OpenSubsonic 模拟服务器。
//
// 用途：让你在没有 NAS 的情况下把插件的每一条链路都跑通。
// 启动：node tools/mock-server.mjs
// 也可以在测试里 import { createMockServer } 直接启动（随机端口）。

import http from 'node:http'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { ALBUMS, SONGS, ALL_ARTISTS, PLAYLISTS, LYRICS_LRC, AUTH } from './fixtures.mjs'

const md5 = (text) => createHash('md5').update(String(text)).digest('hex')

// 1x1 PNG，够应用显示封面占位，不必准备真实图片。
const COVER_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/** 生成 1 秒静音 WAV。应用真的能"播放"它，只是听不到声音。 */
function silentWav(seconds = 1, rate = 8000) {
  const dataSize = seconds * rate
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(rate, 24)
  buf.writeUInt32LE(rate, 28)
  buf.writeUInt16LE(1, 32)
  buf.writeUInt16LE(8, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  buf.fill(128, 44)
  return buf
}

const WAV = silentWav()

export function createMockServer(options = {}) {
  const structuredLyrics = options.structuredLyrics !== false

  const albums = ALBUMS.map((a) => ({ ...a, starred: false, playCount: 0 }))
  const songs = SONGS.map((s) => ({ ...s, starred: false, playCount: 0 }))
  const playlists = PLAYLISTS.map((p, i) => ({ ...p, id: p.id, created: '2025-02-01T10:00:00Z', songIds: [...p.songIds], order: i }))
  let nextPlaylistId = 100

  const findSong = (id) => songs.find((s) => s.id === id)
  const findAlbum = (id) => albums.find((a) => a.id === id)
  const findArtist = (id) => ALL_ARTISTS.find((a) => a.id === id)

  function songJson(s) {
    const out = {
      id: s.id,
      parent: s.albumId,
      isDir: false,
      title: s.title,
      album: s.album,
      artist: s.artist,
      track: s.track,
      year: 2024,
      genre: 'Synthpop',
      coverArt: s.coverArt,
      size: 1024 * 1024,
      contentType: s.suffix === 'flac' ? 'audio/flac' : 'audio/mpeg',
      suffix: s.suffix,
      duration: s.duration,
      bitRate: 320,
      path: `${s.artist}/${s.album}/${s.title}.${s.suffix}`,
      albumId: s.albumId,
      artistId: s.artistId,
      type: 'music',
      created: s.created,
      playCount: s.playCount
    }
    if (s.starred) out.starred = '2025-01-01T00:00:00Z'
    if (s.replayGain) out.replayGain = s.replayGain
    return out
  }

  function albumJson(a) {
    const tracks = songs.filter((s) => s.albumId === a.id)
    const out = {
      id: a.id,
      name: a.name,
      artist: a.artist,
      artistId: a.artistId,
      coverArt: a.coverArt,
      songCount: tracks.length,
      duration: tracks.reduce((sum, s) => sum + s.duration, 0),
      created: a.created,
      year: a.year,
      genre: 'Synthpop',
      playCount: a.playCount
    }
    if (a.starred) out.starred = '2025-01-01T00:00:00Z'
    return out
  }

  function artistJson(a) {
    return {
      id: a.id,
      name: a.name,
      albumCount: albums.filter((x) => x.artistId === a.id).length,
      artistImageUrl: `http://127.0.0.1/cover1`
    }
  }

  function playlistJson(p, withEntries) {
    const out = {
      id: p.id,
      name: p.name,
      owner: p.owner,
      comment: p.comment,
      songCount: p.songIds.length,
      duration: p.songIds.reduce((sum, id) => {
        const s = findSong(id)
        return sum + (s ? s.duration : 0)
      }, 0),
      created: p.created,
      coverArt: 'cover2'
    }
    if (withEntries) {
      out.entry = p.songIds.map((id) => findSong(id)).filter(Boolean).map(songJson)
    }
    return out
  }

  function ok(res, payload = {}) {
    const body = JSON.stringify({ 'subsonic-response': { status: 'ok', version: '1.16.1', ...payload } })
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' })
    res.end(body)
  }

  function fail(res, code, message) {
    const body = JSON.stringify({
      'subsonic-response': { status: 'failed', version: '1.16.1', error: { code, message } }
    })
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' })
    res.end(body)
  }

  function checkAuth(q) {
    const apiKey = q.get('apiKey')
    if (apiKey) return apiKey === AUTH.apiKey ? null : { code: 40, message: 'Wrong API key' }
    const u = q.get('u')
    const t = q.get('t')
    const s = q.get('s')
    if (!u) return { code: 10, message: 'Missing username' }
    if (!t || !s) return { code: 10, message: 'Missing token or salt' }
    if (u !== AUTH.username || t !== md5(AUTH.password + s)) {
      return { code: 40, message: 'Wrong username or password' }
    }
    return null
  }

  const sorters = {
    newest: (a, b) => String(b.created).localeCompare(String(a.created)),
    recent: (a, b) => String(b.created).localeCompare(String(a.created)),
    frequent: (a, b) => b.playCount - a.playCount,
    alphabeticalByName: (a, b) => a.name.localeCompare(b.name),
    alphabeticalByArtist: (a, b) => a.artist.localeCompare(b.artist) || a.name.localeCompare(b.name)
  }

  function albumList(type, size, offset) {
    let list
    if (type === 'starred') {
      list = albums.filter((a) => a.starred)
    } else if (type === 'random') {
      list = [...albums].sort(() => Math.random() - 0.5)
    } else {
      const sorter = sorters[type] || sorters.alphabeticalByName
      list = [...albums].sort(sorter)
    }
    return list.slice(offset, offset + size).map(albumJson)
  }

  const handlers = {
    ping: (q, res) => ok(res, { openSubsonic: true }),

    getLicense: (q, res) => ok(res, { license: { valid: true } }),

    getScanStatus: (q, res) => ok(res, { scanStatus: { scanning: false, count: songs.length } }),

    getAlbumList2: (q, res) => {
      const size = Number(q.get('size')) || 10
      const offset = Number(q.get('offset')) || 0
      ok(res, { albumList2: { album: albumList(q.get('type') || 'newest', size, offset) } })
    },

    getAlbum: (q, res) => {
      const album = findAlbum(q.get('id'))
      if (!album) return fail(res, 70, 'Album not found')
      const payload = albumJson(album)
      payload.song = songs.filter((s) => s.albumId === album.id).map(songJson)
      ok(res, { album: payload })
    },

    getArtist: (q, res) => {
      const artist = findArtist(q.get('id'))
      if (!artist) return fail(res, 70, 'Artist not found')
      const payload = artistJson(artist)
      payload.album = albums.filter((a) => a.artistId === artist.id).map(albumJson)
      ok(res, { artist: payload })
    },

    getArtists: (q, res) => {
      const groups = new Map()
      for (const artist of ALL_ARTISTS) {
        const letter = artist.name[0].toUpperCase()
        if (!groups.has(letter)) groups.set(letter, [])
        groups.get(letter).push(artistJson(artist))
      }
      const index = [...groups.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([name, artist]) => ({ name, artist }))
      ok(res, { artists: { ignoredArticles: 'The El La Los Las Le Les', index } })
    },

    getArtistInfo2: (q, res) => {
      const artist = findArtist(q.get('id'))
      if (!artist) return fail(res, 70, 'Artist not found')
      ok(res, {
        artistInfo2: {
          biography: artist.biography || '',
          similarArtist: ALL_ARTISTS.filter((a) => a.id !== artist.id).slice(0, 3).map(artistJson),
          largeImageUrl: 'http://127.0.0.1/cover3'
        }
      })
    },

    getTopSongs: (q, res) => {
      const name = q.get('artist') || ''
      const count = Number(q.get('count')) || 50
      const list = songs.filter((s) => s.artist === name).slice(0, count).map(songJson)
      ok(res, { topSongs: { song: list } })
    },

    getSong: (q, res) => {
      const song = findSong(q.get('id'))
      if (!song) return fail(res, 70, 'Song not found')
      ok(res, { song: songJson(song) })
    },

    getStarred2: (q, res) => {
      ok(res, {
        starred2: {
          song: songs.filter((s) => s.starred).map(songJson),
          album: albums.filter((a) => a.starred).map(albumJson),
          artist: []
        }
      })
    },

    star: (q, res) => {
      const id = q.get('id') || q.get('albumId') || q.get('artistId')
      const song = findSong(id)
      if (song) song.starred = true
      const album = findAlbum(id)
      if (album) album.starred = true
      if (!song && !album) return fail(res, 70, 'Not found')
      ok(res)
    },

    unstar: (q, res) => {
      const id = q.get('id') || q.get('albumId') || q.get('artistId')
      const song = findSong(id)
      if (song) song.starred = false
      const album = findAlbum(id)
      if (album) album.starred = false
      if (!song && !album) return fail(res, 70, 'Not found')
      ok(res)
    },

    search3: (q, res) => {
      const query = (q.get('query') || '').toLowerCase()
      const match = (text) => String(text || '').toLowerCase().includes(query)
      const slice = (list, countKey, offsetKey, mapper) => {
        const count = Number(q.get(countKey))
        const offset = Number(q.get(offsetKey)) || 0
        const picked = list.slice(offset, offset + (Number.isFinite(count) ? count : list.length))
        return picked.map(mapper)
      }
      ok(res, {
        searchResult3: {
          artist: slice(ALL_ARTISTS.filter((a) => match(a.name)), 'artistCount', 'artistOffset', artistJson),
          album: slice(albums.filter((a) => match(a.name) || match(a.artist)), 'albumCount', 'albumOffset', albumJson),
          song: slice(songs.filter((s) => match(s.title) || match(s.artist) || match(s.album)), 'songCount', 'songOffset', songJson)
        }
      })
    },

    getSimilarSongs2: (q, res) => {
      const song = findSong(q.get('id'))
      if (!song) return fail(res, 70, 'Song not found')
      const count = Number(q.get('count')) || 50
      const list = songs.filter((s) => s.id !== song.id && s.artistId === song.artistId).slice(0, count)
      ok(res, { similarSongs2: { song: list.map(songJson) } })
    },

    getPlaylists: (q, res) => {
      ok(res, { playlists: { playlist: playlists.map((p) => playlistJson(p, false)) } })
    },

    getPlaylist: (q, res) => {
      const playlist = playlists.find((p) => p.id === q.get('id'))
      if (!playlist) return fail(res, 70, 'Playlist not found')
      ok(res, { playlist: playlistJson(playlist, true) })
    },

    createPlaylist: (q, res) => {
      const name = q.get('name') || '未命名歌单'
      const ids = q.getAll('songId')
      const playlist = {
        id: `pl${nextPlaylistId++}`,
        name,
        owner: AUTH.username,
        comment: '',
        songIds: ids.filter((id) => findSong(id)),
        created: new Date().toISOString(),
        order: playlists.length
      }
      playlists.push(playlist)
      ok(res, { playlist: playlistJson(playlist, true) })
    },

    updatePlaylist: (q, res) => {
      const playlist = playlists.find((p) => p.id === q.get('playlistId'))
      if (!playlist) return fail(res, 70, 'Playlist not found')
      const name = q.get('name')
      if (name) playlist.name = name
      for (const id of q.getAll('songIdToAdd')) {
        if (findSong(id)) playlist.songIds.push(id)
      }
      const indexes = q.getAll('songIndexToRemove').map(Number).filter(Number.isFinite)
      for (const index of indexes.sort((a, b) => b - a)) {
        playlist.songIds.splice(index, 1)
      }
      ok(res)
    },

    deletePlaylist: (q, res) => {
      const index = playlists.findIndex((p) => p.id === q.get('id'))
      if (index < 0) return fail(res, 70, 'Playlist not found')
      playlists.splice(index, 1)
      ok(res)
    },

    getLyrics: (q, res) => {
      const title = q.get('title') || ''
      if (!title.includes('Midnight')) return fail(res, 70, 'Lyrics not found')
      ok(res, { lyrics: { artist: q.get('artist') || '', title, value: LYRICS_LRC } })
    },

    getCoverArt: (q, res) => {
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' })
      res.end(COVER_PNG)
    },

    stream: (q, res, req) => {
      const song = findSong(q.get('id'))
      if (!song) return fail(res, 70, 'Song not found')

      const total = WAV.length
      const range = req.headers.range
      const matched = range && /bytes=(\d*)-(\d*)/.exec(range)

      // 支持 Range，否则应用里拖动进度条会失效。
      if (matched) {
        const start = matched[1] ? Number(matched[1]) : 0
        const end = Math.min(matched[2] ? Number(matched[2]) : total - 1, total - 1)
        const chunk = WAV.subarray(start, end + 1)
        res.writeHead(206, {
          'content-type': 'audio/wav',
          'content-length': chunk.length,
          'content-range': `bytes ${start}-${end}/${total}`,
          'accept-ranges': 'bytes'
        })
        return res.end(chunk)
      }

      res.writeHead(200, {
        'content-type': 'audio/wav',
        'content-length': total,
        'accept-ranges': 'bytes'
      })
      res.end(WAV)
    }
  }

  if (structuredLyrics) {
    handlers.getLyricsBySongId = (q, res) => {
      const song = findSong(q.get('id'))
      if (!song || !song.title.includes('Midnight')) {
        return ok(res, { lyricsList: { structuredLyrics: [] } })
      }
      const raw = LYRICS_LRC.split('\n')
      const line = raw
        .map((text) => {
          const m = text.match(/^\[(\d+):(\d+)\.(\d+)\](.*)$/)
          if (!m) return null
          const start = Number(m[1]) * 60000 + Number(m[2]) * 1000 + Number(m[3]) * 10
          return { start, value: m[4] }
        })
        .filter(Boolean)
      ok(res, {
        lyricsList: {
          structuredLyrics: [{ displayArtist: song.artist, displayTitle: song.title, lang: 'zh', synced: true, line }]
        }
      })
    }
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (url.pathname === '/') {
      const names = Object.keys(handlers).sort()
      const html = `<!doctype html><meta charset="utf-8"><title>Mock OpenSubsonic</title>
<h1>Mock OpenSubsonic server</h1>
<p>用户名 <code>${AUTH.username}</code> · 密码 <code>${AUTH.password}</code> · API Key <code>${AUTH.apiKey}</code></p>
<p>在插件设置里填 <code>http://127.0.0.1:PORT</code>（不含 /rest）。</p>
<ul>${names.map((n) => `<li>/rest/${n}.view</li>`).join('')}</ul>`
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      return res.end(html)
    }

    const matched = url.pathname.match(/^\/rest\/([A-Za-z0-9]+)(?:\.view)?$/)
    if (!matched) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      return res.end('not found')
    }

    const endpoint = matched[1]
    const query = url.searchParams
    const authError = checkAuth(query)
    if (options.log) {
      const stamp = new Date().toISOString().slice(11, 19)
      console.log(`[${stamp}] ${authError ? 'DENY' : 'ok  '} ${endpoint}`)
    }
    if (authError) return fail(res, authError.code, authError.message)

    const handler = handlers[endpoint]
    if (!handler) return fail(res, 0, `Unsupported endpoint: ${endpoint}`)

    try {
      handler(query, res, req)
    } catch (err) {
      fail(res, 0, err.message)
    }
  })

  return {
    server,
    listen(port = 0) {
      return new Promise((resolve) => {
        server.listen(port, '127.0.0.1', () => {
          const actual = server.address().port
          resolve({ url: `http://127.0.0.1:${actual}`, port: actual })
        })
      })
    },
    close() {
      return new Promise((resolve) => server.close(resolve))
    }
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  const port = Number(process.argv[2]) || 4533
  const app = createMockServer({ log: true })
  app.listen(port).then(({ url }) => {
    console.log('Mock OpenSubsonic server')
    console.log('  url      ' + url)
    console.log('  user     ' + AUTH.username)
    console.log('  pass     ' + AUTH.password)
    console.log('  api key  ' + AUTH.apiKey)
    console.log('')
    console.log('插件设置里"服务器地址"填 ' + url + '（不要加 /rest）')
    console.log('浏览器打开 ' + url + ' 可以看端点清单。Ctrl+C 停止。')
  })
}
