#!/usr/bin/env python3
"""Builds the demo video from the Playwright recordings (record.ts) + narration (scenes.json).

  tts (edge-tts, en-US)  ->  cut/retime clips with ffmpeg  ->  scene = clips + title cards + voice  ->  burn subtitles + on-screen notes (ASS)  ->  MP4 + SRT
Nothing here touches the network except edge-tts (Microsoft's online voices). Time-lapse clips are labelled on screen with their real duration.

Usage:  python scripts/demo/build-video.py [--out <work dir>] [--final <mp4>] [--doc <docs/demo-narration.md>]
Needs:  ffmpeg + ffprobe (env FFMPEG_DIR, else the author's machine path), `pip install -U edge-tts` (7.4+), and the work folder written by record.ts + cards.ts.
"""
import argparse, asyncio, hashlib, json, os, re, shutil, socket, subprocess, sys
from pathlib import Path

# Some networks have a dead IPv6 route to Microsoft's speech service ("network name no longer available"): use IPv4 only. Needs edge-tts >= 7.4 (older ones get HTTP 403).
_gai = socket.getaddrinfo
socket.getaddrinfo = lambda *x, **k: [r for r in _gai(*x, **k) if r[0] == socket.AF_INET]

ap = argparse.ArgumentParser()
ap.add_argument("--out", default="E:/Hackaton/video/work")
ap.add_argument("--final", default="E:/Hackaton/video/laci-demo.mp4")
ap.add_argument("--doc", default=None, help="write the narration document (docs/demo-narration.md) from scenes.json + the real timeline")
a = ap.parse_args()
WORK = Path(a.out); FINAL = Path(a.final)
FFDIR = os.environ.get("FFMPEG_DIR", "E:/Hackaton/Trustfall/tools/ffmpeg/ffmpeg-9.0.2-essentials_build/bin")
FFMPEG, FFPROBE = f"{FFDIR}/ffmpeg.exe", f"{FFDIR}/ffprobe.exe"
if not Path(FFMPEG).exists(): FFMPEG, FFPROBE = shutil.which("ffmpeg"), shutil.which("ffprobe")
HERE = Path(__file__).parent
cfg = json.loads((HERE / "scenes.json").read_text(encoding="utf8"))
state = json.loads((WORK / "state.json").read_text(encoding="utf8"))
MARKS = {k: json.loads((WORK / f"marks-{k}.json").read_text(encoding="utf8")) for k in ("create", "invoice", "live")}
SRC = {"create": MARKS["create"]["video"], "invoice": MARKS["invoice"]["video"], "live": MARKS["live"]["video"], "payer": MARKS["live"]["payer"]["video"]}
MK = {"create": MARKS["create"]["marks"], "invoice": MARKS["invoice"]["marks"], "live": MARKS["live"]["marks"], "payer": MARKS["live"]["payer"]["marks"]}
for d in ("audio", "clips", "scenes"): (WORK / d).mkdir(exist_ok=True)

def run(args, **kw):
    r = subprocess.run([str(x) for x in args], capture_output=True, text=True, **kw)
    if r.returncode: sys.exit(f"ffmpeg failed: {' '.join(map(str, args))[:300]}\n{r.stderr[-1500:]}")
    return r
def dur(p): return float(run([FFPROBE, "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", p]).stdout.strip())

def at(ref):
    """'live:sweep_row+1.5' (a mark, plus an offset) or 'live@53.0' (absolute seconds, read off the frames) -> (stage, seconds into that stage's video)"""
    m = re.fullmatch(r"(\w+)@([\d.]+)", ref)
    if m: return m.group(1), float(m.group(2))
    m = re.fullmatch(r"(\w+):(\w+)([+-][\d.]+)?", ref)
    if not m: sys.exit(f"bad time reference {ref}")
    st, name, off = m.groups()
    if name not in MK[st]: sys.exit(f"mark {st}:{name} missing")
    return st, MK[st][name] + float(off or 0)

# ---------- 1. narration (edge-tts) ----------
async def tts(text, mp3, voice, rate):
    import edge_tts
    com = edge_tts.Communicate(text, voice, rate=rate); sents = []
    with open(mp3, "wb") as f:
        async for ev in com.stream():
            if ev["type"] == "audio": f.write(ev["data"])
            elif ev["type"] == "SentenceBoundary": sents.append({"t": ev["offset"] / 1e7, "d": ev["duration"] / 1e7, "text": ev["text"]})
    return sents

def narrate(sc):
    key = hashlib.sha1(f'{cfg["voice"]}|{cfg["rate"]}|{sc["narration"]}'.encode()).hexdigest()[:12]
    meta = WORK / "audio" / f'{sc["id"]}.json'
    if meta.exists() and json.loads(meta.read_text())["key"] == key: return json.loads(meta.read_text())
    mp3 = WORK / "audio" / f'{sc["id"]}.mp3'
    sents = asyncio.run(tts(sc["narration"], mp3, cfg["voice"], cfg["rate"]))
    m = {"key": key, "mp3": str(mp3), "len": dur(mp3), "sents": sents}; meta.write_text(json.dumps(m)); return m

# ---------- 2. clips ----------
def render_clip(sc, i, c):
    out = WORK / "clips" / f'{sc["id"]}-{i}.mp4'
    enc = ["-an", "-c:v", "libx264", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p", "-r", "25"]
    if "card" in c:
        run([FFMPEG, "-y", "-loop", "1", "-framerate", "25", "-t", c["dur"], "-i", WORK / "cards" / f'{c["card"]}.png', "-vf", "scale=1280:720,format=yuv420p", *enc, out])
        return out, c["dur"], 1.0, None
    st, s = at(c["from"]); st2, e = at(c["to"]); assert st == st2, "a clip stays in one recording"
    s = max(0.0, s); speed = c.get("speed", 1.0); src_dur = e - s
    if sc.get("phone"):
        fc = f"[0:v]setpts=(PTS-STARTPTS)/{speed},fps=25,pad=383:675:4:4:color=white[p];color=c=0x1c2447:s=1280x720:r=25[bg];[bg][p]overlay=(W-w)/2:(H-h)/2:shortest=1,format=yuv420p[v]"
        run([FFMPEG, "-y", "-ss", f"{s:.3f}", "-t", f"{src_dur:.3f}", "-i", SRC[st], "-filter_complex", fc, "-map", "[v]", *enc, out])
    else:
        run([FFMPEG, "-y", "-ss", f"{s:.3f}", "-t", f"{src_dur:.3f}", "-i", SRC[st], "-vf", f"setpts=(PTS-STARTPTS)/{speed},fps=25,scale=1280:720:flags=lanczos,format=yuv420p", *enc, out])
    label = None
    if speed > 1.15:
        real = int(round(src_dur)); word = "TIME-LAPSE" if speed >= 2.5 else "SPED UP"
        label = f"{word} ×{speed:g} · real time {real // 60}:{real % 60:02d}"
    return out, dur(out), speed, label

# ---------- 3. scenes ----------
ASS_HEAD = """[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Sub,Segoe UI Semibold,29,&H00FFFFFF,&H000000FF,&H38101A3B,&H38101A3B,0,0,0,0,100,100,0,0,3,7,0,2,90,90,44,1
Style: Disc,Segoe UI,16,&H00F0F0F0,&H000000FF,&HC0000000,&HC0000000,0,0,0,0,100,100,0,0,3,3,0,1,14,14,10,1
Style: Lab,Segoe UI Semibold,21,&H0000F0FF,&H000000FF,&HC0000000,&HC0000000,0,0,0,0,100,100,0,0,3,5,0,8,16,16,6,1
Style: Over,Segoe UI Semibold,26,&H00FFFFFF,&H000000FF,&H48101A3B,&H48101A3B,0,0,0,0,100,100,0,0,3,7,0,2,20,20,20,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
def ts(t, ass=True):
    t = max(0.0, t); h = int(t // 3600); m = int(t % 3600 // 60); s = t % 60
    return f"{h}:{m:02d}:{s:05.2f}" if ass else f"{h:02d}:{m:02d}:{int(s):02d},{int(round((s % 1) * 1000)):03d}"
def esc(t): return t.replace("{", "(").replace("}", ")")
def tmpl(t):
    return (t.replace("{sweep_short}", next(x["hash"] for x in state["tx"] if "sweep" in x["label"])[:8] + "…" + next(x["hash"] for x in state["tx"] if "sweep" in x["label"])[-6:])
             .replace("{treasury_short}", state["treasuryId"][:8] + "…" + state["treasuryId"][-8:]))

events, cues, timeline = [], [], []
t0 = 0.0; scene_files = []
for sc in cfg["scenes"]:
    nar = narrate(sc); clips = []; pos = 0.0
    for i, c in enumerate(sc["clips"]):
        f, d, speed, label = render_clip(sc, i, c); clips.append(f)
        if label: events.append((t0 + pos, t0 + pos + d, "Lab", label))
        pos += d
    vlen = pos; delay = 0.7 if sc["id"].startswith("s1") else 0.4
    sdur = max(vlen, delay + nar["len"] + 0.6)
    lst = WORK / "scenes" / f'{sc["id"]}.txt'; lst.write_text("".join(f"file '{Path(f).as_posix()}'\n" for f in clips))
    vid = WORK / "scenes" / f'{sc["id"]}-v.mp4'; run([FFMPEG, "-y", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", vid])
    out = WORK / "scenes" / f'{sc["id"]}.mp4'
    pad = max(0.0, sdur - vlen)
    run([FFMPEG, "-y", "-i", vid, "-i", nar["mp3"], "-filter_complex",
         f"[0:v]tpad=stop_mode=clone:stop_duration={pad:.3f}[v];[1:a]aformat=sample_rates=48000:channel_layouts=stereo,adelay={int(delay*1000)}|{int(delay*1000)},apad[a]",
         "-map", "[v]", "-map", "[a]", "-t", f"{sdur:.3f}", "-c:v", "libx264", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p", "-r", "25", "-c:a", "aac", "-b:a", "160k", out])
    scene_files.append(out)
    for k, s in enumerate(nar["sents"]):
        st = t0 + delay + s["t"]; en = t0 + delay + (nar["sents"][k + 1]["t"] if k + 1 < len(nar["sents"]) else s["t"] + s["d"] + 0.3)
        cues.append((st, min(en, t0 + sdur), s["text"]))
    for o in sc.get("overlays", []):
        s0 = t0 + o.get("start", 0.0); s1 = t0 + o.get("end", sdur)
        al = o.get("align", 2)
        events.append((s0, s1, "Over", f"{{\\an{al}\\pos({o['x']},{o['y']})\\fs{o.get('size', 26)}}}{esc(tmpl(o['text']))}".replace("\\\\N", "\\N")))
    timeline.append((sc, t0, t0 + sdur, nar))
    print(f'{sc["id"]}: video {vlen:5.1f}s  voice {nar["len"]:5.1f}s  scene {sdur:5.1f}s  starts {t0:6.1f}s')
    t0 += sdur
total = t0
print(f"TOTAL {total:.1f}s ({int(total // 60)}:{int(total % 60):02d})")

# ---------- 4. subtitles + notes ----------
ass = ASS_HEAD
ass += f"Dialogue: 0,{ts(0)},{ts(total)},Disc,,0,0,0,,{esc(cfg['disclaimer'])}\n"
for s0, s1, style, txt in events:
    ass += f"Dialogue: 2,{ts(s0)},{ts(s1)},{style},,0,0,0,," + (txt if txt.startswith("{") else esc(txt)) + "\n"
for s0, s1, txt in cues:
    ass += f"Dialogue: 1,{ts(s0)},{ts(s1)},Sub,,0,0,0,,{esc(txt)}\n"
(WORK / "subs.ass").write_text(ass, encoding="utf8")
srt = "".join(f"{n}\n{ts(s0, False)} --> {ts(s1, False)}\n{txt}\n\n" for n, (s0, s1, txt) in enumerate(cues, 1))
(WORK / "laci-demo.srt").write_text(srt, encoding="utf8")

# ---------- 5. final ----------
(WORK / "scenes" / "all.txt").write_text("".join(f"file '{Path(f).as_posix()}'\n" for f in scene_files))
run([FFMPEG, "-y", "-f", "concat", "-safe", "0", "-i", WORK / "scenes" / "all.txt", "-c", "copy", WORK / "scenes" / "all.mp4"])
FINAL.parent.mkdir(parents=True, exist_ok=True)
run([FFMPEG, "-y", "-i", WORK / "scenes" / "all.mp4", "-vf", "ass=subs.ass", "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p",
     "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", FINAL], cwd=WORK)
shutil.copy(WORK / "laci-demo.srt", FINAL.with_suffix(".srt"))
print(f"OK {FINAL}  {dur(FINAL):.1f}s")

# ---------- 6. narration document ----------
if a.doc:
    L = ["# Demo video: narration and on-screen text", "",
         "Generated by `scripts/demo/build-video.py` from `scripts/demo/scenes.json` and the real timeline of the last build. Edit `scenes.json`, not this file.", "",
         f"Voice: Microsoft Edge online TTS, `{cfg['voice']}` (rate {cfg['rate']}). English subtitles are burned in; the same text is in `laci-demo.srt`.", "",
         f"Always on screen (bottom left): *{cfg['disclaimer']}*", "",
         "| Scene | Time | Narration |", "|---|---|---|"]
    for sc, s0, s1, nar in timeline:
        L.append(f"| `{sc['id']}` | {int(s0 // 60)}:{int(s0 % 60):02d}–{int(s1 // 60)}:{int(s1 % 60):02d} | {sc['narration']} |")
    L += ["", f"Total length: {int(total // 60)}:{int(total % 60):02d}. Clips marked `SPED UP` or `TIME-LAPSE` carry that label and their real duration on screen; nothing is slowed down or faked."]
    Path(a.doc).write_text("\n".join(L) + "\n", encoding="utf8")
    print("OK wrote", a.doc)
