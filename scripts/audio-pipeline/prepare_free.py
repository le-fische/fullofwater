"""Verify and convert the four Freesound source excerpts used by build_roster.

Run with --download to fetch missing HQ files. See public/audio/credits.txt
for authors, source pages and use conditions. Keep raw files outside public.
"""
import hashlib
from pathlib import Path
import subprocess
import sys

DEST = Path(__file__).resolve().parents[2]/'scratch/free-engines'
SOURCES = {
    'murci': ('112/112075_682033', '3704b0a9fb95b455c3438f4af60958a93e6b637cbdd4147597144dd1c4fdf640'),
    'f456': ('18/18771_77697', 'b6714660f749debb9f0183588d1fa9df5f2425cdfcab9595ced73a64bbab2b11'),
    '697835': ('697/697835_13610925', 'b687c0170e6c7ccffdc2401884a336394ff9ffc375d104cd15af1f41faf9f9ac'),
    '585215': ('585/585215_1252192', '75ab505240f8449f348310c33d208f2077949ab87589059841034edc280d3d3e'),
}


def prepare():
    DEST.mkdir(parents=True, exist_ok=True)
    for name,(key,digest) in SOURCES.items():
        source = DEST/(name+'.mp3')
        if not source.exists() and '--download' in sys.argv:
            url = 'https://cdn.freesound.org/previews/'+key+'-hq.mp3'
            data = subprocess.check_output(['curl','-fsS','--max-time','60',url])
            if hashlib.sha256(data).hexdigest() != digest:
                raise ValueError('Unexpected recording at '+url)
            source.write_bytes(data)
        if hashlib.sha256(source.read_bytes()).hexdigest() != digest:
            raise ValueError('Recording changed, review source and timing for '+name)
        subprocess.run(['ffmpeg','-v','error','-y','-i',str(source),'-ar','24000',
                        '-ac','1',str(DEST/(name+'.wav'))],check=True)


if __name__ == '__main__':
    prepare()
