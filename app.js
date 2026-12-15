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
  const SEARCH_LIMIT_DEEZER = 12;
  const DEEZER_TRENDING_LIMIT = 6;
  const ARCHIVE_TRENDING_LIMIT = 6;
  const DB_NAME = 'firefy_db';
  const DB_VERSION = 2;
  const DB_STORE = 'local_tracks';
  const DB_OFFLINE_STORE = 'offline_tracks';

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
  function sourceBadge(source, isLocal, isPreview) {
    if (isLocal || source === 'Local') return '<span class="source-badge source-local">Local</span>';
    if (source === 'Audius') return '<span class="source-badge source-audius">Audius</span>';
    if (source === 'Internet Archive') return '<span class="source-badge source-archive">Archive</span>';
    if (source === 'Deezer') {
      return `<span class="source-badge source-deezer" title="O Deezer libera apenas a prévia de 30 segundos">Deezer${isPreview ? ' · 30s' : ''}</span>`;
    }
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

  // -------- Deezer (metadados + prévia oficial de 30s) --------
  // A API pública do Deezer não envia cabeçalhos CORS, então usamos JSONP.
  // Ela libera apenas a prévia de 30 segundos de cada faixa; o Firefy não
  // baixa nem reproduz a faixa completa do Deezer.
  let deezerSeq = 0;
  function fetchDeezerJSON(path) {
    return new Promise((resolve, reject) => {
      const cb = 'firefyDeezerCb' + (++deezerSeq);
      const script = document.createElement('script');
      let finished = false;
      const cleanup = () => {
        try { delete window[cb]; } catch (e) { window[cb] = undefined; }
        script.remove();
      };
      const timer = setTimeout(() => {
        if (finished) return;
        finished = true;
        cleanup();
        reject(new Error('Deezer demorou para responder'));
      }, 10000);
      window[cb] = (data) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        cleanup();
        if (data && data.error) reject(new Error(data.error.message || 'Erro do Deezer'));
        else resolve(data);
      };
      script.onerror = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        cleanup();
        reject(new Error('Deezer não respondeu'));
      };
      const sep = path.indexOf('?') >= 0 ? '&' : '?';
      script.src = 'https://api.deezer.com' + path + sep + 'output=jsonp&callback=' + cb;
      script.async = true;
      document.head.appendChild(script);
    });
  }

  function normalizeDeezerTrack(t) {
    if (!t || !t.preview) return null;
    const album = t.album || {};
    const artwork = album.cover_xl || album.cover_big || album.cover_medium || album.cover || null;
    const artist = (t.artist && t.artist.name) || 'Artista desconhecido';
    return {
      id: 'deezer_' + t.id,
      deezerId: t.id,
      title: t.title || t.title_short || 'Sem título',
      artist,
      artwork,
      duration: 30,                    // a API pública entrega só a prévia
      fullDuration: Number(t.duration) || 0,
      streamUrl: t.preview,
      downloadUrl: null,               // prévia não é para download
      downloadName: null,
      permalink: t.link || null,
      plays: t.rank ?? null,
      isLocal: false,
      isPreview: true,
      source: 'Deezer'
    };
  }

  async function fetchDeezerTrending() {
    const json = await fetchDeezerJSON(`/chart/0/tracks?limit=${DEEZER_TRENDING_LIMIT}`);
    const list = Array.isArray(json && json.data) ? json.data : [];
    return list.map(normalizeDeezerTrack).filter(Boolean);
  }

  async function searchDeezer(query) {
    const json = await fetchDeezerJSON(`/search?q=${encodeURIComponent(query)}&limit=${SEARCH_LIMIT_DEEZER}`);
    const list = Array.isArray(json && json.data) ? json.data : [];
    return list.map(normalizeDeezerTrack).filter(Boolean);
  }

  // As URLs de prévia do Deezer expiram; renova antes de tocar.
  async function refreshDeezerPreview(track) {
    if (!track || track.source !== 'Deezer' || !track.deezerId) return track;
    try {
      const t = await fetchDeezerJSON('/track/' + encodeURIComponent(track.deezerId));
      if (t && t.preview) track.streamUrl = t.preview;
      if (t && t.album && !track.artwork) {
        track.artwork = t.album.cover_xl || t.album.cover_big || t.album.cover_medium || null;
      }
    } catch (err) {
      console.warn('Não foi possível renovar a prévia do Deezer:', err);
    }
    return track;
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
        ? `<img src="${esc(track.artwork)}" alt="" loading="lazy" />`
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
      ? `<img class="track-thumb" src="${esc(track.artwork)}" alt="" loading="lazy" onerror="this.style.display='none'" />`
      : `<div class="track-thumb-fallback">♫</div>`;
    const safeList = esc(listRefName);
    const sourceCell = sourceBadge(track.source, track.isLocal, track.isPreview);
    const canDownload = !track.isPreview && !!(track.downloadUrl || track.streamUrl || track.isLocal || track.source === 'Internet Archive' || track.source === 'Audius');
    const showRemoveLocal = !!(opts.showRemoveLocal && track.isLocal);
    const showRemoveOffline = !!(opts.showRemoveOffline && track.isOffline);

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
    if (name === 'liked') return Object.values(state.liked);
    if (name === 'local') return state.localTracks;
    if (name === 'offline') return state.offlineTracks || [];
    return state.tracks;
  }

  function findTrackById(id) {
    if (state.current && state.current.id === id) return state.current;
    return state.tracks.find(t => t.id === id)
      || (state.searchResults || []).find(t => t.id === id)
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
    btnDownload.disabled = !(state.current && !state.current.isPreview && (state.current.downloadUrl || state.current.streamUrl || state.current.isLocal || state.current.source === 'Internet Archive' || state.current.source === 'Audius'));
  }
  // -------------------- DOWNLOADS --------------------
  async function downloadTrack(track) {
    if (!track) return;
    if (track.isPreview) {
      showToast('Deezer libera só a prévia de 30s: download indisponível. Ouça a faixa completa no Deezer.');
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

      if (track.source === 'Deezer') await refreshDeezerPreview(track);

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
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
  }

  async function playNext(fromEnded) {
    if (state.queue.length === 0) return;
    if (state.repeat === 'one' && fromEnded) {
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
      audio.pause();
      audio.currentTime = 0;
      state.playing = false;
      syncPlayButton();
      syncPlayingUI();
    }
  }

  async function playPrev() {
    if (state.queue.length === 0) return;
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
    renderTrackTable(tbody, state.searchResults || [], 'search', { emptyMessage: 'Nenhum resultado encontrado.' });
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
  }

  async function runSearch(query) {
    const q = (query || '').trim();
    if (!q) {
      searchHint.style.display = '';
      searchResults.innerHTML = '';
      return;
    }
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
            <tr class="empty-row"><td colspan="4">Buscando "${esc(q)}" em Deezer, Audius e Internet Archive...</td></tr>
          </tbody>
        </table>
      </div>`;

    try {
      const [audiusRes, archiveRes, deezerRes] = await Promise.allSettled([
        searchAudius(q),
        searchArchive(q),
        searchDeezer(q)
      ]);
      const audius = audiusRes.status === 'fulfilled' ? audiusRes.value : [];
      const archive = archiveRes.status === 'fulfilled' ? archiveRes.value : [];
      const deezer = deezerRes.status === 'fulfilled' ? deezerRes.value : [];
      if (audiusRes.status === 'rejected') console.warn('Audius search error:', audiusRes.reason);
      if (archiveRes.status === 'rejected') console.warn('Archive search error:', archiveRes.reason);
      if (deezerRes.status === 'rejected') console.warn('Deezer search error:', deezerRes.reason);

      // Interleave results to mix sources
      const mixed = interleave([audius, archive, deezer]);
      state.searchResults = mixed;
      const tbody = document.getElementById('searchListBody');
      renderTrackTable(tbody, mixed, 'search', { emptyMessage: `Nenhum resultado para "${q}".` });
      syncPlayingUI();

      if (mixed.length === 0) {
        showToast('Nenhum resultado encontrado.');
      } else {
        const parts = [];
        if (audius.length) parts.push(`Audius: ${audius.length}`);
        if (archive.length) parts.push(`Archive: ${archive.length}`);
        if (deezer.length) parts.push(`Deezer: ${deezer.length}`);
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
      navigator.mediaSession.setActionHandler('play', () => audio.play().catch(() => {}));
      navigator.mediaSession.setActionHandler('pause', () => audio.pause());
      navigator.mediaSession.setActionHandler('previoustrack', () => { playPrev(); });
      navigator.mediaSession.setActionHandler('nexttrack', () => { playNext(false); });
      navigator.mediaSession.setActionHandler('seekto', (d) => { if (isFinite(d.seekTime)) audio.currentTime = d.seekTime; });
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
      if (isFinite(audio.duration)) timeCurrent.textContent = fmtTime(ratio * audio.duration);
    });
    progressRange.addEventListener('change', () => {
      const ratio = Number(progressRange.value) / 1000;
      if (isFinite(audio.duration)) audio.currentTime = ratio * audio.duration;
      seeking = false;
    });
    progressRange._seeking = () => seeking;

    // Volume
    function applyVolume() {
      const v = Number(volumeRange.value) / 100;
      audio.volume = v;
      volumeRange.style.setProperty('--vol', (v * 100) + '%');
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
    audio.addEventListener('play', () => { state.playing = true; syncPlayButton(); syncPlayingUI(); });
    audio.addEventListener('pause', () => { state.playing = false; syncPlayButton(); syncPlayingUI(); });
    audio.addEventListener('ended', () => { playNext(true); });
    audio.addEventListener('timeupdate', () => {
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
      if (list[index]) playFromList(list, index);
    });

    // Simple back/forward (view cycling)
    $('btnBack').addEventListener('click', () => {
      const order = ['home','search','library'];
      const idx = order.indexOf(state.view);
      showView(order[(idx - 1 + order.length) % order.length]);
    });
    $('btnForward').addEventListener('click', () => {
      const order = ['home','search','library'];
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

      raf = requestAnimationFrame(frame);
    }

    resize();
    buildFlames();
    window.addEventListener('resize', () => {
      resize();
      buildFlames();
    });

    if (reduce) {
      // draw a few static frames worth of glow/flames
      last = performance.now();
      requestAnimationFrame(frame);
      setTimeout(() => { cancelAnimationFrame(raf); }, 1200);
      // draw one calm frame
      const t = performance.now() / 1000;
      ctx.clearRect(0,0,w,h); ctx.globalCompositeOperation='screen'; drawBaseGlow(t,0.2);
      for (let i=0;i<flames.length;i++) drawFlame(flames[i], t*0.2, 0.2);
      ctx.globalCompositeOperation='source-over';
      return;
    }

    raf = requestAnimationFrame(frame);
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
      const [audiusRes, archiveRes, deezerRes] = await Promise.allSettled([
        fetchAudiusTrending(),
        fetchArchiveTrending(),
        fetchDeezerTrending()
      ]);
      const audius = audiusRes.status === 'fulfilled' ? audiusRes.value : [];
      const archive = archiveRes.status === 'fulfilled' ? archiveRes.value : [];
      const deezer = deezerRes.status === 'fulfilled' ? deezerRes.value : [];
      if (audiusRes.status === 'rejected') console.warn('Audius trending error:', audiusRes.reason);
      if (archiveRes.status === 'rejected') console.warn('Archive trending error:', archiveRes.reason);
      if (deezerRes.status === 'rejected') console.warn('Deezer trending error:', deezerRes.reason);

      const mixed = interleave([audius, archive, deezer]).slice(0, 18);
      state.tracks = mixed;
      heroTrackCount.textContent = `${mixed.length} músicas • Deezer (30s) + Audius + Archive`;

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
    await loadLocalLibrary(); // loads persisted local tracks
    await loadOfflineLibrary(); // loads cached offline tracks
    await loadTrending(false);

    // expose for debugging
    window.firefy = { state, playFromList, loadTrending, downloadTrack, saveTrackOffline };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();









