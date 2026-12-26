import { useEffect, useRef, useState } from "react";
import { getToken } from "./api.js";

function toBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function downsampleToInt16(float32, inputRate, targetRate = 16000) {
  const ratio = inputRate / targetRate;
  const outLen = Math.floor(float32.length / ratio);
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const idx = Math.floor(i * ratio);
    const s = Math.max(-1, Math.min(1, float32[idx]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return new Uint8Array(out.buffer);
}

function int16Base64ToFloat32(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const ints = new Int16Array(bytes.buffer);
  const floats = new Float32Array(ints.length);
  for (let i = 0; i < ints.length; i++) floats[i] = ints[i] / 0x8000;
  return floats;
}

export default function LiveVoice({ showBar, micOn, hasHistory, onToggleMic, onClose, onEvent, onRefresh, onSpeaking, sendRef }) {
  const [status, setStatus] = useState("Connecting…");
  const [ready, setReady] = useState(false);
  const [preview, setPreview] = useState(null);
  const [placing, setPlacing] = useState(false);
  const wsRef = useRef(null);
  const playCtxRef = useRef(null);
  const nextTimeRef = useRef(0);
  const sourcesRef = useRef([]);
  const greetedRef = useRef(false);
  const micOnRef = useRef(micOn);
  const mediaRef = useRef(null);
  const recCtxRef = useRef(null);
  const procRef = useRef(null);
  const queueRef = useRef([]);
  const turnBusyRef = useRef(false);
  const readyRef = useRef(false);

  useEffect(() => { micOnRef.current = micOn; }, [micOn]);

  const flushQueue = () => {
    if (!readyRef.current || turnBusyRef.current || sourcesRef.current.length > 0) return;
    if (!queueRef.current.length || wsRef.current?.readyState !== WebSocket.OPEN) return;
    const next = queueRef.current.shift();
    turnBusyRef.current = true;
    wsRef.current.send(JSON.stringify({ type: "text", text: next.text }));
  };

  const stopPlayback = () => {
    sourcesRef.current.forEach((s) => { try { s.stop(); } catch { /* ignore */ } });
    sourcesRef.current = [];
    if (playCtxRef.current) nextTimeRef.current = playCtxRef.current.currentTime;
    onSpeaking?.(false);
    flushQueue();
  };

  // Esc interrupts Genie mid-sentence immediately.
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") stopPlayback(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Single WebSocket session shared by both hidden Read aloud and full Live voice.
  useEffect(() => {
    let closed = false;
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/api/live?token=${encodeURIComponent(getToken() || "")}`);
    wsRef.current = ws;

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const playCtx = new AudioCtx({ sampleRate: 24000 });
    playCtxRef.current = playCtx;
    nextTimeRef.current = playCtx.currentTime;

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type === "ready") {
        readyRef.current = true;
        setReady(true);
        setStatus("Live");
        flushQueue();
        return;
      }
      if (msg.type === "audio") {
        if (playCtx.state === "suspended") playCtx.resume().catch(() => {});
        const samples = int16Base64ToFloat32(msg.data);
        const buf = playCtx.createBuffer(1, samples.length, 24000);
        buf.getChannelData(0).set(samples);
        const src = playCtx.createBufferSource();
        src.buffer = buf;
        src.connect(playCtx.destination);
        const at = Math.max(playCtx.currentTime, nextTimeRef.current);
        src.start(at);
        nextTimeRef.current = at + buf.duration;
        sourcesRef.current.push(src);
        onSpeaking?.(true);
        src.onended = () => {
          sourcesRef.current = sourcesRef.current.filter((x) => x !== src);
          if (!sourcesRef.current.length) {
            onSpeaking?.(false);
            flushQueue();
          }
        };
        return;
      }
      if (msg.type === "turn_complete") {
        turnBusyRef.current = false;
        flushQueue();
      }
      if (msg.type === "interrupted") {
        stopPlayback();
        return;
      }
      if (msg.type === "preview") {
        setPlacing(false);
        setPreview(msg.preview);
        onRefresh();
        return;
      }
      if (msg.type === "order") {
        setPlacing(false);
        setPreview(null);
        onRefresh();
      }
      if (msg.type === "tool_result") onRefresh();
      if (msg.type === "error") { setPlacing(false); setStatus(`Error: ${msg.message}`); }
      onEvent(msg);
    };

    ws.onclose = () => {
      if (!closed) {
        readyRef.current = false;
        setReady(false);
        setStatus("Disconnected");
      }
    };

    return () => {
      closed = true;
      stopPlayback();
      if (procRef.current) procRef.current.disconnect();
      if (recCtxRef.current) recCtxRef.current.close().catch(() => {});
      if (mediaRef.current) mediaRef.current.getTracks().forEach((t) => t.stop());
      if (playCtxRef.current) playCtxRef.current.close().catch(() => {});
      if (ws.readyState <= WebSocket.OPEN) ws.close();
      onSpeaking?.(false);
    };
  }, []);

  // Only open the mic when micOn is true (Read aloud never triggers a mic prompt).
  useEffect(() => {
    let cancelled = false;
    const stopMic = () => {
      if (procRef.current) { procRef.current.disconnect(); procRef.current = null; }
      if (recCtxRef.current) { recCtxRef.current.close().catch(() => {}); recCtxRef.current = null; }
      if (mediaRef.current) { mediaRef.current.getTracks().forEach((t) => t.stop()); mediaRef.current = null; }
    };
    if (!micOn) {
      stopMic();
      return;
    }
    (async () => {
      try {
        const media = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        if (cancelled) { media.getTracks().forEach((t) => t.stop()); return; }
        mediaRef.current = media;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        const recCtx = new AudioCtx();
        recCtxRef.current = recCtx;
        const source = recCtx.createMediaStreamSource(media);
        const proc = recCtx.createScriptProcessor(4096, 1, 1);
        procRef.current = proc;
        proc.onaudioprocess = (e) => {
          if (!micOnRef.current || wsRef.current?.readyState !== WebSocket.OPEN) return;
          const pcm = downsampleToInt16(e.inputBuffer.getChannelData(0), recCtx.sampleRate, 16000);
          wsRef.current.send(JSON.stringify({ type: "audio", data: toBase64(pcm) }));
        };
        source.connect(proc);
        proc.connect(recCtx.destination);
      } catch (err) {
        setStatus(`Mic error: ${err.message}`);
      }
    })();
    return () => { cancelled = true; stopMic(); };
  }, [micOn]);

  // Greet only on a fresh chat; if a conversation is already in progress, stay quiet and listen.
  useEffect(() => {
    if (showBar && ready && !greetedRef.current) {
      greetedRef.current = true;
      if (!hasHistory && wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({
          type: "text",
          text: "Greet the user warmly in one short sentence and ask what they would like to eat today.",
        }));
      }
    }
  }, [showBar, ready, hasHistory]);

  useEffect(() => {
    if (!sendRef) return;
    sendRef.current = (text, opts = {}) => {
      if (!opts.queue) {
        greetedRef.current = true; // user already spoke/typed; never send auto-greeting
      }
      if (opts.queue || !readyRef.current || wsRef.current?.readyState !== WebSocket.OPEN) {
        // Coalesce stale updates for the same order_id so only the latest status is spoken.
        if (opts.orderId) {
          queueRef.current = queueRef.current.filter((item) => item.orderId !== opts.orderId);
        }
        queueRef.current.push({ text, orderId: opts.orderId || null });
        flushQueue();
        return true;
      }
      turnBusyRef.current = true;
      wsRef.current.send(JSON.stringify({ type: "text", text }));
      return true;
    };
    return () => { sendRef.current = null; };
  }, [sendRef]);

  const confirmOrder = () => {
    if (placing) return;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      setPlacing(true);
      wsRef.current.send(JSON.stringify({ type: "confirm_order" }));
    }
  };

  if (!showBar) {
    if (!preview) return null;
    return (
      <div className="live-bar-wrap">
        <div className="live-bar">
          <span className="live-dot" />
          <span className="live-status">Ready to place order from {preview.cart.restaurant_name}</span>
          <button type="button" className={`primary progress-btn live-btn ${placing ? "busy" : ""}`} disabled={placing} onClick={confirmOrder}>
            {placing ? "Placing order…" : preview.status === "ready" ? `Confirm order · ₹${preview.cart.total}` : "Accept warning & preview"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="live-bar-wrap">
      <div className="live-bar">
        <span className={`live-dot ${micOn ? "is-listening" : ""}`} />
        <span className="live-eq" aria-hidden="true">
          <i className={micOn ? "on" : ""} />
          <i className={micOn ? "on" : ""} />
          <i className={micOn ? "on" : ""} />
        </span>
        <span className="live-status">{micOn ? `${status} · Listening` : `${status} · Mic muted`}</span>
        {preview && (
          <button type="button" className={`primary progress-btn live-btn ${placing ? "busy" : ""}`} disabled={placing} onClick={confirmOrder}>
            {placing ? "Placing order…" : preview.status === "ready" ? `Confirm order · ₹${preview.cart.total}` : "Accept warning & preview"}
          </button>
        )}
        <button type="button" className="live-btn live-ghost" onClick={onToggleMic}>{micOn ? "Mute" : "Unmute"}</button>
        <button type="button" className="live-btn live-end" onClick={onClose}>End live</button>
      </div>
    </div>
  );
}
