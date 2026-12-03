// 把 Subsonic 的数据结构映射成 YesPlayMusic 的 Track / Album / Artist / Playlist。
// 两条铁律：时长一律毫秒；id 只在本插件内唯一（因此统一加前缀）。

const PREFIX = {
  track: 'tr:',
  album: 'al:',
  artist: 'ar:',
  playlist: 'pl:'
}

export function makeId(kind, raw) {
  return PREFIX[kind] + String(raw)
}

export function parseId(raw) {
  const text = String(raw || '')
  for (const kind of Object.keys(PREFIX)) {
    if (text.startsWith(PREFIX[kind])) {
      return { kind, id: text.slice(PREFIX[kind].length) }
    }
  }
  return { kind: null, id: text }
}

/** Subsonic 的 duration 是秒，应用要毫秒。 */
function secondsToMs(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return undefined
  return Math.round(n * 1000)
}

/** 从文件后缀猜 MIME，供 AudioStream.type 使用。 */
const SUFFIX_TYPE = {
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  opus: 'audio/opus',
  wav: 'audio/wav',
  wma: 'audio/x-ms-wma',
  ape: 'audio/x-ape'
}

export function typeFromSuffix(suffix) {
  return SUFFIX_TYPE[String(suffix || '').toLowerCase()]
}

/**
 * @param {(coverArtId:string, size?:number)=>string|undefined} cover
 */
export function makeMappers(cover) {
  function artist(a) {
    if (!a) return undefined
    return {
      id: makeId('artist', a.id),
      name: a.name || a.artist || '未知歌手',
      imageUrl: a.artistImageUrl || undefined
    }
  }

  function album(a) {
    if (!a) return undefined
    const mapped = {
      id: makeId('album', a.id),
      name: a.name || '未知专辑',
      imageUrl: cover(a.coverArt, 300),
      trackCount: a.songCount || undefined,
      released: a.year ? String(a.year) : undefined
    }
    if (a.artist) {
      mapped.artists = [{ id: makeId('artist', a.artistId || a.artist), name: a.artist }]
    }
    if (a.starred) mapped.saved = true
    return mapped
  }

  function track(s) {
    if (!s) return undefined
    const mapped = {
      id: makeId('track', s.id),
      name: s.title || '未知歌曲'
    }
    if (s.artist || s.artistId) {
      mapped.artists = [{ id: makeId('artist', s.artistId || s.artist), name: s.artist || '未知歌手' }]
    }
    if (s.album || s.albumId) {
      mapped.album = {
        id: makeId('album', s.albumId || s.album),
        name: s.album || '未知专辑',
        imageUrl: cover(s.coverArt, 300)
      }
    }
    const duration = secondsToMs(s.duration)
    if (duration) mapped.duration = duration
    return mapped
  }

  function playlist(p) {
    if (!p) return undefined
    const mapped = {
      id: makeId('playlist', p.id),
      name: p.name || '未命名歌单',
      owner: p.owner || undefined,
      trackCount: p.songCount || undefined,
      imageUrl: cover(p.coverArt, 300)
    }
    if (p.comment) mapped.description = p.comment
    if (Array.isArray(p.entry)) mapped.tracks = p.entry.map(track).filter(Boolean)
    return mapped
  }

  return { track, album, artist, playlist }
}

/** 把 OpenSubsonic 的结构化歌词转成应用认识的 lines（含逐字时保留 words）。 */
export function mapStructuredLyrics(entry) {
  if (!entry || !Array.isArray(entry.line)) return null
  const lines = []
  for (const line of entry.line) {
    const start = Number(line.start)
    if (!Number.isFinite(start)) continue
    const item = { start: Math.round(start) }
    if (line.value !== undefined) item.text = String(line.value)
    lines.push(item)
  }
  if (!lines.length) return null
  lines.sort((a, b) => a.start - b.start)
  return lines
}

/** 由 lines 反推一份 LRC 文本，给只认 lrc 的界面兜底。 */
export function linesToLrc(lines) {
  const stamp = (ms) => {
    const total = Math.max(0, Math.round(ms))
    const m = Math.floor(total / 60000)
    const s = Math.floor((total % 60000) / 1000)
    const cs = Math.floor((total % 1000) / 10)
    return `[${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}]`
  }
  return lines.map((line) => `${stamp(line.start)}${line.text || ''}`).join('\n')
}
