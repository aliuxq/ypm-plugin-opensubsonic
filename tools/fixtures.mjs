// 模拟媒体库的数据源。真实使用时不参与运行，只在本地测试里被 mock server 读取。
// 除了几首"像样"的歌，还会生成 55 张填充专辑，用来验证 offset 翻页是否真的有效。

export const ARTISTS = [
  { id: 'ar1', name: 'Aurora Lane', biography: '合成器流行二人组，2019 年成立于杭州。' },
  { id: 'ar2', name: 'Kite & Co.', biography: '卧室制作人，偏爱失真吉他与磁带噪声。' }
]

const BASE_ALBUMS = [
  { id: 'al1', name: 'Night Drive', artist: 'Aurora Lane', artistId: 'ar1', year: 2024, coverArt: 'cover1', created: '2024-06-01T10:00:00Z' },
  { id: 'al2', name: 'Paper Planes', artist: 'Aurora Lane', artistId: 'ar1', year: 2022, coverArt: 'cover2', created: '2022-03-11T10:00:00Z' },
  { id: 'al3', name: 'Static Bloom', artist: 'Kite & Co.', artistId: 'ar2', year: 2025, coverArt: 'cover3', created: '2025-01-20T10:00:00Z' }
]

const BASE_SONGS = [
  { id: 's1', albumId: 'al1', album: 'Night Drive', title: 'Midnight Signal', artist: 'Aurora Lane', artistId: 'ar1', track: 1, duration: 214, suffix: 'mp3', coverArt: 'cover1', created: '2024-06-01T10:00:00Z', replayGain: { trackGain: -6.2, trackPeak: 0.984, albumGain: -6.8, albumPeak: 0.991 } },
  { id: 's2', albumId: 'al1', album: 'Night Drive', title: 'Glass Highway', artist: 'Aurora Lane', artistId: 'ar1', track: 2, duration: 187, suffix: 'mp3', coverArt: 'cover1', created: '2024-06-01T10:00:00Z' },
  { id: 's3', albumId: 'al1', album: 'Night Drive', title: 'Neon Rain', artist: 'Aurora Lane', artistId: 'ar1', track: 3, duration: 243, suffix: 'flac', coverArt: 'cover1', created: '2024-06-01T10:00:00Z' },
  { id: 's4', albumId: 'al2', album: 'Paper Planes', title: 'Folded Wings', artist: 'Aurora Lane', artistId: 'ar1', track: 1, duration: 198, suffix: 'mp3', coverArt: 'cover2', created: '2022-03-11T10:00:00Z' },
  { id: 's5', albumId: 'al2', album: 'Paper Planes', title: 'Paper Planes', artist: 'Aurora Lane', artistId: 'ar1', track: 2, duration: 226, suffix: 'mp3', coverArt: 'cover2', created: '2022-03-11T10:00:00Z' },
  { id: 's6', albumId: 'al3', album: 'Static Bloom', title: 'Static Bloom', artist: 'Kite & Co.', artistId: 'ar2', track: 1, duration: 201, suffix: 'm4a', coverArt: 'cover3', created: '2025-01-20T10:00:00Z' },
  { id: 's7', albumId: 'al3', album: 'Static Bloom', title: 'Wire & Bone', artist: 'Kite & Co.', artistId: 'ar2', track: 2, duration: 175, suffix: 'mp3', coverArt: 'cover3', created: '2025-01-20T10:00:00Z' },
  { id: 's8', albumId: 'al3', album: 'Static Bloom', title: 'Slow Collapse', artist: 'Kite & Co.', artistId: 'ar2', track: 3, duration: 288, suffix: 'mp3', coverArt: 'cover3', created: '2025-01-20T10:00:00Z' }
]

const FILLER_COUNT = 55

function makeFillers() {
  const albums = []
  const songs = []
  for (let i = 1; i <= FILLER_COUNT; i += 1) {
    const n = String(i).padStart(2, '0')
    const albumId = `f${n}`
    albums.push({
      id: albumId,
      name: `Filler Album ${n}`,
      artist: 'Filler Ensemble',
      artistId: 'ar3',
      year: 2021,
      coverArt: 'cover1',
      created: `2021-0${(i % 9) + 1}-01T10:00:00Z`
    })
    songs.push({
      id: `f${n}s1`,
      albumId,
      album: `Filler Album ${n}`,
      title: `Filler Track ${n}`,
      artist: 'Filler Ensemble',
      artistId: 'ar3',
      track: 1,
      duration: 120 + i,
      suffix: 'mp3',
      coverArt: 'cover1',
      created: `2021-0${(i % 9) + 1}-01T10:00:00Z`
    })
  }
  return { albums, songs }
}

const fillers = makeFillers()

export const ALBUMS = [...BASE_ALBUMS, ...fillers.albums]
export const SONGS = [...BASE_SONGS, ...fillers.songs]

export const ALL_ARTISTS = [
  ...ARTISTS,
  { id: 'ar3', name: 'Filler Ensemble', biography: '用于测试翻页的填充歌手。' }
]

export const PLAYLISTS = [
  { id: 'pl1', name: '深夜通勤', owner: 'tester', comment: '开车时听的', songIds: ['s1', 's3', 's6'] },
  { id: 'pl2', name: 'Focus', owner: 'tester', comment: '写代码用', songIds: ['s2', 's8'] }
]

export const LYRICS_LRC = `[00:00.00]Midnight Signal
[00:12.40]路灯把影子拉得很长
[00:18.90]我们都没说话
[00:25.10]只有引擎在低声唱
[00:33.60]穿过这座睡着的城市
[00:41.20]仪表盘亮着蓝色的光
[00:49.00]像一条没有尽头的河`

export const AUTH = {
  username: 'tester',
  password: 'test1234',
  apiKey: 'test-api-key-0001'
}
