// Subsonic / OpenSubsonic 协议客户端。
// 只依赖 QuickJS 提供的 fetch、URLSearchParams、AbortSignal，以及 host.crypto.md5。

const CLIENT_NAME = 'YesPlayMusic'
const API_VERSION = '1.16.1'
const DEFAULT_TIMEOUT = 15000

/**
 * 构造带错误码的异常。文档里的错误码：signIn / setup / unavailable / unsupported。
 * retryable 供宿主判断要不要给用户"重试"入口（网络类错误才值得重试）。
 */
export function pluginError(code, message, retryable = false) {
  return Object.assign(new Error(message || code), { code, retryable })
}

/** 归一化服务器地址：补协议、去尾斜杠、容忍用户把 /rest 也填进来。 */
export function normalizeServer(server) {
  let s = String(server || '').trim()
  if (!s) return ''
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s
  s = s.replace(/\/+$/, '')
  s = s.replace(/\/rest$/i, '')
  return s
}

function md5(text) {
  return host.crypto.md5(String(text))
}

function randomSalt() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
}

// 整个会话复用同一个 salt。这样封面、音频的 URL 是稳定的，
// 宿主可以正常命中图片/音频缓存；每次换 salt 会让缓存全部失效。
const SESSION_SALT = randomSalt()

function timeoutSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms)
  }
  const controller = new AbortController()
  setTimeout(() => controller.abort(), ms)
  return controller.signal
}

/**
 * 创建客户端。
 * @param {{server:string, username?:string, password?:string, apiKey?:string, transcode?:boolean}} settings
 */
export function createClient(settings) {
  const base = normalizeServer(settings.server)
  if (!base) throw pluginError('setup', '请先在插件设置里填写服务器地址')
  if (!settings.apiKey && !(settings.username && settings.password)) {
    throw pluginError('setup', '请填写用户名和密码，或者填写 API Key')
  }

  /** 生成认证参数。密码模式用 salt + md5(password+salt)，这是 Subsonic 的标准做法。 */
  function authParams() {
    const params = new URLSearchParams()
    params.set('v', API_VERSION)
    params.set('c', CLIENT_NAME)
    params.set('f', 'json')
    if (settings.apiKey) {
      params.set('apiKey', settings.apiKey)
    } else {
      params.set('u', settings.username)
      params.set('s', SESSION_SALT)
      params.set('t', md5(String(settings.password) + SESSION_SALT))
    }
    return params
  }

  /** 拼一个可直接交给 <audio> / <img> 或播放器的 URL（凭据在 query 里）。 */
  function mediaUrl(endpoint, params = {}) {
    const q = authParams()
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null || value === '') continue
      // 数组值会展开成重复的同名参数，Subsonic 的 songIdToAdd 就靠这个。
      if (Array.isArray(value)) {
        for (const item of value) {
          if (item !== undefined && item !== null && item !== '') q.append(key, String(item))
        }
      } else {
        q.set(key, String(value))
      }
    }
    return `${base}/rest/${endpoint}.view?${q.toString()}`
  }

  /**
   * 调一个 API 端点，返回 subsonic-response 的内部对象。
   */
  async function call(endpoint, params = {}, options = {}) {
    const url = mediaUrl(endpoint, params)
    const timeout = options.timeout || DEFAULT_TIMEOUT
    let res
    try {
      res = await fetch(url, { signal: timeoutSignal(timeout) })
    } catch (err) {
      const reason = err && err.name === 'AbortError' ? '请求超时' : (err && err.message) || '网络错误'
      throw pluginError('unavailable', `连不上 ${base}：${reason}`, true)
    }

    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        throw pluginError('signIn', '服务器拒绝访问，请检查账号、密码或 API Key')
      }
      throw pluginError('unavailable', `服务器返回 HTTP ${res.status}`, res.status >= 500)
    }

    const text = await res.text()
    let body
    try {
      body = JSON.parse(text)
    } catch {
      // 常见于反代返回了 HTML 登录页或 302 落地页。
      throw pluginError(
        'unavailable',
        '服务器返回的不是 JSON。如果是反代，请确认填的是最终地址，且没有被跳转到登录页。'
      )
    }

    const payload = body['subsonic-response']
    if (!payload) throw pluginError('unavailable', '响应格式不对：缺少 subsonic-response')

    if (payload.status !== 'ok') {
      const code = payload.error && payload.error.code
      const message = (payload.error && payload.error.message) || `Subsonic 错误 ${code}`
      if (code === 40 || code === 41 || code === 42 || code === 43 || code === 44) {
        throw pluginError('signIn', message)
      }
      // 0 是服务器的通用错误，通常值得重试一次。
      throw pluginError('unavailable', message, code === 0)
    }
    return payload
  }

  return {
    base,
    call,
    mediaUrl,
    coverUrl(coverArtId, size = 300) {
      if (!coverArtId) return undefined
      return mediaUrl('getCoverArt', { id: coverArtId, size })
    },
    streamUrl(songId, params) {
      return mediaUrl('stream', { id: songId, ...params })
    }
  }
}
