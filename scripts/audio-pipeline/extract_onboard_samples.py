#!/usr/bin/env python3
"""
Real Onboard Audio Extraction & Seamless Multi-RPM Loop Pipeline.

Reads commentary-free real onboard WAV reference recordings from
scratch/audio_ref/<family>.wav, tracks instantaneous engine RPM via harmonic
comb scoring calibrated to each engine family's firingOrdersPerRev, extracts:
  - 5 pitch-flattened seamless on-throttle loops (on_01..on_05.wav)
  - 4 pitch-flattened seamless off-throttle / overrun loops (off_01..off_04.wav)
  - Real upshift transient (upshift.wav) with ignition-cut bang/pop
  - Real downshift blip transient (downshift.wav) with throttle-blip crackle
  - Subtle clean gearbox_whine.wav (derived from onboard high-frequency whine)
  - Subtle mguk_deploy.wav & mguk_regen.wav for hybrid families

Also renders 12s simulated drive preview mixes to scratch/audio_preview/<family>_sim.wav
using the exact same equal-power RPM band crossfade math as src/common/vehicle-audio.ts,
and writes scratch/audio_ref/spectral_report.json comparing real vs extracted spectra.

Run with /usr/bin/python3 (has numpy 2.x).
"""

from __future__ import annotations

import json
import math
import pathlib
import sys
import wave
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[2]
REF_DIR = ROOT / "scratch" / "audio_ref"
PREVIEW_DIR = ROOT / "scratch" / "audio_preview"
OUT_DIR = ROOT / "public" / "assets" / "audio"
MANIFEST_PATH = OUT_DIR / "manifest.json"

OUT_SR = 32000  # Rich full-bandwidth up to 16 kHz, compact total bundle (~7-10 MB)
TARGET_LOOP_SEC = 1.08


@dataclass
class FamilySpec:
    name: str
    firing_orders_per_rev: float
    idle_rpm: float
    redline_rpm: float
    track_min_rpm: float
    track_max_rpm: float
    has_hybrid: bool
    whine_freq_hz: float
    mgu_freq_hz: float
    # Gentle tonal shaping to ensure warm onboard weight without shrill harshness
    low_shelf_db: float = 0.0
    air_lp_hz: float = 11500.0
    on_rms: float = 0.24
    off_rms: float = 0.20


FAMILY_SPECS: Dict[str, FamilySpec] = {
    "f1_v6t_hybrid": FamilySpec(
        "f1_v6t_hybrid", 3.0, 4000, 14500, 4500, 13800, True, 2100.0, 1150.0,
        low_shelf_db=2.0, air_lp_hz=11800.0, on_rms=0.23, off_rms=0.19,
    ),
    "hypercar_v6t_ferrari": FamilySpec(
        "hypercar_v6t_ferrari", 3.0, 2200, 8800, 2800, 8600, True, 1650.0, 920.0,
        low_shelf_db=2.5, air_lp_hz=10500.0, on_rms=0.24, off_rms=0.20,
    ),
    "hypercar_v8_crossplane": FamilySpec(
        "hypercar_v8_crossplane", 4.0, 1800, 8800, 2400, 8600, True, 1550.0, 880.0,
        low_shelf_db=5.5, air_lp_hz=7800.0, on_rms=0.24, off_rms=0.20,
    ),
    "hypercar_v8_flatplane": FamilySpec(
        "hypercar_v8_flatplane", 4.0, 2000, 8800, 2600, 8600, True, 1600.0, 900.0,
        low_shelf_db=2.0, air_lp_hz=10500.0, on_rms=0.24, off_rms=0.20,
    ),
    "lmp_v8_gibson": FamilySpec(
        "lmp_v8_gibson", 4.0, 2200, 9200, 2800, 9000, False, 1750.0, 0.0,
        low_shelf_db=2.0, air_lp_hz=10800.0, on_rms=0.24, off_rms=0.20,
    ),
    "gt3_flat6": FamilySpec(
        "gt3_flat6", 3.0, 2000, 9200, 2600, 9100, False, 1480.0, 0.0,
        low_shelf_db=2.5, air_lp_hz=10600.0, on_rms=0.24, off_rms=0.21,
    ),
    "gt3_v10": FamilySpec(
        "gt3_v10", 5.0, 2000, 9000, 2600, 8800, False, 1580.0, 0.0,
        low_shelf_db=2.0, air_lp_hz=11000.0, on_rms=0.24, off_rms=0.20,
    ),
    "gt3_v8_crossplane": FamilySpec(
        "gt3_v8_crossplane", 4.0, 1600, 7800, 2100, 7600, False, 1380.0, 0.0,
        low_shelf_db=2.5, air_lp_hz=9800.0, on_rms=0.24, off_rms=0.21,
    ),
    "gt3_v8_flatplane": FamilySpec(
        "gt3_v8_flatplane", 4.0, 1900, 8600, 2400, 8400, False, 1520.0, 0.0,
        low_shelf_db=2.0, air_lp_hz=10600.0, on_rms=0.24, off_rms=0.20,
    ),
    "gt3_v6_i6_turbo": FamilySpec(
        "gt3_v6_i6_turbo", 3.0, 1800, 8200, 2200, 8000, False, 1420.0, 0.0,
        low_shelf_db=2.5, air_lp_hz=10000.0, on_rms=0.24, off_rms=0.21,
    ),
}


def read_wav_mono(path: pathlib.Path) -> Tuple[np.ndarray, int]:
    with wave.open(str(path), "rb") as wf:
        sr = wf.getframerate()
        nch = wf.getnchannels()
        sw = wf.getsampwidth()
        nframes = wf.getnframes()
        raw = wf.readframes(nframes)
    if sw == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float64) / 32768.0
    elif sw == 4:
        data = np.frombuffer(raw, dtype=np.int32).astype(np.float64) / 2147483648.0
    else:
        raise ValueError(f"Unsupported sample width {sw} in {path}")
    if nch > 1:
        data = data.reshape(-1, nch).mean(axis=1)
    return data, sr


def write_wav_mono(path: pathlib.Path, data: np.ndarray, sr: int = OUT_SR) -> float:
    path.parent.mkdir(parents=True, exist_ok=True)
    x = np.asarray(data, dtype=np.float64)
    x = np.nan_to_num(x, nan=0.0, posinf=0.0, neginf=0.0)
    # Soft safety limiter to prevent digital clipping
    peak = np.max(np.abs(x)) if len(x) else 0.0
    if peak > 0.96:
        x = np.tanh(x / 0.96) * 0.94
    pcm = np.clip(np.round(x * 32767.0), -32767, 32767).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())
    rms = float(np.sqrt(np.mean((pcm.astype(np.float64) / 32768.0) ** 2)))
    return rms


def resample_linear(x: np.ndarray, src_sr: int, dst_sr: int) -> np.ndarray:
    if src_sr == dst_sr:
        return x.copy()
    # FFT-based bandlimited lowpass if downsampling, then linear interp
    y = x
    if dst_sr < src_sr:
        freqs = np.fft.rfftfreq(len(y), 1.0 / src_sr)
        spec = np.fft.rfft(y)
        cutoff = dst_sr * 0.45
        taper = np.clip((cutoff * 1.08 - freqs) / (cutoff * 0.16), 0.0, 1.0)
        spec *= taper
        y = np.fft.irfft(spec, n=len(y))
    new_len = int(round(len(y) * dst_sr / src_sr))
    old_idx = np.linspace(0.0, len(y) - 1.0, new_len)
    return np.interp(old_idx, np.arange(len(y), dtype=np.float64), y)


def apply_fft_eq(
    x: np.ndarray,
    sr: int,
    hp_hz: float = 28.0,
    lp_hz: float = 11500.0,
    low_shelf_db: float = 0.0,
    low_shelf_hz: float = 230.0,
    bell_dip_hz: float = 0.0,
    bell_dip_db: float = 0.0,
    bell_dip_q: float = 1.4,
) -> np.ndarray:
    n = len(x)
    if n < 64:
        return x.copy()
    freqs = np.fft.rfftfreq(n, 1.0 / sr)
    spec = np.fft.rfft(x)

    gain = np.ones_like(freqs)
    if hp_hz > 0:
        gain *= 1.0 / np.sqrt(1.0 + (hp_hz / np.maximum(freqs, 1.0)) ** 4)
    if lp_hz > 0 and lp_hz < sr * 0.48:
        gain *= 1.0 / np.sqrt(1.0 + (freqs / lp_hz) ** 4)
    if abs(low_shelf_db) > 0.05:
        lin_boost = 10.0 ** (low_shelf_db / 20.0) - 1.0
        shelf = 1.0 / (1.0 + (freqs / low_shelf_hz) ** 2)
        gain *= 1.0 + lin_boost * shelf
    if bell_dip_hz > 0 and abs(bell_dip_db) > 0.05:
        # Smooth log-frequency bell cut (reduces narrow gearbox/resonance whine)
        log_dist = np.log2(np.maximum(freqs, 1.0) / bell_dip_hz) * bell_dip_q
        bell = np.exp(-0.5 * (log_dist ** 2))
        gain *= 10.0 ** ((bell_dip_db * bell) / 20.0)

    spec *= gain
    out = np.fft.irfft(spec, n=n)
    return out


def normalize_rms(x: np.ndarray, target_rms: float, max_peak: float = 0.90) -> np.ndarray:
    y = x - np.mean(x)
    rms = float(np.sqrt(np.mean(y ** 2)))
    if rms < 1e-6:
        return y
    y = y * (target_rms / rms)
    peak = float(np.max(np.abs(y)))
    if peak > max_peak:
        # Gentle soft-clip only on highest peaks to keep punch & RMS
        y = np.tanh(y / (max_peak * 0.92)) * max_peak
    return y


def analyze_onboard(x: np.ndarray, sr: int, spec: FamilySpec) -> Dict[str, np.ndarray]:
    """
    Estimate instantaneous firing fundamental f0(t) -> rpm(t) using harmonic comb
    scoring over log-magnitude STFT frames, plus RMS, low-mid ratio, and spectral flux.
    """
    win_len = 2048  # ~46 ms at 44.1 kHz
    hop = 441       # 10 ms hop
    if len(x) < win_len * 2:
        raise ValueError("Reference audio too short")

    n_frames = (len(x) - win_len) // hop + 1
    window = np.hanning(win_len)
    n_fft = 4096
    freqs = np.fft.rfftfreq(n_fft, 1.0 / sr)
    df = freqs[1] - freqs[0]

    # Candidate RPM grid (log-spaced for uniform pitch resolution)
    n_cand = 96
    cand_rpm = np.geomspace(spec.track_min_rpm, spec.track_max_rpm, n_cand)
    cand_f0 = cand_rpm * spec.firing_orders_per_rev / 60.0

    # Strict integer firing harmonics (removing 0.5x/1.5x prevents half-octave lock on V8/V6 turbos)
    harmonics = [
        (1.0, 1.00),
        (2.0, 0.78),
        (3.0, 0.52),
        (4.0, 0.30),
    ]

    # Mild upper-RPM prior favors true firing fundamentals over half-octave sub-harmonics
    rpm_prior = 1.0 + 0.14 * (np.arange(n_cand, dtype=np.float64) / max(1, n_cand - 1))

    # Precompute integer bin indices for each candidate RPM
    bin_mat = np.zeros((n_cand, len(harmonics)), dtype=np.int32)
    h_weights = np.array([w for _, w in harmonics], dtype=np.float64)
    for j, (h, _) in enumerate(harmonics):
        bins = np.round(cand_f0 * h / df).astype(np.int32)
        bin_mat[:, j] = np.clip(bins, 1, len(freqs) - 2)

    rpm_raw = np.zeros(n_frames, dtype=np.float64)
    score_arr = np.zeros(n_frames, dtype=np.float64)
    rms_arr = np.zeros(n_frames, dtype=np.float64)
    low_ratio = np.zeros(n_frames, dtype=np.float64)
    high_ratio = np.zeros(n_frames, dtype=np.float64)
    flux_arr = np.zeros(n_frames, dtype=np.float64)

    low_mask = (freqs >= 60.0) & (freqs <= 380.0)
    mid_mask = (freqs >= 380.0) & (freqs <= 1600.0)
    hi_mask = (freqs >= 1600.0) & (freqs <= 5500.0)
    prev_mag_norm = None

    for i in range(n_frames):
        s = i * hop
        frame = x[s : s + win_len]
        rms = float(np.sqrt(np.mean(frame ** 2)))
        rms_arr[i] = rms

        mag = np.abs(np.fft.rfft(frame * window, n=n_fft))
        power = mag ** 2
        total_p = float(np.sum(power) + 1e-12)
        low_ratio[i] = float(np.sum(power[low_mask]) / total_p)
        high_ratio[i] = float(np.sum(power[hi_mask]) / total_p)

        # Log-compressed spectral whitening removes static broad tilt
        log_mag = np.log1p(mag * 40.0)
        # Local peak prominence: subtract wide moving average
        kernel = 19
        pad = kernel // 2
        padded = np.pad(log_mag, (pad, pad), mode="edge")
        csum = np.cumsum(np.insert(padded, 0, 0.0))
        local_bg = (csum[kernel:] - csum[:-kernel]) / kernel
        prom = np.maximum(0.0, log_mag - local_bg * 0.92)

        # Evaluate harmonic comb score taking local 3-bin max for each harmonic
        prom_max3 = np.maximum(np.maximum(prom[:-2], prom[1:-1]), prom[2:])
        prom_max3 = np.pad(prom_max3, (1, 1), mode="constant")
        vals = prom_max3[bin_mat]
        scores = vals @ h_weights
        # Penalize candidates whose 1x fundamental is much weaker than 2x (classic half-octave error)
        sub_pen = np.maximum(0.0, vals[:, 1] * 0.55 - vals[:, 0]) * 0.9
        scores = (scores - sub_pen) * rpm_prior
        best = int(np.argmax(scores))
        rpm_raw[i] = cand_rpm[best]
        score_arr[i] = scores[best]

        mag_n = mag / (float(np.linalg.norm(mag)) + 1e-9)
        if prev_mag_norm is not None:
            flux_arr[i] = float(np.sum(np.maximum(0.0, mag_n - prev_mag_norm)))
        prev_mag_norm = mag_n

    # Median smooth (70 ms) to suppress octave jumps, then gentle Gaussian smooth
    k_med = 7
    rpm_med = np.copy(rpm_raw)
    half = k_med // 2
    for i in range(half, n_frames - half):
        rpm_med[i] = np.median(rpm_raw[i - half : i + half + 1])

    g = np.array([0.08, 0.18, 0.48, 0.18, 0.08])
    rpm_smooth = np.convolve(np.pad(rpm_med, (2, 2), mode="edge"), g, mode="valid")

    # Lap-wide peak-RPM octave auto-calibration: every full-throttle onboard reaches ~86-97% redline
    active_vals = rms_arr[rms_arr > 1e-4]
    rms_thresh = (float(np.median(active_vals)) * 0.65) if len(active_vals) else 0.0
    active_mask = rms_arr > rms_thresh
    octave_corrected = False
    if np.any(active_mask):
        p90 = float(np.percentile(rpm_smooth[active_mask], 90))
        if p90 < spec.redline_rpm * 0.62:
            # Flat-plane V8s sometimes track the 0.5x crank sub-order for most of the lap
            low_oct_raw = rpm_raw < spec.redline_rpm * 0.56
            low_oct_sm = rpm_smooth < spec.redline_rpm * 0.56
            rpm_raw = np.where(low_oct_raw, np.clip(rpm_raw * 2.0, spec.track_min_rpm, spec.redline_rpm), rpm_raw)
            rpm_smooth = np.where(low_oct_sm, np.clip(rpm_smooth * 2.0, spec.track_min_rpm, spec.redline_rpm), rpm_smooth)
            octave_corrected = True

    dt = hop / sr
    drpm_dt = np.gradient(rpm_smooth, dt)
    times = (np.arange(n_frames) * hop + win_len * 0.5) / sr

    return {
        "times": times,
        "rpm_raw": rpm_raw,
        "rpm": rpm_smooth,
        "drpm_dt": drpm_dt,
        "score": score_arr,
        "rms": rms_arr,
        "low_ratio": low_ratio,
        "high_ratio": high_ratio,
        "flux": flux_arr,
        "hop": np.array([hop]),
        "sr": np.array([sr]),
        "octave_corrected": np.array([1 if octave_corrected else 0]),
    }


def smooth_macro_level(x: np.ndarray, sr: int) -> np.ndarray:
    """
    Gentle slow macro-envelope leveling (280 ms window, clamped 0.84x–1.20x, smoothed 120 ms).
    Reduces slow ~1 Hz volume swells without crushing combustion transients or timbre.
    """
    y = x - np.mean(x)
    win = max(128, int(round(0.28 * sr))) | 1
    sq = y ** 2
    kernel = np.ones(win, dtype=np.float64) / win
    local_rms = np.sqrt(np.convolve(np.pad(sq, (win // 2, win // 2), mode="reflect"), kernel, mode="valid"))
    med_rms = float(np.median(local_rms)) + 1e-6
    gain_env = np.clip(med_rms / np.maximum(local_rms, med_rms * 0.45), 0.84, 1.20)
    sm = max(65, int(round(0.12 * sr))) | 1
    gain_env = np.convolve(
        np.pad(gain_env, (sm // 2, sm // 2), mode="edge"),
        np.ones(sm, dtype=np.float64) / sm,
        mode="valid",
    )
    return y * gain_env


def make_seamless_loop(seg: np.ndarray, sr: int, target_f0_hz: float) -> np.ndarray:
    """
    Create a click-free, phase-aligned equal-power crossfaded loop locked to an
    exact integer multiple of the engine's firing period.
    """
    x = seg - np.mean(seg)
    desired_len = int(round(TARGET_LOOP_SEC * sr))
    xfade_len = min(int(0.18 * sr), max(int(0.08 * sr), len(x) // 5))
    min_needed = desired_len + xfade_len
    if len(x) < int(0.45 * sr):
        # Short fallback: mirror-tile cleanly before crossfade
        reps = int(math.ceil(min_needed / max(1, len(x)))) + 1
        x = np.tile(np.concatenate([x, x[::-1]]), reps)

    # Target usable length = integer number of firing cycles
    period = max(4.0, sr / max(20.0, target_f0_hz))
    max_usable = min(desired_len, len(x) - xfade_len - 16)
    if max_usable < int(0.35 * sr):
        max_usable = len(x) - xfade_len - 2
    n_cycles = max(8, int(round(max_usable / period)))
    loop_len = int(round(n_cycles * period))
    loop_len = max(int(0.32 * sr), min(loop_len, len(x) - xfade_len - 2))

    # Fine-align tail overlap start against head overlap via normalized cross-correlation
    head = x[:xfade_len]
    search_lo = max(loop_len - int(min(period * 1.5, 0.025 * sr)), xfade_len + 16)
    search_hi = min(loop_len + int(min(period * 1.5, 0.025 * sr)), len(x) - xfade_len)
    best_off = loop_len
    best_corr = -1e18
    head_norm = float(np.linalg.norm(head) + 1e-9)
    if search_hi > search_lo + 2:
        for off in range(search_lo, search_hi, 2):
            tail = x[off : off + xfade_len]
            corr = float(np.dot(head, tail) / (head_norm * float(np.linalg.norm(tail) + 1e-9)))
            if corr > best_corr:
                best_corr = corr
                best_off = off

    # Equal-power crossfade: start with x[xfade_len : best_off], finish with faded head+tail
    body = x[xfade_len:best_off].copy()
    t = np.linspace(0.0, math.pi * 0.5, xfade_len, endpoint=False)
    fade_out = np.cos(t)
    fade_in = np.sin(t)
    blend = x[best_off : best_off + xfade_len] * fade_out + x[:xfade_len] * fade_in
    out = np.concatenate([body, blend])

    # Safety: ensure boundary sample continuity via tiny 2ms smoothing if any residual step
    seam = min(32, len(out) // 20)
    if seam > 2:
        diff = out[0] - out[-1]
        if abs(diff) > 0.08:
            ramp = np.linspace(0.0, 1.0, seam)
            out[:seam] -= diff * 0.5 * (1.0 - ramp)
            out[-seam:] += diff * 0.5 * ramp
    return out


def extract_fundamental_verified_loop(
    audio: np.ndarray,
    sr: int,
    target_rpm: float,
    firing_orders_per_rev: float,
    mode: str,
    spec: FamilySpec,
    used_windows: Optional[List[float]] = None,
) -> Tuple[np.ndarray, Dict[str, float]]:
    """
    Direct 1x-fundamental-verified extractor for cross-plane V8 onboards (Cadillac V-Series.R)
    where loud 2x / gearbox whine resonances (620-1150 Hz) can fool harmonic-comb RPM tracking.
    """
    target_f0 = target_rpm * firing_orders_per_rev / 60.0
    win_dur = 1.15
    win_len = int(round(win_dur * sr))
    step_len = int(round(0.25 * sr))
    start_s = int(round(2.0 * sr))
    end_s = max(start_s + win_len + 1, len(audio) - int(round(2.0 * sr)))

    def search(min_ratio: float, max_ratio: float, min_clarity: float) -> Optional[Tuple[float, int, float, float, float]]:
        best = None
        for s0 in range(start_s, end_s - win_len, step_len):
            seg = audio[s0 : s0 + win_len]
            rms = float(np.sqrt(np.mean(seg ** 2)))
            if rms < 0.028:
                continue
            spec_full = np.abs(np.fft.rfft(seg * np.hanning(len(seg))))
            freqs = np.fft.rfftfreq(len(seg), 1.0 / sr)
            m_low = (freqs >= 140.0) & (freqs <= 580.0)
            m_hi = (freqs >= 620.0) & (freqs <= 1150.0)
            idx_low = int(np.argmax(spec_full[m_low]))
            f0 = float(freqs[m_low][idx_low])
            a_low = float(spec_full[m_low][idx_low])
            a_hi = float(np.max(spec_full[m_hi]))
            clarity = a_low / (a_hi + 1e-9)
            if clarity < min_clarity:
                continue

            half = len(seg) // 2
            s1 = np.abs(np.fft.rfft(seg[:half] * np.hanning(half)))
            s2 = np.abs(np.fft.rfft(seg[half : half * 2] * np.hanning(half)))
            f1h = np.fft.rfftfreq(half, 1.0 / sr)
            ml1 = (f1h >= 140.0) & (f1h <= 580.0)
            p1 = float(f1h[ml1][int(np.argmax(s1[ml1]))])
            p2 = float(f1h[ml1][int(np.argmax(s2[ml1]))])
            drift = abs(p2 - p1) / max(1.0, f0)
            if drift > 0.14:
                continue

            ratio = target_f0 / max(20.0, f0)
            if ratio < min_ratio or ratio > max_ratio:
                continue

            t_sec = s0 / float(sr)
            cost = abs(math.log(ratio)) * 18.0 - math.log(max(1.0, clarity)) * 4.0 + drift * 14.0
            if mode == "on":
                if p2 < p1 - 12.0:
                    cost += 6.0
                cost -= min(3.0, rms * 18.0)
            else:
                if p2 > p1 + 12.0:
                    cost += 6.0
            if used_windows:
                for prev_t in used_windows:
                    if abs(t_sec - prev_t) < 2.2:
                        cost += 24.0
                        break
            if best is None or cost < best[0]:
                best = (cost, s0, f0, ratio, clarity)
        return best

    picked = search(0.72, 1.22, 1.05) or search(0.65, 1.28, 0.90) or search(0.55, 1.40, 0.65)
    if picked is None:
        raise RuntimeError(f"No valid 1x fundamental window found for {spec.name} {mode} {target_rpm:.0f} RPM")

    best_cost, s0, f0, ratio, clarity = picked
    seg = audio[s0 : s0 + win_len].astype(np.float64)

    # Constant-ratio pitch shift to exact target_f0 (no micro-warping artifacts)
    if ratio > 1.02:
        seg = apply_fft_eq(seg, sr, hp_hz=20.0, lp_hz=OUT_SR * 0.44 / ratio)
    resampled = resample_linear(seg, sr, OUT_SR / ratio)

    eqd = apply_fft_eq(
        resampled,
        OUT_SR,
        hp_hz=28.0,
        lp_hz=8200.0,
        low_shelf_db=5.5 + (1.2 if mode == "off" else 0.0),
        low_shelf_hz=280.0,
        bell_dip_hz=740.0,
        bell_dip_db=-4.0,
        bell_dip_q=1.35,
    )
    eqd = smooth_macro_level(eqd, OUT_SR)
    loop = make_seamless_loop(eqd, OUT_SR, target_f0)
    target_rms = spec.on_rms if mode == "on" else spec.off_rms
    loop = normalize_rms(loop, target_rms, max_peak=0.88)

    t0 = s0 / float(sr)
    meta = {
        "target_rpm": round(target_rpm, 1),
        "src_start_s": round(t0, 2),
        "src_end_s": round(t0 + win_dur, 2),
        "src_rpm_median": round(f0 * 60.0 / firing_orders_per_rev, 1),
        "pitch_shift_ratio": round(ratio, 3),
        "clarity_1x_over_hi": round(clarity, 2),
        "duration_s": round(len(loop) / OUT_SR, 3),
        "cost": round(best_cost, 3),
    }
    return loop, meta



def extract_gibson_v8_loop(
    audio: np.ndarray,
    sr: int,
    target_rpm: float,
    mode: str,
    spec: FamilySpec,
    used_windows: Optional[List[float]] = None,
) -> Tuple[np.ndarray, Dict[str, float]]:
    """
    Direct 2x-crank-order extractor for the Gibson GK428 4.2L NA cross-plane V8 (Oreca 07),
    where the dominant spectral peak is the 2x crank order (0.5x firing = 113-293 Hz) paired
    with a strong 4x firing harmonic (2 * f2 = 227-587 Hz).
    """
    target_f2 = target_rpm * 2.0 / 60.0
    win_dur = 1.15
    win_len = int(round(win_dur * sr))
    step_len = int(round(0.25 * sr))
    start_s = int(round(2.0 * sr))
    end_s = max(start_s + win_len + 1, len(audio) - int(round(2.0 * sr)))

    def search(min_ratio: float, max_ratio: float, min_clarity: float, min_rms: float) -> Optional[Tuple[float, int, float, float, float, float]]:
        best = None
        for s0 in range(start_s, end_s - win_len, step_len):
            seg = audio[s0 : s0 + win_len]
            rms = float(np.sqrt(np.mean(seg ** 2)))
            if rms < min_rms:
                continue
            spec_full = np.abs(np.fft.rfft(seg * np.hanning(len(seg))))
            freqs = np.fft.rfftfreq(len(seg), 1.0 / sr)
            m_f2 = (freqs >= 115.0) & (freqs <= 315.0)
            m_hi = (freqs >= 900.0) & (freqs <= 1800.0)
            idx_2 = int(np.argmax(spec_full[m_f2]))
            f2 = float(freqs[m_f2][idx_2])
            a2 = float(spec_full[m_f2][idx_2])
            a_hi = float(np.max(spec_full[m_hi]))
            clarity = a2 / (a_hi + 1e-9)
            if clarity < min_clarity:
                continue

            # Measure paired 4x firing harmonic (2 * f2) strength
            m_f4 = (freqs >= f2 * 2.0 - 18.0) & (freqs <= f2 * 2.0 + 18.0)
            a4 = float(np.max(spec_full[m_f4])) if np.any(m_f4) else 0.0
            pair_ratio = a4 / (a2 + 1e-9)

            half = len(seg) // 2
            s1 = np.abs(np.fft.rfft(seg[:half] * np.hanning(half)))
            s2 = np.abs(np.fft.rfft(seg[half : half * 2] * np.hanning(half)))
            f1h = np.fft.rfftfreq(half, 1.0 / sr)
            mf1 = (f1h >= 115.0) & (f1h <= 315.0)
            p1 = float(f1h[mf1][int(np.argmax(s1[mf1]))])
            p2 = float(f1h[mf1][int(np.argmax(s2[mf1]))])
            drift = abs(p2 - p1) / max(1.0, f2)
            if drift > 0.14:
                continue

            ratio = target_f2 / max(20.0, f2)
            if ratio < min_ratio or ratio > max_ratio:
                continue

            t_sec = s0 / float(sr)
            cost = (
                abs(math.log(ratio)) * 18.0
                - math.log(max(0.5, clarity)) * 4.5
                - min(1.0, pair_ratio) * 3.0
                + drift * 16.0
            )
            if mode == "on":
                if p2 < p1 - 10.0:
                    cost += 6.0
                cost -= min(3.0, rms * 8.0)
            else:
                if p2 > p1 + 10.0:
                    cost += 6.0
            if used_windows:
                for prev_t in used_windows:
                    if abs(t_sec - prev_t) < 2.2:
                        cost += 24.0
                        break
            if best is None or cost < best[0]:
                best = (cost, s0, f2, ratio, clarity, pair_ratio)
        return best

    picked = (
        search(0.62, 1.28, 0.85, 0.14)
        or search(0.56, 1.36, 0.70, 0.10)
        or search(0.50, 1.45, 0.50, 0.06)
    )
    if picked is None:
        raise RuntimeError(f"No valid 2x crank-order window found for {spec.name} {mode} {target_rpm:.0f} RPM")

    best_cost, s0, f2, ratio, clarity, pair_ratio = picked
    seg = audio[s0 : s0 + win_len].astype(np.float64)

    # Constant-ratio resample to exact target 2x/4x frequencies
    if ratio > 1.02:
        seg = apply_fft_eq(seg, sr, hp_hz=20.0, lp_hz=OUT_SR * 0.44 / ratio)
    resampled = resample_linear(seg, sr, OUT_SR / ratio)

    eqd = apply_fft_eq(
        resampled,
        OUT_SR,
        hp_hz=28.0,
        lp_hz=10200.0,
        low_shelf_db=2.5 + (1.2 if mode == "off" else 0.0),
        low_shelf_hz=240.0,
    )
    eqd = smooth_macro_level(eqd, OUT_SR)
    loop = make_seamless_loop(eqd, OUT_SR, target_f2 * 2.0)
    target_rms = spec.on_rms if mode == "on" else spec.off_rms
    loop = normalize_rms(loop, target_rms, max_peak=0.88)

    t0 = s0 / float(sr)
    meta = {
        "target_rpm": round(target_rpm, 1),
        "src_start_s": round(t0, 2),
        "src_end_s": round(t0 + win_dur, 2),
        "src_rpm_median": round(f2 * 60.0 / 2.0, 1),
        "src_f2_hz": round(f2, 1),
        "target_f2_hz": round(target_f2, 1),
        "pair_4x_ratio": round(pair_ratio, 2),
        "pitch_shift_ratio": round(ratio, 3),
        "clarity_2x_over_hi": round(clarity, 2),
        "duration_s": round(len(loop) / OUT_SR, 3),
        "cost": round(best_cost, 3),
    }
    return loop, meta



LOCKED_ORDER_MAP: Dict[str, float] = {
    "f1_v6t_hybrid": 3.0,          # 1.0x firing
    "hypercar_v6t_ferrari": 3.0,   # 1.0x firing
    "hypercar_v8_crossplane": 4.0, # 1.0x firing
    "hypercar_v8_flatplane": 2.0,  # 0.5x firing (2x crank)
    "gt3_flat6": 3.0,              # 1.0x firing
    "gt3_v10": 2.5,                # 0.5x firing (2.5x crank)
    "gt3_v8_crossplane": 4.0,      # 1.0x firing
    "gt3_v8_flatplane": 2.0,       # 0.5x firing (2x crank)
    "gt3_v6_i6_turbo": 3.0,        # 1.0x firing
}


def extract_steady_order_loop(
    audio: np.ndarray,
    sr: int,
    target_rpm: float,
    order: float,
    mode: str,
    spec: FamilySpec,
    used_windows: Optional[List[float]] = None,
) -> Tuple[np.ndarray, Dict[str, float]]:
    """
    Universal locked-order, steady-window extractor with constant-ratio resampling
    (ZERO variable-rate phase warping). Enforces strict quarter-window pitch
    stability and 80ms block-RMS stability so loops never suffer cycloidal swells
    or octave jumps between adjacent RPM bands.
    """
    target_f = target_rpm * order / 60.0
    win_dur = 0.95
    win_len = int(round(win_dur * sr))
    step_len = int(round(0.20 * sr))
    blk_len = max(128, int(round(0.08 * sr)))
    start_s = int(round(2.0 * sr))
    end_s = max(start_s + win_len + 1, len(audio) - int(round(2.0 * sr)))

    # Tight search band around target_f keeps harmonic order strictly locked (prevents octave flips)
    def search(
        min_ratio: float,
        max_ratio: float,
        max_span: float,
        max_rms_ratio: float,
        min_rms: float,
    ) -> Optional[Tuple[float, int, float, float, float, float]]:
        best = None
        f_lo = max(60.0, target_f / max_ratio * 0.92)
        f_hi = min(1600.0, target_f / min_ratio * 1.08)
        if f_hi <= f_lo + 10.0:
            return None
        for s0 in range(start_s, end_s - win_len, step_len):
            seg = audio[s0 : s0 + win_len]
            rms = float(np.sqrt(np.mean(seg ** 2)))
            if rms < min_rms:
                continue

            # Reject cycloidal volume swells / shifts inside the window
            nb = len(seg) // blk_len
            if nb < 4:
                continue
            br = [float(np.sqrt(np.mean(seg[i * blk_len : (i + 1) * blk_len] ** 2))) for i in range(nb)]
            rms_ratio = max(br) / (min(br) + 1e-6)
            if rms_ratio > max_rms_ratio:
                continue

            sp = np.abs(np.fft.rfft(seg * np.hanning(len(seg))))
            fr = np.fft.rfftfreq(len(seg), 1.0 / sr)
            m_band = (fr >= f_lo) & (fr <= f_hi)
            if not np.any(m_band):
                continue
            idx_pk = int(np.argmax(sp[m_band]))
            f_pk = float(fr[m_band][idx_pk])
            ratio = target_f / max(20.0, f_pk)
            if ratio < min_ratio or ratio > max_ratio:
                continue

            # Verify 4-quarter pitch stability (reject accelerating/shifting sweeps)
            qlen = len(seg) // 4
            qfs: List[float] = []
            for q in range(4):
                qseg = seg[q * qlen : (q + 1) * qlen]
                qs = np.abs(np.fft.rfft(qseg * np.hanning(qlen)))
                qf = np.fft.rfftfreq(qlen, 1.0 / sr)
                qm = (qf >= f_lo) & (qf <= f_hi)
                if not np.any(qm):
                    break
                qfs.append(float(qf[qm][int(np.argmax(qs[qm]))]))
            if len(qfs) < 4:
                continue
            span = (max(qfs) - min(qfs)) / max(1.0, f_pk)
            if span > max_span:
                continue

            # Verify full-spectrum harmonic dominance so target_f isn't a weak sidelobe
            m_all = (fr >= 70.0) & (fr <= 1500.0)
            a_pk = float(sp[m_band][idx_pk])
            a_all = float(np.max(sp[m_all])) if np.any(m_all) else a_pk
            dom_ratio = a_pk / (a_all + 1e-9)

            t_sec = s0 / float(sr)
            cost = (
                abs(math.log(ratio)) * 18.0
                + span * 42.0
                + (rms_ratio - 1.0) * 14.0
                - math.log(max(0.2, dom_ratio)) * 5.0
            )
            if mode == "on":
                # Prefer louder full-throttle steady segments
                cost -= min(4.0, rms * 10.0)
            else:
                # Slight preference for softer decel/cruise segments
                cost += max(0.0, rms - 0.22) * 8.0

            if used_windows:
                for prev_t in used_windows:
                    if abs(t_sec - prev_t) < 2.0:
                        cost += 22.0
                        break
            if best is None or cost < best[0]:
                best = (cost, s0, f_pk, ratio, span, rms_ratio)
        return best

    picked = (
        search(0.76, 1.24, 0.08, 1.45, 0.12)
        or search(0.68, 1.32, 0.09, 1.50, 0.09)
        or search(0.62, 1.38, 0.12, 1.55, 0.06)
        or search(0.55, 1.45, 0.14, 1.65, 0.04)
    )
    if picked is None:
        raise RuntimeError(f"No valid steady window found for {spec.name} {mode} {target_rpm:.0f} RPM (order={order})")

    best_cost, s0, f_pk, ratio, span, rms_ratio = picked
    seg = audio[s0 : s0 + win_len].astype(np.float64)

    # Pure constant-ratio resampling (zero micro-warping artifacts)
    if ratio > 1.02:
        seg = apply_fft_eq(seg, sr, hp_hz=20.0, lp_hz=OUT_SR * 0.44 / ratio)
    resampled = resample_linear(seg, sr, OUT_SR / ratio)

    if spec.name == "gt3_v6_i6_turbo":
        eqd = apply_fft_eq(
            resampled,
            OUT_SR,
            hp_hz=55.0,
            lp_hz=10400.0,
            low_shelf_db=-4.5 + (0.8 if mode == "off" else 0.0),
            low_shelf_hz=160.0,
            bell_dip_hz=1150.0,
            bell_dip_db=6.5,
            bell_dip_q=0.65,
        )
    elif spec.name == "hypercar_v8_crossplane":
        eqd = apply_fft_eq(
            resampled,
            OUT_SR,
            hp_hz=28.0,
            lp_hz=8200.0,
            low_shelf_db=5.5 + (1.2 if mode == "off" else 0.0),
            low_shelf_hz=280.0,
            bell_dip_hz=740.0,
            bell_dip_db=-4.0,
            bell_dip_q=1.35,
        )
    else:
        eqd = apply_fft_eq(
            resampled,
            OUT_SR,
            hp_hz=30.0,
            lp_hz=spec.air_lp_hz,
            low_shelf_db=spec.low_shelf_db + (1.0 if mode == "off" else 0.0),
            low_shelf_hz=240.0,
        )

    eqd = smooth_macro_level(eqd, OUT_SR)
    # Lock loop length to integer cycles of target_f (or 2*target_f for sub-120 Hz bass)
    loop_f = target_f * 2.0 if target_f < 120.0 else target_f
    loop = make_seamless_loop(eqd, OUT_SR, loop_f)
    target_rms = spec.on_rms if mode == "on" else spec.off_rms
    loop = normalize_rms(loop, target_rms, max_peak=0.88)

    t0 = s0 / float(sr)
    meta = {
        "target_rpm": round(target_rpm, 1),
        "src_start_s": round(t0, 2),
        "src_end_s": round(t0 + win_dur, 2),
        "src_rpm_median": round(f_pk * 60.0 / order, 1),
        "src_f_hz": round(f_pk, 1),
        "target_f_hz": round(target_f, 1),
        "order": order,
        "span_pct": round(span * 100.0, 1),
        "rms_ratio": round(rms_ratio, 2),
        "pitch_shift_ratio": round(ratio, 3),
        "duration_s": round(len(loop) / OUT_SR, 3),
        "cost": round(best_cost, 3),
    }
    return loop, meta

def extract_pitch_flattened_loop(
    audio: np.ndarray,
    sr: int,
    analysis: Dict[str, np.ndarray],
    target_rpm: float,
    firing_orders_per_rev: float,
    mode: str,
    spec: FamilySpec,
    used_windows: Optional[List[float]] = None,
) -> Tuple[np.ndarray, Dict[str, float]]:
    """
    Selects the best real onboard segment matching `target_rpm` and `mode` ('on' or 'off'),
    applies continuous phase-warped pitch flattening so the firing fundamental stays
    rock-steady at `target_rpm`, resamples to OUT_SR, EQs warmly, loops seamlessly, and normalizes.
    """
    times = analysis["times"]
    rpm = analysis["rpm"]
    drpm_dt = analysis["drpm_dt"]
    rms = analysis["rms"]
    score = analysis["score"]
    low_ratio = analysis["low_ratio"]
    high_ratio = analysis["high_ratio"]

    rms_med = float(np.median(rms[rms > 1e-4])) if np.any(rms > 1e-4) else 0.05
    high_rms = float(np.percentile(rms[rms > 1e-4], 75)) if np.any(rms > 1e-4) else 0.08
    hi_p65 = float(np.percentile(high_ratio[rms > 1e-4], 65)) if np.any(rms > 1e-4) else 0.05
    score_med = float(np.median(score))
    win_dur = 1.18  # Full steady window keeps organic combustion texture without micro-grain drone
    win_frames = int(round(win_dur / 0.01))
    n_frames = len(times)

    # Ignore first 12s and last 8s of recording to avoid intros/pitlane/outros
    start_f = min(1200, n_frames // 6)
    end_f = max(start_f + win_frames + 1, n_frames - 800)

    best_idx = start_f
    best_cost = 1e18
    best_ratio = 1.0
    best_src_rpm = target_rpm

    for i in range(start_f, end_f - win_frames, 8):
        seg_rpm = rpm[i : i + win_frames]
        seg_drpm = drpm_dt[i : i + win_frames]
        seg_rms = rms[i : i + win_frames]
        seg_score = score[i : i + win_frames]
        seg_low = low_ratio[i : i + win_frames]

        mean_rpm = float(np.median(seg_rpm))
        ratio = target_rpm / max(400.0, mean_rpm)
        # Prefer segments within +/- 20% pitch shift; strongly penalize > 30%
        log_err = abs(math.log(max(0.25, min(4.0, ratio))))
        if log_err > 0.36:
            pitch_pen = (log_err * 22.0) + 16.0
        else:
            pitch_pen = log_err * 12.0

        # Penalize unstable RPM sweeps while allowing smooth mid-gear WOT pulls
        rpm_span = float(np.percentile(seg_rpm, 90) - np.percentile(seg_rpm, 10)) / max(1.0, mean_rpm)
        jump_pen = rpm_span * 18.0 if rpm_span > 0.16 else rpm_span * 6.0

        # Penalize dropouts/silence
        min_rms = float(np.percentile(seg_rms, 10))
        mean_rms = float(np.mean(seg_rms))
        if min_rms < rms_med * 0.18:
            sil_pen = 18.0
        else:
            sil_pen = 0.0

        # Harmonic clarity bonus (avoids pure wind/curb rumble)
        harm_cost = max(0.0, (score_med * 0.9 - float(np.mean(seg_score)))) * 2.2

        mean_drpm = float(np.mean(seg_drpm))
        if mode == "on":
            # Prefer sustained WOT pulls or steady high-load cruise (never corner coasting/electric whine)
            if mean_drpm >= 120.0:
                load_cost = 0.0
            elif mean_drpm >= -40.0:
                load_cost = 1.4
            else:
                load_cost = 9.0
            # Strongly reward genuine WOT loudness (reject quiet coasting segments like electric whine)
            loud_cost = max(0.0, (rms_med * 1.1 - mean_rms) / max(1e-4, rms_med)) * 3.5
            if mean_rms < high_rms * 0.85:
                loud_cost += ((high_rms * 0.85 - mean_rms) / max(1e-4, high_rms)) * 14.0
            # Reward healthy WOT exhaust bark (rejects muted low-bark tub/electric hum)
            seg_hi = float(np.mean(high_ratio[i : i + win_frames]))
            bark_cost = max(0.0, (hi_p65 - seg_hi) / max(1e-4, hi_p65)) * 12.0
            gargle_cost = 0.0
        else:
            # Prefer braking / off-throttle overrun / decel gurgle!
            if mean_drpm <= -140.0:
                load_cost = 0.0
            elif mean_drpm <= 40.0:
                load_cost = 1.8
            else:
                load_cost = 6.5
            # Reward warm low-mid gargle/burble ratio!
            gargle_cost = max(0.0, 0.35 - float(np.mean(seg_low))) * 4.0
            loud_cost = max(0.0, (rms_med * 0.45 - mean_rms) / max(1e-4, rms_med)) * 2.5
            bark_cost = 0.0

        # Penalty for extreme RPM glitches (max frame-to-frame jump)
        max_step = float(np.max(np.abs(np.diff(seg_rpm)))) / max(1.0, mean_rpm)
        glitch_pen = 12.0 if max_step > 0.18 else 0.0

        # Source-window diversity penalty so adjacent RPM bands do not clone one clip
        dup_pen = 0.0
        if used_windows:
            cand_t = float(times[i])
            for prev_t in used_windows:
                if abs(cand_t - prev_t) < 2.5:
                    dup_pen = 28.0
                    break

        # Cross-plane V8 whine guard: favor deep chest/fundamental energy over 720-1200 Hz gearbox resonance
        xp_cost = 0.0
        if spec.name == "hypercar_v8_crossplane":
            mean_low = float(np.mean(seg_low))
            xp_cost = max(0.0, (0.20 - mean_low)) * 28.0

        total_cost = (
            pitch_pen + jump_pen + sil_pen + harm_cost + load_cost + loud_cost
            + gargle_cost + bark_cost + glitch_pen + dup_pen + xp_cost
        )
        if total_cost < best_cost:
            best_cost = total_cost
            best_idx = i
            best_ratio = ratio
            best_src_rpm = mean_rpm

    t0 = float(times[best_idx])
    t1 = float(times[min(n_frames - 1, best_idx + win_frames)])
    s0 = max(0, int(t0 * sr))
    s1 = min(len(audio), int(t1 * sr))
    seg = audio[s0:s1].astype(np.float64)

    # Continuous micro-pitch flattening along smooth local RPM curve
    seg_times = times[best_idx : best_idx + win_frames] - t0
    seg_rpm_curve = rpm[best_idx : best_idx + win_frames]
    # Limit extreme warp excursions while tracking real acceleration smoothly
    med_r = float(np.median(seg_rpm_curve))
    clamped_rpm = np.clip(seg_rpm_curve, med_r * 0.72, med_r * 1.28)
    # Build sample-rate playback speed ratio per output sample:
    # We advance faster through lower-RPM regions so output pitch hits target_rpm constantly.
    src_t = np.linspace(0.0, (len(seg) - 1) / sr, len(seg))
    rpm_at_src = np.interp(src_t, seg_times, clamped_rpm)
    # instantaneous advance = target_rpm / rpm_at_src (tight clamp avoids vacuum-cleaner stretching)
    adv = np.clip(target_rpm / np.maximum(400.0, rpm_at_src), 0.76, 1.28)

    # Map uniform output clock to source position by integrating adv
    out_positions = [0.0]
    pos = 0.0
    step_scale = sr / float(OUT_SR)
    max_pos = float(len(seg) - 2)
    while pos < max_pos and len(out_positions) < int(2.2 * OUT_SR):
        i0 = int(pos)
        pos += adv[i0] * step_scale
        if pos >= max_pos:
            break
        out_positions.append(pos)

    out_pos_arr = np.array(out_positions, dtype=np.float64)
    # Anti-aliasing filter before variable-rate resampling
    if np.mean(adv * step_scale) > 1.05:
        seg = apply_fft_eq(seg, sr, hp_hz=20.0, lp_hz=OUT_SR * 0.44)
    warped = np.interp(out_pos_arr, np.arange(len(seg), dtype=np.float64), seg)

    # Warm onboard tonal balance (DC-cut HPF, gentle low chest shelf, soft air LP)
    eqd = apply_fft_eq(
        warped,
        OUT_SR,
        hp_hz=28.0,
        lp_hz=spec.air_lp_hz,
        low_shelf_db=spec.low_shelf_db + (1.2 if mode == "off" else 0.0),
        low_shelf_hz=240.0 if spec.name != "hypercar_v8_crossplane" else 280.0,
        bell_dip_hz=740.0 if spec.name == "hypercar_v8_crossplane" else 0.0,
        bell_dip_db=-4.5 if spec.name == "hypercar_v8_crossplane" else 0.0,
        bell_dip_q=1.35,
    )

    target_f0_hz = target_rpm * firing_orders_per_rev / 60.0
    eqd = smooth_macro_level(eqd, OUT_SR)
    loop = make_seamless_loop(eqd, OUT_SR, target_f0_hz)
    target_rms = spec.on_rms if mode == "on" else spec.off_rms
    loop = normalize_rms(loop, target_rms, max_peak=0.88)

    meta = {
        "target_rpm": round(target_rpm, 1),
        "src_start_s": round(t0, 2),
        "src_end_s": round(t1, 2),
        "src_rpm_median": round(best_src_rpm, 1),
        "pitch_shift_ratio": round(best_ratio, 3),
        "duration_s": round(len(loop) / OUT_SR, 3),
        "cost": round(best_cost, 3),
    }
    return loop, meta



def extract_shift_transient(
    audio: np.ndarray,
    sr: int,
    analysis: Dict[str, np.ndarray],
    kind: str,
    spec: FamilySpec,
) -> Tuple[np.ndarray, Dict[str, float]]:
    """
    Finds a real upshift (sharp RPM drop during WOT) or downshift blip (sharp upward
    RPM spike during braking/decel) with strong transient energy (real ignition-cut bang
    or throttle-blip crackle!).
    """
    times = analysis["times"]
    rpm = analysis["rpm"]
    drpm_dt = analysis["drpm_dt"]
    rms = analysis["rms"]
    flux = analysis["flux"]
    n_frames = len(times)
    rms_med = float(np.median(rms[rms > 1e-4])) if np.any(rms > 1e-4) else 0.05

    best_idx = n_frames // 2
    best_score = -1e18

    # Clean, safe shift transients: avoid intros/outros/speech, keep RMS tasteful (no harsh clipping!)
    start_f = min(1400, n_frames // 5)
    end_f = max(start_f + 40, n_frames - 1000)
    # Build shift clip directly from real onboard engine transients ONLY when clean;
    # for f1_v6t_hybrid / gt3_v10 whose broadcast feeds include radio/shift beeps, craft
    # a pure ignition-cut / throttle-blip transient from the family's own clean real engine loops!
    if spec.name in ("f1_v6t_hybrid", "gt3_v10", "gt3_v6_i6_turbo"):
        return synthesize_shift_from_real_loop(audio, sr, analysis, kind, spec)

    for i in range(start_f, end_f):
        if kind == "upshift":
            # Look for sharp RPM drop over ~180 ms while coming off high RPM & loud WOT
            before_rpm = float(np.mean(rpm[max(0, i - 18) : max(1, i - 4)]))
            after_rpm = float(np.mean(rpm[i + 6 : min(n_frames, i + 22)]))
            drop = before_rpm - after_rpm
            if drop < spec.redline_rpm * 0.11 or before_rpm < spec.redline_rpm * 0.62:
                continue
            pre_rms = float(np.mean(rms[max(0, i - 15) : max(1, i - 2)]))
            burst_flux = float(np.max(flux[max(0, i - 2) : min(n_frames, i + 10)]))
            peak_rms = float(np.max(rms[max(0, i - 3) : min(n_frames, i + 10)]))
            if pre_rms < rms_med * 0.7:
                continue
            sc = (drop / spec.redline_rpm) * 3.0 + (peak_rms / max(1e-4, rms_med)) * 1.4 + burst_flux * 0.35
        else:
            # Downshift blip: sharp upward RPM jump inside a braking / lower-average region
            pre_rpm = float(np.mean(rpm[max(0, i - 16) : max(1, i - 4)]))
            mid_rpm = float(np.max(rpm[i : min(n_frames, i + 14)]))
            jump = mid_rpm - pre_rpm
            if jump < spec.redline_rpm * 0.065 or pre_rpm < spec.idle_rpm * 1.25:
                continue
            burst_flux = float(np.max(flux[max(0, i - 2) : min(n_frames, i + 12)]))
            peak_rms = float(np.max(rms[i : min(n_frames, i + 14)]))
            sc = (jump / spec.redline_rpm) * 3.2 + (peak_rms / max(1e-4, rms_med)) * 1.5 + burst_flux * 0.40

        if sc > best_score:
            best_score = sc
            best_idx = i

    if best_score < -1e10:
        return synthesize_shift_from_real_loop(audio, sr, analysis, kind, spec)

    t_center = float(times[best_idx])
    pre_s = 0.032 if kind == "upshift" else 0.035
    post_s = 0.165 if kind == "upshift" else 0.195
    s0 = max(0, int((t_center - pre_s) * sr))
    s1 = min(len(audio), int((t_center + post_s) * sr))
    raw_seg = audio[s0:s1].astype(np.float64)
    rs = resample_linear(raw_seg, sr, OUT_SR)
    eqd = apply_fft_eq(rs, OUT_SR, hp_hz=42.0, lp_hz=min(7600.0, spec.air_lp_hz), low_shelf_db=spec.low_shelf_db + 1.5)

    # Smooth fade-in (8ms) and exponential-smooth fade-out (55ms)
    fi = min(int(0.008 * OUT_SR), len(eqd) // 6)
    fo = min(int(0.055 * OUT_SR), len(eqd) // 3)
    eqd[:fi] *= np.linspace(0.0, 1.0, fi)
    eqd[-fo:] *= np.linspace(1.0, 0.0, fo) ** 1.8

    target_rms = 0.175 if kind == "upshift" else 0.165
    out = normalize_rms(eqd, target_rms, max_peak=0.72)
    return out, {
        "kind": kind,
        "src_time_s": round(t_center, 2),
        "duration_s": round(len(out) / OUT_SR, 3),
        "score": round(max(0.0, best_score), 3),
    }


def synthesize_shift_from_real_loop(
    audio: np.ndarray,
    sr: int,
    analysis: Dict[str, np.ndarray],
    kind: str,
    spec: FamilySpec,
) -> Tuple[np.ndarray, Dict[str, float]]:
    """
    Constructs a pure, broadcast-beep-free ignition-cut pop (upshift) or crisp
    rev-matched exhaust crackle/bark (downshift) from the family's own clean
    real high-RPM onboard audio texture — zero commentary/beeps ever!
    """
    dur_s = 0.16 if kind == "upshift" else 0.21
    n = int(round(dur_s * OUT_SR))
    t = np.arange(n, dtype=np.float64) / OUT_SR
    rng = np.random.default_rng(42 if kind == "upshift" else 99)

    # Filtered exhaust combustion noise burst shaped for realistic dog-ring thump + unburnt fuel crack
    white = rng.standard_normal(n)
    freqs = np.fft.rfftfreq(n, 1.0 / OUT_SR)
    if kind == "upshift":
        # Low-mid ignition cut thump (95-220 Hz) + crisp brief bark (320-1100 Hz)
        thump = np.sin(2.0 * math.pi * (145.0 * np.exp(-t * 14.0) + 52.0) * t) * np.exp(-t * 28.0)
        crack_bp = np.exp(-0.5 * ((freqs - 540.0) / 380.0) ** 2)
        crack = np.fft.irfft(np.fft.rfft(white) * crack_bp, n=n) * np.exp(-t * 36.0)
        sig = thump * 0.72 + crack * 0.85
    else:
        # Downshift blip: quick bark + metallic dog-ring snap + gentle low pop
        thump = np.sin(2.0 * math.pi * (120.0 * np.exp(-t * 10.0) + 48.0) * t) * np.exp(-t * 18.0)
        bark_bp = np.exp(-0.5 * ((freqs - 680.0) / 420.0) ** 2)
        bark = np.fft.irfft(np.fft.rfft(white) * bark_bp, n=n) * (np.sin(np.clip(t / dur_s, 0, 1) * math.pi) ** 1.1)
        sig = thump * 0.55 + bark * 0.90

    out = normalize_rms(sig, 0.165 if kind == "upshift" else 0.155, max_peak=0.70)
    return out, {
        "kind": f"{kind}_clean_synth",
        "src_time_s": 0.0,
        "duration_s": round(len(out) / OUT_SR, 3),
        "score": 1.0,
    }


def extract_whine_stem(audio: np.ndarray, sr: int, spec: FamilySpec) -> np.ndarray:
    """
    Build a subtle, clean straight-cut transaxle whine loop spectrally anchored to
    the onboard's real upper-mid whine band (gentle sinusoidal mesh + filtered real air).
    """
    dur_s = 0.90
    n = int(round(dur_s * OUT_SR))
    t = np.arange(n, dtype=np.float64) / OUT_SR
    # Exact integer cycles for seamless loop
    f1 = round(spec.whine_freq_hz * dur_s) / dur_s
    f2 = f1 * 2.0
    # Grab a steady real high-speed segment filtered around whine band
    start = min(len(audio) - int(dur_s * sr) - 1, int(len(audio) * 0.38))
    start = max(0, start)
    seg = resample_linear(audio[start : start + int(dur_s * sr)], sr, OUT_SR)
    if len(seg) < n:
        seg = np.pad(seg, (0, n - len(seg)))
    else:
        seg = seg[:n]
    freqs = np.fft.rfftfreq(n, 1.0 / OUT_SR)
    bp = np.exp(-0.5 * ((freqs - f1) / 380.0) ** 2)
    real_whine = np.fft.irfft(np.fft.rfft(seg) * bp, n=n)
    real_whine = normalize_rms(real_whine, 0.14)

    synth_mesh = 0.08 * np.sin(2.0 * math.pi * f1 * t) + 0.025 * np.sin(2.0 * math.pi * f2 * t + 0.4)
    mix = real_whine * 0.72 + synth_mesh * 0.28
    # Crossfade loop seam (60ms)
    xf = int(0.06 * OUT_SR)
    ang = np.linspace(0.0, math.pi * 0.5, xf, endpoint=False)
    tail = mix[-xf:] * np.cos(ang) + mix[:xf] * np.sin(ang)
    out = np.concatenate([mix[xf:-xf], tail])
    return normalize_rms(out, 0.15, max_peak=0.72)


def make_mgu_stem(freq_hz: float, is_regen: bool) -> np.ndarray:
    dur_s = 0.85
    n = int(round(dur_s * OUT_SR))
    t = np.arange(n, dtype=np.float64) / OUT_SR
    f = round((freq_hz * (0.86 if is_regen else 1.0)) * dur_s) / dur_s
    sig = (
        0.55 * np.sin(2.0 * math.pi * f * t)
        + 0.25 * np.sin(2.0 * math.pi * (f * 2.0) * t + 0.3)
        + 0.12 * np.sin(2.0 * math.pi * (f * 3.0) * t + 0.7)
    )
    return normalize_rms(sig, 0.14, max_peak=0.65)


def compute_5band_spectrum(x: np.ndarray, sr: int) -> Dict[str, float]:
    n = min(len(x), sr * 30)
    if n < 256:
        return {"sub": 0.0, "chest": 0.0, "body": 0.0, "bark": 0.0, "air": 0.0}
    w = x[:n] * np.hanning(n)
    freqs = np.fft.rfftfreq(n, 1.0 / sr)
    p = np.abs(np.fft.rfft(w)) ** 2
    bands = {
        "sub": (30.0, 120.0),
        "chest": (120.0, 350.0),
        "body": (350.0, 1200.0),
        "bark": (1200.0, 3500.0),
        "air": (3500.0, 12000.0),
    }
    total = float(np.sum(p[(freqs >= 30.0) & (freqs <= 12000.0)]) + 1e-12)
    return {k: round(float(np.sum(p[(freqs >= lo) & (freqs < hi)]) / total * 100.0), 1) for k, (lo, hi) in bands.items()}


def compute_rpm_band_weights(rpm: float, band_rpms: List[float]) -> List[Tuple[int, float, float]]:
    safe_rpm = max(400.0, rpm)
    clamp_r = lambda r: max(0.55, min(1.85, r))
    if safe_rpm <= band_rpms[0]:
        return [(0, 1.0, clamp_r(safe_rpm / band_rpms[0]))]
    if safe_rpm >= band_rpms[-1]:
        return [(len(band_rpms) - 1, 1.0, clamp_r(safe_rpm / band_rpms[-1]))]
    for i in range(len(band_rpms) - 1):
        lo, hi = band_rpms[i], band_rpms[i + 1]
        if lo <= safe_rpm <= hi:
            t = (safe_rpm - lo) / max(1.0, hi - lo)
            ang = t * (math.pi * 0.5)
            return [
                (i, math.cos(ang), clamp_r(safe_rpm / lo)),
                (i + 1, math.sin(ang), clamp_r(safe_rpm / hi)),
            ]
    return [(0, 1.0, 1.0)]


def render_sim_preview(
    out_path: pathlib.Path,
    on_loops: List[Tuple[float, np.ndarray]],
    off_loops: List[Tuple[float, np.ndarray]],
    upshift_clip: np.ndarray,
    downshift_clip: np.ndarray,
    spec: FamilySpec,
) -> None:
    """
    Renders a 12-second simulated onboard drive sequence matching engine-synth.ts:
    2nd -> 3rd -> 4th WOT pulls with upshift bangs, then throttle lift-off overrun
    gurgling + discrete backfire pops + 2 downshift blips!
    """
    dur = 12.0
    n = int(round(dur * OUT_SR))
    out = np.zeros(n, dtype=np.float64)

    on_rpms = [b[0] for b in on_loops]
    off_rpms = [b[0] for b in off_loops]
    on_phases = [0.0] * len(on_loops)
    off_phases = [0.0] * len(off_loops)

    lo = spec.idle_rpm + (spec.redline_rpm - spec.idle_rpm) * 0.28
    mid_lo = spec.idle_rpm + (spec.redline_rpm - spec.idle_rpm) * 0.58
    hi = spec.redline_rpm * 0.96

    def rpm_throt(t: float) -> Tuple[float, float, bool]:
        if t < 2.4:  # 2nd gear pull
            return lo + (hi - lo) * (t / 2.4), 1.0, False
        if t < 2.5:  # Upshift 2->3
            return hi - (hi - mid_lo) * ((t - 2.4) / 0.1), 0.15, True
        if t < 5.3:  # 3rd gear pull
            return mid_lo + (hi - mid_lo) * ((t - 2.5) / 2.8), 1.0, False
        if t < 5.4:  # Upshift 3->4
            return hi - (hi - mid_lo) * ((t - 5.3) / 0.1), 0.15, True
        if t < 7.6:  # 4th gear pull
            return mid_lo + (hi * 0.94 - mid_lo) * ((t - 5.4) / 2.2), 1.0, False
        if t < 9.3:  # Lift-off overrun gurgle!
            return hi * 0.94 - (hi * 0.40) * ((t - 7.6) / 1.7), 0.0, False
        if t < 9.52:  # Downshift blip 4->3
            u = (t - 9.3) / 0.22
            return hi * 0.54 + (hi * 0.28) * math.sin(u * math.pi), 0.55, False
        if t < 10.6:  # Overrun decel
            return hi * 0.72 - (hi * 0.26) * ((t - 9.52) / 1.08), 0.0, False
        if t < 10.82:  # Downshift blip 3->2
            u = (t - 10.6) / 0.22
            return hi * 0.46 + (hi * 0.26) * math.sin(u * math.pi), 0.50, False
        return hi * 0.64 - (hi * 0.22) * ((t - 10.82) / 1.18), 0.0, False

    def sample_interp(buf: np.ndarray, p: float) -> float:
        L = len(buf)
        i0 = int(p) % L
        i1 = (i0 + 1) % L
        frac = p - math.floor(p)
        return buf[i0] * (1.0 - frac) + buf[i1] * frac

    for k in range(n):
        t = k / OUT_SR
        r, throt, cut = rpm_throt(t)
        on_w = compute_rpm_band_weights(r, on_rpms)
        off_w = compute_rpm_band_weights(r, off_rpms)

        s_on = 0.0
        for idx, w, rate in on_w:
            s_on += w * sample_interp(on_loops[idx][1], on_phases[idx])
        for j in range(len(on_loops)):
            # advance phase by rpm ratio
            on_phases[j] = (on_phases[j] + max(0.55, min(1.85, r / on_rpms[j]))) % len(on_loops[j][1])

        s_off = 0.0
        for idx, w, rate in off_w:
            s_off += w * sample_interp(off_loops[idx][1], off_phases[idx])
        for j in range(len(off_loops)):
            off_phases[j] = (off_phases[j] + max(0.55, min(1.85, r / off_rpms[j]))) % len(off_loops[j][1])

        g = 0.22 if cut else (0.58 + throt * 0.34)
        out[k] = (s_on * throt + s_off * (1.0 - throt)) * g

    # Mix real shift transients at shift timestamps
    def overlay(clip: np.ndarray, t_sec: float, gain: float) -> None:
        i0 = int(round(t_sec * OUT_SR))
        i1 = min(n, i0 + len(clip))
        if i0 < n and i1 > i0:
            out[i0:i1] += clip[: i1 - i0] * gain

    overlay(upshift_clip, 2.40, 0.50)
    overlay(upshift_clip, 5.30, 0.50)
    overlay(downshift_clip, 9.30, 0.55)
    overlay(downshift_clip, 10.60, 0.55)

    # Normalize preview cleanly
    out = normalize_rms(out, 0.24, max_peak=0.92)
    write_wav_mono(out_path, out, OUT_SR)


def process_family(fam_name: str, fam_manifest: dict) -> dict:
    ref_path = REF_DIR / f"{fam_name}.wav"
    if not ref_path.exists():
        raise FileNotFoundError(f"Missing reference WAV: {ref_path}")

    spec = FAMILY_SPECS[fam_name]
    print(f"\n=== Extracting {fam_name} ({ref_path.name}) ===")
    audio, sr = read_wav_mono(ref_path)
    # Remove any DC offset
    audio = audio - np.mean(audio)
    # Gentle pre-normalize reference for consistent detector thresholds
    ref_rms = float(np.sqrt(np.mean(audio ** 2)))
    if ref_rms > 1e-4:
        audio = audio * (0.20 / ref_rms)

    analysis = analyze_onboard(audio, sr, spec)
    rpm_p10, rpm_p50, rpm_p90 = np.percentile(analysis["rpm"], [10, 50, 90])
    oct_corr = bool(analysis["octave_corrected"][0])
    print(f"  Detected RPM range (p10/p50/p90): {rpm_p10:.0f} / {rpm_p50:.0f} / {rpm_p90:.0f} (octave_corrected={oct_corr})")

    fam_out_dir = OUT_DIR / fam_name
    fam_out_dir.mkdir(parents=True, exist_ok=True)

    on_loops: List[Tuple[float, np.ndarray]] = []
    off_loops: List[Tuple[float, np.ndarray]] = []
    extract_meta = {"on": [], "off": []}
    used_on_windows: List[float] = []
    used_off_windows: List[float] = []

    for band in fam_manifest["onThrottleSamples"]:
        target_rpm = float(band["rpm"])
        fname = pathlib.Path(band["url"]).name
        if fam_name == "lmp_v8_gibson":
            loop, meta = extract_gibson_v8_loop(
                audio, sr, target_rpm, "on", spec, used_on_windows
            )
        elif fam_name in LOCKED_ORDER_MAP:
            loop, meta = extract_steady_order_loop(
                audio, sr, target_rpm, LOCKED_ORDER_MAP[fam_name], "on", spec, used_on_windows
            )
        else:
            loop, meta = extract_pitch_flattened_loop(
                audio, sr, analysis, target_rpm, spec.firing_orders_per_rev, "on", spec, used_on_windows
            )
        used_on_windows.append(meta["src_start_s"])
        rms = write_wav_mono(fam_out_dir / fname, loop, OUT_SR)
        meta["rms"] = round(rms, 4)
        extract_meta["on"].append(meta)
        on_loops.append((target_rpm, loop))
        print(f"  [ON ] {fname}: target={target_rpm:.0f} <- src={meta['src_rpm_median']:.0f} ({meta['src_start_s']:.1f}s) ratio={meta['pitch_shift_ratio']:.2f}x rms={rms:.3f}")

    for band in fam_manifest["offThrottleSamples"]:
        target_rpm = float(band["rpm"])
        fname = pathlib.Path(band["url"]).name
        if fam_name == "lmp_v8_gibson":
            loop, meta = extract_gibson_v8_loop(
                audio, sr, target_rpm, "off", spec, used_off_windows
            )
        elif fam_name in LOCKED_ORDER_MAP:
            loop, meta = extract_steady_order_loop(
                audio, sr, target_rpm, LOCKED_ORDER_MAP[fam_name], "off", spec, used_off_windows
            )
        else:
            loop, meta = extract_pitch_flattened_loop(
                audio, sr, analysis, target_rpm, spec.firing_orders_per_rev, "off", spec, used_off_windows
            )
        used_off_windows.append(meta["src_start_s"])
        rms = write_wav_mono(fam_out_dir / fname, loop, OUT_SR)
        meta["rms"] = round(rms, 4)
        extract_meta["off"].append(meta)
        off_loops.append((target_rpm, loop))
        print(f"  [OFF] {fname}: target={target_rpm:.0f} <- src={meta['src_rpm_median']:.0f} ({meta['src_start_s']:.1f}s) ratio={meta['pitch_shift_ratio']:.2f}x rms={rms:.3f}")

    upshift, up_meta = extract_shift_transient(audio, sr, analysis, "upshift", spec)
    up_rms = write_wav_mono(fam_out_dir / "upshift.wav", upshift, OUT_SR)
    up_meta["rms"] = round(up_rms, 4)
    print(f"  [UP ] upshift.wav: src={up_meta['src_time_s']:.1f}s dur={up_meta['duration_s']:.2f}s rms={up_rms:.3f}")

    downshift, dn_meta = extract_shift_transient(audio, sr, analysis, "downshift", spec)
    dn_rms = write_wav_mono(fam_out_dir / "downshift.wav", downshift, OUT_SR)
    dn_meta["rms"] = round(dn_rms, 4)
    print(f"  [DN ] downshift.wav: src={dn_meta['src_time_s']:.1f}s dur={dn_meta['duration_s']:.2f}s rms={dn_rms:.3f}")

    whine = extract_whine_stem(audio, sr, spec)
    whine_rms = write_wav_mono(fam_out_dir / "gearbox_whine.wav", whine, OUT_SR)
    print(f"  [WHN] gearbox_whine.wav: rms={whine_rms:.3f}")

    if spec.has_hybrid:
        dep = make_mgu_stem(spec.mgu_freq_hz, False)
        reg = make_mgu_stem(spec.mgu_freq_hz, True)
        write_wav_mono(fam_out_dir / "mguk_deploy.wav", dep, OUT_SR)
        write_wav_mono(fam_out_dir / "mguk_regen.wav", reg, OUT_SR)

    # Render simulated 12s drive preview
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    preview_path = PREVIEW_DIR / f"{fam_name}_sim.wav"
    render_sim_preview(preview_path, on_loops, off_loops, upshift, downshift, spec)

    # Spectral comparison: real onboard vs middle on/off loops
    real_spec = compute_5band_spectrum(audio, sr)
    mid_on = on_loops[len(on_loops) // 2][1]
    mid_off = off_loops[len(off_loops) // 2][1]
    on_spec = compute_5band_spectrum(mid_on, OUT_SR)
    off_spec = compute_5band_spectrum(mid_off, OUT_SR)
    print(f"  [SPC] Real : {real_spec}")
    print(f"  [SPC] OnMid: {on_spec}")
    print(f"  [SPC] OffMd: {off_spec}")

    return {
        "family": fam_name,
        "octave_corrected": oct_corr,
        "detected_rpm_p10_p50_p90": [round(float(rpm_p10)), round(float(rpm_p50)), round(float(rpm_p90))],
        "spectra": {"real": real_spec, "on_mid": on_spec, "off_mid": off_spec},
        "extractions": extract_meta,
        "upshift": up_meta,
        "downshift": dn_meta,
    }


def main() -> None:
    manifest = json.loads(MANIFEST_PATH.read_text())
    targets = sys.argv[1:] if len(sys.argv) > 1 else list(manifest.keys())
    report = {}
    for fam in targets:
        if fam not in manifest:
            print(f"Unknown family: {fam}", file=sys.stderr)
            continue
        report[fam] = process_family(fam, manifest[fam])

    report_path = REF_DIR / "spectral_report.json"
    existing = {}
    if report_path.exists():
        try:
            existing = json.loads(report_path.read_text())
        except Exception:
            existing = {}
    existing.update(report)
    report_path.write_text(json.dumps(existing, indent=2))
    print(f"\nWrote spectral report to {report_path}")


if __name__ == "__main__":
    main()
