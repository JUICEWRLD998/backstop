# Demo review (2026-12-04)

File: `demo/backstop-demo.mp4`. 1920x1080, 30 fps, H.264 + AAC, 2:03.3 (event cap 3:00). Measured with ffprobe and
ffmpeg ebur128: integrated -19.4 LUFS, peak -1.5 dBFS, range 3.2 LU. Measured, not listened to.

## Checks
- `hyperframes check`: ok, 0 errors. Layout "content_overlap" info items come from stacked labels inside cards and
  were looked at in snapshots; the text-size floor warnings were fixed (28 px minimum).
- Voice: Microsoft en-US-AvaNeural via edge-tts (free, no quota). All 11 lines transcribed by Parakeet and by a second model; the product name was misheard once ("DocStop"), fixed by voicing it as "Back stop" and re-checking.
- Captions: built from the word timings, script text shown, one group at a time, inside the title-safe area.
- Numbers on screen: 24 runs, 1.6 s median, 2.1 s p95, 72 of 72 hashes, run 24 at 2.2 s, all from `data/loops.csv`
  and `latency.ts --verify`.

## Known limits
- The live capture of a loop failed (recorder fell behind while the loop ran) and the REACT float was then too low
  for a retake. Footage is the real dashboard recorded afterwards, plus a graphic of run 24 built from its recorded
  chain data. The graphic is titled "recorded".
- No music bed: no music source was available. Sound is the narration plus short effects on cuts and number cards.
- Not uploaded anywhere: no unlisted link yet (needs the author's YouTube or Loom account).
- Tx hashes on the run 24 card are shortened.
