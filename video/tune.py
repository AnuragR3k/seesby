"""Makes public/tune.mp3, a soft toy-piano loop. Written from scratch, so there is no license to track. Needs ffmpeg."""
import array, math, subprocess, sys
RATE, BEAT, SECONDS = 24000, 0.3, 81
out = [0.0] * int(RATE * SECONDS)
def note(at, midi, loud, long=0.9):
    f, i0 = 440 * 2 ** ((midi - 69) / 12), int(at * RATE)
    for i in range(min(int(long * RATE), len(out) - i0)):
        t = i / RATE
        out[i0 + i] += loud * min(1, t * 250) * (math.exp(-5 * t) * math.sin(math.tau * f * t) + .3 * math.exp(-16 * t) * math.sin(math.tau * f * 4 * t))
BASS = [48, 45, 41, 43]
TUNE = [72, 0, 76, 79, 0, 76, 74, 0, 72, 0, 69, 72, 0, 76, 0, 0, 69, 0, 72, 77, 0, 76, 72, 0, 74, 0, 71, 74, 79, 0, 0, 0]
step = 0
while step * BEAT < SECONDS - 3:
    bar = step // 8 % 4
    if step % 4 == 0: note(step * BEAT, BASS[bar] + (7 if step % 8 else 0), .3, 1.1)
    n = TUNE[step % 32]
    if n and not (step // 32 % 3 == 2 and step % 2): note(step * BEAT, n, .24)
    step += 1
for m in (60, 64, 67, 72): note(SECONDS - 2.6, m, .2, 2.4)
top = max(map(abs, out))
pcm = array.array('h', (int(v / top * 15000) for v in out)).tobytes()
subprocess.run(['ffmpeg', '-y', '-v', 'error', '-f', 's16le', '-ar', str(RATE), '-ac', '1', '-i', '-', '-b:a', '64k', 'public/tune.mp3'], input=pcm, check=True)
