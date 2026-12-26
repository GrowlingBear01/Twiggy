let token = null;
try { token = localStorage.getItem("genie_token"); } catch { /* private mode */ }

export const getToken = () => token;
export function setToken(value) {
  token = value;
  try { value ? localStorage.setItem("genie_token", value) : localStorage.removeItem("genie_token"); } catch { /* ignore */ }
}

const headers = () => ({ "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) });

export async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(`/api${path}`, { method, headers: headers(), body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data.message || (Array.isArray(data.detail) ? data.detail.map((d) => `${d.loc.at(-1)}: ${d.msg}`).join(", ") : data.detail);
    throw Object.assign(new Error(detail || res.statusText), { status: res.status });
  }
  return data;
}

export async function transcribeAudio(blob) {
  const form = new FormData();
  const ext = blob.type.includes("mp4") ? "mp4" : blob.type.includes("ogg") ? "ogg" : "webm";
  form.append("audio", blob, `voice.${ext}`);
  const res = await fetch("/api/transcribe", {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || data.message || res.statusText);
  return data.text || "";
}

let currentAudio = null;
export async function speakText(text) {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio = null;
  }
  const clean = text.replace(/[*•⚠️🎶]/g, "").trim();
  if (!clean) return;
  try {
    const res = await fetch("/api/tts", { method: "POST", headers: headers(), body: JSON.stringify({ text: clean }) });
    if (!res.ok) throw new Error(res.statusText);
    const url = URL.createObjectURL(await res.blob());
    const audio = new Audio(url);
    currentAudio = audio;
    audio.onended = () => { URL.revokeObjectURL(url); if (currentAudio === audio) currentAudio = null; };
    await audio.play();
  } catch {
    speechSynthesis.speak(new SpeechSynthesisUtterance(clean));
  }
}

// Server-sent events over fetch, because EventSource cannot send an Authorization header.
export async function stream(path, onEvent, { body, signal } = {}) {
  const res = await fetch(`/api${path}`, { method: body ? "POST" : "GET", headers: headers(), body: body && JSON.stringify(body), signal });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || res.statusText);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop();
    for (const part of parts) if (part.startsWith("data:")) onEvent(JSON.parse(part.slice(5)));
  }
}
