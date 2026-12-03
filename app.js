(() => {
  'use strict';

  const DB_NAME = 'mono_lrc_db';
  const DB_VERSION = 1;
  const STORE_NAME = 'tracks';

  const appEl = document.getElementById('app');
  const trackTitleEl = document.getElementById('trackTitle');
  const trackArtistEl = document.getElementById('trackArtist');
  const tplButtons = document.querySelectorAll('.tpl-btn');
  const openStudioTopBtn = document.getElementById('openStudioTopBtn');
  const kineticTimecodeEl = document.getElementById('kineticTimecode');
  const linePrevEl = document.getElementById('linePrev');
  const lineActiveEl = document.getElementById('lineActive');
  const lineNextEl = document.getElementById('lineNext');
  const emptyAddLyricsBtn = document.getElementById('emptyAddLyricsBtn');
  const pulseBarFillEl = document.getElementById('pulseBarFill');
  const visBars = document.querySelectorAll('#visualizer .vis-bar');

  const scrubberEl = document.getElementById('scrubber');
  const timeCurrentEl = document.getElementById('timeCurrent');
  const timeDurationEl = document.getElementById('timeDuration');
  const playPauseBtn = document.getElementById('playPauseBtn');
  const playIcon = document.getElementById('playIcon');
  const pauseIcon = document.getElementById('pauseIcon');
  const prevBtn = document.getElementById('prevBtn');
  const nextBtn = document.getElementById('nextBtn');

  const openPlaylistBtn = document.getElementById('openPlaylistBtn');
  const openEditorBtn = document.getElementById('openEditorBtn');
  const playlistModal = document.getElementById('playlistModal');
  const editorModal = document.getElementById('editorModal');
  const audioFileInput = document.getElementById('audioFileInput');
  const playlistListEl = document.getElementById('playlistList');

  const tabStep1 = document.getElementById('tabStep1');
  const tabStep2 = document.getElementById('tabStep2');
  const studioStep1 = document.getElementById('studioStep1');
  const studioStep2 = document.getElementById('studioStep2');

  const offsetSlider = document.getElementById('offsetSlider');
  const offsetValueEl = document.getElementById('offsetValue');
  const lyricsInput = document.getElementById('lyricsInput');
  const applyLrcBtn = document.getElementById('applyLrcBtn');
  const autoTimingBtn = document.getElementById('autoTimingBtn');
  const goToTapBtn = document.getElementById('goToTapBtn');
  const exportLrcBtn = document.getElementById('exportLrcBtn');

  const shiftMinusBtn = document.getElementById('shiftMinusBtn');
  const shiftPlusBtn = document.getElementById('shiftPlusBtn');
  const studioProgressEl = document.getElementById('studioProgress');
  const studioLinesListEl = document.getElementById('studioLinesList');
  const stampLineBtn = document.getElementById('stampLineBtn');
  const saveStudioBtn = document.getElementById('saveStudioBtn');

  const audio = new Audio();
  audio.preload = 'metadata';

  let db = null;
  let tracks = [];
  let currentTrackIndex = -1;
  let currentObjectUrl = null;
  let activeLyricIndex = -1;
  let isScrubbing = false;

  let audioCtx = null;
  let analyser = null;
  let freqData = null;
  let sourceConnected = false;

  let studioLines = [];
  let studioCursor = 0;

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const database = e.target.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          database.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = (e) => resolve(e.target.result);
      req.onerror = (e) => reject(e.target.error);
    });
  }

  function getAllTracks() {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const list = req.result || [];
        list.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  }

  function putTrack(track) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const req = tx.objectStore(STORE_NAME).put(track);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  function deleteTrackById(id) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const req = tx.objectStore(STORE_NAME).delete(id);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  function initWebAudio() {
    if (sourceConnected) return;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    audioCtx = new AudioContextClass();
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.78;
    freqData = new Uint8Array(analyser.frequencyBinCount);
    const source = audioCtx.createMediaElementSource(audio);
    source.connect(analyser);
    analyser.connect(audioCtx.destination);
    sourceConnected = true;
  }

  function formatTimeShort(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function formatLrcTime(sec) {
    const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
    const m = Math.floor(safe / 60);
    const s = Math.floor(safe % 60);
    const cs = Math.floor((safe % 1) * 100);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  }

  function parseLRC(raw) {
    const lines = raw.split(/\r?\n/);
    const result = [];
    const tagRegex = /\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g;

    for (const rawLine of lines) {
      const matches = [...rawLine.matchAll(tagRegex)];
      if (!matches.length) continue;
      const text = rawLine.replace(tagRegex, '').trim();
      for (const match of matches) {
        const min = parseInt(match[1], 10);
        const sec = parseInt(match[2], 10);
        const fracRaw = match[3] || '0';
        const frac = parseInt(fracRaw, 10) / Math.pow(10, fracRaw.length);
        result.push({ time: min * 60 + sec + frac, text });
      }
    }

    result.sort((a, b) => a.time - b.time);
    return result;
  }

  function stripLrcTags(raw) {
    return raw
      .split(/\r?\n/)
      .map((l) => l.replace(/\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g, '').trim())
      .filter((l) => l.length > 0);
  }

  function parseStudioLines(raw) {
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const tagRegex = /^\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/;
    return lines.map((line) => {
      const m = line.match(tagRegex);
      if (m) {
        const min = parseInt(m[1], 10);
        const sec = parseInt(m[2], 10);
        const fracRaw = m[3] || '0';
        const frac = parseInt(fracRaw, 10) / Math.pow(10, fracRaw.length);
        return { time: min * 60 + sec + frac, text: m[4].trim() };
      }
      return { time: null, text: line };
    }).filter((item) => item.text.length > 0);
  }

  function autoTiming(raw, duration) {
    const lines = stripLrcTags(raw);
    if (!lines.length) return [];
    const totalDur = Number.isFinite(duration) && duration > 1 ? duration : lines.length * 3;
    const totalChars = lines.reduce((sum, l) => sum + Math.max(1, l.length), 0);
    let cursor = 0;
    return lines.map((text) => {
      const entry = { time: cursor, text };
      cursor += (Math.max(1, text.length) / totalChars) * totalDur;
      return entry;
    });
  }

  function formatLRC(lyrics) {
    return (lyrics || [])
      .map((item) => `[${formatLrcTime(item.time)}] ${item.text}`)
      .join('\n');
  }

  function currentTrack() {
    return currentTrackIndex >= 0 && currentTrackIndex < tracks.length
      ? tracks[currentTrackIndex]
      : null;
  }

  function setTemplate(tpl) {
    const valid = [1, 2, 3].includes(Number(tpl)) ? Number(tpl) : 1;
    appEl.dataset.template = String(valid);
    tplButtons.forEach((btn) => {
      btn.classList.toggle('is-active', Number(btn.dataset.tpl) === valid);
    });
    const track = currentTrack();
    if (track && track.template !== valid) {
      track.template = valid;
      putTrack(track).catch(() => {});
    }
  }

  function updatePlayIcons() {
    const paused = audio.paused;
    playIcon.hidden = !paused;
    pauseIcon.hidden = paused;
  }

  function updateMediaSession(track) {
    if (!('mediaSession' in navigator) || !track) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist || 'Unknown Artist'
    });
    navigator.mediaSession.setActionHandler('play', () => togglePlay(true));
    navigator.mediaSession.setActionHandler('pause', () => togglePlay(false));
    navigator.mediaSession.setActionHandler('previoustrack', () => switchTrack(-1));
    navigator.mediaSession.setActionHandler('nexttrack', () => switchTrack(1));
    navigator.mediaSession.setActionHandler('seekto', (details) => {
      if (Number.isFinite(details.seekTime)) {
        audio.currentTime = details.seekTime;
      }
    });
  }

  function renderPlaylist() {
    playlistListEl.innerHTML = '';
    if (!tracks.length) {
      const empty = document.createElement('li');
      empty.className = 'playlist-item';
      empty.textContent = 'Плейлист пуст';
      playlistListEl.appendChild(empty);
      return;
    }

    tracks.forEach((track, idx) => {
      const li = document.createElement('li');
      li.className = 'playlist-item' + (idx === currentTrackIndex ? ' is-current' : '');

      const selectBtn = document.createElement('button');
      selectBtn.type = 'button';
      selectBtn.className = 'playlist-item__select';
      selectBtn.innerHTML = `<div class="playlist-item__title"></div><div class="playlist-item__sub"></div>`;
      selectBtn.querySelector('.playlist-item__title').textContent = track.title;
      selectBtn.querySelector('.playlist-item__sub').textContent =
        `${track.artist || 'Local Audio'} · ${formatTimeShort(track.duration)}`;
      selectBtn.addEventListener('click', () => {
        loadTrack(idx, true);
        playlistModal.hidden = true;
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'playlist-item__del';
      delBtn.setAttribute('aria-label', 'Удалить трек');
      delBtn.textContent = '×';
      delBtn.addEventListener('click', async () => {
        await deleteTrackById(track.id);
        const wasCurrent = idx === currentTrackIndex;
        tracks.splice(idx, 1);
        if (!tracks.length) {
          currentTrackIndex = -1;
          audio.pause();
          audio.removeAttribute('src');
          if (currentObjectUrl) {
            URL.revokeObjectURL(currentObjectUrl);
            currentObjectUrl = null;
          }
          trackTitleEl.textContent = 'НЕТ ТРЕКА';
          trackArtistEl.textContent = 'Загрузите аудио в плейлисте';
          renderLyrics(-1, []);
          updatePlayIcons();
        } else if (wasCurrent) {
          loadTrack(Math.min(idx, tracks.length - 1), false);
        } else if (idx < currentTrackIndex) {
          currentTrackIndex -= 1;
        }
        renderPlaylist();
      });

      li.appendChild(selectBtn);
      li.appendChild(delBtn);
      playlistListEl.appendChild(li);
    });
  }

  function renderLyrics(idx, lyrics) {
    const track = currentTrack();
    const hasLyrics = Boolean(lyrics && lyrics.length);

    if (!hasLyrics) {
      linePrevEl.textContent = '';
      lineActiveEl.textContent = track ? 'СУБТИТРЫ НЕ ДОБАВЛЕНЫ' : 'ДОБАВЬТЕ ТРЕК И ТЕКСТ';
      lineNextEl.textContent = '';
      emptyAddLyricsBtn.hidden = !track;
      return;
    }

    emptyAddLyricsBtn.hidden = true;
    const prevText = idx > 0 ? lyrics[idx - 1].text : '';
    const activeText = idx >= 0 ? lyrics[idx].text : '•••';
    const nextText = idx + 1 < lyrics.length ? lyrics[idx + 1].text : '';

    linePrevEl.textContent = prevText;
    lineActiveEl.textContent = activeText;
    lineNextEl.textContent = nextText;

    lineActiveEl.classList.remove('is-line-enter');
    void lineActiveEl.offsetWidth;
    lineActiveEl.classList.add('is-line-enter');
  }

  function loadTrack(idx, autoplay = false) {
    if (idx < 0 || idx >= tracks.length) return;
    currentTrackIndex = idx;
    const track = tracks[idx];

    if (currentObjectUrl) {
      URL.revokeObjectURL(currentObjectUrl);
    }
    currentObjectUrl = URL.createObjectURL(track.blob);
    audio.src = currentObjectUrl;

    trackTitleEl.textContent = track.title;
    trackArtistEl.textContent = track.artist || 'Local Audio';
    setTemplate(track.template || 1);

    const offset = Number(track.offset) || 0;
    offsetSlider.value = String(offset);
    offsetValueEl.textContent = `${offset >= 0 ? '+' : ''}${offset.toFixed(1)}s`;
    lyricsInput.value = formatLRC(track.lyrics);

    activeLyricIndex = -2;
    renderLyrics(-1, track.lyrics);
    renderPlaylist();
    updateMediaSession(track);

    if (autoplay) {
      togglePlay(true);
    } else {
      updatePlayIcons();
    }
  }

  async function togglePlay(forceState) {
    const track = currentTrack();
    if (!track) {
      playlistModal.hidden = false;
      return;
    }

    initWebAudio();
    if (audioCtx && audioCtx.state === 'suspended') {
      await audioCtx.resume().catch(() => {});
    }

    const shouldPlay = typeof forceState === 'boolean' ? forceState : audio.paused;
    if (shouldPlay) {
      await audio.play().catch(() => {});
    } else {
      audio.pause();
    }
    updatePlayIcons();
  }

  function switchTrack(delta) {
    if (!tracks.length) return;
    const nextIdx = (currentTrackIndex + delta + tracks.length) % tracks.length;
    loadTrack(nextIdx, !audio.paused);
  }

  function findLyricIndex(lyrics, time) {
    let found = -1;
    for (let i = 0; i < lyrics.length; i += 1) {
      if (lyrics[i].time <= time) {
        found = i;
      } else {
        break;
      }
    }
    return found;
  }

  function updateVisualizer() {
    if (!analyser || !freqData || audio.paused) {
      visBars.forEach((bar) => {
        bar.style.height = '4px';
      });
      appEl.style.setProperty('--pulse-scale', '1');
      return;
    }

    analyser.getByteFrequencyData(freqData);
    const barCount = visBars.length;
    const usableBins = Math.min(36, freqData.length);
    const step = Math.max(1, Math.floor(usableBins / barCount));

    for (let i = 0; i < barCount; i += 1) {
      const binIndex = Math.min(freqData.length - 1, i * step);
      const val = freqData[binIndex] / 255;
      const h = 4 + Math.round(val * 28);
      visBars[i].style.height = `${h}px`;
    }

    if (appEl.dataset.template === '3') {
      let bassSum = 0;
      const bins = Math.min(6, freqData.length);
      for (let i = 0; i < bins; i += 1) {
        bassSum += freqData[i];
      }
      const bassNorm = bins > 0 ? bassSum / (bins * 255) : 0;
      appEl.style.setProperty('--pulse-scale', (1 + bassNorm * 0.08).toFixed(4));
    } else {
      appEl.style.setProperty('--pulse-scale', '1');
    }
  }

  function tick() {
    const track = currentTrack();
    const duration = Number.isFinite(audio.duration) ? audio.duration : (track ? track.duration : 0);
    const current = audio.currentTime || 0;

    if (!isScrubbing) {
      scrubberEl.max = duration > 0 ? String(duration) : '100';
      scrubberEl.value = String(current);
      timeCurrentEl.textContent = formatTimeShort(current);
      timeDurationEl.textContent = formatTimeShort(duration);
    }

    kineticTimecodeEl.textContent = formatLrcTime(current);
    const pct = duration > 0 ? Math.min(100, (current / duration) * 100) : 0;
    pulseBarFillEl.style.width = `${pct}%`;

    if (track) {
      const offset = Number(track.offset) || 0;
      const idx = findLyricIndex(track.lyrics || [], current - offset);
      if (idx !== activeLyricIndex) {
        activeLyricIndex = idx;
        renderLyrics(idx, track.lyrics || []);
      }
    }

    updateVisualizer();
    requestAnimationFrame(tick);
  }

  function extractAudioDuration(file) {
    return new Promise((resolve) => {
      const probe = new Audio();
      const url = URL.createObjectURL(file);
      probe.preload = 'metadata';
      probe.onloadedmetadata = () => {
        const dur = Number.isFinite(probe.duration) ? probe.duration : 0;
        URL.revokeObjectURL(url);
        resolve(dur);
      };
      probe.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(0);
      };
      probe.src = url;
    });
  }

  function parseFilenameMeta(filename) {
    const clean = filename.replace(/\.[^.]+$/, '');
    const parts = clean.split(' - ');
    if (parts.length >= 2) {
      return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() };
    }
    return { artist: 'Local Audio', title: clean.trim() };
  }

  function syncInputFromStudioLines() {
    lyricsInput.value = studioLines
      .map((item) => (item.time !== null ? `[${formatLrcTime(item.time)}] ${item.text}` : item.text))
      .join('\n');
  }

  function renderStudioLines() {
    studioLinesListEl.innerHTML = '';
    const timedCount = studioLines.filter((l) => l.time !== null).length;
    studioProgressEl.textContent = `${timedCount} / ${studioLines.length}`;

    if (!studioLines.length) {
      const empty = document.createElement('li');
      empty.className = 'studio-line-item';
      empty.textContent = 'Сначала вставьте текст на Шаге 1';
      studioLinesListEl.appendChild(empty);
      return;
    }

    studioLines.forEach((item, idx) => {
      const li = document.createElement('li');
      li.className = 'studio-line-item' + (idx === studioCursor ? ' is-active' : '');

      const timeSpan = document.createElement('span');
      timeSpan.className = 'studio-line-time';
      timeSpan.textContent = item.time !== null ? formatLrcTime(item.time) : '--:--.--';

      const textSpan = document.createElement('span');
      textSpan.className = 'studio-line-text';
      textSpan.textContent = item.text;

      li.appendChild(timeSpan);
      li.appendChild(textSpan);
      li.addEventListener('click', () => {
        studioCursor = idx;
        if (item.time !== null) {
          audio.currentTime = item.time;
        }
        renderStudioLines();
      });
      studioLinesListEl.appendChild(li);
    });

    const activeRow = studioLinesListEl.children[studioCursor];
    if (activeRow) {
      activeRow.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  function switchStudioStep(step) {
    const isStep2 = step === 2;
    tabStep1.classList.toggle('is-active', !isStep2);
    tabStep2.classList.toggle('is-active', isStep2);
    studioStep1.hidden = isStep2;
    studioStep2.hidden = !isStep2;

    if (isStep2) {
      studioLines = parseStudioLines(lyricsInput.value);
      if (studioCursor >= studioLines.length) {
        studioCursor = 0;
      }
      renderStudioLines();
    }
  }

  function openStudio(step = 1) {
    if (!currentTrack()) {
      playlistModal.hidden = false;
      return;
    }
    editorModal.hidden = false;
    switchStudioStep(step);
  }

  function bindEvents() {
    tplButtons.forEach((btn) => {
      btn.addEventListener('click', () => setTemplate(Number(btn.dataset.tpl)));
    });

    playPauseBtn.addEventListener('click', () => togglePlay());
    prevBtn.addEventListener('click', () => switchTrack(-1));
    nextBtn.addEventListener('click', () => switchTrack(1));

    audio.addEventListener('ended', () => {
      if (tracks.length > 1) {
        switchTrack(1);
      } else {
        updatePlayIcons();
      }
    });
    audio.addEventListener('play', updatePlayIcons);
    audio.addEventListener('pause', updatePlayIcons);

    scrubberEl.addEventListener('input', () => {
      isScrubbing = true;
      timeCurrentEl.textContent = formatTimeShort(Number(scrubberEl.value));
    });
    scrubberEl.addEventListener('change', () => {
      audio.currentTime = Number(scrubberEl.value);
      isScrubbing = false;
    });

    openPlaylistBtn.addEventListener('click', () => {
      playlistModal.hidden = false;
    });
    openEditorBtn.addEventListener('click', () => openStudio(1));
    openStudioTopBtn.addEventListener('click', () => openStudio(1));
    emptyAddLyricsBtn.addEventListener('click', () => openStudio(1));

    tabStep1.addEventListener('click', () => switchStudioStep(1));
    tabStep2.addEventListener('click', () => switchStudioStep(2));

    document.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById(btn.dataset.close).hidden = true;
      });
    });

    audioFileInput.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      if (!files.length) return;
      for (const file of files) {
        const duration = await extractAudioDuration(file);
        const meta = parseFilenameMeta(file.name);
        const track = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          title: meta.title,
          artist: meta.artist,
          duration,
          blob: file,
          lyrics: [],
          template: 1,
          offset: 0,
          createdAt: Date.now()
        };
        await putTrack(track);
        tracks.push(track);
      }
      audioFileInput.value = '';
      renderPlaylist();
      if (currentTrackIndex === -1 && tracks.length) {
        loadTrack(0, false);
      }
    });

    offsetSlider.addEventListener('input', async () => {
      const val = Number(offsetSlider.value);
      offsetValueEl.textContent = `${val >= 0 ? '+' : ''}${val.toFixed(1)}s`;
      const track = currentTrack();
      if (track) {
        track.offset = val;
        activeLyricIndex = -2;
        await putTrack(track).catch(() => {});
      }
    });

    applyLrcBtn.addEventListener('click', async () => {
      const track = currentTrack();
      if (!track) return;
      const parsed = parseLRC(lyricsInput.value);
      track.lyrics = parsed;
      await putTrack(track);
      lyricsInput.value = formatLRC(parsed);
      activeLyricIndex = -2;
      renderLyrics(findLyricIndex(parsed, (audio.currentTime || 0) - (Number(track.offset) || 0)), parsed);
      editorModal.hidden = true;
    });

    autoTimingBtn.addEventListener('click', async () => {
      const track = currentTrack();
      if (!track) return;
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : track.duration;
      const timed = autoTiming(lyricsInput.value, dur);
      track.lyrics = timed;
      await putTrack(track);
      lyricsInput.value = formatLRC(timed);
      activeLyricIndex = -2;
      renderLyrics(findLyricIndex(timed, (audio.currentTime || 0) - (Number(track.offset) || 0)), timed);
      editorModal.hidden = true;
    });

    goToTapBtn.addEventListener('click', () => {
      studioCursor = 0;
      switchStudioStep(2);
      if (audio.paused) {
        togglePlay(true);
      }
    });

    stampLineBtn.addEventListener('click', () => {
      if (!studioLines.length) return;
      studioLines[studioCursor].time = audio.currentTime || 0;
      if (studioCursor < studioLines.length - 1) {
        studioCursor += 1;
      }
      syncInputFromStudioLines();
      renderStudioLines();
    });

    function shiftStudioTimes(delta) {
      if (!studioLines.length) return;
      studioLines.forEach((item) => {
        if (item.time !== null) {
          item.time = Math.max(0, Number((item.time + delta).toFixed(2)));
        }
      });
      syncInputFromStudioLines();
      renderStudioLines();
    }

    shiftMinusBtn.addEventListener('click', () => shiftStudioTimes(-0.2));
    shiftPlusBtn.addEventListener('click', () => shiftStudioTimes(0.2));

    saveStudioBtn.addEventListener('click', async () => {
      const track = currentTrack();
      if (!track) return;
      const timed = studioLines
        .filter((item) => item.time !== null)
        .map((item) => ({ time: item.time, text: item.text }))
        .sort((a, b) => a.time - b.time);

      track.lyrics = timed;
      await putTrack(track);
      lyricsInput.value = formatLRC(timed);
      activeLyricIndex = -2;
      renderLyrics(findLyricIndex(timed, (audio.currentTime || 0) - (Number(track.offset) || 0)), timed);
      editorModal.hidden = true;
    });

    exportLrcBtn.addEventListener('click', () => {
      const track = currentTrack();
      const lyrics = track && track.lyrics && track.lyrics.length
        ? track.lyrics
        : parseLRC(lyricsInput.value);
      if (!lyrics.length) return;
      const lrcText = formatLRC(lyrics);
      const blob = new Blob([lrcText], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName = (track ? track.title : 'lyrics').replace(/[\\/:*?"<>|]+/g, '_');
      a.href = url;
      a.download = `${safeName}.lrc`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    });
  }

  async function init() {
    db = await openDB();
    tracks = await getAllTracks();
    bindEvents();
    renderPlaylist();
    if (tracks.length) {
      loadTrack(0, false);
    }
    requestAnimationFrame(tick);

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      });
    }
  }

  init().catch((err) => {
    console.error('Init error:', err);
  });
})();
