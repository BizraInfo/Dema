#!/usr/bin/env python3
"""Persistent NAMAA-Egyptian-TTS worker (runs in its own venv: torch + chatterbox-tts). Local only."""
import json, os, sys, time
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
model, dev = load()
for line in sys.stdin:
    try:
        req = json.loads(line); t0 = time.perf_counter()
        import torchaudio as ta
        wav = model.generate(req["text"], language_id="ar")
        ta.save(req["out"], wav.cpu(), model.sr)
        print(json.dumps({"ok": True, "seconds": wav.shape[-1] / model.sr, "ms": round((time.perf_counter()-t0)*1000,1), "device": dev}), flush=True)
    except Exception as e:
        print(json.dumps({"ok": False, "error": f"{type(e).__name__}: {e}"[:300]}), flush=True)
