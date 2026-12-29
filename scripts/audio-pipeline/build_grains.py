"""Build non-looping, crank-normalized onboard texture banks from local WAVs."""
from dataclasses import replace
import json
import sys
import struct
import numpy as np
from build_phase_locked_loops import ROOT, REF_DIR, FAMILY_SPECS, read_wav_mono, viterbi_track_rpm

OUT = ROOT / 'scratch/legacy-grains'
RATE = 24000
SIZE = 3456  # 144 ms, including the crossfade handles


def extract(path, spec):
    x, sr = read_wav_mono(path)
    rpm, rms, score, win, hop = viterbi_track_rpm(x, sr, spec)
    time = (np.arange(len(rpm))*hop + win/2) / sr
    width = int(np.ceil(.085*sr/hop))
    quality_floor = np.percentile(score, 25)
    candidates = {}
    for i in range(width, len(time)-width, 4):
        sl = slice(i-width, i+width+1)
        r = float(np.median(rpm[sl]))
        drift = np.ptp(rpm[sl])/r
        variation = np.std(rms[sl]) / max(np.mean(rms[sl]), 1e-8)
        # Reject tracker saturation, gear changes, swells and weak pitch evidence.
        if (drift > .05 or variation > .18 or np.mean(score[sl]) < quality_floor
                or r <= spec.track_min_rpm*1.01 or r >= spec.track_max_rpm*.99):
            continue
        key = round(np.log(r)/np.log(1.08))
        candidates.setdefault(key, []).append((drift+variation, i, r))
    selected = []
    for rank in range(12):
        for key in sorted(candidates):
            for _, i, r in sorted(candidates[key]):
                if all(abs(i-j)*hop/sr > .18 for j, _ in selected):
                    selected.append((i, r))
                    break
    for i, r in sorted(selected, key=lambda pair: pair[1]):
        sl = slice(i-width, i+width+1)
        # Invert integrated crank angle to remove the donor's acceleration.
        phase = np.cumsum(rpm[sl])*hop/(sr*r)
        t = np.interp((np.arange(SIZE)-SIZE/2)/RATE, phase-phase[width], time[sl])
        start = int(time[i]*sr)-int(sr*.09)
        raw = x[start:start+int(sr*.18)]
        # Band-limit before downsampling. Remove engine orders so the live
        # crank owns pitch and overlapping grains cannot beat against it.
        hz = np.fft.rfftfreq(len(raw), 1/sr)
        filtered = np.fft.irfft(np.fft.rfft(raw)*np.clip((10500-hz)/1000,0,1), n=len(raw))
        y = np.interp(t*sr-start, np.arange(len(raw)), filtered)
        hz = np.fft.rfftfreq(SIZE, 1/RATE)
        orders = hz/(r/120)
        notch = np.clip((abs(orders-np.round(orders))-.08)/.18,0,1)
        y = np.fft.irfft(np.fft.rfft(y)*notch*np.clip((hz-300)/400,0,1), n=SIZE)
        level = np.sqrt(np.mean(y*y))
        if level < 1e-7 or np.max(abs(y)) > 7*level:
            continue
        yield round(r), np.round(y*(4500/level)).astype('<i2')


def main():
    OUT.mkdir(exist_ok=True, parents=True)
    coverage = {}
    # Optional arguments e.g. car_id=gt3_flat6 use that car's own WAV and
    # the named family's pitch tracker. Multiple takes may use car_id-*.wav.
    sources = dict(arg.split('=',1) for arg in sys.argv[1:]) or {k:k for k in FAMILY_SPECS}
    for name, family in sources.items():
        if name == 'porsche_911_rsr_19_992':
            raise ValueError('Use build_porsche.py for full-band recordings')
        spec = FAMILY_SPECS.get(family)
        if family == 'v12':
            spec = replace(FAMILY_SPECS['gt3_v10'], orders=6., harms=(1., 2., 3., .5),
                           h_weights=(1., .8, .45, .35), track_min_rpm=1800, track_max_rpm=10500)
        if not spec or not name.replace('_', '').isalnum():
            raise ValueError('Invalid vehicle or tracker '+name)
        paths = [REF_DIR / (name+'.wav'), *sorted(REF_DIR.glob(name+'-*.wav'))]
        grains = sorted((g for p in paths if p.exists() for g in extract(p, spec)),key=lambda g:g[0])
        if not grains:
            raise ValueError('No usable onboard grains for '+name)
        with (OUT / (name+'.bin')).open('wb') as f:
            f.write(struct.pack('<4sIII', b'GRN1', RATE, SIZE, len(grains)))
            for rpm, pcm in grains:
                f.write(struct.pack('<I',rpm))
                f.write(pcm.tobytes())
        coverage[name] = [r for r,_ in grains]
        print(name,len(grains),grains[0][0],grains[-1][0],flush=True)
    index = OUT / 'grain-banks.json'
    existing = json.loads(index.read_text()) if index.exists() else {}
    index.write_text(json.dumps({**existing, **coverage},sort_keys=True,indent=2)+'\n')


if __name__ == '__main__':
    main()
