"""Full-band Porsche prototype. Keep combustion harmonics and source phase."""
from porsche_pull import stems
import json
import struct
import numpy as np
from build_phase_locked_loops import (ROOT, REF_DIR, FAMILY_SPECS, read_wav_mono,
                                     viterbi_track_rpm)

ID = 'porsche_911_rsr_19_992'
RATE, SIZE = 24000, 3456


def extract(path):
    x, sr = read_wav_mono(path)
    rpm, rms, score, win, hop = viterbi_track_rpm(x, sr, FAMILY_SPECS['gt3_flat6'])
    times = (np.arange(len(rpm))*hop+win/2)/sr
    result = []
    for i in range(22, len(times)-22, 9):
        t = times[i]
        # Ignore the quiet intro and launch transients in the local family take.
        if path.stem == 'gt3_flat6' and (t < 21.6 or 27.4 < t < 28.5):
            continue
        sl = slice(i-15,i+16)
        ref = np.median(rpm[sl])
        if np.std(rpm[sl])/ref > .055 or np.std(rms[sl])/np.mean(rms[sl]) > .22:
            continue
        if np.mean(score[sl]) < 2 or ref < 1950:
            continue
        start = round(sr*(t-.092))
        seg = x[start:start+round(sr*.184)]
        hz = np.fft.rfftfreq(len(seg),1/sr)
        spec = np.fft.rfft(seg)
        # Remove DC, subsonic vibration and energy above the downsample passband.
        clean = np.fft.irfft(spec*np.clip((hz-38)/35,0,1)*np.clip((10100-hz)/1200,0,1),n=len(seg))
        # Refine the firing peak in three overlapping windows. Phase is still
        # taken from the actual recording, including irregular combustion.
        n = int(.082*sr)
        fftHz = np.fft.rfftfreq(32768,1/sr)
        near = np.where(abs(fftHz-ref/20)<max(8,ref*.003))[0]
        peaks = []
        for center in [.05,.092,.134]:
            j = round(center*sr)-n//2
            mag = abs(np.fft.rfft(clean[j:j+n]*np.hanning(n),32768))
            k = near[np.argmax(mag[near])]
            peaks.append(fftHz[k])
        f = np.median(peaks)
        if np.ptp(peaks) > .065*f: continue
        pos = np.arange(len(clean))/sr-.092
        phase = np.cumsum(np.interp(pos,[-.042,0,.042],peaks))/sr
        phase -= phase[round(.092*sr)]
        y = np.interp((np.arange(SIZE)-SIZE/2)*f/RATE,phase,clean)
        level = np.sqrt(np.mean(y*y))
        if level < .005 or np.max(abs(y)) > 5.6*level: continue
        # Reject weak / octave-confused estimates. Reduce competing gearbox
        # and wind peaks by retaining more of the actual firing band.
        bins = np.fft.rfftfreq(SIZE,1/RATE)
        spectrum = np.fft.rfft(y)
        focus = np.exp(-.5*((bins-f)/16)**2)
        fraction = np.linalg.norm(spectrum*focus)/np.linalg.norm(spectrum)
        if fraction < .18: continue
        emphasis = np.clip(.56/fraction,1,2.5)
        y = np.fft.irfft(spectrum*(1+(emphasis-1)*focus),n=SIZE)
        level = np.sqrt(np.mean(y*y))
        # Slope and recorded energy are only proxies without throttle telemetry.
        slope = (peaks[-1]-peaks[0])/f
        load = np.clip(.48+10*slope+.26*np.log(level/.18),0,1)
        if '_coast' in path.stem: load = 0
        if '_power' in path.stem: load = 1
        result.append((round(f*20),round(load*255),t,np.round(y*5300/level).astype('<i2')))
    return result


def main():
    sources = sorted(REF_DIR.glob(ID+'-*.wav')) or [REF_DIR/'gt3_flat6.wav']
    data = [row for path in sources for row in extract(path)]
    # Disjoint source windows; bound download size in densely sampled bands.
    groups = {}
    last = -1
    for row in data:
        if last <= row[2] < last+.15: continue
        groups.setdefault(row[0]//500, []).append(row)
        last = row[2]
    data = [rows[i] for rows in groups.values()
            for i in np.linspace(0,len(rows)-1,min(32,len(rows)),dtype=int)]
    data.sort(key=lambda row: row[0])
    if len(data)<20: raise ValueError('Insufficient Porsche recordings')
    # Retain the original idle selection only. Driven RPMs use the continuous pull.
    data = [row for row in data if row[0]<3600]
    tracks = stems()
    dest = ROOT/'public/assets/audio/grains'/f'{ID}.bin'
    with dest.open('wb') as out:
        out.write(struct.pack('<4sIII',b'GRN3',RATE,SIZE,len(data)))
        for rpm,load,_,pcm in data:
            out.write(struct.pack('<HBB',rpm,load,0))
            out.write(pcm.tobytes())
        for track in tracks:
            out.write(struct.pack('<I',len(track)))
            out.write(np.round(np.clip(track,-1,1)*32767).astype('<i2').tobytes())
    index = ROOT/'src/common/grain-banks.json'
    banks = json.loads(index.read_text())
    banks[ID] = [row[0] for row in data]
    index.write_text(json.dumps(banks, sort_keys=True, indent=2)+'\n')
    print(len(data),data[0][:3],data[-1][:3])
    print(np.histogram([row[0] for row in data],np.arange(1750,9751,500)))

if __name__=='__main__':
    main()
