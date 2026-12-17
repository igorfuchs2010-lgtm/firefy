/**
 * FIREFY
 * Online catalogs (legal/free sources): Audius + Internet Archive
 * Local library: imported audio files persisted in IndexedDB (this device only)
 * Downloads: enabled only when the source provides a downloadable URL.
 */
(() => {
  'use strict';

  // -------------------- CONFIG --------------------
  const AUDIUS_API = 'https://api.audius.co';
  const AUDIUS_APP = 'firefy';
  const TRENDING_LIMIT = 10;
  const SEARCH_LIMIT_AUDIUS = 12;
  const SEARCH_LIMIT_ARCHIVE = 12;
  const ARCHIVE_TRENDING_LIMIT = 6;
  const DB_NAME = 'firefy_db';
  const DB_VERSION = 2;
  const DB_STORE = 'local_tracks';
  const DB_OFFLINE_STORE = 'offline_tracks';

  // YouTube Data API v3 (metadados + player oficial embed)
  const YT_KEY_LS = 'firefy_yt_key';
  const YT_QUOTA_LS = 'firefy_yt_quota';
  const YT_MINI_LS = 'firefy_yt_mini';
  const YT_SIZE_LS = 'firefy_yt_size_v1';
  // Tamanho escolhido pelo usuário (pequeno/médio). Mantém compatibilidade com
  // a preferência antiga de mini player gravada em firefy_yt_mini.
  const YT_SAVED_SIZE = (() => {
    const saved = loadJSON(YT_SIZE_LS, null);
    if (saved === 'small' || saved === 'medium') return saved;
    return loadJSON(YT_MINI_LS, false) ? 'small' : null;
  })();
  // Chave local opcional para o app desktop (arquivo yt-key.local.json na pasta do app,
  // ignorado pelo git). Nunca é publicada no site.
  const YT_LOCAL_OFF_LS = 'firefy_yt_local_off';
  // Chave pública do app (yt-key.public.json): vai junto com o site/app para a
  // busca do YouTube já funcionar no primeiro acesso, sem ninguém conectar nada.
  // Não é segredo (qualquer app web do Google expõe a chave); a proteção é a
  // restrição no Google Cloud: só YouTube Data API v3 + referenciadores do site.
  const YT_PUBLIC_KEY_FILE = 'yt-key.public.json';
  const YT_SEARCH_UNITS = 100;   // custo de search.list
  const YT_DETAILS_UNITS = 1;    // custo de videos.list
  const YT_DAILY_UNITS = 10000;  // cota gratuita padrão do Google

  // -------------------- STATE --------------------
  const state = {
    tracks: [],          // home mixed list
    queue: [],
    queueIndex: -1,
    current: null,
    playing: false,
    shuffle: false,
    repeat: 'off',       // off | all | one
    liked: loadJSON('firefy_liked', {}),
    localTracks: [],
    offlineTracks: [],
    offline: (typeof navigator !== 'undefined' && navigator.onLine === false),
    searchResults: [],
    searchTimer: null,
    view: 'home',
    mode: 'audio',           // audio | youtube (quem está tocando agora)
    ytResults: [],
    ytKey: loadJSON(YT_KEY_LS, ''),
    ytKeyLocal: false,
    ytKeyBuiltin: false,
    yt: {
      apiPromise: null,
      player: null,
      ready: false,
      timer: null,
      lastError: null,
      size: YT_SAVED_SIZE || 'medium',
      sizePref: YT_SAVED_SIZE,
      mini: YT_SAVED_SIZE === 'small',
      miniPref: YT_SAVED_SIZE === 'small'
    },
  };

  // -------------------- DOM --------------------
  const $ = (id) => document.getElementById(id);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));

  const audio = $('audio');
  const trendingGrid = $('trendingGrid');
  const homeTrackList = $('homeTrackList');
  const searchInput = $('searchInput');
  const searchResults = $('searchResults');
  const searchHint = $('searchHint');
  const likedList = $('likedList');
  const localList = $('localList');
  const playerTitle = $('playerTitle');
  const playerArtist = $('playerArtist');
  const playerCoverImg = $('playerCoverImg');
  const btnPlay = $('btnPlay');
  const iconPlay = $('iconPlay');
  const iconPause = $('iconPause');
  const btnPrev = $('btnPrev');
  const btnNext = $('btnNext');
  const btnShuffle = $('btnShuffle');
  const btnRepeat = $('btnRepeat');
  const btnLike = $('btnLike');
  const btnDownload = $('btnDownload');
  const progressRange = $('progressRange');
  const progressFill = $('progressFill');
  const timeCurrent = $('timeCurrent');
  const timeTotal = $('timeTotal');
  const volumeRange = $('volumeRange');
  const btnMute = $('btnMute');
  const iconVol = $('iconVol');
  const iconMute = $('iconMute');
  const btnHeroPlay = $('btnHeroPlay');
  const btnHeroShuffle = $('btnHeroShuffle');
  const heroTrackCount = $('heroTrackCount');
  const localFileInput = $('localFileInput');
  const btnClearLocal = $('btnClearLocal');
  const offlineBanner = $('offlineBanner');
  const offlineList = $('offlineList');
  const btnClearOffline = $('btnClearOffline');

  // -------------------- UTIL --------------------
  function loadJSON(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; }
    catch { return fallback; }
  }
  function saveJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
  }
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  function fmtTime(sec) {
    if (!isFinite(sec) || sec < 0) return '0:00';
    const s = Math.floor(sec % 60);
    const m = Math.floor(sec / 60);
    return m + ':' + String(s).padStart(2, '0');
  }
  function fmtPlays(n) {
    if (n == null) return '-';
    if (n >= 1000000) return (n / 1000000).toFixed(1).replace(/\.0$/, '') + 'M';
    if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
    return String(n);
  }
  function uid() { return 't_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
  function debounce(fn, ms) {
    let t; return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  }
  function isLocalSrc(src) {
    return typeof src === 'string' && (src.startsWith('blob:') || src.startsWith('data:'));
  }
  function prepareAudioForSource(src) {
    // Never force CORS on the media element: some public hosts don't send
    // Access-Control-Allow-Origin, which would break playback entirely.
    audio.removeAttribute('crossorigin');
  }
  function safeFileName(name) {
    return String(name || 'track').replace(/[\\/:*?"<>|]+/g, '_').trim().slice(0, 120) || 'track';
  }
  function sourceBadge(source, isLocal, track) {
    if (isLocal || source === 'Local') return '<span class="source-badge source-local">Local</span>';
    if (source === 'Audius') return '<span class="source-badge source-audius">Audius</span>';
    if (source === 'Internet Archive') return '<span class="source-badge source-archive">Archive</span>';
    if (source === 'YouTube') return `<span class="source-badge source-youtube"${track.ytMusic ? ' title="Música do catálogo do YouTube Music"' : ''}>${track.ytMusic ? 'YouTube Music' : 'YouTube'}</span>`;
    return `<span class="source-badge">${esc(source || 'Online')}</span>`;
  }

  // -------------------- INDEXED DB (local library) --------------------
  function openDB() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        reject(new Error('IndexedDB não suportado'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) {
          db.createObjectStore(DB_STORE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(DB_OFFLINE_STORE)) {
          db.createObjectStore(DB_OFFLINE_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Erro ao abrir banco local'));
    });
  }

  async function dbGetAllLocalTracks() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readonly');
      const store = tx.objectStore(DB_STORE);
      const req = store.getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => reject(req.error);
    });
  }

  async function dbPutLocalTrack(record) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function dbDeleteLocalTrack(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function dbClearLocalTracks() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // -------------------- OFFLINE CACHE (IndexedDB) --------------------
  async function dbGetAllOfflineTracks() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_OFFLINE_STORE, 'readonly');
      const req = tx.objectStore(DB_OFFLINE_STORE).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => reject(req.error);
    });
  }

  async function dbPutOfflineTrack(record) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_OFFLINE_STORE, 'readwrite');
      tx.objectStore(DB_OFFLINE_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function dbDeleteOfflineTrack(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_OFFLINE_STORE, 'readwrite');
      tx.objectStore(DB_OFFLINE_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function dbClearOfflineTracks() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_OFFLINE_STORE, 'readwrite');
      tx.objectStore(DB_OFFLINE_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  function localRecordToTrack(record) {
    const blob = record.blob;
    const url = URL.createObjectURL(blob);
    return {
      id: record.id,
      title: record.title || record.fileName || 'Faixa local',
      artist: record.artist || 'Arquivo local',
      artwork: record.artwork || null,
      duration: Number(record.duration) || 0,
      streamUrl: url,
      downloadUrl: url,
      downloadName: record.fileName || (safeFileName(record.title) + '.mp3'),
      isLocal: true,
      source: 'Local',
      fileName: record.fileName || '',
      mimeType: record.mimeType || blob?.type || 'audio/mpeg',
      _blob: blob,
    };
  }

  async function loadLocalLibrary() {
    try {
      const records = await dbGetAllLocalTracks();
      // newest last by addedAt, then name
      records.sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
      // revoke old object URLs if any
      state.localTracks.forEach(t => { if (t.streamUrl && t.streamUrl.startsWith('blob:')) URL.revokeObjectURL(t.streamUrl); });
      state.localTracks = records.map(localRecordToTrack);
      renderLocal();
    } catch (err) {
      console.warn('Não foi possível carregar biblioteca local persistida:', err);
      // fallback: keep in-memory only
      renderLocal();
    }
  }

  function offlineRecordToTrack(record) {
    const blob = record.blob;
    const url = URL.createObjectURL(blob);
    return {
      id: record.id,
      originalId: record.originalId || record.id,
      title: record.title || 'Faixa offline',
      artist: record.artist || 'Desconhecido',
      artwork: record.artwork || null,
      duration: Number(record.duration) || 0,
      streamUrl: url,
      downloadUrl: url,
      downloadName: record.fileName || (safeFileName(record.title) + '.mp3'),
      isLocal: true,
      isOffline: true,
      source: record.source || 'Offline',
      fileName: record.fileName || '',
      mimeType: record.mimeType || blob?.type || 'audio/mpeg',
      _blob: blob,
    };
  }

  async function loadOfflineLibrary() {
    try {
      const records = await dbGetAllOfflineTracks();
      records.sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
      state.offlineTracks.forEach(t => { if (t.streamUrl && t.streamUrl.startsWith('blob:')) URL.revokeObjectURL(t.streamUrl); });
      state.offlineTracks = records.map(offlineRecordToTrack);
      renderOffline();
    } catch (err) {
      console.warn('Não foi possível carregar faixas offline:', err);
      renderOffline();
    }
  }
  // -------------------- ONLINE SOURCES --------------------
  function streamUrlForAudius(trackId) {
    return `${AUDIUS_API}/v1/tracks/${encodeURIComponent(trackId)}/stream?app_name=${encodeURIComponent(AUDIUS_APP)}`;
  }

  function normalizeAudiusTrack(t) {
    const artwork = t.artwork?.['480x480'] || t.artwork?.['150x150'] || t.artwork?.['1000x1000'] || null;
    const downloadable = !!(t.downloadable || t.is_downloadable || t.download?.url || t.download?.cid);
    // Audius stream endpoint is the safest playable URL; also usable as download fallback for free tracks.
    const streamUrl = streamUrlForAudius(t.id);
    return {
      id: 'audius_' + t.id,
      audiusId: t.id,
      title: t.title || 'Sem título',
      artist: t.user?.name || t.user?.handle || 'Artista desconhecido',
      artwork,
      duration: Number(t.duration) || 0,
      streamUrl,
      downloadUrl: downloadable ? streamUrl : streamUrl, // allow saving stream when source is free/public
      downloadName: safeFileName((t.user?.name || 'Audius') + ' - ' + (t.title || 'track')) + '.mp3',
      permalink: t.permalink ? `https://audius.co${t.permalink}` : null,
      plays: t.play_count ?? null,
      isLocal: false,
      source: 'Audius'
    };
  }

  async function fetchAudiusTrending() {
    const url = `${AUDIUS_API}/v1/tracks/trending?app_name=${encodeURIComponent(AUDIUS_APP)}&limit=${TRENDING_LIMIT}&time=week`;
    const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (!res.ok) throw new Error('Audius trending falhou (' + res.status + ')');
    const json = await res.json();
    const list = Array.isArray(json.data) ? json.data : [];
    return list.map(normalizeAudiusTrack);
  }

  async function searchAudius(query) {
    const url = `${AUDIUS_API}/v1/tracks/search?app_name=${encodeURIComponent(AUDIUS_APP)}&query=${encodeURIComponent(query)}&limit=${SEARCH_LIMIT_AUDIUS}`;
    const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (!res.ok) throw new Error('Audius busca falhou (' + res.status + ')');
    const json = await res.json();
    const list = Array.isArray(json.data) ? json.data : [];
    return list.map(normalizeAudiusTrack);
  }

  // -------- Internet Archive --------
  function iaFileUrl(identifier, fileName) {
    return `https://archive.org/download/${encodeURIComponent(identifier)}/${encodeURIComponent(fileName)}`;
  }
  function normalizeArchiveDoc(doc) {
    // This is an item-level result; playable track will be resolved lazily when needed.
    const identifier = doc.identifier;
    const title = doc.title || identifier;
    const creator = Array.isArray(doc.creator) ? doc.creator.join(', ') : (doc.creator || 'Internet Archive');
    return {
      id: 'ia_' + identifier,
      iaIdentifier: identifier,
      title,
      artist: creator,
      artwork: `https://archive.org/services/img/${encodeURIComponent(identifier)}`,
      duration: 0,
      streamUrl: null,      // resolved on play
      downloadUrl: null,    // resolved on play/download
      downloadName: safeFileName(creator + ' - ' + title) + '.mp3',
      permalink: `https://archive.org/details/${encodeURIComponent(identifier)}`,
      plays: doc.downloads ?? null,
      isLocal: false,
      source: 'Internet Archive',
      _needsResolve: true,
    };
  }

  async function fetchArchiveTrending() {
    // Popular audio items with music (public archive). We resolve playable files on demand.
    const q = 'mediatype:(audio) AND (format:(VBR MP3) OR format:(128Kbps MP3)) AND (subject:(music) OR subject:(songs)) AND NOT collection:(samples_only)';
    const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=downloads&sort[]=${encodeURIComponent('downloads desc')}&rows=${ARCHIVE_TRENDING_LIMIT}&page=1&output=json`;
    const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (!res.ok) throw new Error('Archive trending falhou (' + res.status + ')');
    const json = await res.json();
    const docs = Array.isArray(json?.response?.docs) ? json.response.docs : [];
    return docs.map(normalizeArchiveDoc);
  }

  async function searchArchive(query) {
    const safeQ = query.replace(/"/g, ' ').trim();
    const q = `mediatype:(audio) AND (format:(VBR MP3) OR format:(128Kbps MP3)) AND (title:("${safeQ}") OR creator:("${safeQ}") OR subject:("${safeQ}"))`;
    const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=downloads&sort[]=${encodeURIComponent('downloads desc')}&rows=${SEARCH_LIMIT_ARCHIVE}&page=1&output=json`;
    const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (!res.ok) throw new Error('Archive busca falhou (' + res.status + ')');
    const json = await res.json();
    const docs = Array.isArray(json?.response?.docs) ? json.response.docs : [];
    return docs.map(normalizeArchiveDoc);
  }

  function pickBestArchiveAudioFile(files) {
    const audioFiles = (files || []).filter(f => {
      const name = String(f.name || '');
      const format = String(f.format || '').toLowerCase();
      const isMp3 = format.includes('mp3') || /\.mp3$/i.test(name);
      const isAudio = isMp3 || format.includes('audio') || /\.(ogg|m4a|wav)$/i.test(name);
      const bad = /_spectrogram|_waveform|\.png$|\.jpg$|\.xml$|\.sqlite$|\.torrent$|\.txt$/i.test(name);
      return isAudio && !bad && !name.startsWith('__ia_thumb');
    });
    // prefer VBR MP3 / 128K MP3
    audioFiles.sort((a, b) => scoreArchiveFile(b) - scoreArchiveFile(a));
    return audioFiles[0] || null;
  }

  function scoreArchiveFile(f) {
    const format = String(f.format || '').toLowerCase();
    const name = String(f.name || '').toLowerCase();
    let score = 0;
    if (format.includes('vbr mp3')) score += 100;
    if (format.includes('128kbps mp3') || format.includes('mp3')) score += 70;
    if (name.endsWith('.mp3')) score += 20;
    if (format.includes('ogg')) score += 30;
    const size = Number(f.size) || 0;
    if (size > 0) score += Math.min(10, Math.log10(size));
    // avoid very small samples
    if (size > 0 && size < 200000) score -= 20;
    return score;
  }

  async function resolveArchiveTrack(track) {
    if (!track || !track._needsResolve || !track.iaIdentifier) return track;
    const url = `https://archive.org/metadata/${encodeURIComponent(track.iaIdentifier)}`;
    const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (!res.ok) throw new Error('Archive metadata falhou (' + res.status + ')');
    const json = await res.json();
    const files = Array.isArray(json.files) ? json.files : [];
    const best = pickBestArchiveAudioFile(files);
    if (!best) throw new Error('Nenhum arquivo de áudio encontrado no item do Internet Archive');

    const fileName = best.name;
    const src = iaFileUrl(track.iaIdentifier, fileName);
    const duration = parseArchiveDuration(best.length) ?? 0;
    track.streamUrl = src;
    track.downloadUrl = src;
    track.downloadName = safeFileName((track.artist || 'Archive') + ' - ' + (track.title || track.iaIdentifier)) + (fileName.match(/\.[^.]+$/)?.[0] || '.mp3');
    track.duration = duration || track.duration || 0;
    // Prefer per-item thumbnail (already set) but ensure
    track.artwork = track.artwork || `https://archive.org/services/img/${encodeURIComponent(track.iaIdentifier)}`;
    track._needsResolve = false;
    return track;
  }

  function parseArchiveDuration(raw) {
    if (raw == null) return null;
    if (typeof raw === 'number' && isFinite(raw)) return raw;
    const s = String(raw).trim();
    if (!s) return null;
    if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
    const parts = s.split(':').map(Number);
    if (parts.some(n => !isFinite(n))) return null;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return null;
  }
  // -------------------- YOUTUBE (Data API + player oficial) --------------------
  // A YouTube Data API v3 fornece apenas metadados (busca, título, duração).
  // A reprodução acontece no player oficial embedado (IFrame Player API).
  // O Firefy não baixa, não extrai áudio e não interfere em anúncios; anúncio
  // só desaparece para quem tem conta YouTube Premium logada no navegador.
  function ytIsYoutube(track) {
    return !!(track && track.source === 'YouTube');
  }

  function ytQuota() {
    const today = new Date().toISOString().slice(0, 10);
    const q = loadJSON(YT_QUOTA_LS, null);
    if (!q || q.date !== today || typeof q.units !== 'number') return { date: today, units: 0 };
    return q;
  }

  function ytAddUnits(units) {
    const q = ytQuota();
    q.units += units;
    saveJSON(YT_QUOTA_LS, q);
    renderYtQuota();
    return q;
  }

  function parseIsoDuration(iso) {
    if (!iso) return 0;
    const m = String(iso).match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/);
    if (!m) return 0;
    const d = Number(m[1] || 0), h = Number(m[2] || 0), min = Number(m[3] || 0), s = Number(m[4] || 0);
    return Math.round(d * 86400 + h * 3600 + min * 60 + s);
  }

  function normalizeYouTubeVideo(item) {
    if (!item || !item.id) return null;
    const sn = item.snippet || {};
    const thumbs = sn.thumbnails || {};
    const artwork = (thumbs.maxres || thumbs.standard || thumbs.high || thumbs.medium || thumbs.default || {}).url || null;
    return {
      id: 'yt_' + item.id,
      ytId: item.id,
      title: sn.title || 'Vídeo do YouTube',
      artist: sn.channelTitle || 'YouTube',
      artwork,
      duration: parseIsoDuration(item.contentDetails && item.contentDetails.duration),
      streamUrl: null,          // reprodução só pelo player oficial
      downloadUrl: null,        // YouTube não permite download pelo app
      permalink: 'https://www.youtube.com/watch?v=' + item.id,
      isLocal: false,
      source: 'YouTube'
    };
  }

  function parseYoutubeId(input) {
    const s = String(input || '').trim();
    if (!s) return null;
    // ID "solto": exige algo além de letras minúsculas para não confundir
    // com uma palavra de 11 letras (ex.: "onerepublic").
    if (/^[A-Za-z0-9_-]{11}$/.test(s) && /[A-Z0-9_-]/.test(s)) return s;
    const m = s.match(/(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i);
    if (m) return m[1];
    try {
      const url = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s);
      const v = url.searchParams.get('v');
      if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
    } catch { /* ignore */ }
    return null;
  }

  function ytPlaceholderTrack(id) {
    return {
      id: 'yt_' + id,
      ytId: id,
      title: 'Vídeo do YouTube',
      artist: 'YouTube',
      artwork: 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg',
      duration: 0,
      streamUrl: null,
      downloadUrl: null,
      permalink: 'https://www.youtube.com/watch?v=' + id,
      isLocal: false,
      source: 'YouTube'
    };
  }

  // A busca pode usar a chave da API ou o token da conta Google logada
  // (escopo youtube.readonly). Sem nenhum dos dois, só tocar por link.
  function ytAccountAuth() {
    const api = window.FirefyAuth;
    if (!api || typeof api.youtubeToken !== 'function') return { error: 'NO_SUPPORT' };
    try { return api.youtubeToken() || { error: 'NO_TOKEN' }; }
    catch { return { error: 'NO_TOKEN' }; }
  }

  function ytHasSearchAuth() {
    if (state.ytKey) return true;
    return !!ytAccountAuth().token;
  }

  function ytAuthHelp(code) {
    const api = window.FirefyAuth;
    if (api && api.hosted) return 'No site publicado não há login Google: cole uma chave da API (ou toque colando link).';
    if (code === 'NEED_SCOPE') return 'Sua conta Google está conectada, mas sem permissão do YouTube. Clique em "Entrar com Google" para liberar.';
    if (code === 'EXPIRED') return 'A sessão do Google expirou (dura ~1h). Clique em "Entrar com Google" de novo.';
    if (code === 'NO_SESSION') return 'Entre com sua conta Google para buscar sem chave, ou cole uma chave da API.';
    if (code === 'NO_SUPPORT') return 'No site publicado não há login Google: cole uma chave da API (ou toque colando link).';
    return 'Configure a busca: entre com Google ou cole uma chave da API.';
  }

  async function ytApiGet(path, params, opts = {}) {
    const key = state.ytKey;
    const url = new URL('https://www.googleapis.com/youtube/v3/' + path);
    Object.keys(params).forEach((k) => {
      if (params[k] != null && params[k] !== '') url.searchParams.set(k, params[k]);
    });
    const headers = { Accept: 'application/json' };
    if (key) {
      url.searchParams.set('key', key);
    } else {
      const acc = ytAccountAuth();
      if (!acc.token) {
        const e = new Error('Sem autorização para a YouTube Data API.');
        e.code = 'AUTH_' + (acc.error || 'NO_TOKEN');
        throw e;
      }
      headers.Authorization = 'Bearer ' + acc.token;
    }
    let res;
    try {
      res = await fetch(url.toString(), { headers });
    } catch (err) {
      const e = new Error('Falha de rede ao falar com o YouTube.');
      e.code = 'NETWORK';
      throw e;
    }
    let data = null;
    try { data = await res.json(); } catch { /* ignore */ }
    if (res.ok && opts.units) ytAddUnits(opts.units);
    if (!res.ok) {
      const info = (data && data.error && data.error.errors && data.error.errors[0]) || {};
      const e = new Error(info.message || ('Erro da API do YouTube (HTTP ' + res.status + ')'));
      e.code = info.reason || ('http_' + res.status);
      throw e;
    }
    return data || {};
  }

  async function searchYouTube(query) {
    const data = await ytApiGet('search', {
      part: 'snippet',
      type: 'video',
      videoCategoryId: '10',      // Música
      videoEmbeddable: 'true',    // só o que o player oficial pode tocar
      maxResults: '15',
      q: query
    }, { units: YT_SEARCH_UNITS });
    const ids = (data.items || []).map((i) => i.id && i.id.videoId).filter(Boolean);
    if (!ids.length) return [];
    const details = await ytApiGet('videos', {
      part: 'snippet,contentDetails',
      id: ids.join(','),
      maxResults: '50'
    }, { units: YT_DETAILS_UNITS });
    const byId = new Map((details.items || []).map((v) => [v.id, v]));
    return ids.map((id) => normalizeYouTubeVideo(byId.get(id))).filter(Boolean);
  }

  // -------------------- YOUTUBE MUSIC (catálogo de músicas no buscador) --------------------
  // O buscador comum usa todo o catálogo de música do YouTube (mesma YouTube Data API,
  // categoria Música): os "Art Tracks" oficiais (canal "Artista - Topic": capa do
  // álbum + áudio) vêm primeiro e, em seguida, os demais clipes/vídeos musicais.
  // A reprodução continua sendo pelo player oficial e visível do YouTube; a aba
  // YouTube permanece inalterada (vídeo).
  function ytIsTopicChannel(channel) {
    return /(?:^|\s)[-–—]\s*Topic\s*$/i.test(String(channel || '').trim());
  }

  const YT_TITLE_NOISE = [
    /\s*[\(\[]\s*(?:(?:official|oficial)\s*)?(?:(?:music|música|musica)\s*)?(?:video|videoclipe|clipe|audio|áudio|visualizer|lyrics?|legendado|hd|hq|4k|8k|remaster(?:ed)?(?:\s*\d{4})?)\s*[\)\]]/gi,
    /\s*\|\s*(?:(?:official|oficial)\s*)?(?:(?:music|música)\s*)?(?:video|audio|visualizer|lyrics?)(?:\s+.*)?$/gi,
    /\s*[-–—]\s*(?:(?:official|oficial)\s*)?(?:(?:music|música)\s*)?(?:video|videoclipe|clipe|audio|visualizer|lyric(?:\s*video)?s?|legendado)(?:\s+(?:official|oficial))?$/gi,
    /\b(?:official|oficial)\s+(?:music\s+|música\s+|musica\s+)?(?:video|videoclipe|clipe)\b/gi,
    /\b(?:official|oficial)\s+(?:audio|áudio|visualizer)\b/gi,
    /\b(?:music\s+video|lyric\s+video|videoclipe|clipe\s+oficial)\b/gi,
    /\blyrics?\b/gi,
    /\blegendado(?:\s*[\/-]\s*tradu[cç][aã]o)?\b/gi,
    /\btradu[cç][aã]o\b/gi
  ];

  function ytCleanSongTitle(title) {
    const raw = String(title || '').trim();
    let s = raw;
    for (const re of YT_TITLE_NOISE) s = s.replace(re, ' ');
    s = s.replace(/\s*[\(\[]\s*[\)\]]/g, ' ')
      .replace(/\s*[|·]\s*$/g, '')
      .replace(/^\s*[|·-–—]\s*/g, '')
      .replace(/\s*[-–—|]\s*[-–—|]\s*/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
    return s || raw;
  }

  function ytCleanSongArtist(channel) {
    const raw = String(channel || '').trim();
    const m = raw.match(/^(.*?)\s*[-–—]\s*Topic$/i);
    return (m && m[1] ? m[1].trim() : raw) || 'YouTube Music';
  }

  function ytSongFromVideo(track) {
    // Cópia só para o buscador: título/artista limpos. Todos os resultados
    // (Art Tracks oficiais e clipes musicais) usam a thumbnail como capa na lista.
    const topic = ytIsTopicChannel(track.artist);
    return {
      ...track,
      title: ytCleanSongTitle(track.title),
      artist: ytCleanSongArtist(track.artist),
      artwork: track.artwork,
      ytMusic: true,
      ytTopic: topic
    };
  }

  function ytNormText(text) {
    return String(text || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  function ytCompactText(text) {
    return ytNormText(text).replace(/[^a-z0-9]+/g, '');
  }

  function ytSearchTokens(text) {
    return ytNormText(text)
      .replace(/[^a-z0-9]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2);
  }

  const YT_QUERY_STOPWORDS = new Set([
    'the', 'a', 'an', 'of', 'in', 'on', 'to', 'for', 'and', 'or', 'me', 'my',
    'de', 'da', 'do', 'di', 'du', 'e', 'o', 'em', 'com', 'um', 'uma', 'feat', 'ft'
  ]);

  function ytQueryTerms(query) {
    const all = ytSearchTokens(query);
    const sig = all.filter((w) => !YT_QUERY_STOPWORDS.has(w));
    return sig.length ? sig : all;
  }

  // Quantos termos da busca aparecem no texto (título + artista). Também aceita
  // o termo "colado" contra o texto sem separadores: "popstars" casa com "POP/STARS".
  function ytMatchTerms(text, terms) {
    const tokens = ytSearchTokens(text);
    const tokenSet = new Set(tokens);
    const compact = ytCompactText(text);
    let matched = 0;
    for (const t of terms || []) {
      if (tokenSet.has(t) || (t.length >= 3 && compact.includes(t))) matched++;
    }
    return { matched, full: !!terms && terms.length > 0 && matched === terms.length };
  }

  // Cache (local) do ID do canal "Artista - Topic" resolvido para cada artista.
  const YT_TOPIC_CH_LS = 'firefy_yt_topic_channels_v1';
  let ytTopicChannelCache = null;
  function ytTopicChannelCacheGet() {
    if (!ytTopicChannelCache || typeof ytTopicChannelCache !== 'object') {
      const saved = loadJSON(YT_TOPIC_CH_LS, {});
      ytTopicChannelCache = (saved && typeof saved === 'object') ? saved : {};
    }
    return ytTopicChannelCache;
  }

  function ytTopicChannelCacheSet(key, id) {
    if (!key || !id) return;
    const cache = ytTopicChannelCacheGet();
    cache[key] = id;
    const keys = Object.keys(cache);
    if (keys.length > 300) {
      for (const k of keys.slice(0, keys.length - 250)) delete cache[k];
    }
    saveJSON(YT_TOPIC_CH_LS, cache);
  }

  // Cache local das buscas do YouTube: repetir a mesma busca em até 20 minutos
  // não gasta cota de novo e responde na hora (o app continua atualizando as
  // capas pelo cache do Deezer).
  const YT_SEARCH_CACHE_LS = 'firefy_yt_search_cache_v1';
  const YT_SEARCH_CACHE_TTL = 20 * 60 * 1000;
  const YT_SEARCH_CACHE_MAX = 15;

  function ytSearchCacheKey(query) {
    return ytNormText(query).replace(/\s+/g, ' ').trim();
  }

  function ytSearchCacheGet(query) {
    const key = ytSearchCacheKey(query);
    if (!key) return null;
    const all = loadJSON(YT_SEARCH_CACHE_LS, {});
    if (!all || typeof all !== 'object') return null;
    const hit = all[key];
    if (!hit || !Array.isArray(hit.songs)) return null;
    if (!hit.ts || (Date.now() - hit.ts) > YT_SEARCH_CACHE_TTL) {
      delete all[key];
      saveJSON(YT_SEARCH_CACHE_LS, all);
      return null;
    }
    return hit.songs;
  }

  function ytSearchCacheSet(query, songs) {
    const key = ytSearchCacheKey(query);
    if (!key || !Array.isArray(songs) || !songs.length) return;
    const all = loadJSON(YT_SEARCH_CACHE_LS, {});
    const cache = (all && typeof all === 'object') ? all : {};
    cache[key] = { ts: Date.now(), songs };
    const keys = Object.keys(cache).sort((a, b) => (cache[b].ts || 0) - (cache[a].ts || 0));
    for (const k of keys.slice(YT_SEARCH_CACHE_MAX)) delete cache[k];
    saveJSON(YT_SEARCH_CACHE_LS, cache);
  }

  // Consulta pública de metadados no Deezer via JSONP (sem chave e sem CORS).
  // Usada para descobrir o Artista/Música canônicos de uma busca quando o
  // YouTube não devolve o Art Track oficial.
  let ytDeezerJsonpSeq = 0;

  function ytDeezerSearchJsonp(query, limit) {
    return new Promise((resolve) => {
      if (!query) { resolve(null); return; }
      const cb = '__firefyYtDzCb' + (++ytDeezerJsonpSeq);
      const script = document.createElement('script');
      let done = false;
      let timer = null;
      const finish = (result) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        try { delete window[cb]; } catch { window[cb] = undefined; }
        if (script.parentNode) script.parentNode.removeChild(script);
        resolve(result);
      };
      timer = setTimeout(() => finish(null), 8000);
      window[cb] = (data) => {
        if (!data || data.error || !Array.isArray(data.data)) { finish(null); return; }
        finish(data.data);
      };
      script.onerror = () => finish(null);
      script.src = 'https://api.deezer.com/search?q=' + encodeURIComponent(query) +
        '&limit=' + (limit || 1) + '&output=jsonp&callback=' + encodeURIComponent(cb);
      document.head.appendChild(script);
    });
  }

  const ytDeezerCanonicalMemo = new Map();

  // Tira palavras que atrapalham o catálogo ("letra", "lyrics", "legendado"...).
  function ytSimplifyQueryForCatalog(query) {
    const raw = String(query || '').trim();
    const cleaned = raw
      .replace(/\b(?:lyrics?|letra|legendado|tradu[cç][aã]o|trad[uú]cao|ouvir|tocar|quero|play|song|music|m[uú]sica|musica|v[ií]deo|video|clipe|official|oficial|audio|[aá]udio|hq|hd|4k|8k|full)\b/gi, ' ')
      .replace(/\s+/g, ' ').trim();
    return cleaned && cleaned.toLowerCase() !== raw.toLowerCase() ? cleaned : '';
  }

  async function ytDeezerCanonicalTrack(query) {
    const key = ytNormText(query).replace(/\s+/g, ' ').trim();
    if (!key) return null;
    if (!ytDeezerCanonicalMemo.has(key)) {
      ytDeezerCanonicalMemo.set(key, (async () => {
        let items = await ytDeezerSearchJsonp(query, 1);
        let it = items && items[0];
        if (!it || !it.title || !it.artist || !it.artist.name) {
          const simple = ytSimplifyQueryForCatalog(query);
          if (simple) {
            items = await ytDeezerSearchJsonp(simple, 1);
            it = items && items[0];
          }
        }
        if (!it || !it.title || !it.artist || !it.artist.name) return null;
        return { title: String(it.title).trim(), artist: String(it.artist.name).trim() };
      })());
    }
    return ytDeezerCanonicalMemo.get(key);
  }

  // Descobre o canal "Artista - Topic" oficial (pesquisa por canal custa 100
  // unidades; o ID fica em cache local por artista).
  async function ytResolveTopicChannelId(artist) {
    const artistKey = ytCompactText(artist);
    if (!artistKey) return '';
    const cache = ytTopicChannelCacheGet();
    if (cache[artistKey]) return cache[artistKey];
    let data;
    try {
      data = await ytApiGet('search', {
        part: 'snippet',
        type: 'channel',
        maxResults: '5',
        q: `${artist} - Topic`
      }, { units: YT_SEARCH_UNITS });
    } catch (err) {
      console.warn('Busca do canal Topic falhou:', err);
      return '';
    }
    const items = data.items || [];
    let pick = '';
    for (const it of items) {
      const sn = it.snippet || {};
      const id = it.id && it.id.channelId;
      if (!id || !ytIsTopicChannel(sn.title)) continue;
      const core = String(sn.title || '').replace(/\s*[-–—]\s*Topic\s*$/i, '');
      if (ytCompactText(core) === artistKey) { pick = id; break; }
    }
    if (!pick) {
      for (const it of items) {
        const sn = it.snippet || {};
        const id = it.id && it.id.channelId;
        if (!id || !ytIsTopicChannel(sn.title)) continue;
        const core = ytCompactText(String(sn.title || '').replace(/\s*[-–—]\s*Topic\s*$/i, ''));
        if (core && (core.includes(artistKey) || artistKey.includes(core))) { pick = id; break; }
      }
    }
    if (pick) ytTopicChannelCacheSet(artistKey, pick);
    return pick;
  }

  // Busca dentro de um canal Topic e devolve os Art Tracks que casam com o
  // título canônico (preferência) ou com os termos da busca.
  async function ytSearchTopicChannelTracks(channelId, searchQuery, queryTerms, canonicalTitle, seen) {
    let found;
    try {
      found = await ytApiGet('search', {
        part: 'snippet',
        type: 'video',
        videoEmbeddable: 'true',
        maxResults: '8',
        channelId,
        q: searchQuery
      }, { units: YT_SEARCH_UNITS });
    } catch (err) {
      console.warn('Busca no canal Topic falhou:', err);
      return [];
    }
    const foundIds = (found.items || []).map((i) => i.id && i.id.videoId).filter(Boolean);
    if (!foundIds.length) return [];
    let details;
    try {
      details = await ytApiGet('videos', {
        part: 'snippet,contentDetails',
        id: foundIds.join(','),
        maxResults: '8'
      }, { units: YT_DETAILS_UNITS });
    } catch (err) {
      console.warn('Detalhes dos Art Tracks falharam:', err);
      return [];
    }
    const byId = new Map((details.items || []).map((v) => [v.id, v]));
    const exact = [];
    const byTerms = [];
    const prefix = [];
    const canonicalCompact = canonicalTitle ? ytCompactText(canonicalTitle) : '';
    for (const id of foundIds) {
      const t = normalizeYouTubeVideo(byId.get(id));
      if (!t || !ytIsTopicChannel(t.artist)) continue;
      const song = ytSongFromVideo(t);
      const songCompact = ytCompactText(song.title);
      if (canonicalCompact && songCompact) {
        if (songCompact === canonicalCompact) { exact.push(song); continue; }
        if (songCompact.startsWith(canonicalCompact) || canonicalCompact.startsWith(songCompact)) { prefix.push(song); continue; }
      }
      if (queryTerms && queryTerms.length) {
        const info = ytMatchTerms(song.title + ' ' + song.artist, queryTerms);
        if (info.full) byTerms.push(song);
      }
    }
    const pool = exact.length ? exact : (byTerms.length ? byTerms : prefix);
    const out = [];
    const addedKeys = new Set();
    for (const song of pool) {
      if (seen.has(song.ytId)) continue;
      const songKey = ytCompactText(song.title + '|' + song.artist);
      if (addedKeys.has(songKey)) continue;
      addedKeys.add(songKey);
      seen.add(song.ytId);
      out.push(song);
      if (out.length >= 3) break;
    }
    return out;
  }

  // Completa a lista com o Art Track oficial (capa do álbum + áudio) quando a
  // busca geral do YouTube só trouxe clipes/vídeos ou faixas não relacionadas.
  async function ytCompleteOfficialArtTracks(query, queryTerms, channels, rawSongs) {
    const seen = new Set(rawSongs.map((s) => s.ytId));
    const extra = [];
    const tried = new Set();
    const rawHasFullArt = rawSongs.some((s) => s.ytTopic && ytMatchTerms(s.title + ' ' + s.artist, queryTerms).full);

    let canonicalLoaded = false;
    let canonical = null;
    const loadCanonical = async () => {
      if (!canonicalLoaded) {
        canonicalLoaded = true;
        try { canonical = await ytDeezerCanonicalTrack(query); } catch { canonical = null; }
      }
      return canonical;
    };

    const searchInChannel = async (channelId) => {
      if (!channelId || tried.has(channelId)) return [];
      tried.add(channelId);
      const canon = await loadCanonical();
      const canonQuery = canon && canon.title ? `${canon.title} ${canon.artist}`.trim() : '';
      const canonTitle = canon && canon.title ? canon.title : '';
      let found = await ytSearchTopicChannelTracks(channelId, canonQuery || query, queryTerms, canonTitle, seen);
      if (!found.length && canonQuery && canonQuery.toLowerCase() !== String(query).trim().toLowerCase()) {
        // Se o título canônico não achou, tenta a busca original do usuário.
        found = await ytSearchTopicChannelTracks(channelId, query, queryTerms, '', seen);
      }
      return found;
    };

    // 1) Canal "Artista - Topic" que já apareceu na busca geral e combina com
    // o termo buscado (ex.: K/DA - Topic em "kda popstars").
    const candidates = Array.from(channels.values())
      .filter((ch) => ch.nameMatched > 0 && !ch.hasFull)
      .sort((a, b) => (b.nameMatched - a.nameMatched) || (b.count - a.count) || (a.first - b.first));
    for (const ch of candidates) {
      const found = await searchInChannel(ch.id);
      if (found.length) { extra.push(...found); return extra; }
    }
    if (rawHasFullArt) return extra;

    // 2) Nenhum canal Topic útil na busca geral (ex.: "the weeknd blinding
    // lights"): descobre Artista/Música no Deezer e busca no canal Topic oficial.
    const canon = await loadCanonical();
    if (!canon || !canon.artist) return extra;
    // Segurança: só tenta o canal se o resultado do Deezer tem alguma relação
    // com o que foi digitado (evita puxar Art Track aleatório em busca sem sentido).
    if (ytMatchTerms(canon.title + ' ' + canon.artist, queryTerms).matched === 0) return extra;
    const channelId = await ytResolveTopicChannelId(canon.artist);
    if (!channelId) return extra;
    const found = await searchInChannel(channelId);
    if (found.length) extra.push(...found);
    return extra;
  }

  // Ordena os resultados: Art Tracks oficiais encontrados à parte primeiro;
  // depois Art Tracks que casam com a busca; clipes que casam; demais faixas.
  function ytRankSearchSongs(rawSongs, extraTracks, queryTerms) {
    const entries = [];
    let idx = 0;
    for (const s of extraTracks || []) entries.push({ s, tier: 0, idx: idx++ });
    for (const s of rawSongs) {
      const info = ytMatchTerms(s.title + ' ' + s.artist, queryTerms);
      let tier;
      if (s.ytTopic) tier = info.full ? 1 : (info.matched > 0 ? 3 : 5);
      else tier = info.full ? 2 : (info.matched > 0 ? 4 : 6);
      entries.push({ s, tier, idx: idx++ });
    }
    entries.sort((a, b) => (a.tier - b.tier) || (a.idx - b.idx));
    return entries.map((e) => e.s);
  }

  async function searchYouTubeMusic(query) {
    // Busca repetida recente: usa o cache (economiza cota e é instantânea).
    const cached = ytSearchCacheGet(query);
    if (cached) return cached.map((s) => ({ ...s }));
    // Busca ampla na categoria Música: traz Art Tracks oficiais e também
    // clipes/vídeos musicais (só o que o player oficial pode tocar).
    const data = await ytApiGet('search', {
      part: 'snippet',
      type: 'video',
      videoCategoryId: '10',      // Música
      videoEmbeddable: 'true',    // só o que o player oficial pode tocar
      maxResults: '50',
      q: query
    }, { units: YT_SEARCH_UNITS });
    const rawItems = data.items || [];
    const ids = rawItems.map((i) => i.id && i.id.videoId).filter(Boolean);
    if (!ids.length) return [];
    const details = await ytApiGet('videos', {
      part: 'snippet,contentDetails',
      id: ids.join(','),
      maxResults: '50'
    }, { units: YT_DETAILS_UNITS });
    const byId = new Map((details.items || []).map((v) => [v.id, v]));
    const queryTerms = ytQueryTerms(query);
    const seen = new Set();
    const rawSongs = [];
    for (const id of ids) {
      const t = normalizeYouTubeVideo(byId.get(id));
      if (!t || seen.has(t.ytId)) continue;
      seen.add(t.ytId);
      rawSongs.push(ytSongFromVideo(t));
    }
    const videoChannel = new Map();
    const channels = new Map();
    rawItems.forEach((item, index) => {
      const sn = item.snippet || {};
      const vid = item.id && item.id.videoId;
      if (!vid || !sn.channelId || !ytIsTopicChannel(sn.channelTitle)) return;
      videoChannel.set(vid, sn.channelId);
      const cur = channels.get(sn.channelId) || {
        id: sn.channelId, title: sn.channelTitle, count: 0, first: index, hasFull: false, nameMatched: 0
      };
      cur.count++;
      channels.set(sn.channelId, cur);
    });
    for (const ch of channels.values()) {
      const core = String(ch.title || '').replace(/\s*[-–—]\s*Topic\s*$/i, '');
      ch.nameMatched = ytMatchTerms(core, queryTerms).matched;
    }
    for (const s of rawSongs) {
      if (!s.ytTopic) continue;
      const ch = channels.get(videoChannel.get(s.ytId));
      if (ch && ytMatchTerms(s.title + ' ' + s.artist, queryTerms).full) ch.hasFull = true;
    }

    let extraTracks = [];
    try {
      extraTracks = await ytCompleteOfficialArtTracks(query, queryTerms, channels, rawSongs);
    } catch (err) {
      console.warn('Não foi possível completar os Art Tracks:', err);
    }
    const ranked = ytRankSearchSongs(rawSongs, extraTracks, queryTerms);
    ytSearchCacheSet(query, ranked);
    return ranked;
  }

  // -------------------- CAPA DO ÁLBUM (clipes/vídeos no buscador) --------------------
  // Art Tracks oficiais já vêm com a capa do álbum. Para clipes, lyric videos e
  // uploads, buscamos a capa da música no catálogo público do Deezer via JSONP
  // (sem chave e sem CORS) e substituímos a thumbnail do vídeo na lista da Busca.
  // Tudo fica em cache local; se a busca falhar, a thumbnail do vídeo é mantida.
  const ALBUM_ART_LS = 'firefy_album_art_v3';
  let albumArtCache = null;
  let albumArtJsonpSeq = 0;
  let albumArtRun = 0;
  let albumArtObserver = null;

  function albumArtCacheGet() {
    if (!albumArtCache || typeof albumArtCache !== 'object') {
      const saved = loadJSON(ALBUM_ART_LS, {});
      albumArtCache = (saved && typeof saved === 'object') ? saved : {};
    }
    return albumArtCache;
  }

  function albumArtCacheSet(key, url) {
    const cache = albumArtCacheGet();
    cache[key] = url || '';
    const keys = Object.keys(cache);
    if (keys.length > 600) {
      for (const k of keys.slice(0, keys.length - 500)) delete cache[k];
    }
    saveJSON(ALBUM_ART_LS, cache);
  }

  function ytAlbumArtKey(track) {
    const title = String(track && track.title || '').trim();
    const artist = String(track && track.artist || '').trim();
    return (title + '|' + artist).toLowerCase();
  }

  // Monta até 4 tentativas de busca, da mais específica para a mais simples.
  function ytAlbumArtQueries(track) {
    const title = String(track && track.title || '').trim();
    if (!title) return [];
    const out = [];
    const add = (q) => {
      q = String(q || '').replace(/\s+/g, ' ').trim();
      if (q && !out.includes(q)) out.push(q);
    };
    let primary = title;
    let artistSuffix = '';
    if (!/\s[-–—]\s/.test(primary)) {
      // Sem "Artista - Música" no título: usa o canal como artista (tirando VEVO/Topic).
      const artist = String(track && track.artist || '')
        .replace(/VEVO$/i, '')
        .replace(/\s*[-–—]\s*Topic$/i, '')
        .trim();
      artistSuffix = artist;
      primary = (primary + (artist ? ' ' + artist : '')).trim();
    }
    add(primary);
    // Versão simplificada: sem parênteses/colchetes, hashtags, aspas, emojis
    // comuns e sem o trecho depois de "|" (comum em lyric videos: "Música | Canal").
    const simplify = (s) => String(s || '')
      .replace(/[\(\[][^\)\]]*[\)\]]/g, ' ')
      .replace(/#[^\s#]+/g, ' ')
      .replace(/\|.*$/, ' ')
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, ' ')
      .replace(/["'“”‘’]/g, ' ')
      .replace(/\s+/g, ' ').trim();
    // Sem créditos de participação ("ft. ...", "feat. ...") e sem "Official ..."
    // no final: costuma ser o que o catálogo do Deezer indexa.
    const cleanQuery = (s) => String(s || '')
      .replace(/\s+(?:ft\.?|feat\.?|featuring)\s+.*$/i, ' ')
      .replace(/\s+(?:official\s+)?(?:music\s+)?(?:video|audio|lyric(?:s)?\s+video|lyrics|clipe\s+oficial|v[ií]deo\s+oficial|audio\s+oficial)\s*$/i, ' ')
      .replace(/\s+/g, ' ').trim();
    const simple = simplify(primary);
    add(simple);
    add(cleanQuery(simple));
    if (artistSuffix) {
      // Título sem o nome do canal anexado (canais de lyric video costumam
      // atrapalhar a busca no Deezer: "K/DA 'FIRESTARTER' ... ShadowByYoongi").
      const titleSimple = simplify(title);
      add(titleSimple);
      add(cleanQuery(titleSimple));
    }
    let clean = cleanQuery(simple);
    if (/\s[-–—]\s/.test(clean)) {
      const parts = clean.split(/\s[-–—]\s/).filter(Boolean);
      if (parts.length >= 2) {
        add(parts.slice(0, 2).join(' - '));
        add(parts[parts.length - 1]);
      }
    }
    return out.slice(0, 4);
  }

  // Fila única com intervalo mínimo (~9 req/s) para respeitar o limite do
  // Deezer (evita 429 quando várias capas são resolvidas de uma vez).
  let deezerCoverChain = Promise.resolve();
  let deezerCoverNextAt = 0;

  function deezerCoverLookup(query) {
    const run = deezerCoverChain.then(async () => {
      const wait = deezerCoverNextAt - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      deezerCoverNextAt = Date.now() + 110;
      return deezerCoverLookupNow(query);
    });
    deezerCoverChain = run.then(() => undefined, () => undefined);
    return run;
  }

  // Resolve com a URL da capa, '' quando o Deezer respondeu mas não achou nada,
  // ou null em falha temporária (rede/timeout) para tentar de novo depois.
  function deezerCoverLookupNow(query) {
    return new Promise((resolve) => {
      if (!query) { resolve(''); return; }
      const cb = '__firefyDzCb' + (++albumArtJsonpSeq);
      const script = document.createElement('script');
      let done = false;
      let timer = null;
      const finish = (result) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        try { delete window[cb]; } catch { window[cb] = undefined; }
        if (script.parentNode) script.parentNode.removeChild(script);
        resolve(result);
      };
      timer = setTimeout(() => finish(null), 8000);
      window[cb] = (data) => {
        if (!data || data.error) { finish(null); return; }
        const item = Array.isArray(data.data) ? data.data[0] : null;
        const album = item && item.album ? item.album : null;
        const cover = album ? (album.cover_big || album.cover_medium || album.cover_xl || album.cover || '') : '';
        finish(typeof cover === 'string' ? cover : '');
      };
      script.onerror = () => finish(null);
      script.src = 'https://api.deezer.com/search?q=' + encodeURIComponent(query) +
        '&limit=1&output=jsonp&callback=' + encodeURIComponent(cb);
      document.head.appendChild(script);
    });
  }

  function applyAlbumArtToTrack(trackId, url) {
    if (!url || !trackId) return;
    const update = (t) => {
      if (t && t.id === trackId && t.ytMusic && t.artwork !== url) t.artwork = url;
    };
    (state.searchResults || []).forEach(update);
    (state.queue || []).forEach(update);
    if (state.liked) Object.values(state.liked).forEach(update);
    update(state.current);

    const row = $$('#searchListBody tr[data-track-id]').find(r => r.getAttribute('data-track-id') === trackId);
    if (row) {
      const img = row.querySelector('img.track-thumb');
      if (img && img.getAttribute('src') !== url) {
        img.src = url;
        img.style.display = '';
      }
    }
    if (state.current && state.current.id === trackId && state.current.ytMusic) {
      if (state.mode === 'youtube' && playerCoverImg) {
        playerCoverImg.src = url;
        playerCoverImg.classList.add('loaded');
        playerCoverImg.alt = 'Capa de ' + (state.current.title || '');
      }
    }
  }

  function applyResolvedAlbumArt(key, url) {
    const targets = (state.searchResults || []).filter(t =>
      t && t.source === 'YouTube' && t.ytMusic && t.ytId && !t.ytTopic && ytAlbumArtKey(t) === key
    );
    for (const t of targets) applyAlbumArtToTrack(t.id, url);
  }

  // Aplica na hora as capas já guardadas no cache (evita piscar a thumbnail do vídeo).
  function applyCachedAlbumArt(tracks) {
    const cache = albumArtCacheGet();
    for (const t of tracks || []) {
      if (!t || t.source !== 'YouTube' || !t.ytMusic || !t.ytId || t.ytTopic) continue;
      const cached = cache[ytAlbumArtKey(t)];
      if (typeof cached === 'string' && cached) t.artwork = cached;
    }
  }

  async function hydrateSearchAlbumArt(tracks) {
    const run = ++albumArtRun;
    if (albumArtObserver) { albumArtObserver.disconnect(); albumArtObserver = null; }
    const cache = albumArtCacheGet();
    const list = tracks || [];
    const pending = new Map();
    const seenKeys = new Set();
    for (const t of list) {
      if (!t || t.source !== 'YouTube' || !t.ytMusic || !t.ytId || t.ytTopic) continue;
      const key = ytAlbumArtKey(t);
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);
      if (typeof cache[key] === 'string') {
        if (cache[key]) applyResolvedAlbumArt(key, cache[key]);
        continue;
      }
      const queries = ytAlbumArtQueries(t);
      if (queries.length) pending.set(key, queries);
    }
    if (!pending.size) return;

    const queued = new Set();
    const queue = [];
    let active = 0;
    let finished = 0;
    const total = pending.size;

    const pump = () => {
      while (active < 3 && queue.length) {
        const key = queue.shift();
        const queries = pending.get(key);
        if (!queries) continue;
        active++;
        (async () => {
          let url = '';
          let transient = false;
          for (const q of queries) {
            if (run !== albumArtRun) return;
            const res = await deezerCoverLookup(q);
            if (res === null) { transient = true; continue; }
            if (res) { url = res; break; }
          }
          if (!url && transient) { finished++; return; } // falha temporária: tenta na próxima busca
          albumArtCacheSet(key, url);
          if (run !== albumArtRun) return;
          if (url) applyResolvedAlbumArt(key, url);
          finished++;
        })().catch(() => {}).finally(() => {
          active--;
          if (run !== albumArtRun) return;
          if (finished >= total && albumArtObserver) {
            albumArtObserver.disconnect();
            albumArtObserver = null;
          } else {
            pump();
          }
        });
      }
    };

    const enqueue = (key) => {
      if (!pending.has(key) || queued.has(key)) return;
      queued.add(key);
      queue.push(key);
    };

    // As primeiras linhas (topo da lista) carregam na hora; o restante só
    // quando a linha chega perto da área visível (economiza requisições).
    let initial = 0;
    for (const key of pending.keys()) {
      if (initial++ < 6) enqueue(key);
    }
    if ('IntersectionObserver' in window) {
      const rowKeys = new Map();
      for (const t of list) {
        if (t && t.id) {
          const key = ytAlbumArtKey(t);
          if (pending.has(key)) rowKeys.set(t.id, key);
        }
      }
      albumArtObserver = new IntersectionObserver((entries) => {
        if (run !== albumArtRun) return;
        let any = false;
        for (const en of entries) {
          if (!en.isIntersecting) continue;
          const key = en.target && en.target._ytArtKey;
          if (key) { enqueue(key); any = true; }
          if (albumArtObserver) albumArtObserver.unobserve(en.target);
        }
        if (any) pump();
      }, { rootMargin: '350px 0px' });
      const observed = new Set();
      for (const row of $$('#searchListBody tr[data-track-id]')) {
        const key = rowKeys.get(row.getAttribute('data-track-id'));
        if (!key || queued.has(key)) continue;
        row._ytArtKey = key;
        albumArtObserver.observe(row);
        observed.add(key);
      }
      // Segurança: alguma chave sem linha correspondente não fica sem capa.
      for (const key of pending.keys()) {
        if (!queued.has(key) && !observed.has(key)) enqueue(key);
      }
    } else {
      for (const key of pending.keys()) enqueue(key);
    }
    pump();
  }

  async function fetchYouTubeVideo(id) {
    const data = await ytApiGet('videos', {
      part: 'snippet,contentDetails',
      id
    }, { units: YT_DETAILS_UNITS });
    const item = (data.items || [])[0];
    return item ? normalizeYouTubeVideo(item) : null;
  }

  function loadYouTubeApi() {
    if (state.yt.apiPromise) return state.yt.apiPromise;
    state.yt.apiPromise = new Promise((resolve, reject) => {
      if (window.YT && typeof window.YT.Player === 'function') { resolve(window.YT); return; }
      const timer = setTimeout(() => reject(new Error('O player do YouTube demorou para carregar.')), 20000);
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        clearTimeout(timer);
        if (typeof prev === 'function') { try { prev(); } catch { /* ignore */ } }
        resolve(window.YT);
      };
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => { clearTimeout(timer); reject(new Error('Não foi possível carregar o player do YouTube.')); };
      document.head.appendChild(script);
    });
    return state.yt.apiPromise;
  }

  function ytShowDock(show) {
    const dock = $('ytDock');
    if (!dock) return;
    if (!show && ytIsFullscreen()) exitYtFullscreen();
    dock.hidden = !show;
    if (show) applyYtSize(state.yt.size, false);
  }

  // Tela cheia do player oficial (vídeos e Art Tracks). O iframe continua
  // visível o tempo todo; só o contêiner do player ocupa a tela inteira.
  function ytFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function ytIsFullscreen() {
    const dock = $('ytDock');
    if (!dock) return false;
    const fsEl = ytFullscreenElement();
    return !!((fsEl && (fsEl === dock || dock.contains(fsEl))) || dock.classList.contains('yt-faux-full'));
  }

  function syncYtFullButton() {
    const dock = $('ytDock');
    if (dock) {
      const fsEl = ytFullscreenElement();
      if (fsEl && (fsEl === dock || dock.contains(fsEl))) dock.classList.remove('yt-faux-full');
    }
    const btn = $('btnYtFull');
    if (!btn) return;
    const on = ytIsFullscreen();
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.title = on ? 'Sair da tela cheia (Esc)' : 'Tela cheia';
    btn.setAttribute('aria-label', btn.title);
  }

  async function exitYtFullscreen() {
    const dock = $('ytDock');
    if (dock) dock.classList.remove('yt-faux-full');
    const fsEl = ytFullscreenElement();
    if (fsEl) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) { try { await exit.call(document); } catch { /* ignore */ } }
    }
    syncYtFullButton();
  }

  async function toggleYtFullscreen() {
    const dock = $('ytDock');
    if (!dock) return;
    if (ytIsFullscreen()) { await exitYtFullscreen(); return; }
    const req = dock.requestFullscreen || dock.webkitRequestFullscreen;
    if (req) {
      try {
        const ret = req.call(dock);
        if (ret && typeof ret.then === 'function') {
          // Não deixa uma promessa pendurada travar o botão: se o navegador não
          // confirmar rápido, usa o modo alternativo logo em seguida.
          await Promise.race([
            ret.then(() => {}, () => {}),
            new Promise((r) => setTimeout(r, 450))
          ]);
        }
        syncYtFullButton();
        if (ytIsFullscreen()) return;
      } catch { /* usa o modo alternativo abaixo */ }
    }
    // Reserva (ex.: ambiente que bloqueia a Fullscreen API): ocupa a janela toda.
    dock.classList.add('yt-faux-full');
    syncYtFullButton();
  }

  // Tamanhos do player oficial: pequeno (200×200, mínimo do YouTube), médio
  // (dock padrão) e tela cheia. O vídeo continua SEMPRE visível — o Firefy não
  // esconde o player nem separa áudio e vídeo (termos do YouTube).
  function applyYtSize(size, persist = true) {
    const dock = $('ytDock');
    const next = size === 'small' ? 'small' : 'medium';
    if (persist && ytIsFullscreen()) exitYtFullscreen();
    state.yt.size = next;
    state.yt.mini = next === 'small';
    state.yt.miniPref = state.yt.mini;
    if (persist) state.yt.sizePref = next;
    if (dock) dock.classList.toggle('compact', next === 'small');
    const btnSmall = $('btnYtMini');
    if (btnSmall) {
      const on = next === 'small';
      btnSmall.setAttribute('aria-pressed', on ? 'true' : 'false');
      btnSmall.title = on ? 'Tamanho pequeno (ativo)' : 'Tamanho pequeno (200×200)';
      btnSmall.setAttribute('aria-label', 'Tamanho pequeno');
    }
    const btnMed = $('btnYtMed');
    if (btnMed) {
      const on = next === 'medium';
      btnMed.setAttribute('aria-pressed', on ? 'true' : 'false');
      btnMed.title = on ? 'Tamanho médio (ativo)' : 'Tamanho médio';
      btnMed.setAttribute('aria-label', 'Tamanho médio');
    }
    if (persist) {
      saveJSON(YT_SIZE_LS, next);
      saveJSON(YT_MINI_LS, state.yt.mini);
    }
  }

  function stopYtProgress() {
    if (state.yt.timer) {
      clearInterval(state.yt.timer);
      state.yt.timer = null;
    }
  }

  function startYtProgress() {
    stopYtProgress();
    state.yt.timer = setInterval(() => {
      const p = state.yt.player;
      if (!p || !state.yt.ready || state.mode !== 'youtube' || !state.playing) return;
      if (progressRange._seeking && progressRange._seeking()) return;
      let dur = 0, cur = 0;
      try {
        dur = p.getDuration ? p.getDuration() : 0;
        cur = p.getCurrentTime ? p.getCurrentTime() : 0;
      } catch { return; }
      if (dur > 0) {
        const ratio = Math.min(1, Math.max(0, cur / dur));
        progressRange.value = Math.floor(ratio * 1000);
        progressFill.style.width = (ratio * 100) + '%';
        timeTotal.textContent = fmtTime(dur);
        if (state.current && !state.current.duration) state.current.duration = dur;
      }
      timeCurrent.textContent = fmtTime(cur);
    }, 400);
  }

  function onYtStateChange(e) {
    if (!state.yt.ready) return;
    const PlayerState = window.YT && window.YT.PlayerState;
    if (!PlayerState) return;
    const p = e.target;
    if (e.data === PlayerState.PLAYING) {
      state.playing = true;
      state.mode = 'youtube';
      // nunca deixa o áudio local tocando junto com o vídeo
      if (!audio.paused) { try { audio.pause(); } catch { /* ignore */ } }
      syncPlayButton();
      syncPlayingUI();
      let dur = 0;
      try { dur = p.getDuration ? p.getDuration() : 0; } catch { /* ignore */ }
      if (dur > 0) {
        timeTotal.textContent = fmtTime(dur);
        if (state.current && !state.current.duration) state.current.duration = dur;
      }
      startYtProgress();
    } else if (e.data === PlayerState.PAUSED) {
      state.playing = false;
      stopYtProgress();
      syncPlayButton();
      syncPlayingUI();
    } else if (e.data === PlayerState.ENDED) {
      state.playing = false;
      stopYtProgress();
      syncPlayButton();
      syncPlayingUI();
      playNext(true);
    }
  }

  function onYtError(e) {
    const messages = {
      2: 'link do YouTube inválido.',
      5: 'o player HTML5 falhou ao carregar.',
      100: 'vídeo não encontrado (pode ter sido removido ou é privado).',
      101: 'o dono não permite incorporar este vídeo.',
      150: 'o dono não permite incorporar este vídeo.'
    };
    const code = e && e.data;
    const msg = messages[code] || ('erro ' + code);
    state.yt.lastError = msg;
    let permalink = null;
    try {
      const data = state.yt.player && state.yt.player.getVideoData ? state.yt.player.getVideoData() : null;
      if (data && data.video_id) permalink = 'https://youtu.be/' + data.video_id;
    } catch { /* ignore */ }
    showToast('YouTube: ' + msg + (permalink ? ' Abra em ' + permalink : ''));
  }

  function ytStop(keepDock) {
    stopYtProgress();
    const p = state.yt.player;
    if (p && state.yt.ready && typeof p.stopVideo === 'function') {
      try { p.stopVideo(); } catch { /* ignore */ }
    }
    if (!keepDock) {
      ytShowDock(false);
      if (state.mode === 'youtube') state.mode = 'audio';
      state.playing = false;
      syncPlayButton();
      syncPlayingUI();
    }
  }

  async function ensureYtPlayer() {
    if (state.yt.player) return state.yt.player;
    const YT = await loadYouTubeApi();
    const mount = $('ytPlayerMount');
    if (!mount) throw new Error('Área do player do YouTube indisponível.');
    await new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error('O player do YouTube não iniciou. Verifique sua conexão.'));
      }, 25000);
      const player = new YT.Player(mount.id, {
        width: '100%',
        height: '100%',
        playerVars: {
          playsinline: 1,
          rel: 0,
          origin: location.origin,
          enablejsapi: 1,
          fs: 1
        },
        events: {
          onReady: () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            state.yt.ready = true;
            state.yt.player = player;
            try {
              const iframe = player.getIframe ? player.getIframe() : null;
              if (iframe) {
                iframe.setAttribute('allowfullscreen', '');
                iframe.setAttribute('webkitallowfullscreen', '');
                const allow = iframe.getAttribute('allow') || '';
                if (!/fullscreen/i.test(allow)) iframe.setAttribute('allow', (allow ? allow + '; ' : '') + 'fullscreen');
              }
            } catch { /* ignore */ }
            try { player.setVolume(Number(volumeRange.value) || 85); } catch { /* ignore */ }
            resolve(player);
          },
          onStateChange: onYtStateChange,
          onError: onYtError
        }
      });
      state.yt.player = player;
    });
    return state.yt.player;
  }

  async function loadYouTubeTrack(track, autoplay) {
    if (!track || !track.ytId) return;
    state.mode = 'youtube';
    state.current = track;
    const dockLabel = document.querySelector('.yt-dock-label');
    if (dockLabel) dockLabel.textContent = track.ytMusic ? 'YouTube Music' : 'YouTube';
    playerTitle.textContent = track.title || 'YouTube';
    playerArtist.textContent = track.artist || 'YouTube';

    if (track.artwork) {
      playerCoverImg.src = track.artwork;
      playerCoverImg.classList.add('loaded');
      playerCoverImg.alt = 'Capa de ' + track.title;
    } else {
      playerCoverImg.removeAttribute('src');
      playerCoverImg.classList.remove('loaded');
      playerCoverImg.alt = '';
    }

    progressRange.value = 0;
    progressFill.style.width = '0%';
    timeCurrent.textContent = '0:00';
    timeTotal.textContent = track.duration ? fmtTime(track.duration) : '0:00';
    syncPlayingUI();

    try { audio.pause(); } catch { /* ignore */ }
    ytShowDock(true);

    try {
      const p = await ensureYtPlayer();
      const data = { videoId: track.ytId };
      if (autoplay) data.autoplay = 1;
      if (typeof p.loadVideoById === 'function') p.loadVideoById(data);
      else if (typeof p.cueVideoById === 'function') p.cueVideoById(data);
      if (autoplay) {
        try { p.playVideo(); } catch { /* ignore */ }
      }
      updateMediaSession(track);

      // Completa título/autor/duração quando tocamos apenas por link (sem chave).
      setTimeout(() => {
        try {
          const info = p.getVideoData ? p.getVideoData() : null;
          let changed = false;
          if (info && info.title && (!track.title || track.title === 'Vídeo do YouTube')) {
            track.title = info.title;
            changed = true;
          }
          if (info && info.author && (!track.artist || track.artist === 'YouTube')) {
            track.artist = info.author;
            changed = true;
          }
          let dur = 0;
          try { dur = p.getDuration ? p.getDuration() : 0; } catch { /* ignore */ }
          if (dur > 0 && !track.duration) {
            track.duration = dur;
            timeTotal.textContent = fmtTime(dur);
            changed = true;
          }
          if (changed) {
            playerTitle.textContent = track.title;
            playerArtist.textContent = track.artist;
            updateMediaSession(track);
            syncPlayingUI();
            if (state.view === 'youtube' && state.ytResults.length) renderYtResults(state.ytResults, '');
          }
        } catch { /* ignore */ }
      }, 1500);
    } catch (err) {
      console.warn('YouTube player:', err);
      showToast(err.message || 'Não foi possível abrir o player do YouTube.');
    }
  }

  function renderYtQuota() {
    const el = $('ytQuota');
    if (!el) return;
    const q = ytQuota();
    const left = Math.max(0, YT_DAILY_UNITS - q.units);
    const searches = Math.floor(left / YT_SEARCH_UNITS);
    let txt = `Cota estimada hoje: ${q.units.toLocaleString('pt-BR')} de ${YT_DAILY_UNITS.toLocaleString('pt-BR')} unidades`;
    if (left <= 0) txt += ' • cota esgotada (o Google libera novamente à meia-noite do Pacífico)';
    else txt += ` • ~${searches} busca${searches === 1 ? '' : 's'} restantes`;
    el.textContent = txt;
    el.classList.toggle('warn', left <= 0 || searches <= 5);
  }

  // No app desktop (localhost), se existir yt-key.local.json na pasta do app, usa a
  // chave de lá automaticamente (tem prioridade e é ignorado pelo git).
  // Em qualquer acesso (site publicado, primeiro uso, visitante), usa a chave
  // pública do app (yt-key.public.json) — o YouTube já abre conectado sem colar nada.
  // Se a pessoa salvar a própria chave, ela tem prioridade; se clicar em Remover,
  // a flag YT_LOCAL_OFF_LS desliga as chaves automáticas neste dispositivo.
  function parseYtKeyText(txt) {
    const raw = String(txt || '').trim();
    if (!raw) return '';
    let key = '';
    if (raw.charAt(0) === '{') {
      try { key = String((JSON.parse(raw) || {}).key || '').trim(); } catch { key = ''; }
    } else {
      key = raw.replace(/^["']|["']$/g, '').trim();
    }
    return /^AIza[0-9A-Za-z_-]{20,}$/.test(key) ? key : '';
  }

  async function fetchYtKeyFile(path) {
    try {
      const res = await fetch(path, { cache: 'no-store' });
      if (!res.ok) return '';
      return parseYtKeyText(await res.text());
    } catch { return ''; }
  }

  async function loadLocalYtKey() {
    if (state.ytKey) return;
    if (loadJSON(YT_LOCAL_OFF_LS, false)) return;
    let key = '';
    let source = '';
    if (/^(localhost|127\.0\.0\.1|\[::1\])$/i.test(location.hostname)) {
      key = await fetchYtKeyFile('yt-key.local.json');
      if (key) source = 'local';
    }
    if (!key) {
      key = await fetchYtKeyFile(YT_PUBLIC_KEY_FILE);
      if (key) source = 'public';
    }
    if (key) {
      state.ytKey = key;
      state.ytKeyLocal = source === 'local';
      state.ytKeyBuiltin = source === 'public';
      renderYtKeyStatus();
      renderYtQuota();
    }
  }

  // Monta uma busca limpa para o YouTube Music (áudio oficial, sem vídeo).
  function ytMusicQuery(track) {
    if (!track) return '';
    let title = String(track.title || '');
    title = title.split('|')[0];
    title = title.replace(/\[[^\]]*\]/g, ' ');
    title = title.replace(/\((?:official|clipe|v[ií]deo|audio|lyrics?|legendado|hd|4k)[^)]*\)/ig, ' ');
    title = title.replace(/\s+/g, ' ').trim();
    const artist = String(track.artist || '').replace(/\s*-\s*Topic$/i, '').trim();
    return (title + ' ' + artist).trim();
  }

  // Botão da aba Buscar: abre a faixa direto no YouTube Music, o serviço
  // oficial de música (áudio com capa, sem clipe). Não mexe no player da aba YouTube.
  function ytMusicUrl(id) {
    return 'https://music.youtube.com/watch?v=' + encodeURIComponent(String(id || ''));
  }

  function openYouTubeMusicTrack(id) {
    if (!id) return;
    const a = document.createElement('a');
    a.href = ytMusicUrl(id);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast('Abrindo no YouTube Music — lá a música toca só em áudio, com capa.');
  }

  function openYtMusic() {
    const q = ytMusicQuery(state.current);
    if (!q) { showToast('Toque um vídeo do YouTube primeiro.'); return; }
    const url = 'https://music.youtube.com/search?q=' + encodeURIComponent(q);
    const w = window.open(url, '_blank', 'noopener');
    if (!w) { showToast('Abra https://music.youtube.com e busque: ' + q); return; }
    showToast('Abrindo no YouTube Music — lá a mesma música toca só em áudio.');
  }

  function renderYtKeyStatus() {
    const s = $('ytKeyStatus');
    if (!s) return;
    const api = window.FirefyAuth;
    const acc = ytAccountAuth();
    const session = api && typeof api.getSession === 'function' ? api.getSession() : null;
    const account = (session && (session.email || session.name)) || 'conta Google';

    const btn = $('btnYtGoogle');
    if (btn) {
      const hosted = !!(api && api.hosted);
      btn.hidden = hosted;
      if (!hosted) btn.textContent = session ? 'Reconectar Google' : 'Entrar com Google';
    }
    const help = $('ytAccountHelp');
    if (help) {
      if (state.ytKeyBuiltin) help.textContent = 'A busca do YouTube já vem ativa no app — você não precisa conectar conta nem colar chave.';
      else if (!api) help.textContent = 'Login Google indisponível nesta versão: use uma chave da API.';
      else if (api.hosted) help.textContent = 'No site publicado o login Google não está disponível — use uma chave da API.';
      else if (acc.token) help.textContent = `Conectado como ${account}. A busca no YouTube funciona sem chave.`;
      else if (session) help.textContent = ytAuthHelp(acc.error);
      else help.textContent = 'Entre com Google para buscar sem chave — ou cole uma chave da API abaixo.';
    }

    if (state.ytKey) {
      s.textContent = state.ytKeyLocal
        ? 'Chave local do app (yt-key.local.json) ativa — busca por texto liberada.'
        : state.ytKeyBuiltin
          ? 'Chave do app ativa — busca por texto liberada (não precisa configurar nada).'
          : 'Chave salva neste dispositivo. Busca por texto ativa.';
      s.classList.add('ok');
    } else if (acc.token) {
      s.textContent = `Busca liberada pela conta Google (${account}), sem chave.`;
      s.classList.add('ok');
    } else {
      s.textContent = 'Sem chave e sem conta Google: você ainda pode tocar colando um link do YouTube.';
      s.classList.remove('ok');
    }
  }

  function openYtKeyCard(open) {
    const card = $('ytKeyCard');
    if (!card) return;
    const shouldOpen = open === undefined ? card.hidden : !!open;
    card.hidden = !shouldOpen;
    if (shouldOpen) {
      renderYtKeyStatus();
      const inp = $('ytKeyInput');
      if (inp) inp.focus();
    }
  }

  function ytLoadingRow(message) {
    const box = $('ytResults');
    if (!box) return;
    box.innerHTML = `
      <div class="track-table-wrap">
        <table class="track-table">
          <thead><tr>
            <th class="col-num">#</th>
            <th class="col-title">Título</th>
            <th class="col-plays">Origem</th>
            <th class="col-dur">Duração</th>
          </tr></thead>
          <tbody id="ytListBody">
            <tr class="empty-row"><td colspan="4">${esc(message)}</td></tr>
          </tbody>
        </table>
      </div>`;
  }

  function renderYtResults(tracks, query) {
    const box = $('ytResults');
    if (!box) return;
    if (!tracks || tracks.length === 0) {
      ytLoadingRow(`Nenhum vídeo encontrado${query ? ` para "${query}"` : ''}.`);
      return;
    }
    box.innerHTML = `
      <div class="track-table-wrap">
        <table class="track-table">
          <thead><tr>
            <th class="col-num">#</th>
            <th class="col-title">Título</th>
            <th class="col-plays">Origem</th>
            <th class="col-dur">Duração</th>
          </tr></thead>
          <tbody id="ytListBody"></tbody>
        </table>
      </div>`;
    renderTrackTable($('ytListBody'), tracks, 'yt');
    syncPlayingUI();
  }

  async function playYoutubeById(id) {
    // Aba YouTube = vídeo: respeita o tamanho escolhido (médio por padrão).
    applyYtSize(state.yt.sizePref || 'medium', false);
    let track = null;
    if (ytHasSearchAuth()) {
      try { track = await fetchYouTubeVideo(id); }
      catch (err) { console.warn('YouTube video details:', err); }
    }
    if (!track) track = ytPlaceholderTrack(id);
    const existing = state.ytResults.findIndex((t) => t.ytId === id);
    if (existing >= 0) {
      state.ytResults[existing] = track;
      await playFromList(state.ytResults, existing);
    } else {
      state.ytResults = [track, ...state.ytResults];
      await playFromList(state.ytResults, 0);
    }
    renderYtResults(state.ytResults, '');
  }

  async function runYoutubeSearch(raw) {
    const input = (raw || '').trim();
    if (!input) return;
    if (navigator.onLine === false) {
      showToast('Modo offline: o player do YouTube precisa de internet.');
      return;
    }
    const linkedId = parseYoutubeId(input);
    if (linkedId) {
      ytLoadingRow('Abrindo o vídeo no player oficial...');
      await playYoutubeById(linkedId);
      return;
    }
    if (!ytHasSearchAuth()) {
      showToast(ytAuthHelp(ytAccountAuth().error));
      openYtKeyCard(true);
      renderYtKeyStatus();
      return;
    }
    ytLoadingRow(`Buscando "${input}" no YouTube...`);
    try {
      const tracks = await searchYouTube(input);
      state.ytResults = tracks;
      renderYtResults(tracks, input);
      if (!tracks.length) showToast('Nenhum resultado no YouTube.');
      else showToast(`YouTube: ${tracks.length} resultados.`);
    } catch (err) {
      console.warn('YouTube search:', err);
      let msg = 'Não foi possível buscar no YouTube agora.';
      if (err.code && String(err.code).startsWith('AUTH_')) {
        msg = ytAuthHelp(String(err.code).slice(5));
        openYtKeyCard(true);
        renderYtKeyStatus();
      } else if (err.code === 'quotaExceeded') {
        msg = 'Cota diária da YouTube Data API esgotada. Cole um link do YouTube para tocar agora, ou aguarde o reset (meia-noite do Pacífico).';
      } else if (err.code === 'keyInvalid' || err.code === 'badRequest') {
        msg = 'Chave da API inválida. Confira a chave e se a YouTube Data API v3 está ativada no Google Cloud.';
      } else if (err.code === 'accessNotConfigured') {
        msg = 'A YouTube Data API v3 não está ativada para esta chave/projeto.';
      } else if (err.code === 'authError' || err.code === 'unauthenticated' || err.code === 'insufficientPermissions' || (err.code === 'forbidden' && !state.ytKey)) {
        msg = 'O Google não aceitou a autorização da conta (token expirado ou permissão do YouTube ausente). Entre com Google de novo.';
        openYtKeyCard(true);
        renderYtKeyStatus();
      } else if (err.code === 'forbidden') {
        msg = 'A YouTube Data API v3 não está ativada para esta chave/projeto.';
      } else if (err.code === 'NETWORK') {
        msg = 'Falha de rede ao falar com o YouTube. Verifique sua conexão.';
      }
      const box = $('ytListBody');
      if (box) box.innerHTML = `<tr class="empty-row"><td colspan="4">${esc(msg)}</td></tr>`;
      showToast(msg);
    }
  }

  // -------------------- RENDERING --------------------
  function renderSkeletonCards(count) {
    trendingGrid.innerHTML = '';
    for (let i = 0; i < count; i++) {
      const el = document.createElement('div');
      el.className = 'card skeleton-card';
      el.innerHTML = `
        <div class="card-art skeleton"></div>
        <div class="skeleton skeleton-line" style="width:90%"></div>
        <div class="skeleton skeleton-line short"></div>
      `;
      trendingGrid.appendChild(el);
    }
  }

  function renderTrendingCards(tracks) {
    trendingGrid.innerHTML = '';
    tracks.forEach((track, index) => {
      const card = document.createElement('div');
      card.className = 'card';
      card.dataset.trackId = track.id;
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.setAttribute('aria-label', 'Tocar ' + track.title);

      const artInner = track.artwork
        ? `<img src="${esc(track.artwork)}" alt="" loading="lazy" decoding="async" />`
        : `<div class="card-art-placeholder">FY</div>`;

      card.innerHTML = `
        <div class="card-art">
          ${artInner}
          <button class="card-play" aria-label="Tocar">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M8 5.5v13l11-6.5L8 5.5Z"/></svg>
          </button>
        </div>
        <div class="card-title" title="${esc(track.title)}">${esc(track.title)}</div>
        <div class="card-sub" title="${esc(track.artist)}">${esc(track.artist)}</div>
      `;

      const playBtn = card.querySelector('.card-play');
      playBtn.addEventListener('click', (e) => { e.stopPropagation(); playFromList(tracks, index); });
      const artImg = card.querySelector('.card-art img');
      if (artImg) {
        artImg.addEventListener('error', () => {
          artImg.remove();
          const artEl = card.querySelector('.card-art');
          if (artEl) artEl.classList.add('art-missing');
        });
      }
      card.addEventListener('click', () => playFromList(tracks, index));
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); playFromList(tracks, index); }
      });
      trendingGrid.appendChild(card);
    });
    syncPlayingUI();
  }

  function trackRowHTML(track, index, listRefName, opts = {}) {
    const isCurrent = state.current && state.current.id === track.id;
    const playingClass = isCurrent ? (state.playing ? 'playing' : 'playing paused') : '';
    const liked = !!state.liked[track.id];
    const num = index + 1;
    const art = track.artwork
      ? `<img class="track-thumb" src="${esc(track.artwork)}" alt="" loading="lazy" decoding="async" onerror="this.style.display='none'" />`
      : `<div class="track-thumb-fallback">♫</div>`;
    const safeList = esc(listRefName);
    const sourceCell = sourceBadge(track.source, track.isLocal, track);
    const canDownload = track.source !== 'YouTube' && !!(track.downloadUrl || track.streamUrl || track.isLocal || track.source === 'Internet Archive' || track.source === 'Audius');
    const showRemoveLocal = !!(opts.showRemoveLocal && track.isLocal);
    const showRemoveOffline = !!(opts.showRemoveOffline && track.isOffline);
    // Só aparece na aba Buscar, nunca na aba YouTube (que continua com vídeo).
    const showYouTubeMusic = !!(opts.showYouTubeMusic && track.source === 'YouTube' && track.ytId);

    return `
      <tr class="${playingClass}" data-track-id="${esc(track.id)}" data-list="${safeList}" data-index="${index}">
        <td class="col-num">
          <span class="num-index">${num}</span>
          <span class="num-play"><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M8 5.5v13l11-6.5L8 5.5Z"/></svg></span>
          <span class="num-eq" aria-hidden="true"><i></i><i></i><i></i></span>
        </td>
        <td class="col-title">
          <div class="track-title-cell">
            ${art}
            <div class="track-title-text">
              <span class="track-title-name" title="${esc(track.title)}">${esc(track.title)}</span>
              <span class="track-title-artist" title="${esc(track.artist)}">${esc(track.artist)}</span>
            </div>
          </div>
        </td>
        <td class="col-plays">${sourceCell}</td>
        <td class="col-dur">
          <span class="track-actions">
            <button class="row-action-btn row-like ${liked ? 'liked active' : ''}" data-like-id="${esc(track.id)}" aria-label="Curtir" title="Curtir">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="${liked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8">
                <path d="M12 21s-7.5-4.35-10.2-8.7C.33 9.96 1.02 7.1 2.94 5.22A5.4 5.4 0 0 1 10.56 5.4L12 6.84l1.44-1.44a5.4 5.4 0 0 1 7.62-.18c1.92 1.88 2.61 4.74 1.14 7.08C19.5 16.65 12 21 12 21Z"/>
              </svg>
            </button>
            ${showYouTubeMusic ? `
            <button class="row-action-btn row-ytmusic" data-ytmusic-id="${esc(track.ytId)}" aria-label="Ouvir no YouTube Music" title="Ouvir no YouTube Music">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6Z"/></svg>
            </button>` : ''}
            ${canDownload ? `
            <button class="row-action-btn" data-download-id="${esc(track.id)}" data-list="${safeList}" aria-label="Baixar" title="Baixar">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 16 7 11h3V4h4v7h3l-5 5Zm-7 2h14v2H5v-2Z"/></svg>
            </button>` : ''}
            ${showRemoveLocal ? `
            <button class="row-action-btn" data-remove-local-id="${esc(track.id)}" aria-label="Remover" title="Remover da biblioteca local">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M6 7h12l-1 14H7L6 7Zm3-3h6l1 2H8l1-2Z"/></svg>
            </button>` : ''}
            ${showRemoveOffline ? `
            <button class="row-action-btn" data-remove-offline-id="${esc(track.id)}" aria-label="Remover" title="Remover dos downloads offline">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M6 7h12l-1 14H7L6 7Zm3-3h6l1 2H8l1-2Z"/></svg>
            </button>` : ''}
          </span>
          <span>${fmtTime(track.duration)}</span>
        </td>
      </tr>
    `;
  }

  function renderTrackTable(tbody, tracks, listRefName, opts = {}) {
    if (!tracks || tracks.length === 0) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="4">${esc(opts.emptyMessage || 'Nenhuma faixa encontrada.')}</td></tr>`;
      return;
    }
    tbody.innerHTML = tracks.map((t, i) => trackRowHTML(t, i, listRefName, opts)).join('');
  }

  function getListByName(name) {
    if (name === 'home') return state.tracks;
    if (name === 'search') return state.searchResults || [];
    if (name === 'yt') return state.ytResults || [];
    if (name === 'liked') return Object.values(state.liked);
    if (name === 'local') return state.localTracks;
    if (name === 'offline') return state.offlineTracks || [];
    return state.tracks;
  }

  function findTrackById(id) {
    if (state.current && state.current.id === id) return state.current;
    return state.tracks.find(t => t.id === id)
      || (state.searchResults || []).find(t => t.id === id)
      || (state.ytResults || []).find(t => t.id === id)
      || state.localTracks.find(t => t.id === id)
      || (state.offlineTracks || []).find(t => t.id === id)
      || state.liked[id]
      || null;
  }

  function bindTableEvents(container) {
    container.addEventListener('click', async (e) => {
      const likeBtn = e.target.closest('[data-like-id]');
      if (likeBtn) {
        e.stopPropagation();
        toggleLikeById(likeBtn.getAttribute('data-like-id'));
        return;
      }
      const dlBtn = e.target.closest('[data-download-id]');
      if (dlBtn) {
        e.stopPropagation();
        const id = dlBtn.getAttribute('data-download-id');
        const track = findTrackById(id);
        if (track) downloadTrack(track);
        return;
      }
      const removeBtn = e.target.closest('[data-remove-local-id]');
      if (removeBtn) {
        e.stopPropagation();
        const id = removeBtn.getAttribute('data-remove-local-id');
        await removeLocalTrack(id);
        return;
      }
      const removeOffBtn = e.target.closest('[data-remove-offline-id]');
      if (removeOffBtn) {
        e.stopPropagation();
        const id = removeOffBtn.getAttribute('data-remove-offline-id');
        await removeOfflineTrack(id);
        return;
      }
      const row = e.target.closest('tr[data-track-id]');
      if (!row || row.classList.contains('empty-row')) return;
      const listName = row.getAttribute('data-list');
      const index = Number(row.getAttribute('data-index'));
      const list = getListByName(listName);
      if (list && list[index]) playFromList(list, index);
    });
  }

  function syncPlayingUI() {
    $$('.track-table tbody tr[data-track-id]').forEach((row) => {
      const id = row.getAttribute('data-track-id');
      const isCurrent = state.current && state.current.id === id;
      row.classList.toggle('playing', isCurrent);
      row.classList.toggle('paused', isCurrent && !state.playing);
    });

    $$('.card[data-track-id]').forEach((card) => {
      const isCurrent = state.current && card.dataset.trackId === state.current.id;
      card.classList.toggle('playing', isCurrent);
      const btn = card.querySelector('.card-play');
      if (btn) {
        btn.innerHTML = (isCurrent && state.playing)
          ? '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M7 5h3v14H7V5Zm7 0h3v14h-3V5Z"/></svg>'
          : '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M8 5.5v13l11-6.5L8 5.5Z"/></svg>';
      }
    });

    $$('.row-like[data-like-id]').forEach((btn) => {
      const id = btn.getAttribute('data-like-id');
      const liked = !!state.liked[id];
      btn.classList.toggle('liked', liked);
      btn.classList.toggle('active', liked);
      const svg = btn.querySelector('svg');
      if (svg) svg.setAttribute('fill', liked ? 'currentColor' : 'none');
    });

    btnLike.classList.toggle('liked', !!(state.current && state.liked[state.current.id]));
    btnDownload.disabled = !(state.current && state.current.source !== 'YouTube' && (state.current.downloadUrl || state.current.streamUrl || state.current.isLocal || state.current.source === 'Internet Archive' || state.current.source === 'Audius'));
  }
  // -------------------- DOWNLOADS --------------------
  async function downloadTrack(track) {
    if (!track) return;
    if (ytIsYoutube(track)) {
      showToast('YouTube: toca no player oficial e não libera download. Abra no YouTube para assistir completo.');
      return;
    }
    try {
      showToast('Preparando download...');
      let t = track;
      if (t._needsResolve) t = await resolveArchiveTrack(t);

      const url = t.downloadUrl || t.streamUrl;
      if (!url) {
        showToast('Download indisponível para esta faixa.');
        return;
      }

      const fileName = safeFileName(t.downloadName || (t.artist + ' - ' + t.title + '.mp3'));

      // For local blob URLs, direct download is easiest
      if (url.startsWith('blob:') || url.startsWith('data:')) {
        triggerDownload(url, fileName);
        showToast('Download iniciado.');
        return;
      }

      // Fetch as blob to force download filename/cross-origin
      const res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const blob = await res.blob();
      const savedOffline = await saveTrackOffline(t, blob);
      const blobUrl = URL.createObjectURL(blob);
      triggerDownload(blobUrl, fileName);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
      showToast(savedOffline
        ? 'Download iniciado. A faixa também está disponível offline.'
        : 'Download iniciado.');
    } catch (err) {
      console.warn('Download falhou, tentando abertura direta:', err);
      // Fallback: open direct link
      try {
        const t = track._needsResolve ? await resolveArchiveTrack(track) : track;
        const url = t.downloadUrl || t.streamUrl;
        if (url) {
          const a = document.createElement('a');
          a.href = url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          if (!url.startsWith('http')) a.download = safeFileName(t.downloadName || t.title);
          document.body.appendChild(a);
          a.click();
          a.remove();
          showToast('Abrindo fonte para download...');
          return;
        }
      } catch { /* ignore */ }
      showToast('Não foi possível baixar esta faixa.');
    }
  }

  function triggerDownload(url, fileName) {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function saveTrackOffline(track, blob) {
    if (!blob || !blob.size || !('indexedDB' in window)) return false;
    try {
      const originalId = track.id || ('online_' + uid());
      const id = 'off_' + originalId;
      const mimeType = blob.type || 'audio/mpeg';
      let ext = '.mp3';
      if (mimeType.includes('mp4') || mimeType.includes('m4a')) ext = '.m4a';
      else if (mimeType.includes('ogg')) ext = '.ogg';
      else if (mimeType.includes('wav')) ext = '.wav';
      else if (mimeType.includes('flac')) ext = '.flac';
      else if (mimeType.includes('webm')) ext = '.webm';
      const fileName = safeFileName((track.artist ? track.artist + ' - ' : '') + track.title) + ext;

      const record = {
        id,
        originalId,
        title: track.title || 'Faixa offline',
        artist: track.artist || 'Desconhecido',
        artwork: track.artwork || null,
        duration: Number(track.duration) || 0,
        source: track.source || 'Online',
        streamUrl: track.streamUrl || null,
        downloadName: fileName,
        fileName,
        mimeType,
        addedAt: Date.now(),
        blob,
      };
      await dbPutOfflineTrack(record);

      const previous = state.offlineTracks.find(x => x.id === id);
      if (previous && previous.streamUrl && previous.streamUrl.startsWith('blob:')) {
        URL.revokeObjectURL(previous.streamUrl);
      }
      state.offlineTracks = state.offlineTracks.filter(x => x.id !== id);
      state.offlineTracks.push(offlineRecordToTrack(record));
      renderOffline();
      return true;
    } catch (err) {
      console.warn('Não foi possível salvar a faixa para offline:', err);
      return false;
    }
  }

  // -------------------- PLAYER LOGIC --------------------
  function setQueue(list, index) {
    state.queue = list.slice();
    state.queueIndex = index;
  }

  async function playFromList(list, index) {
    if (!list || !list[index]) return;
    // Prefer freshest copy (fixes stale liked/local blob URLs after reload)
    const freshList = list.map(t => findTrackById(t.id) || t);
    setQueue(freshList, index);
    await loadTrack(state.queue[state.queueIndex], true);
  }

  async function loadTrack(track, autoplay) {
    if (navigator.onLine === false && !track.isLocal && !track.isOffline &&
        !(typeof track.streamUrl === 'string' && track.streamUrl.startsWith('blob:'))) {
      showToast('Modo offline: baixe esta faixa antes para ouvi-la sem internet.');
      return;
    }
    if (ytIsYoutube(track)) {
      await loadYouTubeTrack(track, autoplay);
      return;
    }
    // Voltando do YouTube: desliga o vídeo e libera o dock.
    if (state.mode === 'youtube' || (($('ytDock') || {}).hidden === false)) {
      ytStop(false);
    }
    state.mode = 'audio';
    state.current = track;
    playerTitle.textContent = track.title;
    playerArtist.textContent = track.artist;

    if (track.artwork) {
      playerCoverImg.src = track.artwork;
      playerCoverImg.classList.add('loaded');
      playerCoverImg.alt = 'Capa de ' + track.title;
    } else {
      playerCoverImg.removeAttribute('src');
      playerCoverImg.classList.remove('loaded');
      playerCoverImg.alt = '';
    }

    progressRange.value = 0;
    progressFill.style.width = '0%';
    timeCurrent.textContent = '0:00';
    timeTotal.textContent = track.duration ? fmtTime(track.duration) : '0:00';
    syncPlayingUI();

    try {
      if (track._needsResolve) {
        showToast('Carregando faixa do Internet Archive...');
        await resolveArchiveTrack(track);
        // update duration after resolve
        if (track.duration) timeTotal.textContent = fmtTime(track.duration);
        // refresh lists to show resolved duration/source
        renderHomeList();
        renderSearchResultsCurrent();
      }

      if (!track.streamUrl) throw new Error('Faixa sem URL de streaming');

      prepareAudioForSource(track.streamUrl);
      audio.src = track.streamUrl;
      audio.load();
      updateMediaSession(track);
      syncPlayingUI();

      if (autoplay) {
        const p = audio.play();
        if (p && typeof p.catch === 'function') {
          p.catch((err) => {
            console.warn('Playback bloqueado/falhou:', err);
            state.playing = false;
            syncPlayButton();
            syncPlayingUI();
          });
        }
      }
    } catch (err) {
      console.error('Erro ao carregar faixa:', err);
      showToast('Não foi possível carregar esta faixa. Pulando...');
      setTimeout(() => playNext(false), 900);
    }
  }

  function togglePlay() {
    if (!state.current) {
      if (state.tracks.length > 0) playFromList(state.tracks, 0);
      return;
    }
    if (ytIsYoutube(state.current) && state.mode !== 'youtube') {
      loadTrack(state.current, true);
      return;
    }
    if (state.mode === 'youtube') {
      const p = state.yt.player;
      if (!p || !state.yt.ready) { loadTrack(state.current, true); return; }
      if (state.playing) {
        try { p.pauseVideo(); } catch { /* ignore */ }
      } else {
        try { p.playVideo(); } catch { /* ignore */ }
      }
      return;
    }
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
  }

  async function playNext(fromEnded) {
    if (state.queue.length === 0) return;
    if (state.repeat === 'one' && fromEnded) {
      if (state.mode === 'youtube') {
        const p = state.yt.player;
        if (p && state.yt.ready) {
          try { p.seekTo(0, true); p.playVideo(); } catch { /* ignore */ }
        }
        return;
      }
      audio.currentTime = 0;
      audio.play().catch(() => {});
      return;
    }
    if (state.shuffle) {
      if (state.queue.length === 1) {
        state.queueIndex = 0;
      } else {
        let next = state.queueIndex;
        let guard = 0;
        while (next === state.queueIndex && guard < 20) {
          next = Math.floor(Math.random() * state.queue.length);
          guard++;
        }
        state.queueIndex = next;
      }
      await loadTrack(state.queue[state.queueIndex], true);
      return;
    }
    const nextIndex = state.queueIndex + 1;
    if (nextIndex < state.queue.length) {
      state.queueIndex = nextIndex;
      await loadTrack(state.queue[state.queueIndex], true);
    } else if (state.repeat === 'all') {
      state.queueIndex = 0;
      await loadTrack(state.queue[state.queueIndex], true);
    } else {
      if (state.mode === 'youtube') {
        const p = state.yt.player;
        if (p && state.yt.ready) { try { p.pauseVideo(); } catch { /* ignore */ } }
      } else {
        audio.pause();
        audio.currentTime = 0;
      }
      state.playing = false;
      syncPlayButton();
      syncPlayingUI();
    }
  }

  async function playPrev() {
    if (state.queue.length === 0) return;
    if (state.mode === 'youtube') {
      const p = state.yt.player;
      let cur = 0;
      if (p && state.yt.ready && p.getCurrentTime) { try { cur = p.getCurrentTime() || 0; } catch { /* ignore */ } }
      if (cur > 3) {
        try { p.seekTo(0, true); } catch { /* ignore */ }
        return;
      }
      const prevYt = state.queueIndex - 1;
      if (prevYt >= 0) {
        state.queueIndex = prevYt;
        await loadTrack(state.queue[state.queueIndex], true);
      } else if (p && state.yt.ready) {
        try { p.seekTo(0, true); } catch { /* ignore */ }
      }
      return;
    }
    if (audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }
    const prevIndex = state.queueIndex - 1;
    if (prevIndex >= 0) {
      state.queueIndex = prevIndex;
      await loadTrack(state.queue[state.queueIndex], true);
    } else {
      audio.currentTime = 0;
    }
  }

  function syncPlayButton() {
    iconPlay.style.display = state.playing ? 'none' : 'block';
    iconPause.style.display = state.playing ? 'block' : 'none';
    btnPlay.setAttribute('aria-label', state.playing ? 'Pausar' : 'Tocar');
    btnPlay.title = state.playing ? 'Pausar' : 'Tocar';
  }

  function setShuffle(on) {
    state.shuffle = on;
    btnShuffle.classList.toggle('active', on);
    btnHeroShuffle.classList.toggle('active', on);
  }

  function cycleRepeat() {
    const order = ['off', 'all', 'one'];
    const idx = order.indexOf(state.repeat);
    state.repeat = order[(idx + 1) % order.length];
    btnRepeat.classList.toggle('active', state.repeat !== 'off');
    btnRepeat.title = state.repeat === 'one' ? 'Repetir: uma' : state.repeat === 'all' ? 'Repetir: todas' : 'Repetir';
  }
  // -------------------- LIKES / LIBRARY --------------------
  function toggleLikeById(id) {
    const track = findTrackById(id);
    if (!track) return;
    if (state.liked[id]) {
      delete state.liked[id];
    } else {
      // store a lightweight copy (no blob/objectURL)
      const copy = { ...track };
      delete copy._blob;
      state.liked[id] = copy;
    }
    saveJSON('firefy_liked', state.liked);
    renderLiked();
    syncPlayingUI();
  }

  function renderLiked() {
    const list = Object.values(state.liked);
    renderTrackTable(likedList, list, 'liked', { emptyMessage: 'Você ainda não curtiu nenhuma música. Clique no ♥ para salvar.' });
  }

  function renderLocal() {
    renderTrackTable(localList, state.localTracks, 'local', {
      showRemoveLocal: true,
      emptyMessage: 'Nenhuma música local importada ainda. Use "Importar músicas locais" na barra lateral.'
    });
  }

  function renderOffline() {
    renderTrackTable(offlineList, state.offlineTracks || [], 'offline', {
      showRemoveOffline: true,
      emptyMessage: 'Nada salvo para offline ainda. Use o botão de download nas faixas online.'
    });
  }

  function renderHomeList() {
    renderTrackTable(homeTrackList, state.tracks, 'home', { emptyMessage: 'Nenhuma faixa disponível no momento.' });
  }

  function renderSearchResultsCurrent() {
    const tbody = document.getElementById('searchListBody');
    if (!tbody) return;
    renderTrackTable(tbody, state.searchResults || [], 'search', {
      showYouTubeMusic: true,
      emptyMessage: 'Nenhum resultado encontrado.'
    });
  }

  // -------------------- LOCAL FILES --------------------
  async function handleLocalFiles(fileList) {
    const files = Array.from(fileList || []).filter(f =>
      (f.type && f.type.startsWith('audio/')) || /\.(mp3|m4a|wav|ogg|flac|aac|opus)$/i.test(f.name)
    );
    if (files.length === 0) {
      showToast('Nenhum arquivo de áudio válido selecionado.');
      return;
    }

    let added = 0;
    for (const file of files) {
      try {
        const id = 'local_' + uid();
        const objectUrl = URL.createObjectURL(file);
        const duration = await probeDuration(objectUrl).catch(() => 0);
        const title = file.name.replace(/\.[^.]+$/, '') || 'Faixa local';
        const record = {
          id,
          title,
          artist: 'Arquivo local',
          artwork: null,
          duration: duration || 0,
          fileName: file.name,
          mimeType: file.type || 'audio/mpeg',
          addedAt: Date.now(),
          blob: file, // store Blob in IndexedDB
        };
        try {
          await dbPutLocalTrack(record);
        } catch (err) {
          console.warn('Falha ao persistir no IndexedDB, mantendo só na sessão:', err);
        }
        const track = localRecordToTrack(record);
        // localRecordToTrack created its own URL; revoke the probe one
        URL.revokeObjectURL(objectUrl);
        state.localTracks.push(track);
        added++;
      } catch (err) {
        console.warn('Erro ao importar arquivo:', file.name, err);
      }
    }

    renderLocal();
    if (added > 0) showToast(`${added} música(s) local(is) adicionada(s).`);
  }

  function probeDuration(url) {
    return new Promise((resolve) => {
      const a = new Audio();
      a.preload = 'metadata';
      a.src = url;
      const cleanup = () => { a.removeAttribute('src'); a.load(); };
      a.addEventListener('loadedmetadata', () => { const d = isFinite(a.duration) ? a.duration : 0; cleanup(); resolve(d); });
      a.addEventListener('error', () => { cleanup(); resolve(0); });
      setTimeout(() => { cleanup(); resolve(0); }, 5000);
    });
  }

  async function removeLocalTrack(id) {
    const idx = state.localTracks.findIndex(t => t.id === id);
    if (idx === -1) return;
    const [track] = state.localTracks.splice(idx, 1);
    try { await dbDeleteLocalTrack(id); } catch (err) { console.warn('Erro ao remover do DB:', err); }
    if (track && track.streamUrl && track.streamUrl.startsWith('blob:')) URL.revokeObjectURL(track.streamUrl);
    // also remove from liked if present
    if (state.liked[id]) { delete state.liked[id]; saveJSON('firefy_liked', state.liked); }
    // if currently playing this track, stop
    if (state.current && state.current.id === id) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      state.current = null;
      state.playing = false;
      playerTitle.textContent = 'Nada tocando';
      playerArtist.textContent = 'Escolha uma faixa para começar';
      playerCoverImg.removeAttribute('src');
      playerCoverImg.classList.remove('loaded');
      syncPlayButton();
    }
    renderLocal();
    renderLiked();
    syncPlayingUI();
    showToast('Música local removida.');
  }

  async function clearLocalLibrary() {
    if (state.localTracks.length === 0) {
      showToast('Não há músicas locais para remover.');
      return;
    }
    const ok = confirm('Remover todas as músicas locais salvas neste dispositivo?');
    if (!ok) return;
    try { await dbClearLocalTracks(); } catch (err) { console.warn('Erro ao limpar DB:', err); }
    state.localTracks.forEach(t => { if (t.streamUrl && t.streamUrl.startsWith('blob:')) URL.revokeObjectURL(t.streamUrl); });
    // remove liked locals
    let likedChanged = false;
    for (const id of Object.keys(state.liked)) {
      if (id.startsWith('local_')) { delete state.liked[id]; likedChanged = true; }
    }
    if (likedChanged) saveJSON('firefy_liked', state.liked);
    if (state.current && state.current.isLocal) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      state.current = null;
      state.playing = false;
      playerTitle.textContent = 'Nada tocando';
      playerArtist.textContent = 'Escolha uma faixa para começar';
      playerCoverImg.removeAttribute('src');
      playerCoverImg.classList.remove('loaded');
      syncPlayButton();
    }
    state.localTracks = [];
    renderLocal();
    renderLiked();
    syncPlayingUI();
    showToast('Biblioteca local limpa.');
  }

  // -------------------- OFFLINE MODE --------------------
  async function removeOfflineTrack(id) {
    const idx = (state.offlineTracks || []).findIndex(t => t.id === id);
    if (idx === -1) return;
    const [track] = state.offlineTracks.splice(idx, 1);
    try { await dbDeleteOfflineTrack(id); } catch (err) { console.warn('Erro ao remover offline do DB:', err); }
    if (track && track.streamUrl && track.streamUrl.startsWith('blob:')) URL.revokeObjectURL(track.streamUrl);
    if (state.current && state.current.id === id) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      state.current = null;
      state.playing = false;
      playerTitle.textContent = 'Nada tocando';
      playerArtist.textContent = 'Escolha uma faixa para começar';
      playerCoverImg.removeAttribute('src');
      playerCoverImg.classList.remove('loaded');
      syncPlayButton();
    }
    renderOffline();
    syncPlayingUI();
    showToast('Faixa removida dos downloads offline.');
  }

  async function clearOfflineLibrary() {
    if (!state.offlineTracks || state.offlineTracks.length === 0) {
      showToast('Não há faixas offline para remover.');
      return;
    }
    const ok = confirm('Remover todas as faixas baixadas para offline?');
    if (!ok) return;
    try { await dbClearOfflineTracks(); } catch (err) { console.warn('Erro ao limpar offline no DB:', err); }
    state.offlineTracks.forEach(t => { if (t.streamUrl && t.streamUrl.startsWith('blob:')) URL.revokeObjectURL(t.streamUrl); });
    if (state.current && state.current.isOffline) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      state.current = null;
      state.playing = false;
      playerTitle.textContent = 'Nada tocando';
      playerArtist.textContent = 'Escolha uma faixa para começar';
      playerCoverImg.removeAttribute('src');
      playerCoverImg.classList.remove('loaded');
      syncPlayButton();
    }
    state.offlineTracks = [];
    renderOffline();
    syncPlayingUI();
    showToast('Downloads offline removidos.');
  }

  function applyConnectivity() {
    const online = navigator.onLine !== false;
    const wasOffline = state.offline;
    state.offline = !online;
    document.body.classList.toggle('is-offline', !online);
    if (offlineBanner) offlineBanner.hidden = online;

    if (!online) {
      if (state.current && !state.current.isLocal && !state.current.isOffline) {
        audio.pause();
      }
      if (state.tracks.length === 0 || !trendingGrid.querySelector('.offline-card')) {
        trendingGrid.innerHTML = `
          <div class="card offline-card" style="grid-column: 1 / -1; cursor: default;">
            <div class="card-title" style="white-space:normal; margin-bottom:8px;">Você está offline</div>
            <div class="card-sub" style="display:block; -webkit-line-clamp:unset; min-height:auto;">
              O catálogo online volta quando a conexão retornar. Enquanto isso, toque suas
              <strong>músicas locais</strong> ou as faixas salvas em <strong>Disponível offline</strong> na Biblioteca.
            </div>
          </div>`;
      }
      if (state.tracks.length === 0) {
        homeTrackList.innerHTML = '<tr class="empty-row"><td colspan="4">Modo offline — abra a Biblioteca para tocar músicas locais e baixadas.</td></tr>';
        heroTrackCount.textContent = 'modo offline';
      }
      if (!wasOffline) showToast('Modo offline ativado.');
    } else if (wasOffline) {
      showToast('Conexão restaurada.');
      if (state.tracks.length === 0) loadTrending(false);
    }
    syncPlayingUI();
  }
  // -------------------- SEARCH / VIEWS --------------------
  function showView(name) {
    state.view = name;
    $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
    $$('.nav-item[data-view]').forEach(btn => btn.classList.toggle('active', btn.dataset.view === name));
    if (name === 'search') setTimeout(() => searchInput.focus(), 50);
    if (name === 'library') { renderLiked(); renderLocal(); renderOffline(); }
    if (name === 'youtube') {
      renderYtQuota();
      renderYtKeyStatus();
      if (!state.ytResults.length) {
        ytLoadingRow('Busque uma música ou cole um link do YouTube para tocar no player oficial.');
      }
      const ytInput = $('ytSearchInput');
      if (ytInput) setTimeout(() => ytInput.focus(), 50);
    }
  }

  async function runSearch(query) {
    const q = (query || '').trim();
    if (!q) {
      searchHint.style.display = '';
      searchResults.innerHTML = '';
      updateYtCta('');
      return;
    }
    // Colar um link do YouTube na busca principal manda direto para o player oficial.
    if (parseYoutubeId(q) && /youtu/i.test(q)) {
      showView('youtube');
      const ytInput = $('ytSearchInput');
      if (ytInput) ytInput.value = q;
      await runYoutubeSearch(q);
      return;
    }
    updateYtCta(q);
    if (navigator.onLine === false) {
      searchHint.style.display = 'none';
      searchResults.innerHTML = '<div class="search-hint"><p><strong>Modo offline</strong> — a busca no catálogo online precisa de internet. Suas músicas locais e baixadas continuam na Biblioteca.</p></div>';
      return;
    }
    searchHint.style.display = 'none';
    searchResults.innerHTML = `
      <div class="track-table-wrap">
        <table class="track-table">
          <thead><tr>
            <th class="col-num">#</th>
            <th class="col-title">Título</th>
            <th class="col-plays">Origem</th>
            <th class="col-dur">Duração</th>
          </tr></thead>
          <tbody id="searchListBody">
            <tr class="empty-row"><td colspan="4">Buscando "${esc(q)}" em Audius, Internet Archive${ytHasSearchAuth() ? ' e YouTube Music' : ''}...</td></tr>
          </tbody>
        </table>
      </div>`;

    try {
      const [audiusRes, archiveRes, ytRes] = await Promise.allSettled([
        searchAudius(q),
        searchArchive(q),
        ytHasSearchAuth() ? searchYouTubeMusic(q) : Promise.resolve([])
      ]);
      const audius = audiusRes.status === 'fulfilled' ? audiusRes.value : [];
      const archive = archiveRes.status === 'fulfilled' ? archiveRes.value : [];
      const youtube = ytRes.status === 'fulfilled' ? ytRes.value : [];
      if (audiusRes.status === 'rejected') console.warn('Audius search error:', audiusRes.reason);
      if (archiveRes.status === 'rejected') console.warn('Archive search error:', archiveRes.reason);
      if (ytRes.status === 'rejected') console.warn('YouTube search error:', ytRes.reason);

      // Interleave results to mix sources (YouTube por último em cada rodada)
      const mixed = interleave([audius, archive, youtube]);
      state.searchResults = mixed;
      applyCachedAlbumArt(mixed);
      const tbody = document.getElementById('searchListBody');
      renderTrackTable(tbody, mixed, 'search', {
        showYouTubeMusic: true,
        emptyMessage: `Nenhum resultado para "${q}".`
      });
      syncPlayingUI();
      // Clipes/vídeos: troca a thumbnail pela capa do álbum assim que encontrar.
      hydrateSearchAlbumArt(mixed);

      if (mixed.length === 0) {
        showToast('Nenhum resultado encontrado.');
      } else {
        const parts = [];
        if (audius.length) parts.push(`Audius: ${audius.length}`);
        if (archive.length) parts.push(`Archive: ${archive.length}`);
        if (youtube.length) parts.push(`YouTube Music: ${youtube.length}`);
        if (ytRes.status === 'rejected' && ytRes.reason && ytRes.reason.code === 'quotaExceeded') parts.push('YouTube: cota diária esgotada');
        if (parts.length) showToast(`Resultados: ${parts.join(' • ')}`);
      }
    } catch (err) {
      console.error(err);
      const tbody = document.getElementById('searchListBody');
      if (tbody) {
        tbody.innerHTML = `<tr class="empty-row"><td colspan="4">Não foi possível buscar agora. Verifique sua conexão e tente novamente.</td></tr>`;
      }
    }
  }

  function interleave(lists) {
    const out = [];
    const max = Math.max(...lists.map(l => l.length), 0);
    for (let i = 0; i < max; i++) {
      for (const list of lists) {
        if (list[i]) out.push(list[i]);
      }
    }
    return out;
  }

  function updateYtCta(q) {
    const cta = $('ytSearchCta');
    if (!cta) return;
    if (!q) { cta.hidden = true; return; }
    cta.hidden = false;
    const btn = $('btnYtCta');
    const hasAuth = ytHasSearchAuth();
    const txt = cta.querySelector('.yt-cta-text');
    if (txt) {
      txt.textContent = hasAuth
        ? 'A busca acima inclui todo o catálogo de música do YouTube: Art Tracks oficiais primeiro e depois clipes/vídeos musicais. A reprodução é sempre no player oficial visível (pequeno, médio ou tela cheia). Para ouvir só o áudio com capa, use “Ouvir no YouTube Music”; para o vídeo grande, abra a aba YouTube.'
        : 'Quer procurar no catálogo completo do YouTube? O player é o oficial e o vídeo toca inteiro.';
    }
    if (btn) {
      const short = q.length > 32 ? q.slice(0, 32) + '…' : q;
      btn.textContent = hasAuth ? `Ver vídeos de "${short}" no YouTube` : `Buscar "${short}" no YouTube`;
    }
  }

  // -------------------- MEDIA SESSION --------------------
  function updateMediaSession(track) {
    if (!('mediaSession' in navigator) || !track) return;
    try {
      const artwork = (track.artwork && !track.artwork.startsWith('blob:'))
        ? [{ src: track.artwork, sizes: '480x480', type: 'image/jpeg' }]
        : [];
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: 'Firefy',
        artwork
      });
      navigator.mediaSession.setActionHandler('play', () => {
        if (state.mode === 'youtube') {
          const p = state.yt.player;
          if (p && state.yt.ready) { try { p.playVideo(); } catch { /* ignore */ } }
          return;
        }
        audio.play().catch(() => {});
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        if (state.mode === 'youtube') {
          const p = state.yt.player;
          if (p && state.yt.ready) { try { p.pauseVideo(); } catch { /* ignore */ } }
          return;
        }
        audio.pause();
      });
      navigator.mediaSession.setActionHandler('previoustrack', () => { playPrev(); });
      navigator.mediaSession.setActionHandler('nexttrack', () => { playNext(false); });
      navigator.mediaSession.setActionHandler('seekto', (d) => {
        if (!isFinite(d.seekTime)) return;
        if (state.mode === 'youtube') {
          const p = state.yt.player;
          if (p && state.yt.ready && p.seekTo) { try { p.seekTo(d.seekTime, true); } catch { /* ignore */ } }
          return;
        }
        audio.currentTime = d.seekTime;
      });
    } catch { /* ignore */ }
  }

  // -------------------- TOAST --------------------
  function showToast(msg) {
    let el = document.querySelector('.toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'toast';
      document.body.appendChild(el);
      Object.assign(el.style, {
        position: 'fixed', left: '50%', bottom: '110px', transform: 'translateX(-50%) translateY(10px)',
        background: 'rgba(40,28,28,0.96)', color: '#f6f1ec', padding: '12px 18px',
        borderRadius: '10px', border: '1px solid rgba(255,120,60,0.25)',
        boxShadow: '0 10px 30px rgba(0,0,0,0.4)', fontSize: '13px', fontWeight: '600',
        zIndex: '200', opacity: '0', transition: 'all .2s ease', pointerEvents: 'none', maxWidth: '80vw', textAlign: 'center'
      });
    }
    el.textContent = msg;
    requestAnimationFrame(() => {
      el.style.opacity = '1';
      el.style.transform = 'translateX(-50%) translateY(0)';
    });
    clearTimeout(el._t);
    el._t = setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateX(-50%) translateY(10px)';
    }, 2600);
  }
  // -------------------- EVENTS --------------------
  function bindEvents() {
    // Nav
    $$('.nav-item[data-view]').forEach(btn => {
      btn.addEventListener('click', () => showView(btn.dataset.view));
    });

    // Search
    searchInput.addEventListener('input', (e) => {
      const q = e.target.value;
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(() => {
        if (state.view !== 'search') showView('search');
        runSearch(q);
      }, 350);
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        clearTimeout(state.searchTimer);
        if (state.view !== 'search') showView('search');
        runSearch(searchInput.value);
      }
    });

    // Global shortcuts
    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tag = (document.activeElement && document.activeElement.tagName) || '';
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && !document.activeElement?.isContentEditable) {
          e.preventDefault();
          showView('search');
          searchInput.focus();
        }
      }
      if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tag = (document.activeElement && document.activeElement.tagName) || '';
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'BUTTON' && tag !== 'RANGE' && !document.activeElement?.isContentEditable) {
          e.preventDefault();
          togglePlay();
        }
      }
    });

    // Genre chips
    $$('.chip[data-query]').forEach(chip => {
      chip.addEventListener('click', () => {
        const q = chip.getAttribute('data-query') || chip.textContent;
        searchInput.value = q;
        showView('search');
        runSearch(q);
      });
    });

    // Hero
    btnHeroPlay.addEventListener('click', () => { if (state.tracks.length) playFromList(state.tracks, 0); });
    btnHeroShuffle.addEventListener('click', () => {
      setShuffle(true);
      if (state.tracks.length) {
        const start = Math.floor(Math.random() * state.tracks.length);
        playFromList(state.tracks, start);
      }
    });

    $('btnRefreshTrending').addEventListener('click', () => loadTrending(true));

    // Player controls
    btnPlay.addEventListener('click', togglePlay);
    btnNext.addEventListener('click', () => playNext(false));
    btnPrev.addEventListener('click', () => playPrev());
    btnShuffle.addEventListener('click', () => setShuffle(!state.shuffle));
    btnRepeat.addEventListener('click', cycleRepeat);
    btnLike.addEventListener('click', () => { if (state.current) toggleLikeById(state.current.id); });
    btnDownload.addEventListener('click', () => { if (state.current) downloadTrack(state.current); });

    // Progress
    let seeking = false;
    progressRange.addEventListener('input', () => {
      seeking = true;
      const ratio = Number(progressRange.value) / 1000;
      progressFill.style.width = (ratio * 100) + '%';
      const dur = state.mode === 'youtube'
        ? (state.yt.player && state.yt.ready && state.yt.player.getDuration ? state.yt.player.getDuration() : 0)
        : audio.duration;
      if (isFinite(dur) && dur > 0) timeCurrent.textContent = fmtTime(ratio * dur);
    });
    progressRange.addEventListener('change', () => {
      const ratio = Number(progressRange.value) / 1000;
      if (state.mode === 'youtube') {
        const p = state.yt.player;
        if (p && state.yt.ready && p.getDuration && p.seekTo) {
          const dur = p.getDuration() || 0;
          if (dur > 0) { try { p.seekTo(ratio * dur, true); } catch { /* ignore */ } }
        }
        seeking = false;
        return;
      }
      if (isFinite(audio.duration)) audio.currentTime = ratio * audio.duration;
      seeking = false;
    });
    progressRange._seeking = () => seeking;

    // Volume
    function applyVolume() {
      const v = Number(volumeRange.value) / 100;
      audio.volume = v;
      volumeRange.style.setProperty('--vol', (v * 100) + '%');
      if (state.yt.player && state.yt.ready) {
        try { state.yt.player.setVolume(audio.muted ? 0 : Math.round(v * 100)); } catch { /* ignore */ }
      }
      const muted = audio.muted || v === 0;
      iconVol.style.display = muted ? 'none' : 'block';
      iconMute.style.display = muted ? 'block' : 'none';
    }
    volumeRange.addEventListener('input', () => {
      if (audio.muted && Number(volumeRange.value) > 0) audio.muted = false;
      applyVolume();
    });
    btnMute.addEventListener('click', () => { audio.muted = !audio.muted; applyVolume(); });
    applyVolume();

    // Audio events
    audio.addEventListener('play', () => {
      if (state.mode === 'youtube') return;
      state.playing = true; syncPlayButton(); syncPlayingUI();
    });
    audio.addEventListener('pause', () => {
      if (state.mode === 'youtube') return;
      state.playing = false; syncPlayButton(); syncPlayingUI();
    });
    audio.addEventListener('ended', () => {
      if (state.mode === 'youtube') return;
      playNext(true);
    });
    audio.addEventListener('timeupdate', () => {
      if (state.mode === 'youtube') return;
      if (progressRange._seeking && progressRange._seeking()) return;
      const dur = audio.duration;
      if (isFinite(dur) && dur > 0) {
        const ratio = audio.currentTime / dur;
        progressRange.value = Math.floor(ratio * 1000);
        progressFill.style.width = (ratio * 100) + '%';
        timeCurrent.textContent = fmtTime(audio.currentTime);
        timeTotal.textContent = fmtTime(dur);
      } else {
        timeCurrent.textContent = fmtTime(audio.currentTime);
      }
    });
    audio.addEventListener('loadedmetadata', () => {
      if (isFinite(audio.duration)) {
        timeTotal.textContent = fmtTime(audio.duration);
        if (state.current && !state.current.duration) state.current.duration = audio.duration;
      }
    });
    audio.addEventListener('error', () => {
      if (state.mode === 'youtube') return;
      if (!state.current || !audio.src) return;
      console.warn('Audio error', audio.error, audio.src);
      showToast('Não foi possível tocar esta faixa. Tentando a próxima...');
      setTimeout(() => { if (state.current && audio.error) playNext(false); }, 1200);
    });

    // Local import / clear
    localFileInput.addEventListener('change', async (e) => {
      await handleLocalFiles(e.target.files);
      localFileInput.value = '';
      showView('library');
    });
    btnClearLocal.addEventListener('click', clearLocalLibrary);
    if (btnClearOffline) btnClearOffline.addEventListener('click', clearOfflineLibrary);

    // Connectivity / offline mode
    window.addEventListener('online', applyConnectivity);
    window.addEventListener('offline', applyConnectivity);

    // Liked playlist shortcut
    $$('.playlist-link[data-playlist="liked"]').forEach(btn => {
      btn.addEventListener('click', () => showView('library'));
    });

    // Table interactions
    bindTableEvents(homeTrackList);
    bindTableEvents(likedList);
    bindTableEvents(localList);
    if (offlineList) bindTableEvents(offlineList);
    searchResults.addEventListener('click', async (e) => {
      const ytMusicBtn = e.target.closest('[data-ytmusic-id]');
      if (ytMusicBtn) {
        e.stopPropagation();
        openYouTubeMusicTrack(ytMusicBtn.getAttribute('data-ytmusic-id'));
        return;
      }
      const likeBtn = e.target.closest('[data-like-id]');
      if (likeBtn) { e.stopPropagation(); toggleLikeById(likeBtn.getAttribute('data-like-id')); return; }
      const dlBtn = e.target.closest('[data-download-id]');
      if (dlBtn) {
        e.stopPropagation();
        const id = dlBtn.getAttribute('data-download-id');
        const track = findTrackById(id);
        if (track) downloadTrack(track);
        return;
      }
      const row = e.target.closest('tr[data-track-id]');
      if (!row || row.classList.contains('empty-row')) return;
      const index = Number(row.getAttribute('data-index'));
      const list = state.searchResults || [];
      if (list[index]) {
        // No buscador o YouTube toca no player oficial; respeita o tamanho
        // escolhido (pequeno por padrão, para a experiência de música).
        if (list[index].source === 'YouTube') applyYtSize(state.yt.sizePref || 'small', false);
        playFromList(list, index);
      }
    });

    // YouTube: busca por texto, link, chave da API e player oficial
    const ytForm = $('ytSearchForm');
    if (ytForm) {
      ytForm.addEventListener('submit', (e) => {
        e.preventDefault();
        runYoutubeSearch($('ytSearchInput').value);
      });
    }
    const ytKeyToggle = $('btnYtKeyToggle');
    if (ytKeyToggle) ytKeyToggle.addEventListener('click', () => openYtKeyCard());
    const btnYtGoogle = $('btnYtGoogle');
    if (btnYtGoogle) {
      btnYtGoogle.addEventListener('click', () => {
        const api = window.FirefyAuth;
        if (!api || typeof api.signIn !== 'function' || api.hosted) {
          showToast('O login Google só funciona no app desktop. No site, use uma chave da API.');
          return;
        }
        if (typeof api.openAccountModal === 'function') api.openAccountModal();
        api.signIn();
      });
    }
    document.addEventListener('firefy-auth', () => {
      renderYtKeyStatus();
      if (state.view === 'youtube') renderYtQuota();
    });
    const btnYtKeySave = $('btnYtKeySave');
    if (btnYtKeySave) {
      btnYtKeySave.addEventListener('click', () => {
        const input = $('ytKeyInput');
        const v = (input.value || '').trim();
        if (!v) { showToast('Cole a chave da API primeiro.'); return; }
        if (!/^AIza[0-9A-Za-z_-]{20,}$/.test(v)) { showToast('Essa chave não parece válida (deve começar com AIza).'); return; }
        state.ytKey = v;
        state.ytKeyLocal = false;
        state.ytKeyBuiltin = false;
        saveJSON(YT_KEY_LS, v);
        saveJSON(YT_LOCAL_OFF_LS, false);
        input.value = '';
        renderYtKeyStatus();
        renderYtQuota();
        openYtKeyCard(false);
        showToast('Chave salva neste dispositivo.');
      });
    }
    const btnYtKeyClear = $('btnYtKeyClear');
    if (btnYtKeyClear) {
      btnYtKeyClear.addEventListener('click', () => {
        state.ytKey = '';
        state.ytKeyLocal = false;
        state.ytKeyBuiltin = false;
        saveJSON(YT_KEY_LS, '');
        saveJSON(YT_LOCAL_OFF_LS, true);
        const input = $('ytKeyInput');
        if (input) input.value = '';
        renderYtKeyStatus();
        showToast('Chave removida deste dispositivo (a busca automática fica desligada aqui).');
      });
    }
    const ytResultsEl = $('ytResults');
    if (ytResultsEl) {
      ytResultsEl.addEventListener('click', async (e) => {
        const likeBtn = e.target.closest('[data-like-id]');
        if (likeBtn) { e.stopPropagation(); toggleLikeById(likeBtn.getAttribute('data-like-id')); return; }
        const row = e.target.closest('tr[data-track-id]');
        if (!row || row.classList.contains('empty-row')) return;
        const index = Number(row.getAttribute('data-index'));
        const list = state.ytResults || [];
        // Aba YouTube = vídeo: respeita o tamanho escolhido (médio por padrão).
        if (list[index] && list[index].source === 'YouTube') applyYtSize(state.yt.sizePref || 'medium', false);
        if (list[index]) playFromList(list, index);
      });
    }
    const btnYtDockClose = $('btnYtDockClose');
    if (btnYtDockClose) btnYtDockClose.addEventListener('click', () => ytStop(false));
    const btnYtMini = $('btnYtMini');
    if (btnYtMini) btnYtMini.addEventListener('click', () => applyYtSize('small'));
    const btnYtMed = $('btnYtMed');
    if (btnYtMed) btnYtMed.addEventListener('click', () => applyYtSize('medium'));
    const btnYtFull = $('btnYtFull');
    if (btnYtFull) btnYtFull.addEventListener('click', toggleYtFullscreen);
    document.addEventListener('fullscreenchange', syncYtFullButton);
    document.addEventListener('webkitfullscreenchange', syncYtFullButton);
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const dock = $('ytDock');
      if (dock && dock.classList.contains('yt-faux-full')) exitYtFullscreen();
    });
    const btnYtMusic = $('btnYtMusic');
    if (btnYtMusic) btnYtMusic.addEventListener('click', openYtMusic);
    const btnYtCta = $('btnYtCta');
    if (btnYtCta) {
      btnYtCta.addEventListener('click', () => {
        const q = (searchInput.value || '').trim();
        showView('youtube');
        const ytInput = $('ytSearchInput');
        if (q && ytInput) ytInput.value = q;
        if (q) runYoutubeSearch(q);
      });
    }

    // Simple back/forward (view cycling)
    $('btnBack').addEventListener('click', () => {
      const order = ['home','search','youtube','library'];
      const idx = order.indexOf(state.view);
      showView(order[(idx - 1 + order.length) % order.length]);
    });
    $('btnForward').addEventListener('click', () => {
      const order = ['home','search','youtube','library'];
      const idx = order.indexOf(state.view);
      showView(order[(idx + 1) % order.length]);
    });

    // New playlist (local placeholder)
    $('btnNewPlaylist').addEventListener('click', () => {
      const name = prompt('Nome da nova playlist:');
      if (!name) return;
      const id = 'pl_' + uid();
      const li = document.createElement('li');
      li.innerHTML = `
        <button class="playlist-link" data-playlist="${esc(id)}">
          <span class="playlist-link-icon" style="background:#2a2326;color:#ff9a6a;">♫</span>
          <span>${esc(name)}</span>
        </button>`;
      $('playlistList').appendChild(li);
      showToast(`Playlist "${name}" criada (local).`);
    });
  }
  // -------------------- DANCING FLAMES (canvas) --------------------
  function startDancingFlames() {
    const canvas = document.getElementById('fireCanvas');
    if (!canvas) return;
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let w = 0, h = 0, dpr = 1, raf = 0;
    const flames = [];
    const sparks = [];

    function resize() {
      dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
      const rect = canvas.getBoundingClientRect();
      w = Math.max(300, Math.floor(rect.width));
      h = Math.max(180, Math.floor(rect.height));
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function rand(min, max) { return Math.random() * (max - min) + min; }

    function buildFlames() {
      flames.length = 0;
      const count = Math.max(13, Math.floor(w / 85));
      const step = w / count;
      for (let i = 0; i < count; i++) {
        const x = (i + 0.5) * step + rand(-step * 0.55, step * 0.55);
        flames.push({
          x,
          baseX: x,
          height: rand(h * 0.20, h * 0.56),
          width: rand(46, 108),
          phase: rand(0, Math.PI * 2),
          speed: rand(0.5, 1.25),
          sway: rand(14, 44),
          hueShift: rand(-8, 10),
          life: rand(0.7, 1)
        });
      }
    }

    function spawnSpark() {
      if (sparks.length > 90) return;
      sparks.push({
        x: rand(w * 0.1, w * 0.9),
        y: h - rand(10, 70),
        vx: rand(-18, 18),
        vy: rand(-70, -140),
        r: rand(1, 2.8),
        a: rand(0.35, 0.9),
        life: rand(0.8, 1.8),
        age: 0
      });
    }

    function drawFlame(f, t, intensity) {
      const sway = Math.sin(t * f.speed + f.phase) * f.sway + Math.sin(t * (f.speed * 1.8) + f.phase * 0.7) * (f.sway * 0.35);
      const pulse = 0.88 + Math.sin(t * (1.2 + f.speed) + f.phase) * 0.12 + intensity * 0.12;
      const fh = f.height * pulse;
      const fw = f.width * (0.9 + Math.sin(t * 1.6 + f.phase) * 0.08);
      const x = f.baseX + sway;
      const yBase = h + 10;
      const tipX = x + Math.sin(t * 2.2 + f.phase) * (fw * 0.45);
      const tipY = yBase - fh;

      // outer flame
      const g = ctx.createLinearGradient(x, yBase, x, tipY);
      g.addColorStop(0, 'rgba(120, 10, 10, 0.0)');
      g.addColorStop(0.18, 'rgba(255, 55, 10, 0.28)');
      g.addColorStop(0.45, 'rgba(255, 110, 20, 0.52)');
      g.addColorStop(0.72, 'rgba(255, 170, 50, 0.42)');
      g.addColorStop(1, 'rgba(255, 230, 140, 0.05)');

      ctx.beginPath();
      ctx.moveTo(x - fw, yBase);
      ctx.bezierCurveTo(x - fw * 1.1, yBase - fh * 0.25, x - fw * 0.6, yBase - fh * 0.65, tipX, tipY);
      ctx.bezierCurveTo(x + fw * 0.6, yBase - fh * 0.65, x + fw * 1.1, yBase - fh * 0.25, x + fw, yBase);
      ctx.closePath();
      ctx.fillStyle = g;
      ctx.fill();

      // mid flame
      const g2 = ctx.createLinearGradient(x, yBase, x, tipY + fh * 0.1);
      g2.addColorStop(0, 'rgba(255, 60, 20, 0.0)');
      g2.addColorStop(0.2, 'rgba(255, 90, 25, 0.35)');
      g2.addColorStop(0.55, 'rgba(255, 150, 45, 0.55)');
      g2.addColorStop(0.85, 'rgba(255, 210, 100, 0.35)');
      g2.addColorStop(1, 'rgba(255, 245, 190, 0.02)');
      ctx.beginPath();
      ctx.moveTo(x - fw * 0.62, yBase);
      ctx.bezierCurveTo(x - fw * 0.78, yBase - fh * 0.22, x - fw * 0.35, yBase - fh * 0.58, x + sway * 0.15, yBase - fh * 0.86);
      ctx.bezierCurveTo(x + fw * 0.35, yBase - fh * 0.58, x + fw * 0.78, yBase - fh * 0.22, x + fw * 0.62, yBase);
      ctx.closePath();
      ctx.fillStyle = g2;
      ctx.fill();

      // core
      const g3 = ctx.createLinearGradient(x, yBase, x, yBase - fh * 0.75);
      g3.addColorStop(0, 'rgba(255,120,40,0.0)');
      g3.addColorStop(0.25, 'rgba(255,180,80,0.28)');
      g3.addColorStop(0.7, 'rgba(255,235,170,0.30)');
      g3.addColorStop(1, 'rgba(255,255,230,0.0)');
      ctx.beginPath();
      ctx.moveTo(x - fw * 0.28, yBase);
      ctx.bezierCurveTo(x - fw * 0.35, yBase - fh * 0.18, x - fw * 0.12, yBase - fh * 0.45, x + sway * 0.08, yBase - fh * 0.68);
      ctx.bezierCurveTo(x + fw * 0.12, yBase - fh * 0.45, x + fw * 0.35, yBase - fh * 0.18, x + fw * 0.28, yBase);
      ctx.closePath();
      ctx.fillStyle = g3;
      ctx.fill();
    }

    function drawBaseGlow(t, intensity) {
      const pulse = 0.9 + Math.sin(t * 1.4) * 0.08 + intensity * 0.08;
      const g = ctx.createRadialGradient(w * 0.55, h * 0.95, 10, w * 0.55, h * 0.95, w * 0.45);
      g.addColorStop(0, 'rgba(255, 150, 60, ' + (0.20 * pulse) + ')');
      g.addColorStop(0.35, 'rgba(255, 70, 25, ' + (0.12 * pulse) + ')');
      g.addColorStop(1, 'rgba(255, 40, 10, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      const g2 = ctx.createRadialGradient(w * 0.25, h * 1.0, 10, w * 0.25, h * 1.0, w * 0.25);
      g2.addColorStop(0, 'rgba(255, 120, 40, ' + (0.14 * pulse) + ')');
      g2.addColorStop(1, 'rgba(255, 40, 10, 0)');
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, w, h);
    }

    function drawSparks(dt) {
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.age += dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.vx *= 0.99;
        s.vy += 12 * dt;
        const k = 1 - (s.age / s.life);
        if (k <= 0 || s.y < -20) { sparks.splice(i, 1); continue; }
        ctx.beginPath();
        ctx.fillStyle = 'rgba(255, ' + (140 + Math.floor(80 * k)) + ', ' + (60 + Math.floor(60 * k)) + ', ' + (0.55 * k) + ')';
        ctx.shadowColor = 'rgba(255,120,40,0.8)';
        ctx.shadowBlur = 10;
        ctx.arc(s.x, s.y, s.r * (0.7 + k * 0.5), 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
    }

    let last = performance.now();
    let paused = false;
    let stopped = false;

    function schedule() {
      if (stopped || paused || document.hidden) return;
      raf = requestAnimationFrame(frame);
    }

    function frame(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = now / 1000;
      const intensity = state.playing ? 1 : 0.35;

      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'screen';
      drawBaseGlow(t, intensity);

      // back layer
      for (let i = 0; i < flames.length; i += 2) {
        drawFlame(flames[i], t * (reduce ? 0.35 : 1), intensity * 0.85);
      }
      // front layer
      for (let i = 1; i < flames.length; i += 2) {
        drawFlame(flames[i], t * (reduce ? 0.35 : 1) + 0.35, intensity);
      }

      if (!reduce) {
        if (Math.random() < (state.playing ? 0.55 : 0.22)) spawnSpark();
        if (Math.random() < (state.playing ? 0.20 : 0.08)) spawnSpark();
      } else {
        if (Math.random() < 0.03) spawnSpark();
      }
      drawSparks(reduce ? dt * 0.4 : dt);

      // soft top fade so flames blend
      ctx.globalCompositeOperation = 'destination-out';
      const fade = ctx.createLinearGradient(0, 0, 0, h * 0.35);
      fade.addColorStop(0, 'rgba(0,0,0,0.85)');
      fade.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = fade;
      ctx.fillRect(0, 0, w, h * 0.35);
      ctx.globalCompositeOperation = 'source-over';

      schedule();
    }

    resize();
    buildFlames();
    window.addEventListener('resize', () => {
      resize();
      buildFlames();
    });

    // Pausa a animação quando o canvas sai da tela (outra aba do app) ou a
    // janela fica oculta: economiza CPU/GPU sem mudar o visual.
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        const visible = entries.some((en) => en.isIntersecting);
        if (visible && paused) {
          paused = false;
          last = performance.now();
          schedule();
        } else if (!visible && !paused) {
          paused = true;
          cancelAnimationFrame(raf);
        }
      }, { threshold: 0.01 });
      io.observe(canvas);
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        cancelAnimationFrame(raf);
      } else if (!paused) {
        last = performance.now();
        schedule();
      }
    });

    if (reduce) {
      // draw a few static frames worth of glow/flames
      last = performance.now();
      requestAnimationFrame(frame);
      setTimeout(() => { stopped = true; cancelAnimationFrame(raf); }, 1200);
      // draw one calm frame
      const t = performance.now() / 1000;
      ctx.clearRect(0,0,w,h); ctx.globalCompositeOperation='screen'; drawBaseGlow(t,0.2);
      for (let i=0;i<flames.length;i++) drawFlame(flames[i], t*0.2, 0.2);
      ctx.globalCompositeOperation='source-over';
      return;
    }

    schedule();
  }

  // -------------------- EMBERS (background) --------------------
  function spawnEmbers() {
    const container = $('emberField');
    if (!container) return;
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) return;
    const COUNT = 26;
    for (let i = 0; i < COUNT; i++) {
      const e = document.createElement('span');
      e.className = 'ember';
      resetEmber(e, true);
      container.appendChild(e);
      e.addEventListener('animationend', () => resetEmber(e, false));
    }
  }

  function resetEmber(e, initial) {
    const size = 2 + Math.random() * 5;
    const left = Math.random() * 100;
    const duration = 5 + Math.random() * 7;
    const delay = initial ? Math.random() * 6 : Math.random() * 2;
    const drift = (Math.random() - 0.5) * 140 + 'px';
    e.style.left = left + '%';
    e.style.width = size + 'px';
    e.style.height = size + 'px';
    e.style.animationDuration = duration + 's';
    e.style.animationDelay = delay + 's';
    e.style.setProperty('--drift', drift);
    e.style.opacity = '0';
    e.style.animationName = 'none';
    void e.offsetHeight;
    e.style.animationName = 'rise';
  }

  // -------------------- DATA LOADING --------------------
  async function loadTrending(force) {
    if (state.tracks.length > 0 && !force) return;
    if (!navigator.onLine) {
      applyConnectivity();
      return;
    }
    renderSkeletonCards(6);
    homeTrackList.innerHTML = `<tr class="empty-row"><td colspan="4">Carregando faixas em alta...</td></tr>`;
    try {
      const [audiusRes, archiveRes] = await Promise.allSettled([
        fetchAudiusTrending(),
        fetchArchiveTrending()
      ]);
      const audius = audiusRes.status === 'fulfilled' ? audiusRes.value : [];
      const archive = archiveRes.status === 'fulfilled' ? archiveRes.value : [];
      if (audiusRes.status === 'rejected') console.warn('Audius trending error:', audiusRes.reason);
      if (archiveRes.status === 'rejected') console.warn('Archive trending error:', archiveRes.reason);

      const mixed = interleave([audius, archive]).slice(0, 18);
      state.tracks = mixed;
      heroTrackCount.textContent = `${mixed.length} músicas • Audius + Internet Archive`;

      renderTrendingCards(mixed.slice(0, 6));
      renderHomeList();
      syncPlayingUI();

      if (mixed.length === 0) {
        throw new Error('Nenhuma fonte online respondeu.');
      }
    } catch (err) {
      console.error(err);
      heroTrackCount.textContent = 'não foi possível carregar';
      trendingGrid.innerHTML = `
        <div class="card" style="grid-column: 1 / -1; cursor: default;">
          <div class="card-title" style="white-space:normal; margin-bottom:8px;">Não foi possível carregar o catálogo online</div>
          <div class="card-sub" style="display:block; -webkit-line-clamp:unset; min-height:auto;">
            Verifique sua conexão com a internet e clique em "Atualizar". Você ainda pode importar músicas locais pela barra lateral.
          </div>
        </div>`;
      homeTrackList.innerHTML = `<tr class="empty-row"><td colspan="4">Falha ao carregar. Verifique sua conexão e tente novamente.</td></tr>`;
    }
  }

  // -------------------- INIT --------------------
  async function init() {
    startDancingFlames();
    spawnEmbers();
    bindEvents();
    playerCoverImg.addEventListener('error', () => playerCoverImg.classList.remove('loaded'));
    renderLiked();
    renderLocal();
    renderOffline();
    applyConnectivity();
    renderYtQuota();
    applyYtSize(state.yt.sizePref || 'medium', false);
    await loadLocalYtKey(); // chave local opcional (só no app desktop)
    await loadLocalLibrary(); // loads persisted local tracks
    await loadOfflineLibrary(); // loads cached offline tracks
    await loadTrending(false);

    // expose for debugging
    window.firefy = {
      state, playFromList, loadTrending, downloadTrack, saveTrackOffline,
      runYoutubeSearch, playYoutubeById, ytQuota, ytStop,
      showView, togglePlay, playNext, playPrev,
      searchYouTubeMusic, hydrateSearchAlbumArt, applyYtSize, toggleYtFullscreen
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();









