#!/usr/bin/env python3
"""
Pure-stdlib idle & low-RPM engine WAV loop stabilizer.
Eliminates slow cycloidal amplitude swells ("wah-wah"), mid-loop pitch drifts,
and loop-seam dips across all 10 engine audio families while preserving exact
mean RMS loudness, sample rate, channel count, and fast firing-pulse texture.
"""
import glob
import math
import os
import struct
import wave


def read_wav_mono(path):
    with wave.open(path, "rb") as w:
        sr = w.getframerate()
        n = w.getnframes()
        ch = w.getnchannels()
        sw = w.getsampwidth()
        raw = w.readframes(n)
    if sw != 2:
        raise ValueError(f"Unsupported sample width {sw} in {path}")
    vals = struct.unpack("<" + str(n * ch) + "h", raw)
    if ch == 1:
        mono = [v / 32768.0 for v in vals]
    else:
        mono = [sum(vals[i : i + ch]) / (ch * 32768.0) for i in range(0, len(vals), ch)]
    return mono, sr, ch


def write_wav_mono_or_stereo(path, mono, sr, ch):
    peak = max(abs(x) for x in mono) or 1.0
    scale = 32767.0 * (min(1.0, 0.96 / peak))
    out = [max(-32767, min(32767, int(round(x * scale)))) for x in mono]
    if ch == 1:
        packed = struct.pack("<" + str(len(out)) + "h", *out)
    else:
        inter = []
        for v in out:
            for _ in range(ch):
                inter.append(v)
        packed = struct.pack("<" + str(len(inter)) + "h", *inter)
    with wave.open(path, "wb") as w:
        w.setnchannels(ch)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(packed)


def block_metrics(mono, sr, block_sec=0.08):
    blk = max(128, int(sr * block_sec))
    rms = []
    for i in range(0, max(1, len(mono) - blk + 1), blk):
        seg = mono[i : i + blk]
        rms.append(math.sqrt(sum(x * x for x in seg) / len(seg) + 1e-12))
    if not rms:
        return 1.0, 0.0, 0.0
    mean_r = sum(rms) / len(rms)
    cv = math.sqrt(sum((r - mean_r) ** 2 for r in rms) / len(rms)) / max(1e-8, mean_r)
    mm = max(rms) / max(1e-8, min(rms))
    return mm, cv, mean_r


def find_best_steady_subwindow(mono, sr, win_sec=0.42):
    """Selects the steadiest contiguous sub-window by autocorrelation pitch/energy stability."""
    n = len(mono)
    win = int(sr * win_sec)
    if n <= win + 128:
        return mono
    # Measure 100ms block energy and simple zero-crossing / lag stability
    step = max(256, int(sr * 0.04))
    best_score = 1e18
    best_start = 0
    for start in range(0, n - win, step):
        seg = mono[start : start + win]
        mm, cv, mean_r = block_metrics(seg, sr, 0.07)
        if mean_r < 1e-4:
            continue
        # Also compare first-half vs second-half energy and zero-crossing rate
        mid = win // 2
        zc1 = sum(1 for k in range(1, mid) if (seg[k - 1] < 0 <= seg[k]))
        zc2 = sum(1 for k in range(mid + 1, win) if (seg[k - 1] < 0 <= seg[k]))
        zc_diff = abs(zc1 - zc2) / max(1.0, (zc1 + zc2) * 0.5)
        score = cv * 4.0 + (mm - 1.0) * 1.5 + zc_diff * 3.0
        if score < best_score:
            best_score = score
            best_start = start
    return mono[best_start : best_start + win]


def phase_aligned_loop(mono, sr, xfade_sec=0.12):
    """Finds the best phase-aligned wraparound point and applies a constant-power crossfade."""
    n = len(mono)
    xf = min(int(sr * xfade_sec), n // 4)
    if xf < 64:
        return mono
    search = min(int(sr * 0.025), n // 6)
    head = mono[:xf]
    head_e = math.sqrt(sum(x * x for x in head) + 1e-12)

    best_off = 0
    best_corr = -1e18
    base_end = n - xf
    # Downsample correlation by 2 for speed
    for off in range(-search, 1):
        cand_start = base_end + off
        if cand_start < xf + 64 or cand_start + xf > n:
            continue
        tail = mono[cand_start : cand_start + xf]
        dot = sum(head[k] * tail[k] for k in range(0, xf, 2))
        tail_e = math.sqrt(sum(tail[k] * tail[k] for k in range(0, xf, 2)) + 1e-12)
        corr = dot / max(1e-12, head_e * tail_e * 0.7071)
        if corr > best_corr:
            best_corr = corr
            best_off = off

    L = base_end + best_off
    body = list(mono[xf:L])
    xf_out = []
    tail = mono[L : L + xf]
    for k in range(xf):
        t = k / max(1, xf - 1)
        a = math.cos(t * math.pi * 0.5)
        b = math.sin(t * math.pi * 0.5)
        xf_out.append(tail[k] * a + head[k] * b)
    # Place crossfade right at the end so loop connects seamlessly into body[0]
    return body + xf_out


def zero_phase_rms_level(mono, sr, smooth_sec=0.095):
    """Divides out slow < 4 Hz RMS swells while preserving fast cylinder firing transients."""
    n = len(mono)
    half = max(64, int(sr * smooth_sec * 0.5))
    # Prefix sum of squares for O(n) exact box-RMS
    prefix = [0.0] * (n + 1)
    for i, x in enumerate(mono):
        prefix[i + 1] = prefix[i] + x * x

    # Circular wraparound window so loop seam has zero edge distortion
    env = [0.0] * n
    win_len = 2 * half + 1
    for i in range(n):
        a = i - half
        b = i + half + 1
        if a >= 0 and b <= n:
            ss = prefix[b] - prefix[a]
        elif a < 0:
            ss = (prefix[n] - prefix[n + a]) + prefix[b]
        else:
            ss = (prefix[n] - prefix[a]) + prefix[b - n]
        env[i] = math.sqrt(ss / win_len + 1e-12)

    target = sum(env) / max(1, n)
    out = [0.0] * n
    for i, x in enumerate(mono):
        gain = target / max(1e-6, env[i])
        if gain < 0.65:
            gain = 0.65
        elif gain > 1.55:
            gain = 1.55
        out[i] = x * gain
    return out


def stabilize_file(path, force_steady_window=False):
    mono, sr, ch = read_wav_mono(path)
    mm_b, cv_b, rms_b = block_metrics(mono, sr, 0.08)

    # Check if already super steady
    if not force_steady_window and mm_b <= 1.12 and cv_b <= 0.032:
        return mm_b, cv_b, mm_b, cv_b, False

    work = mono
    if force_steady_window and len(mono) > int(sr * 0.65) and (mm_b > 1.25 or cv_b > 0.065):
        sub = find_best_steady_subwindow(mono, sr, 0.45)
        # Double sub-window via phase-aligned crossfade to keep >= 0.80s loop duration
        lo = phase_aligned_loop(sub, sr, 0.08)
        work = lo + lo

    # Two light passes of circular zero-phase RMS leveling + phase-aligned loop seam
    leveled = zero_phase_rms_level(work, sr, 0.095)
    looped = phase_aligned_loop(leveled, sr, 0.11)
    looped = zero_phase_rms_level(looped, sr, 0.085)

    # Match original exact mean RMS loudness
    _, _, rms_cur = block_metrics(looped, sr, 0.08)
    if rms_cur > 1e-6:
        g = rms_b / rms_cur
        looped = [x * g for x in looped]

    write_wav_mono_or_stereo(path, looped, sr, ch)
    mm_a, cv_a, _ = block_metrics(looped, sr, 0.08)
    return mm_b, cv_b, mm_a, cv_a, True


def main():
    base = "public/assets/audio"
    targets = []
    for fam in sorted(os.listdir(base)):
        fdir = os.path.join(base, fam)
        if not os.path.isdir(fdir):
            continue
        for fn in sorted(os.listdir(fdir)):
            if fn.endswith(".wav") and (fn.startswith("on_") or fn.startswith("off_") or fn == "gearbox_whine.wav"):
                targets.append((fam, fn, os.path.join(fdir, fn)))

    print(f"Scanning {len(targets)} audio WAV loops...")
    changed = 0
    for fam, fn, path in targets:
        is_idle = fn in ("off_01.wav", "on_01.wav")
        mm_b, cv_b, mm_a, cv_a, did = stabilize_file(path, force_steady_window=is_idle)
        if did:
            changed += 1
            mark = "IDLE" if is_idle else "BAND"
            print(f"  [{mark}] {fam}/{fn:10s} rmsMM {mm_b:.2f} -> {mm_a:.2f} | cv {cv_b:.3f} -> {cv_a:.3f}")
        if is_idle and mm_a > 1.18:
            print(f"  WARN: {fam}/{fn} still rmsMM={mm_a:.2f}")
    print(f"Stabilized {changed}/{len(targets)} WAV loops.")


if __name__ == "__main__":
    main()
