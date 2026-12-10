#!/usr/bin/env python3
"""DEMA local voice server (DEMA-COMPANION-VOICE-1A).

Local-only. JSON lines on stdin -> JSON lines on stdout. No network listener.
Engines (lazy-loaded, all on this machine):
  STT  faster-whisper large-v3-turbo (DEMA_STT_DEVICE=auto: GPU int8_float16, falls back to CPU)
  TTS  English  Kokoro-82M (kokoro-onnx, CPU)
       Arabic   Piper ar_JO-kareem (CPU, real-time) by default. NAMAA-Egyptian-TTS (Chatterbox
                multilingual fine-tune, true Egyptian dialect) with DEMA_VOICE_AR=namaa; measured on
                CPU 2026-12-06 at RTF ~2.9 warm (13.7 s for 4.7 s of audio), so it is opt-in, not live.
Ops: {"op":"health"} {"op":"speak","text":..,"out":..,"play":bool,"lang":"auto|en|ar"}
     {"op":"transcribe","path":..,"lang":null|"ar"|"en"} {"op":"listen","seconds":6}
Every reply carries measured wall-clock milliseconds. Nothing here is an authority or an action.
"""
import json, os, re, subprocess, sys, time, tempfile, shutil

def _ensure_cuda_libs():
    """ctranslate2 needs cuBLAS 12 + cuDNN 9 on LD_LIBRARY_PATH; they live in this venv (user space, no sudo)."""
    import glob, site
    libs = [d for sp in site.getsitepackages() for d in glob.glob(os.path.join(sp, "nvidia", "*", "lib"))]
    cur = os.environ.get("LD_LIBRARY_PATH", "")
    if libs and not all(l in cur for l in libs) and not os.environ.get("_DEMA_VOICE_REEXEC"):
        os.environ["LD_LIBRARY_PATH"] = ":".join(libs + ([cur] if cur else []))
        os.environ["_DEMA_VOICE_REEXEC"] = "1"
        os.execv(sys.executable, [sys.executable] + sys.argv)
_ensure_cuda_libs()

ROOT = os.path.expanduser(os.environ.get("DEMA_VOICE_ROOT", "~/.local/share/dema-voice"))
MODELS = os.path.join(ROOT, "models")
PIPER_VOICES = os.path.expanduser("~/.local/share/piper/voices")
AR_RE = re.compile(r"[\u0600-\u06FF]")
_cache = {}

def ms(t0): return round((time.perf_counter() - t0) * 1000, 1)

def lang_of(text, lang="auto"):
    if lang in ("en", "ar"): return lang
    return "ar" if len(AR_RE.findall(text)) > max(3, len(text) * 0.2) else "en"

def kokoro():
    if "kokoro" not in _cache:
        from kokoro_onnx import Kokoro
        _cache["kokoro"] = Kokoro(os.path.join(MODELS, "kokoro-v1.0.onnx"), os.path.join(MODELS, "voices-v1.0.bin"))
    return _cache["kokoro"]

def speak_en(text, out):
    import soundfile as sf
    samples, sr = kokoro().create(text, voice=os.environ.get("DEMA_VOICE_EN", "af_heart"), speed=1.0, lang="en-us")
    sf.write(out, samples, sr)
    return "kokoro-82m:" + os.environ.get("DEMA_VOICE_EN", "af_heart"), len(samples) / sr

def speak_ar_piper(text, out):
    model = os.path.join(PIPER_VOICES, "ar_JO-kareem-medium.onnx")
    # piper-tts lives in this server's own venv (the system ~/.local/bin/piper lost its module).
    subprocess.run([sys.executable, "-m", "piper", "-m", model, "-f", out], input=text.encode(), check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    import soundfile as sf
    info = sf.info(out)
    return "piper:ar_JO-kareem-medium", info.duration

def speak_ar_namaa(text, out):
    worker = os.path.join(os.path.dirname(os.path.abspath(__file__)), "dema-voice-ar-namaa.py")
    py = os.path.join(ROOT, "venv-ar", "bin", "python")
    if "namaa" not in _cache:
        _cache["namaa"] = subprocess.Popen([py, worker], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                           stderr=open(os.path.join(ROOT, "logs", "namaa-worker.log"), "a"), text=True)
    p = _cache["namaa"]
    p.stdin.write(json.dumps({"text": text, "out": out}) + "\n"); p.stdin.flush()
    while True:  # skip any stray non-protocol line; EOF means the worker died
        raw = p.stdout.readline()
        if not raw: _cache.pop("namaa", None); raise RuntimeError("namaa worker exited")
        if raw.lstrip().startswith("{"):
            r = json.loads(raw); break
    if not r.get("ok"): raise RuntimeError(r.get("error", "namaa failed"))
    return "namaa-egyptian-tts(chatterbox-mtl)", r["seconds"]

def play(path):
    for cmd in (["paplay", path], ["aplay", "-q", path]):
        if shutil.which(cmd[0]):
            subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); return cmd[0]
    return None

def whisper():
    if "whisper" not in _cache:
        from faster_whisper import WhisperModel
        dev = os.environ.get("DEMA_STT_DEVICE", "auto")
        model = os.environ.get("DEMA_STT_MODEL", "large-v3-turbo")
        threads = int(os.environ.get("DEMA_STT_THREADS", "8"))
        if dev in ("auto", "cuda"):
            try:  # GPU int8 (~1 GB VRAM) next to Gemma; honest CPU fallback if it can't load
                _cache["whisper"] = WhisperModel(model, device="cuda", compute_type="int8_float16")
                _cache["whisper_device"] = "cuda"
            except Exception:
                if dev == "cuda": raise
        if "whisper" not in _cache:
            _cache["whisper"] = WhisperModel(model, device="cpu", compute_type="int8", cpu_threads=threads)
            _cache["whisper_device"] = "cpu"
    return _cache["whisper"]

def transcribe(path, lang=None):
    segs, info = whisper().transcribe(path, language=lang, beam_size=1, vad_filter=True)
    text = " ".join(s.text.strip() for s in segs).strip()
    return text, info.language, round(info.language_probability, 3), round(info.duration, 2)

def stt_device(): return _cache.get("whisper_device")

def record(seconds, out):
    if shutil.which("parecord"):
        p = subprocess.Popen(["parecord", "--channels=1", "--rate=16000", "--format=s16le", "--file-format=wav", out],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(seconds); p.terminate(); p.wait()
    else:
        subprocess.run(["arecord", "-q", "-f", "S16_LE", "-r", "16000", "-c", "1", "-d", str(int(seconds)), out], check=True)

def handle(req):
    op = req.get("op"); t0 = time.perf_counter()
    if op == "health":
        return {"ok": True, "kokoro": os.path.exists(os.path.join(MODELS, "kokoro-v1.0.onnx")),
                "namaa": os.path.exists(os.path.join(ROOT, "venv-ar", "bin", "python")),
                "piper_ar": os.path.exists(os.path.join(PIPER_VOICES, "ar_JO-kareem-medium.onnx"))}
    if op == "speak":
        text = str(req.get("text", ""))[:2000]
        out = req.get("out") or tempfile.mktemp(prefix="dema-say-", suffix=".wav")
        lang = lang_of(text, req.get("lang", "auto"))
        if lang == "ar":
            engine_pref = os.environ.get("DEMA_VOICE_AR", "piper")
            try:
                engine, secs = speak_ar_namaa(text, out) if engine_pref == "namaa" else speak_ar_piper(text, out)
            except Exception as e:  # honest fallback, reported
                engine, secs = speak_ar_piper(text, out); engine += f" (fallback: {type(e).__name__})"
        else:
            engine, secs = speak_en(text, out)
        synth_ms = ms(t0)
        player = play(out) if req.get("play") else None
        return {"ok": True, "lang": lang, "engine": engine, "path": out, "audio_seconds": round(secs, 2),
                "synth_ms": synth_ms, "rtf": round(synth_ms / 1000 / max(secs, 1e-6), 3), "played_with": player, "total_ms": ms(t0)}
    if op == "transcribe":
        text, lang, p, dur = transcribe(req["path"], req.get("lang"))
        return {"ok": True, "text": text, "lang": lang, "lang_prob": p, "audio_seconds": dur, "stt_ms": ms(t0), "stt_device": stt_device()}
    if op == "listen":
        out = tempfile.mktemp(prefix="dema-heard-", suffix=".wav")
        secs = float(req.get("seconds", 6)); record(secs, out); rec_ms = ms(t0); t1 = time.perf_counter()
        text, lang, p, dur = transcribe(out, req.get("lang"))
        return {"ok": True, "text": text, "lang": lang, "lang_prob": p, "path": out, "record_ms": rec_ms, "stt_ms": ms(t1), "stt_device": stt_device()}
    return {"ok": False, "error": f"unknown op {op!r}"}

def main():
    if len(sys.argv) > 1:  # one-shot CLI: dema-voice-server.py '{"op":...}'
        print(json.dumps(handle(json.loads(sys.argv[1])), ensure_ascii=False)); return
    for line in sys.stdin:
        line = line.strip()
        if not line: continue
        try: res = handle(json.loads(line))
        except Exception as e: res = {"ok": False, "error": f"{type(e).__name__}: {e}"[:400]}
        sys.stdout.write(json.dumps(res, ensure_ascii=False) + "\n"); sys.stdout.flush()

if __name__ == "__main__": main()
