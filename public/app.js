const $ = (id) => document.getElementById(id);
let sessionId = null;
let recorder = null;
let chunks = [];
let live = false;

const status = (t) => { $("status").textContent = t; };

async function api(path, opts = {}) {
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
  return data;
}

function playAudio(b64, mime) {
  if (!b64 || !$("speak").checked) return Promise.resolve();
  return new Promise((resolve) => {
    const a = new Audio("data:" + (mime || "audio/wav") + ";base64," + b64);
    a.onended = resolve; a.onerror = resolve;
    a.play().catch(resolve);
  });
}

function render(session) {
  const box = $("transcript");
  box.innerHTML = "";
  const who = { agent: "Agent", shop: "Shop", owner: "Sankalp", system: "System" };
  for (const t of session.transcript) {
    const d = document.createElement("div");
    d.className = "msg " + t.speaker;
    const w = document.createElement("span");
    w.className = "who";
    w.textContent = who[t.speaker] + (t.via === "voice" ? " · voice" : t.via === "script" ? " · scripted" : "");
    d.appendChild(w);
    d.appendChild(document.createTextNode(t.text));
    box.appendChild(d);
  }
  box.scrollTop = box.scrollHeight;

  const needs = $("needs");
  needs.innerHTML = "";
  if (!session.needs.length) needs.innerHTML = '<p class="muted">Nothing yet.</p>';
  for (const n of session.needs) {
    const d = document.createElement("div");
    d.className = "need " + n.status;
    d.innerHTML = '<div class="kind"></div><div class="q"></div><blockquote></blockquote>';
    d.querySelector(".kind").textContent = n.kind.replace("_", " ") + (n.status === "answered" ? " · answered" : " · open");
    d.querySelector(".q").textContent = n.question;
    d.querySelector("blockquote").textContent = "Shop said: " + n.shopSaid;
    if (n.status === "answered") {
      const p = document.createElement("div");
      p.className = "small";
      p.textContent = "Sankalp: " + n.answer;
      d.appendChild(p);
    } else {
      const row = document.createElement("div");
      row.className = "answer-row";
      const inp = document.createElement("input");
      inp.placeholder = "Sankalp's answer (relayed to the shop as written)";
      const b = document.createElement("button");
      b.textContent = "Relay";
      b.onclick = async () => {
        try {
          const r = await api("/api/sessions/" + sessionId + "/needs/" + n.id, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answer: inp.value, speak: $("speak").checked }) });
          render(r.session);
          await playAudio(r.audioBase64, r.audioMime);
        } catch (e) { status(e.message); }
      };
      row.append(inp, b);
      d.appendChild(row);
    }
    needs.appendChild(d);
  }

  $("summary").textContent = session.summary;
  $("download").hidden = false;
  $("download").href = "/api/sessions/" + session.id + "/transcript";
}

function enableComposer(on) {
  $("text").disabled = !on;
  $("send").disabled = !on;
  $("mic").disabled = !on || !live;
  $("mic").title = live ? "Click to start, click again to stop" : "Voice needs SARVAM_API_KEY; text mode works without it";
}

$("start").onclick = async () => {
  try {
    status("Starting…");
    const r = await api("/api/sessions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shopName: $("shopName").value, speak: $("speak").checked, offline: $("offline").checked }) });
    sessionId = r.session.id;
    render(r.session);
    enableComposer(true);
    status(r.session.engine === "sarvam" ? "Live: Sarvam 105B answers." : "Offline: rule-based replies." + (r.audioError ? " Audio: " + r.audioError : ""));
    $("text").focus();
    await playAudio(r.audioBase64, r.audioMime);
  } catch (e) { status(e.message); }
};

async function sendText() {
  const text = $("text").value.trim();
  if (!text || !sessionId) return;
  $("text").value = "";
  try {
    status("Thinking…");
    const r = await api("/api/sessions/" + sessionId + "/text", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, speak: $("speak").checked }) });
    render(r.session);
    status(r.needsRaised.length ? "Needs Sankalp: " + r.needsRaised.map((n) => n.kind).join(", ") : (r.guarded ? "A reply was blocked by the safety guard." : ""));
    await playAudio(r.audioBase64, r.audioMime);
  } catch (e) { status(e.message); }
}
$("send").onclick = sendText;
$("text").addEventListener("keydown", (e) => { if (e.key === "Enter") sendText(); });

$("mic").onclick = async () => {
  if (!sessionId) return;
  if (recorder && recorder.state === "recording") { recorder.stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "";
    recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    chunks = [];
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      $("mic").classList.remove("recording");
      $("mic").textContent = "🎙 Record shop";
      const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
      try {
        status("Transcribing with Saaras…");
        const r = await api("/api/sessions/" + sessionId + "/audio", { method: "POST", headers: { "Content-Type": blob.type }, body: blob });
        render(r.session);
        status(r.note || (r.needsRaised.length ? "Needs Sankalp: " + r.needsRaised.map((n) => n.kind).join(", ") : "Heard: " + r.shopText));
        await playAudio(r.audioBase64, r.audioMime);
      } catch (e) { status(e.message); }
    };
    recorder.start();
    $("mic").classList.add("recording");
    $("mic").textContent = "⏹ Stop";
    status("Recording… click stop when the shop finishes (max 30 s).");
    setTimeout(() => { if (recorder.state === "recording") recorder.stop(); }, 29000);
  } catch (e) { status("Microphone unavailable: " + e.message); }
};

async function runScenario(id) {
  try {
    status("Running scripted conversation…");
    const r = await api("/api/simulate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scenarioId: id, live: live && !$("offline").checked }) });
    sessionId = r.session.id;
    render(r.session);
    enableComposer(true);
    status("Scripted conversation finished (" + r.session.engine + ").");
  } catch (e) { status(e.message); }
}

(async function init() {
  try {
    const s = await api("/api/status");
    live = s.live;
    $("engine").textContent = live ? "Sarvam live · " + s.models.stt + " · " + s.models.chat + " · " + s.models.tts : "Offline mode · no SARVAM_API_KEY";
    $("engine").className = "pill " + (live ? "live" : "offline");
    const scenarios = await api("/api/scenarios");
    for (const sc of scenarios) {
      const b = document.createElement("button");
      b.className = "secondary";
      b.textContent = sc.title;
      b.onclick = () => runScenario(sc.id);
      $("scenarios").appendChild(b);
    }
    const f = await api("/api/facts");
    for (const l of f.leads) {
      const li = document.createElement("li");
      const name = document.createElement("strong");
      name.textContent = l.name;
      li.appendChild(name);
      li.appendChild(document.createTextNode(l.phones.length ? " · " + l.phones.join(" / ") : " · no phone listed"));
      const note = document.createElement("div");
      note.className = "note";
      note.textContent = l.note;
      li.appendChild(note);
      $("leads").appendChild(li);
    }
  } catch (e) { status(e.message); }
})();
