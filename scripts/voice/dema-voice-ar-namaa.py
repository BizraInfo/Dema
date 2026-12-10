#!/usr/bin/env python3
"""Persistent NAMAA-Egyptian-TTS worker (runs in its own venv: torch + chatterbox-tts). Local only."""
import json, os, sys, time
# Protocol channel is the real stdout; libraries that print during load/generate go to stderr.
OUT, sys.stdout = sys.stdout, sys.stderr
ROOT = os.path.expanduser(os.environ.get("DEMA_VOICE_ROOT", "~/.local/share/dema-voice"))
CKPT = os.path.join(ROOT, "models", "namaa-egyptian-tts")
def load():
    import torch
    from safetensors.torch import load_file
    from chatterbox import mtl_tts
    dev = "cuda" if torch.cuda.is_available() and os.environ.get("DEMA_AR_DEVICE", "cuda") == "cuda" else "cpu"
    m = mtl_tts.ChatterboxMultilingualTTS.from_pretrained(device=dev)
    m.t3.load_state_dict(load_file(os.path.join(CKPT, "t3_mtl23ls_v2.safetensors"), device=dev))
    m.t3.to(dev).eval()
    return m, dev
T_LOAD = time.perf_counter()
try:
    model, dev = load()
    LOAD_ERR = None
except Exception as e:  # report on the protocol instead of dying silently
    model, dev, LOAD_ERR = None, None, f"load failed: {type(e).__name__}: {e}"[:300]
LOAD_MS = round((time.perf_counter() - T_LOAD) * 1000, 1)
for line in sys.stdin:
    try:
        req = json.loads(line); t0 = time.perf_counter()
        if LOAD_ERR: raise RuntimeError(LOAD_ERR)
        import torchaudio as ta
        wav = model.generate(req["text"], language_id="ar")
        ta.save(req["out"], wav.cpu(), model.sr)
        print(json.dumps({"ok": True, "seconds": wav.shape[-1] / model.sr, "ms": round((time.perf_counter()-t0)*1000,1), "device": dev, "load_ms": LOAD_MS}), file=OUT, flush=True)
    except Exception as e:
        print(json.dumps({"ok": False, "error": f"{type(e).__name__}: {e}"[:300]}), file=OUT, flush=True)
