"""Extract playback stems from the local flat-six onboard. No generated tones."""
import numpy as np
from build_phase_locked_loops import REF_DIR, read_wav_mono

RATE = 24000


def smooth(x, n):
    p = np.pad(x, n, mode='reflect')
    s = np.cumsum(np.r_[0, p])
    return (s[2*n+1:] - s[:-2*n-1])/(2*n+1)


def equalize(y, target, ms=38):
    rms = np.sqrt(np.maximum(1e-9, smooth(y*y, int(ms*RATE/2000))))
    return y * target / np.maximum(rms, np.median(rms)*.45)


def flatten(x, sr, start, end, guides, reference):
    # Follow the measured spectral ridge, then use its unwrapped phase
    # as a resampling clock. Keep the full recorded waveform.
    y = x[round(start*sr):round(end*sr)]
    t = start + np.arange(len(y))/sr
    guide = np.interp(t, *zip(*guides))
    cycles = np.cumsum(guide)/sr
    base = y*np.exp(-2j*np.pi*cycles)
    for _ in range(3):
        base = smooth(base, round(.010*sr))
    clock = cycles + np.unwrap(np.angle(base))/(2*np.pi)
    rate = smooth(np.gradient(clock)*sr, round(.018*sr))
    fixed = np.cumsum(np.clip(rate, guide-12, guide+12))/sr
    phase = np.arange(int(fixed[-1]*RATE/reference))*reference/RATE
    return np.interp(phase, fixed, y)


def stems():
    x, sr = read_wav_mono(REF_DIR/'gt3_flat6.wav')
    engine = flatten(x,sr,143.75,149.4,[(143.75,394),(144.6,408),(146,420),(147.5,430),(149.4,435)],400)
    f = np.fft.rfftfreq(len(engine),1/RATE)
    eq = np.clip((f-40)/60,0,1)*np.clip((9600-f)/1500,0,1)
    # Remove the two road-speed peaks before mixing the independent whine.
    for hz in [1116,2232]:
        eq *= np.clip((abs(f-hz)-34)/32,0,1)
    engine = np.fft.irfft(np.fft.rfft(engine)*eq,n=len(engine))[2400:-2400]
    # Level the firing band and surrounding texture separately to avoid swells.
    f = np.fft.rfftfreq(len(engine),1/RATE)
    body = np.fft.irfft(np.fft.rfft(engine)*np.exp(-.5*((f-400)/24)**2),n=len(engine))
    engine = equalize(body,.107) + equalize(engine-body,.119)
    whine = flatten(x,sr,87.05,89.75,[(87.05,1208),(88.2,1230),(89.45,1248),(89.75,1245)],1200)
    f = np.fft.rfftfreq(len(whine),1/RATE)
    spectrum = np.fft.rfft(whine)
    def band(hz, target):
        y = np.fft.irfft(spectrum*np.exp(-.5*((f-hz)/19)**2),n=len(whine))
        return equalize(y,target,20)
    whine = (band(1200,.133)+band(2400,.058))[2400:-2400]

    def shift(t, duration, highpass):
        # Actual engagement and braking blip, with short handles.
        raw = x[round(t*sr):round((t+duration)*sr)]
        y = np.interp(np.arange(round(duration*RATE))*sr/RATE,np.arange(len(raw)),raw)
        f = np.fft.rfftfreq(len(y),1/RATE)
        y = np.fft.irfft(np.fft.rfft(y)*np.clip((f-highpass)/250,0,1)*(1+.6*np.clip(f/2500,0,1)),n=len(y))
        y[:72] *= np.linspace(0,1,72)
        y[-960:] *= np.linspace(1,0,960)
        return y*.83/max(abs(y))
    return [engine,whine,shift(116.246,.090,650),shift(91.055,.150,250)]
