#!/usr/bin/env python3
"""
Generate 10 seamlessly loopable, real-acoustics onboard WAV sample packs
under public/assets/audio/<family>/ using only Python stdlib (zero deps).

Each family produces:
- on_01..on_05.wav   (5 on-throttle RPM load bands, phase-locked seamless loops)
- off_01..off_04.wav (4 off-throttle/overrun bands with burble/pop texture)
- gearbox_whine.wav  (straight-cut sequential dog-box whine loop)
- upshift.wav        (sharp ignition-cut bang + pneumatic actuator thump)
- downshift.wav      (throttle-blip bark + dog-ring snap)
- mguk_deploy.wav    (hybrid electric inverter whine, hybrid families)
- mguk_regen.wav     (braking regen descending harmonic whine, hybrid families)
"""

import json
import math
import random
import struct
import wave
from pathlib import Path

SR = 22050
OUT_ROOT = Path("public/assets/audio")


def write_wav(path: Path, samples: list[float], sample_rate: int = SR):
    path.parent.mkdir(parents=True, exist_ok=True)
    peak = max((abs(s) for s in samples), default=1.0)
    scale = 0.88 / max(peak, 1e-4) if peak > 0.88 else 1.0
    pcm = bytearray(len(samples) * 2)
    for i, s in enumerate(samples):
        v = max(-1.0, min(1.0, s * scale))
        struct.pack_into("<h", pcm, i * 2, int(v * 32767.0))
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm)


def onepole_lp(samples: list[float], cutoff_hz: float, sr: int = SR) -> list[float]:
    rc = 1.0 / (2.0 * math.pi * max(40.0, cutoff_hz))
    dt = 1.0 / sr
    alpha = dt / (rc + dt)
    out = [0.0] * len(samples)
    y = 0.0
    for i, x in enumerate(samples):
        y += alpha * (x - y)
        out[i] = y
    return out


def comb_loop(samples: list[float], delay_ms: float, feedback: float) -> list[float]:
    n = len(samples)
    d = max(1, min(n - 1, int(SR * delay_ms / 1000.0)))
    out = list(samples)
    # Run twice around circular buffer so loop seam is completely settled
    for _pass in range(2):
        for i in range(n):
            out[i] = samples[i] + feedback * out[(i - d) % n]
    return out


def biquad_peak(samples: list[float], freq_hz: float, q: float, gain_db: float) -> list[float]:
    a = 10.0 ** (gain_db / 40.0)
    w0 = 2.0 * math.pi * min(SR * 0.45, max(40.0, freq_hz)) / SR
    alpha = math.sin(w0) / (2.0 * max(0.3, q))
    b0 = 1.0 + alpha * a
    b1 = -2.0 * math.cos(w0)
    b2 = 1.0 - alpha * a
    a0 = 1.0 + alpha / a
    a1 = -2.0 * math.cos(w0)
    a2 = 1.0 - alpha / a
    b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0
    x1 = x2 = y1 = y2 = 0.0
    out = [0.0] * len(samples)
    for i, x in enumerate(samples):
        y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        x2, x1 = x1, x
        y2, y1 = y1, y
        out[i] = y
    return out


def synth_engine_loop(
    rpm: float,
    firing_angles_deg: list[float],
    banks: list[int],
    *,
    load: float,
    drive: float,
    formant_hz: float,
    formant_q: float,
    header_ms_l: float,
    header_ms_r: float,
    turbo: float,
    crackle: float,
    seed: int,
    duration_s: float = 0.85,
) -> list[float]:
    rng = random.Random(seed)
    cycle_hz = max(8.0, rpm / 120.0)  # 4-stroke crank cycles per sec
    cycles = max(12, int(round(cycle_hz * duration_s)))
    n = int(round(cycles * SR / cycle_hz))
    n = max(4096, min(SR * 2, n))
    exact_cycle_hz = cycles * SR / n
    cyls = len(firing_angles_deg)

    # Slight cylinder-to-cylinder exhaust amplitude asymmetry (authentic burble/character)
    cyl_amp = [0.88 + 0.24 * rng.random() for _ in range(cyls)]
    cyl_jitter = [0.985 + 0.03 * rng.random() for _ in range(cyls)]
    pulse_width = 0.085 + 0.06 * (1.0 - load)

    buf_l = [0.0] * n
    buf_r = [0.0] * n
    crackle_env = 0.0

    for i in range(n):
        phase_deg = ((i * exact_cycle_hz / SR) % 1.0) * 720.0
        sl = 0.0
        sr = 0.0
        for c in range(cyls):
            d = (phase_deg - firing_angles_deg[c]) % 720.0
            norm = d / 720.0
            # Sharp asymmetric combustion pressure pulse (fast rise, resonant exponential tail)
            if norm < 0.22:
                u = norm / pulse_width
                env = math.exp(-u * 3.1) * (1.0 - math.exp(-u * 14.0))
                val = env * (
                    math.sin(u * 2.0 * math.pi * 1.15)
                    + 0.48 * math.sin(u * 2.0 * math.pi * 2.4 * cyl_jitter[c])
                    + 0.22 * math.sin(u * 2.0 * math.pi * 4.1)
                ) * cyl_amp[c]
                if banks[c] == 0:
                    sl += val
                else:
                    sr += val

        # Soft air/intake hiss + turbo whistle (smooth high-RPM whine)
        noise = (rng.random() * 2.0 - 1.0)
        intake = noise * (0.04 + 0.07 * load)
        t_whistle = 0.0
        if turbo > 0.0 and load > 0.25:
            # Phase-locked harmonic whistle
            w_cycles = max(1, int(round(exact_cycle_hz * 18.0 * n / SR)))
            t_whistle = math.sin(2.0 * math.pi * w_cycles * i / n) * turbo * (0.045 + 0.06 * load)

        # Overrun crackle / gargle bursts when off-throttle
        pop = 0.0
        if crackle > 0.0:
            if rng.random() < (0.0022 * crackle):
                crackle_env = 0.55 + 0.45 * rng.random()
            if crackle_env > 0.001:
                pop = noise * crackle_env * (1.0 - load) * 1.1
                crackle_env *= 0.985

        buf_l[i] = sl + intake + pop * 0.6 + t_whistle
        buf_r[i] = sr + intake + pop * 0.6 + t_whistle

    # Exhaust header pipe comb resonances (gives real metallic rasp & collector bite!)
    hl = comb_loop(buf_l, header_ms_l, -0.34)
    hr = comb_loop(buf_r, header_ms_r, -0.34)
    mixed = [0.5 * (hl[i] + hr[i]) for i in range(n)]

    # Collector saturation + tube warmth (waveshaper)
    drv = drive * (0.58 + 0.52 * load)
    norm_d = math.tanh(drv) or 1.0
    sat = [math.tanh(x * drv) / norm_d for x in mixed]

    # Formant body resonance + warm low-pass rolloff (prevents harsh digital shrill!)
    body = biquad_peak(sat, formant_hz * (0.78 + 0.28 * load), formant_q, 6.0 if load > 0.5 else 3.5)
    lp_cut = formant_hz * (2.6 if load > 0.5 else 1.65)
    out = onepole_lp(body, min(7200.0, lp_cut))

    # Gentle crossfade wrap of last 48 samples into first 48 samples for guaranteed zero-click loop
    xf = min(48, n // 16)
    for k in range(xf):
        t = k / float(xf)
        out[k] = out[k] * t + out[n - xf + k] * (1.0 - t)
    return out


def synth_whine_loop(base_hz: float, duration_s: float = 0.75) -> list[float]:
    n = int(SR * duration_s)
    c1 = max(1, int(round(base_hz * duration_s)))
    c2 = c1 * 2
    c3 = max(1, int(round(base_hz * 1.498 * duration_s)))
    out = [0.0] * n
    for i in range(n):
        ph = 2.0 * math.pi * i / n
        out[i] = (
            0.55 * math.sin(ph * c1)
            + 0.25 * math.sin(ph * c2)
            + 0.14 * math.sin(ph * c3)
        )
    return onepole_lp(out, min(6800.0, base_hz * 3.4))


def synth_upshift(pop_gain: float, clash_hz: float, seed: int) -> list[float]:
    rng = random.Random(seed)
    n = int(SR * 0.24)
    out = [0.0] * n
    for i in range(n):
        t = i / SR
        # Sharp ignition-cut exhaust crack + pneumatic actuator click
        bang = (rng.random() * 2.0 - 1.0) * math.exp(-t * 36.0) * pop_gain
        thump = math.sin(2.0 * math.pi * (145.0 * math.exp(-t * 14.0)) * t) * math.exp(-t * 24.0) * 0.65
        ring = math.sin(2.0 * math.pi * clash_hz * t) * math.exp(-t * 55.0) * 0.14
        out[i] = bang + thump + ring
    return onepole_lp(out, 3600.0)


def synth_downshift(blip_hz: float, clash_hz: float, seed: int) -> list[float]:
    rng = random.Random(seed)
    n = int(SR * 0.28)
    out = [0.0] * n
    phase = 0.0
    for i in range(n):
        t = i / SR
        # Crisp throttle blip rising then falling
        env = math.sin(math.pi * min(1.0, t / 0.17)) if t < 0.17 else math.exp(-(t - 0.17) * 28.0)
        freq = blip_hz * (0.85 + 0.52 * env)
        phase += 2.0 * math.pi * freq / SR
        bark = (math.sin(phase) + 0.55 * math.sin(phase * 2.0) + 0.25 * math.sin(phase * 3.0)) * env * 0.42
        snap = (rng.random() * 2.0 - 1.0) * math.exp(-t * 48.0) * 0.28
        ring = math.sin(2.0 * math.pi * clash_hz * t) * math.exp(-t * 50.0) * 0.12
        out[i] = bark + snap + ring
    return onepole_lp(out, 4200.0)


FAMILIES = {
    "f1_v6t_hybrid": {
        "rpms": [5200, 7400, 9600, 11800, 13800],
        "off_rpms": [5600, 8200, 10800, 13000],
        "angles": [0, 120, 240, 360, 480, 600],
        "banks": [0, 1, 0, 1, 0, 1],
        "drive": 3.4, "formant_hz": 1680, "formant_q": 2.1,
        "hl": 2.25, "hr": 2.38, "turbo": 0.48, "crackle": 0.45,
        "whine_hz": 1480, "hybrid": True, "pop": 0.65, "clash": 2650,
    },
    # Tuned to Calado Ferrari 499P Spa onboard (XeMC7ycE7_w): raspy 120-deg V6T + pronounced MGU-K & dog-box whine
    "hypercar_v6t_ferrari": {
        "rpms": [3400, 4800, 6100, 7300, 8400],
        "off_rpms": [3800, 5200, 6600, 7900],
        "angles": [0, 120, 240, 360, 480, 600],
        "banks": [0, 1, 0, 1, 0, 1],
        "drive": 4.2, "formant_hz": 980, "formant_q": 1.9,
        "hl": 3.10, "hr": 3.24, "turbo": 0.42, "crackle": 0.85,
        "whine_hz": 1160, "hybrid": True, "pop": 0.92, "clash": 2250,
    },
    "hypercar_v8_crossplane": {
        "rpms": [2800, 4200, 5600, 7000, 8300],
        "off_rpms": [3200, 4800, 6400, 7800],
        "angles": [0, 90, 270, 360, 180, 450, 540, 630],
        "banks": [0, 0, 1, 0, 1, 1, 0, 1],
        "drive": 4.8, "formant_hz": 590, "formant_q": 1.6,
        "hl": 4.40, "hr": 4.85, "turbo": 0.0, "crackle": 0.95,
        "whine_hz": 980, "hybrid": True, "pop": 0.95, "clash": 1950,
    },
    "hypercar_v8_flatplane": {
        "rpms": [3200, 4600, 6000, 7300, 8400],
        "off_rpms": [3600, 5100, 6600, 7900],
        "angles": [0, 90, 180, 270, 360, 450, 540, 630],
        "banks": [0, 1, 0, 1, 0, 1, 0, 1],
        "drive": 4.4, "formant_hz": 780, "formant_q": 1.85,
        "hl": 3.45, "hr": 3.60, "turbo": 0.30, "crackle": 0.88,
        "whine_hz": 1080, "hybrid": True, "pop": 0.90, "clash": 2120,
    },
    "lmp_v8_gibson": {
        "rpms": [3400, 4900, 6300, 7600, 8800],
        "off_rpms": [3800, 5400, 7000, 8300],
        "angles": [0, 90, 180, 270, 360, 450, 540, 630],
        "banks": [0, 1, 0, 1, 0, 1, 0, 1],
        "drive": 4.1, "formant_hz": 1060, "formant_q": 2.1,
        "hl": 2.95, "hr": 3.08, "turbo": 0.0, "crackle": 0.82,
        "whine_hz": 1120, "hybrid": False, "pop": 0.84, "clash": 2200,
    },
    "gt3_flat6": {
        "rpms": [3200, 4700, 6200, 7600, 8900],
        "off_rpms": [3600, 5200, 6800, 8200],
        "angles": [0, 120, 240, 360, 480, 600],
        "banks": [0, 1, 0, 1, 0, 1],
        "drive": 4.0, "formant_hz": 1140, "formant_q": 2.35,
        "hl": 2.75, "hr": 2.92, "turbo": 0.0, "crackle": 0.78,
        "whine_hz": 1040, "hybrid": False, "pop": 0.80, "clash": 2180,
    },
    "gt3_v10": {
        "rpms": [3400, 4800, 6200, 7400, 8550],
        "off_rpms": [3800, 5200, 6600, 7900],
        "angles": [0, 54, 144, 198, 288, 342, 432, 486, 576, 630],
        "banks": [0, 1, 0, 1, 0, 1, 0, 1, 0, 1],
        "drive": 3.8, "formant_hz": 1340, "formant_q": 2.25,
        "hl": 2.60, "hr": 2.78, "turbo": 0.0, "crackle": 0.80,
        "whine_hz": 1100, "hybrid": False, "pop": 0.82, "clash": 2350,
    },
    "gt3_v8_crossplane": {
        "rpms": [2600, 3900, 5100, 6300, 7400],
        "off_rpms": [3000, 4300, 5600, 6800],
        "angles": [0, 90, 270, 360, 180, 450, 540, 630],
        "banks": [0, 0, 1, 0, 1, 1, 0, 1],
        "drive": 5.0, "formant_hz": 520, "formant_q": 1.55,
        "hl": 4.70, "hr": 5.20, "turbo": 0.0, "crackle": 1.0,
        "whine_hz": 900, "hybrid": False, "pop": 0.96, "clash": 1850,
    },
    "gt3_v8_flatplane": {
        "rpms": [3000, 4400, 5700, 7000, 8100],
        "off_rpms": [3400, 4800, 6200, 7500],
        "angles": [0, 90, 180, 270, 360, 450, 540, 630],
        "banks": [0, 1, 0, 1, 0, 1, 0, 1],
        "drive": 4.3, "formant_hz": 860, "formant_q": 1.9,
        "hl": 3.30, "hr": 3.45, "turbo": 0.16, "crackle": 0.85,
        "whine_hz": 1020, "hybrid": False, "pop": 0.86, "clash": 2080,
    },
    "gt3_v6_i6_turbo": {
        "rpms": [2900, 4200, 5500, 6700, 7800],
        "off_rpms": [3300, 4600, 5900, 7100],
        "angles": [0, 120, 240, 360, 480, 600],
        "banks": [0, 0, 0, 0, 0, 0],
        "drive": 3.9, "formant_hz": 740, "formant_q": 1.8,
        "hl": 3.65, "hr": 3.76, "turbo": 0.44, "crackle": 0.72,
        "whine_hz": 960, "hybrid": False, "pop": 0.78, "clash": 2020,
    },
}


def main():
    index = {}
    total_bytes = 0
    for f_idx, (family, cfg) in enumerate(FAMILIES.items()):
        fdir = OUT_ROOT / family
        on_bands = []
        for i, rpm in enumerate(cfg["rpms"]):
            fn = f"on_{i+1:02d}.wav"
            samples = synth_engine_loop(
                rpm, cfg["angles"], cfg["banks"],
                load=0.95, drive=cfg["drive"], formant_hz=cfg["formant_hz"],
                formant_q=cfg["formant_q"], header_ms_l=cfg["hl"], header_ms_r=cfg["hr"],
                turbo=cfg["turbo"], crackle=0.12, seed=f_idx * 100 + i,
            )
            write_wav(fdir / fn, samples)
            total_bytes += (fdir / fn).stat().st_size
            on_bands.append({"rpm": rpm, "url": f"/assets/audio/{family}/{fn}"})

        off_bands = []
        for i, rpm in enumerate(cfg["off_rpms"]):
            fn = f"off_{i+1:02d}.wav"
            samples = synth_engine_loop(
                rpm, cfg["angles"], cfg["banks"],
                load=0.18, drive=cfg["drive"] * 0.7, formant_hz=cfg["formant_hz"] * 0.85,
                formant_q=cfg["formant_q"], header_ms_l=cfg["hl"], header_ms_r=cfg["hr"],
                turbo=cfg["turbo"] * 0.15, crackle=cfg["crackle"], seed=f_idx * 100 + 50 + i,
            )
            write_wav(fdir / fn, samples)
            total_bytes += (fdir / fn).stat().st_size
            off_bands.append({"rpm": rpm, "url": f"/assets/audio/{family}/{fn}"})

        write_wav(fdir / "gearbox_whine.wav", synth_whine_loop(cfg["whine_hz"]))
        write_wav(fdir / "upshift.wav", synth_upshift(cfg["pop"], cfg["clash"], f_idx * 10 + 1))
        write_wav(fdir / "downshift.wav", synth_downshift(cfg["formant_hz"] * 0.42, cfg["clash"], f_idx * 10 + 2))
        total_bytes += sum((fdir / x).stat().st_size for x in ("gearbox_whine.wav", "upshift.wav", "downshift.wav"))

        entry = {
            "onThrottleSamples": on_bands,
            "offThrottleSamples": off_bands,
            "whineSampleUrl": f"/assets/audio/{family}/gearbox_whine.wav",
            "upshiftSamples": [f"/assets/audio/{family}/upshift.wav"],
            "downshiftSamples": [f"/assets/audio/{family}/downshift.wav"],
        }
        if cfg["hybrid"]:
            write_wav(fdir / "mguk_deploy.wav", synth_whine_loop(1320.0 if family.startswith("f1") else 920.0, 0.7))
            write_wav(fdir / "mguk_regen.wav", synth_whine_loop(1860.0 if family.startswith("f1") else 1280.0, 0.7))
            total_bytes += (fdir / "mguk_deploy.wav").stat().st_size + (fdir / "mguk_regen.wav").stat().st_size
            entry["deploySampleUrl"] = f"/assets/audio/{family}/mguk_deploy.wav"
            entry["regenSampleUrl"] = f"/assets/audio/{family}/mguk_regen.wav"
        index[family] = entry
        print(f"  ✅ {family:24s} ({len(on_bands)} on / {len(off_bands)} off + shift/whine{' + MGU-K' if cfg['hybrid'] else ''})")

    (OUT_ROOT / "manifest.json").write_text(json.dumps(index, indent=2) + "\n")
    print(f"Generated 10 onboard WAV sample packs: {total_bytes / 1048576:.2f} MB total")


if __name__ == "__main__":
    main()
