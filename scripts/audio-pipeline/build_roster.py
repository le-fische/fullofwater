"""Build full-waveform GRN3 family banks from the local onboards."""
import json
import struct
import numpy as np
from build_phase_locked_loops import ROOT, REF_DIR, FAMILY_SPECS, read_wav_mono
from porsche_pull import flatten, equalize, stems, RATE
from build_porsche import ID, SIZE

# Start seconds and measured firing ridge every half second. The phase tracker
# follows the fine motion between anchors. Avoid shifting through a gear change.
TAKES = {
    'f1_v6t_hybrid': (70.5, [554,559,565,570,576,581,586,592]),
    'gt3_v10': (8.7, [516,516,522,522,527,527,527,527]),
    'gt3_v6_i6_turbo': (86.8, [306,306,312,317,322,322,328,328]),
    'gt3_v8_crossplane': (108.6, [339,344,360,382,403,425,441,462]),
    'gt3_v8_flatplane': (82.0, [436,441,446,446,452,452,457,457]),
    'hypercar_v6t_ferrari': (102.4, [430,436,446,446,452,457,462,468]),
    'hypercar_v8_crossplane': (5.8, [479,506,522,538,549,559,570,576]),
    'hypercar_v8_flatplane': (75.5, [339,355,376,414,446,479,511,538]),
    'lmp_v8_gibson': (56.2, [527,532,532,538,538,538,543,543]),
}


def level(y, hz, family=None):
    f = np.fft.rfftfreq(len(y), 1/RATE)
    spec = np.fft.rfft(y)*np.clip((f-30)/40,0,1)*np.clip((9600-f)/1600,0,1)
    # Level the measured firing band separately from exhaust and road texture.
    focus = np.exp(-.5*((f-hz)/16)**2)
    body = np.fft.irfft(spec*focus,n=len(y))
    eq = 1+1.2*np.clip(f/2200,0,1)
    # Balance the measured subharmonics against the exhaust above the firing
    # band. The prototype flat-plane take has a particularly loud half-order.
    if family in ('gt3_v10','lmp_v8_gibson'):
        eq *= 1+1.55*np.clip((hz*.88-f)/100,0,1)
    if family in ('gt3_v6_i6_turbo','gt3_v8_flatplane','hypercar_v8_flatplane'):
        eq *= 1+1.6*np.clip((f-450)/300,0,1)
    if family == 'hypercar_v8_flatplane':
        eq *= 1-.75*np.exp(-.5*((f-hz*.5)/28)**2)
    texture = np.fft.irfft(spec*(1-focus)*eq,n=len(y))
    return equalize(equalize(body,.11,24)+equalize(texture,.113,24),.16,22)


def idle_windows(x, sr, target):
    # Rank disjoint low-speed windows by firing peak clarity. Pitch-shift
    # them offline to the family's nominal idle, retaining the source phase.
    n = round(.2*sr)
    frames = x[:len(x)//n*n].reshape(-1,n)
    f = np.fft.rfftfreq(n,1/sr)
    mag = abs(np.fft.rfft(frames*np.hanning(n)))
    band = np.where((f>=target*.95)&(f<=target*2.2))[0]
    peak = band[mag[:,band].argmax(axis=1)]
    scores = mag[np.arange(len(peak)),peak]/(1+np.linalg.norm(mag,axis=1))
    scores *= np.minimum(1,mag.max(axis=1)/50)
    for i in np.argsort(-scores)[:32]:
        hz = f[peak[i]]
        y = flatten(frames[i],sr,0,n/sr,[(0,hz),(n/sr,hz)],target)
        start = (len(y)-SIZE)//2
        yield level(y,target)[start:start+SIZE]


def engagement(x, sr, t, up):
    raw = x[round((t-.012)*sr):round((t+(.088 if up else .148))*sr)]
    y = np.interp(np.arange(len(raw)*RATE/sr)*sr/RATE,np.arange(len(raw)),raw)
    f = np.fft.rfftfreq(len(y),1/RATE)
    y = np.fft.irfft(np.fft.rfft(y)*np.clip((f-(650 if up else 250))/250,0,1),n=len(y))
    y[:72] *= np.linspace(0,1,72)
    y[-960:] *= np.linspace(1,0,960)
    return y*.83/max(abs(y))


FREE = ROOT/'scratch/free-engines'


def crossplane_idle(rpm):
    # Use only the parked GranTurismo before launch. Its 85 Hz exhaust
    # resonance sits at 1.5x the 56-57 Hz V8 firing order.
    x,sr = read_wav_mono(FREE/'585215.wav')
    hz = rpm*4/60
    y = flatten(x,sr,.12,7.8,[(.12,85),(7.8,85)],1.5*hz)
    return [level(y[i:i+SIZE],hz) for i in range(600,len(y)-SIZE,SIZE)]


def v12():
    # Source details and editing conditions in public/audio/credits.txt.
    # Follow the Murcielago idle through its initial fast-idle decay.
    x,sr = read_wav_mono(FREE/'murci.wav')
    guide = [(2.5,130),(3,130),(4,122),(5,119),(6,115),(7,111),(8,110)]
    y = flatten(x,sr,2.5,7.9,guide,243)
    idle = [level(y[i:i+SIZE],243) for i in range(600,len(y)-SIZE,SIZE)]
    # Use only short sections of two distinct Ferrari revs. Follow the
    # lower, better-resolved partials for phase, then recombine the upper
    # exhaust harmonics of the faster rev with the body of the slower one.
    x,sr = read_wav_mono(FREE/'f456.wav')
    a = flatten(x,sr,20.5,25.5,[(20.5+i*.5,h) for i,h in enumerate(
        [125,138,145,150,158,170,182,190,195,202,205])],200)
    b = flatten(x,sr,29,32.2,[(29+i*.5,h) for i,h in enumerate(
        [270,280,300,330,365,410,450])],400)
    n = min(len(a),len(b))
    f = np.fft.rfftfreq(n,1/RATE)
    w = np.clip((f-720)/500,0,1)
    spec = np.fft.rfft(a[:n])*(1-w)+np.fft.rfft(b[:n])*w
    body = np.exp(-.5*((f-600)/18)**2)
    # Keep the low orders present without letting them mask the firing ridge.
    rumble = (1-body)*np.clip((510-f)/60,0,1)*np.clip((f-55)/55,0,1)
    bark = (1-body)*np.clip((f-530)/70,0,1)*np.clip((7100-f)/1400,0,1)
    def band(mask, rms):
        return equalize(np.fft.irfft(spec*mask,n=n),rms,24)
    pull = equalize(band(body,.113)+band(rumble,.082)+band(bark,.08),.16,22)
    return idle,pull[1200:-1200]


def main():
    index = ROOT/'src/common/grain-banks.json'
    banks = {ID: json.loads(index.read_text())[ID]}
    report = json.loads((REF_DIR/'spectral_report.json').read_text())
    _, whine, up, down = stems()
    clicks, click_rate = read_wav_mono(FREE/'697835.wav')

    def mix_click(y, t, upshift):
        click = engagement(clicks,click_rate,t,upshift)[:len(y)]
        return .55*y+.65*click

    def save(name,nominal,idle,pull,shifts):
        assert len(pull)>=48000 and len(idle)>=12
        assert all(len(y)==SIZE and np.isfinite(y).all() for y in idle)
        assert all(np.isfinite(y).all() for y in [pull,whine,*shifts])
        dest = ROOT/'public/assets/audio/grains'/f'{name}.bin'
        with dest.open('wb') as out:
            out.write(struct.pack('<4sIII',b'GRN3',RATE,SIZE,len(idle)))
            for y in idle:
                out.write(struct.pack('<HBB',nominal,0,0))
                out.write(np.round(np.clip(y,-1,1)*32767).astype('<i2').tobytes())
            for track in [pull,whine,*shifts]:
                out.write(struct.pack('<I',len(track)))
                out.write(np.round(np.clip(track,-1,1)*32767).astype('<i2').tobytes())
        banks[name] = [nominal]*len(idle)

    for name,(start,guide) in TAKES.items():
        x,sr = read_wav_mono(REF_DIR/(name+'.wav'))
        ref = 600 if name in ('gt3_v10','f1_v6t_hybrid') else 400
        anchors = [(start+i*.5,h) for i,h in enumerate(guide)]
        pull = level(flatten(x,sr,start,anchors[-1][0],anchors,ref),ref,name)[1200:-1200]
        spec = FAMILY_SPECS[name]
        nominal = int(spec.idle_rpm)
        idle = (crossplane_idle(nominal) if name == 'gt3_v8_crossplane'
                else list(idle_windows(x,sr,nominal*spec.orders/60)))
        shifts = [up,down]
        for j,kind in enumerate(['upshift','downshift']):
            info = report[name][kind]
            if info['kind']==kind:
                shifts[j] = engagement(x,sr,info['src_time_s'],j==0)
        print(name,len(pull)/RATE,flush=True)
        assert len(pull)>=48000 and all(len(y)==SIZE for y in idle)
        if name in ('gt3_v10','gt3_v6_i6_turbo','f1_v6t_hybrid'):
            # Isolated mechanical detents, mixed with the existing recorded
            # attack. Vary the event by drivetrain rather than retuning a tone.
            times = {'gt3_v10':(2.85,17.73), 'gt3_v6_i6_turbo':(6.78,14.33),
                     'f1_v6t_hybrid':(10.52,12.52)}[name]
            shifts = [mix_click(y, t, j == 0) for j,(y,t) in enumerate(zip(shifts,times))]
        save(name,nominal,idle,pull,shifts)
    save('prototype_v12',2430,*v12(),[mix_click(up,4.74,True),mix_click(down,14.33,False)])
    index.write_text(json.dumps(banks,sort_keys=True,indent=2)+'\n')


if __name__=='__main__':
    main()
