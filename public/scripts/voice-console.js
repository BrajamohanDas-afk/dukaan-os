/* Dukaan-OS voice console.
   Owns the hold-to-talk recorder (16 kHz mono WAV), the live waveform,
   the POST to /api/voice, confirmation playback and the console states.
   Used only by /app; keep DOM reads inside the supplied root. */

const TARGET_SAMPLE_RATE = 16000;
const BAR_COUNT = 40;
const MAX_RECORD_MS = 60000;
const CAPTURE_BUFFER_SIZE = 1024;
const RECORD_TAIL_MS = 200;
const MIN_SAMPLES = 1600; // about 100 ms at 16 kHz
const PEAK_FLOOR = 0.0008;
const DEFAULT_TOTAL_TIME = "0:04";

const LABELS = {
  idle: "Hold to speak",
  held: "Release to send",
  thinking: "Thinking…",
};

const COPY = {
  metaPlaceholder: "STT — · chat — · DB — · TTS —",
  listening: "Listening…",
  thinking: "Thinking…",
  nothingRecorded: "Nothing recorded. Hold the button, speak, then release.",
};

const ENTRY_WRITE_TOOLS = new Set([
  "add_credit_entry",
  "record_payment",
  "correct_last_entry",
  "record_stock_in",
  "adjust_stock",
  "set_item_price",
  "clear_stock",
]);

let pinPromptCancelled = false;

export async function promptForPin() {
  const entered = window.prompt("Enter shop PIN to access the khata:");
  if (entered === null || entered.trim() === "") {
    pinPromptCancelled = true;
    return false;
  }
  sessionStorage.setItem("dukaan.pin", entered.trim());
  pinPromptCancelled = false;
  return true;
}

export async function fetchWithAuth(url, options = {}) {
  const { promptOn401 = true, forcePrompt = false, ...fetchOptions } = options;
  let sid = sessionStorage.getItem("dukaan.sid");
  if (!sid) {
    sid = crypto.randomUUID();
    sessionStorage.setItem("dukaan.sid", sid);
  }
  let lastResponse = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const pin = sessionStorage.getItem("dukaan.pin") || "";
    const response = await fetch(url, {
      ...fetchOptions,
      headers: { ...(fetchOptions.headers || {}), "x-pin": pin, "x-session-id": sid },
    });
    lastResponse = response;
    if (response.status !== 401) {
      if (response.ok) pinPromptCancelled = false;
      return response;
    }
    sessionStorage.removeItem("dukaan.pin");
    const mayPrompt = promptOn401 && (forcePrompt || !pinPromptCancelled);
    if (!mayPrompt) return response;
    if (!(await promptForPin())) return response;
  }
  return lastResponse;
}

export async function fetchVoiceWithRetry(url, options = {}) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetchWithAuth(url, options);
      if (attempt === 0 && (response.status === 502 || response.status === 503 || response.status === 504)) {
        continue;
      }
      return response;
    } catch (error) {
      if (error && error.name === "AbortError") throw error;
      lastError = error;
    }
  }
  throw lastError ?? new Error("voice request failed");
}

class ConsoleError extends Error {
  constructor(message) {
    super(message);
    this.name = "ConsoleError";
    this.userMessage = message;
  }
}

function formatClock(ms) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function formatMeta(data) {
  const timings = data && typeof data.timings === "object" && data.timings !== null ? data.timings : {};
  const ms = (value) => (typeof value === "number" && Number.isFinite(value) ? `${Math.round(value)} ms` : "—");
  const parts = [
    `STT ${ms(timings.stt_ms)}`,
    `chat ${ms(timings.chat_ms)}`,
    `DB ${ms(timings.db_ms)}`,
    `TTS ${ms(timings.tts_ms)}`,
  ];
  const toolName = data && data.tool && typeof data.tool.name === "string" ? data.tool.name : "";
  if (toolName) parts.push(toolName);
  const language = data && typeof data.language_code === "string" ? data.language_code : "";
  if (language) parts.push(language);
  return parts.join(" · ");
}

function pseudoRandom(seed) {
  const value = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return value - Math.floor(value);
}

function idleBarHeight(index) {
  const slow = Math.pow(0.5 + 0.5 * Math.sin(index * 0.37 + 0.4), 1.6);
  const fast = 0.35 + 0.65 * Math.abs(Math.sin(index * 1.21 + 0.9));
  const n = pseudoRandom(index * 3 + 1);
  return 5 + Math.round(slow * (0.55 * fast + 0.45 * n) * 32);
}

function liveBarHeight(index) {
  const n = pseudoRandom(index * 5 + 7);
  const envelope = 0.45 + 0.55 * Math.abs(Math.sin(index * 0.42 + 0.6));
  return Math.round(12 + n * 54 * envelope);
}

function mergeChunks(chunks) {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const merged = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

function resample(samples, fromRate, toRate) {
  if (fromRate === toRate || samples.length === 0) return samples;
  const ratio = fromRate / toRate;
  const length = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const position = i * ratio;
    const index = Math.floor(position);
    const fraction = position - index;
    const a = samples[index] ?? 0;
    const b = samples[Math.min(index + 1, samples.length - 1)] ?? a;
    out[i] = a + (b - a) * fraction;
  }
  return out;
}

function peakLevel(samples) {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const value = samples[i] < 0 ? -samples[i] : samples[i];
    if (value > peak) peak = value;
  }
  return peak;
}

function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
}

function encodeWav(samples, sampleRate) {
  const bytesPerSample = 2;
  const dataBytes = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataBytes, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buffer], { type: "audio/wav" });
}

function stopStream(stream) {
  if (!stream) return;
  try {
    for (const track of stream.getTracks()) track.stop();
  } catch {
    /* stream already closed */
  }
}

function closeContext(ctx) {
  if (!ctx) return;
  try {
    const closing = ctx.close();
    if (closing && typeof closing.catch === "function") closing.catch(() => {});
  } catch {
    /* context already closed */
  }
}

function describeMicError(error) {
  if (error && typeof error.userMessage === "string") return error.userMessage;
  const name = error && typeof error.name === "string" ? error.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return "Microphone access is blocked. Allow the microphone in this site's browser settings, then hold the button again.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No microphone was found. Connect a microphone, then hold the button again.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "The microphone is busy in another app. Close it, then hold the button again.";
  }
  if (name === "OverconstrainedError" || name === "ConstraintNotSatisfiedError") {
    return "This microphone does not support the requested audio settings. Try another input device.";
  }
  return "Could not start the microphone. Check browser permissions, then hold the button again.";
}

export function createVoiceConsole({ root, getLanguage, onResult } = {}) {
  if (!root) throw new Error("createVoiceConsole needs a root element.");
  const byId = (id) => root.querySelector(`#${id}`);
  const els = {
    state: byId("voice-state"),
    stateText: byId("voice-state-text"),
    talk: byId("talk"),
    talkLabel: byId("talk-label"),
    waveform: byId("waveform"),
    timerElapsed: byId("timer-elapsed"),
    timerTotal: byId("timer-total"),
    transcript: byId("transcript"),
    confirm: byId("confirm"),
    spokenText: byId("spoken-text"),
    duplicate: byId("duplicate-note"),
    audioFailed: byId("audio-failed-note"),
    play: byId("play-confirm"),
    error: byId("voice-error"),
    errorText: byId("voice-error-text"),
    meta: byId("voice-meta"),
  };

  const bars = [];
  for (let i = 0; i < BAR_COUNT; i += 1) {
    const bar = document.createElement("span");
    bar.className = "wave-bar";
    els.waveform.append(bar);
    bars.push(bar);
  }

  const listeners = new AbortController();
  const { signal } = listeners;

  let phase = "idle"; // idle | starting | recording | processing
  let held = false;
  let input = null; // "pointer" | "key"
  let session = null;
  let pressSnapshot = null;
  let audioSrc = null;
  let audioEl = null;
  let destroyed = false;

  function prefersReducedMotion() {
    try {
      return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {
      return false;
    }
  }

  function setStatus(tone, text) {
    els.state.dataset.tone = tone;
    els.stateText.textContent = text;
  }

  let restoreTalkFocus = false;

  function setTalk(disabled, label, pressed) {
    if (disabled && document.activeElement === els.talk) restoreTalkFocus = true;
    els.talk.disabled = disabled;
    els.talk.setAttribute("aria-pressed", pressed ? "true" : "false");
    els.talkLabel.textContent = label;
    if (!disabled && restoreTalkFocus) {
      restoreTalkFocus = false;
      if (!destroyed) els.talk.focus({ preventScroll: true });
    }
  }

  function showError(message) {
    els.errorText.textContent = message;
    els.error.hidden = false;
  }

  function clearError() {
    els.error.hidden = true;
    els.errorText.textContent = "";
  }

  function setResultText(el, text, placeholder) {
    el.textContent = text;
    el.classList.toggle("is-placeholder", placeholder === true);
  }

  function snapshotView() {
    return {
      transcript: els.transcript.textContent,
      transcriptPlaceholder: els.transcript.classList.contains("is-placeholder"),
      confirm: els.confirm.textContent,
      confirmPlaceholder: els.confirm.classList.contains("is-placeholder"),
      spokenText: els.spokenText ? els.spokenText.textContent : "",
      spokenHidden: els.spokenText ? els.spokenText.hidden : true,
      duplicateHidden: els.duplicate.hidden,
      playHidden: els.play.hidden,
      meta: els.meta.textContent,
      audioSrc,
    };
  }

  function restoreView(snap) {
    if (!snap) return;
    els.transcript.textContent = snap.transcript;
    els.transcript.classList.toggle("is-placeholder", snap.transcriptPlaceholder);
    els.confirm.textContent = snap.confirm;
    els.confirm.classList.toggle("is-placeholder", snap.confirmPlaceholder);
    if (els.spokenText) {
      els.spokenText.textContent = snap.spokenText;
      els.spokenText.hidden = snap.spokenHidden;
    }
    els.duplicate.hidden = snap.duplicateHidden;
    els.play.hidden = snap.playHidden;
    els.meta.textContent = snap.meta;
    audioSrc = snap.audioSrc;
  }

  /* ---------- Waveform ---------- */

  function setBar(index, height, hot) {
    const bar = bars[index];
    if (!bar) return;
    bar.style.height = `${Math.max(4, Math.round(height))}px`;
    bar.classList.toggle("is-hot", hot === true);
  }

  function resetWaveform() {
    els.waveform.classList.remove("is-live");
    for (let i = 0; i < BAR_COUNT; i += 1) setBar(i, idleBarHeight(i), false);
  }

  function startMeters(sess) {
    els.waveform.classList.add("is-live");
    els.timerElapsed.textContent = "0:00";
    sess.startedAt = performance.now();
    sess.timerId = window.setInterval(() => {
      if (session !== sess || phase !== "recording") return;
      const elapsed = performance.now() - sess.startedAt;
      els.timerElapsed.textContent = formatClock(elapsed);
      if (elapsed >= MAX_RECORD_MS) {
        held = false;
        input = null;
        stopRecording();
      }
    }, 200);

    if (prefersReducedMotion()) {
      for (let i = 0; i < BAR_COUNT; i += 1) {
        const height = liveBarHeight(i);
        setBar(i, height, height > 30);
      }
      return;
    }

    const analyser = sess.analyser;
    const frequency = analyser && analyser.frequencyBinCount > 0 ? new Uint8Array(analyser.frequencyBinCount) : null;
    let lastPaint = 0;

    const paint = (now) => {
      if (session !== sess || phase !== "recording") return;
      sess.rafId = window.requestAnimationFrame(paint);
      if (now - lastPaint < 33) return;
      lastPaint = now;

      if (analyser && frequency) {
        analyser.getByteFrequencyData(frequency);
        const firstBin = 2;
        const lastBin = Math.min(frequency.length - 1, 70);
        const span = Math.max(1, lastBin - firstBin);
        for (let i = 0; i < BAR_COUNT; i += 1) {
          const from = firstBin + Math.floor((i * span) / BAR_COUNT);
          const to = Math.max(from + 1, firstBin + Math.floor(((i + 1) * span) / BAR_COUNT));
          let sum = 0;
          let count = 0;
          for (let bin = from; bin < to && bin <= lastBin; bin += 1) {
            sum += frequency[bin];
            count += 1;
          }
          const average = count > 0 ? sum / count / 255 : 0;
          const value = Math.min(1, Math.pow(average, 0.75) * 1.7);
          setBar(i, 4 + value * 68, value > 0.52);
        }
        return;
      }

      const t = (now - sess.startedAt) / 1000;
      for (let i = 0; i < BAR_COUNT; i += 1) {
        const a = Math.abs(Math.sin(t * 3.2 + i * 0.47));
        const b = 0.45 + 0.55 * Math.abs(Math.sin(t * 1.7 + i * 0.19 + 1.2));
        const value = Math.pow(a * b, 0.85);
        setBar(i, 5 + value * 62, value > 0.36);
      }
    };
    sess.rafId = window.requestAnimationFrame(paint);
  }

  function stopMeters(sess) {
    if (sess) {
      if (sess.rafId) {
        window.cancelAnimationFrame(sess.rafId);
        sess.rafId = 0;
      }
      if (sess.timerId) {
        window.clearInterval(sess.timerId);
        sess.timerId = 0;
      }
    }
    resetWaveform();
  }

  /* ---------- Confirmation audio ---------- */

  function stopAudio() {
    if (!audioEl) return;
    const el = audioEl;
    audioEl = null;
    try {
      el.pause();
    } catch {
      /* already stopped */
    }
    try {
      el.removeAttribute("src");
      el.load();
    } catch {
      /* already unloaded */
    }
  }

  function playAudio(fromUser) {
    if (!audioSrc) return;
    stopAudio();
    let el;
    try {
      el = new Audio(`data:audio/wav;base64,${audioSrc}`);
    } catch {
      if (fromUser) showError("The audio confirmation could not play. Try the replay button again.");
      return;
    }
    audioEl = el;
    el.addEventListener(
      "ended",
      () => {
        if (audioEl === el) audioEl = null;
      },
      { once: true },
    );
    let started;
    try {
      started = el.play();
    } catch {
      audioEl = null;
      if (fromUser) showError("The audio confirmation could not play. Check this device's sound and try again.");
      return;
    }
    if (started && typeof started.catch === "function") {
      started.catch(() => {
        if (audioEl === el) audioEl = null;
        if (fromUser) showError("The audio confirmation could not play. Check this device's sound and try again.");
      });
    }
  }

  /* ---------- Capture ---------- */

  function teardownCapture(sess) {
    if (!sess) return;
    sess.stopped = true;
    if (sess.tailTimerId) {
      window.clearTimeout(sess.tailTimerId);
      sess.tailTimerId = 0;
    }
    try {
      sess.processor.onaudioprocess = null;
    } catch {
      /* already detached */
    }
    for (const node of [sess.source, sess.processor, sess.sink, sess.analyser]) {
      if (!node) continue;
      try {
        node.disconnect();
      } catch {
        /* already disconnected */
      }
    }
    closeContext(sess.ctx);
    stopStream(sess.stream);
  }

  function cancelActivePress() {
    if (phase === "processing" || phase === "idle") return;
    const sess = session;
    session = null;
    if (sess) {
      stopMeters(sess);
      teardownCapture(sess);
    }
    held = false;
    input = null;
    phase = "idle";
    els.timerElapsed.textContent = "0:00";
    if (pressSnapshot) {
      restoreView(pressSnapshot);
      pressSnapshot = null;
    }
    setTalk(false, LABELS.idle, false);
    setStatus("ready", "Ready");
  }

  function fail(message) {
    const sess = session;
    session = null;
    if (sess) {
      stopMeters(sess);
      teardownCapture(sess);
    } else {
      resetWaveform();
    }
    held = false;
    input = null;
    phase = "idle";
    if (pressSnapshot) {
      restoreView(pressSnapshot);
      pressSnapshot = null;
    }
    els.timerElapsed.textContent = "0:00";
    setTalk(false, LABELS.idle, false);
    setStatus("error", "Error");
    showError(message);
  }

  async function startCapture() {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
      throw new ConsoleError(
        "Microphone input is unavailable here. Open the app on localhost or HTTPS in a browser that supports microphone capture.",
      );
    }
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (typeof AudioCtor !== "function") {
      throw new ConsoleError("Audio recording is not supported in this browser. Try a current version of Chrome, Firefox, Edge or Safari.");
    }

    let stream = null;
    let ctx = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!held || destroyed || phase !== "starting") {
        stopStream(stream);
        stream = null;
        cancelActivePress();
        return;
      }

      try {
        ctx = new AudioCtor({ sampleRate: TARGET_SAMPLE_RATE });
      } catch {
        ctx = new AudioCtor();
      }
      if (ctx.state === "suspended") {
        try {
          await ctx.resume();
        } catch {
          /* capture still attempts to run below */
        }
      }
      if (!held || destroyed || phase !== "starting") {
        stopStream(stream);
        stream = null;
        closeContext(ctx);
        ctx = null;
        cancelActivePress();
        return;
      }

      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(CAPTURE_BUFFER_SIZE, 1, 1);
      const sink = ctx.createGain();
      sink.gain.value = 0;
      let analyser = null;
      try {
        analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.72;
        source.connect(analyser);
      } catch {
        analyser = null;
      }

      const sess = {
        stream,
        ctx,
        source,
        processor,
        sink,
        analyser,
        chunks: [],
        sampleRate: ctx.sampleRate || TARGET_SAMPLE_RATE,
        stopped: false,
        hasAudio: false,
        startedAt: performance.now(),
        timerId: 0,
        rafId: 0,
        tailTimerId: 0,
      };
      processor.onaudioprocess = (event) => {
        if (sess.stopped) return;
        sess.chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
        if (!sess.hasAudio) {
          sess.hasAudio = true;
          if (session === sess && phase === "recording") {
            setResultText(els.transcript, COPY.listening, true);
            setStatus("listening", "Listening");
          }
        }
      };
      source.connect(processor);
      processor.connect(sink);
      sink.connect(ctx.destination);

      session = sess;
      stream = null;
      ctx = null;
      phase = "recording";
      startMeters(sess);
    } catch (error) {
      stopStream(stream);
      closeContext(ctx);
      if (session) {
        const sess = session;
        session = null;
        stopMeters(sess);
        teardownCapture(sess);
      }
      throw error;
    }
  }

  async function requestVoice(blob, language, recordingId) {
    let response;
    try {
      response = await fetchVoiceWithRetry(`/api/voice?language=${encodeURIComponent(language || "auto")}`, {
        method: "POST",
        headers: { "content-type": "audio/wav", "x-recording-id": recordingId },
        body: blob,
        signal,
        forcePrompt: true,
      });
    } catch (error) {
      if (error && error.name === "AbortError") throw error;
      throw new ConsoleError("Cannot reach the server. Check that the app is running, then try again.");
    }

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      const code = data && typeof data.error === "string" ? data.error : "";
      const serverMessage = data && typeof data.message === "string" ? data.message.trim() : "";
      if (code === "missing_key") {
        throw new ConsoleError("Voice is not configured on this server. Add SARVAM_API_KEY to .env and restart the server.");
      }
      if (response.status === 401 || code === "unauthorized") {
        throw new ConsoleError("That PIN did not match. Try speaking again to re-enter the shop PIN.");
      }
      if (response.status === 413 || code === "too_large") {
        throw new ConsoleError(serverMessage || "Recording is too large. Keep it under 5 MB.");
      }
      if (response.status === 429 || code === "rate_limited") {
        throw new ConsoleError(serverMessage || "Too many requests right now. Wait a minute, then try again.");
      }
      if (code === "empty_audio") {
        throw new ConsoleError("No audio reached the server. Hold the button, speak, then release.");
      }
      if (code === "voice_failed") {
        throw new ConsoleError(serverMessage || "The voice service could not finish that line. Please try again.");
      }
      throw new ConsoleError(`The server could not handle that recording (${response.status}). Try again in a moment.`);
    }
    if (!data || typeof data !== "object") {
      throw new ConsoleError("The server sent an unreadable reply. Try again.");
    }
    return data;
  }

  function applyResult(data) {
    const transcript = typeof data.transcript === "string" ? data.transcript.trim() : "";
    setResultText(els.transcript, transcript ? `“${transcript}”` : "No speech recognised.", transcript === "");
    const confirmation = typeof data.confirmation === "string" ? data.confirmation.trim() : "";
    setResultText(els.confirm, confirmation || "No reply from the khata.", confirmation === "");
    const spoken = typeof data.spoken_text === "string" ? data.spoken_text.trim() : "";
    if (els.spokenText) {
      const showSpoken = spoken !== "" && spoken !== confirmation;
      els.spokenText.textContent = showSpoken ? `Spoken: ${spoken}` : "";
      els.spokenText.hidden = !showSpoken;
    }
    els.duplicate.hidden = data.duplicate !== true;
    const toolName = data && data.tool && typeof data.tool.name === "string" ? data.tool.name : "";
    const wrote = ENTRY_WRITE_TOOLS.has(toolName);
    if (els.audioFailed) els.audioFailed.hidden = !(data.audio_failed === true && wrote);
    els.meta.textContent = formatMeta(data);
    stopAudio();
    audioSrc = typeof data.audio_base64 === "string" && data.audio_base64.length > 0 ? data.audio_base64 : null;
    els.play.hidden = audioSrc === null;
    if (audioSrc) playAudio(false);
    setStatus("done", "Done");
  }

  async function sendRecording(blob) {
    let data;
    try {
      const recordingId = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
      data = await requestVoice(blob, typeof getLanguage === "function" ? getLanguage() : "auto", recordingId);
    } catch (error) {
      if (destroyed) return;
      console.error("voice_request_failed", error);
      fail(error && typeof error.userMessage === "string" ? error.userMessage : "The voice request failed. Check that the app is running, then try again.");
      return;
    }
    if (destroyed) return;
    applyResult(data);
    phase = "idle";
    pressSnapshot = null;
    setTalk(false, LABELS.idle, false);
    if (typeof onResult === "function") {
      try {
        onResult(data);
      } catch (error) {
        console.error("voice_result_handler_failed", error);
      }
    }
  }

  function finishRecording(sess) {
    if (destroyed || session !== sess) return;
    session = null;
    stopMeters(sess);
    teardownCapture(sess);

    const merged = mergeChunks(sess.chunks);
    const mono = resample(merged, sess.sampleRate, TARGET_SAMPLE_RATE);
    if (mono.length < MIN_SAMPLES || peakLevel(mono) < PEAK_FLOOR) {
      fail(COPY.nothingRecorded);
      return;
    }
    const blob = encodeWav(mono, TARGET_SAMPLE_RATE);
    void sendRecording(blob);
  }

  function stopRecording() {
    const sess = session;
    if (!sess || phase !== "recording") return;
    phase = "processing";
    held = false;
    input = null;

    const durationMs = Math.min(MAX_RECORD_MS, Math.max(0, performance.now() - sess.startedAt));
    els.timerElapsed.textContent = "0:00";
    els.timerTotal.textContent = formatClock(durationMs);
    setTalk(true, LABELS.thinking, false);
    setStatus("thinking", "Thinking");
    setResultText(els.transcript, COPY.thinking, true);
    // Keep capturing for a short tail so the last buffer is not lost.
    sess.tailTimerId = window.setTimeout(() => finishRecording(sess), RECORD_TAIL_MS);
  }

  function press(kind) {
    if (destroyed || phase !== "idle") return;
    held = true;
    input = kind;
    pressSnapshot = snapshotView();
    clearError();
    stopAudio();
    phase = "starting";
    els.timerElapsed.textContent = "0:00";
    setResultText(els.transcript, "Opening microphone…", true);
    setStatus("ready", "Starting mic");
    setTalk(false, LABELS.held, true);
    startCapture().catch((error) => {
      if (destroyed) return;
      console.error("voice_start_failed", error);
      fail(describeMicError(error));
    });
  }

  function release(kind) {
    if (kind && input !== kind) return;
    held = false;
    if (phase === "recording") {
      stopRecording();
      return;
    }
    if (phase === "starting") {
      /* startCapture notices held === false once it settles. */
      return;
    }
    input = null;
  }

  /* ---------- Events ---------- */

  els.talk.addEventListener(
    "pointerdown",
    (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      try {
        els.talk.setPointerCapture(event.pointerId);
      } catch {
        /* pointer capture is optional */
      }
      press("pointer");
    },
    { signal },
  );
  els.talk.addEventListener("pointerup", () => release("pointer"), { signal });
  els.talk.addEventListener("pointercancel", () => release("pointer"), { signal });
  els.talk.addEventListener("lostpointercapture", () => release("pointer"), { signal });
  els.talk.addEventListener("contextmenu", (event) => event.preventDefault(), { signal });
  els.talk.addEventListener("dragstart", (event) => event.preventDefault(), { signal });

  els.talk.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== " " && event.key !== "Enter" && event.key !== "Spacebar") return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      if (event.repeat) return;
      press("key");
    },
    { signal },
  );
  els.talk.addEventListener(
    "keyup",
    (event) => {
      if (event.key !== " " && event.key !== "Enter" && event.key !== "Spacebar") return;
      event.preventDefault();
      release("key");
    },
    { signal },
  );
  els.talk.addEventListener(
    "blur",
    () => {
      if (input === "key") release("key");
    },
    { signal },
  );

  window.addEventListener(
    "pointerup",
    () => {
      if (input === "pointer") release("pointer");
    },
    { signal },
  );
  window.addEventListener(
    "pointercancel",
    () => {
      if (input === "pointer") release("pointer");
    },
    { signal },
  );
  window.addEventListener(
    "blur",
    () => {
      if (input === "key") release("key");
    },
    { signal },
  );

  document.addEventListener(
    "visibilitychange",
    () => {
      if (!document.hidden) return;
      if (phase === "recording") {
        cancelActivePress();
      } else if (phase === "starting") {
        held = false;
        input = null;
      }
    },
    { signal },
  );

  els.play.addEventListener("click", () => playAudio(true), { signal });

  /* ---------- Init and public API ---------- */

  resetWaveform();
  els.timerElapsed.textContent = "0:00";
  els.timerTotal.textContent = DEFAULT_TOTAL_TIME;
  els.meta.textContent = COPY.metaPlaceholder;
  els.play.hidden = true;
  els.duplicate.hidden = true;
  if (els.audioFailed) els.audioFailed.hidden = true;
  els.error.hidden = true;
  setStatus("ready", "Ready");
  setTalk(false, LABELS.idle, false);

  function isBusy() {
    return phase === "starting" || phase === "recording" || phase === "processing";
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    held = false;
    input = null;
    listeners.abort();
    const sess = session;
    session = null;
    if (sess) {
      stopMeters(sess);
      teardownCapture(sess);
    }
    stopAudio();
    audioSrc = null;
  }

  return { isBusy, destroy };
}
