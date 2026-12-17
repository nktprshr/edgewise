#!/bin/bash
# Turns a screen recording of Edgewise's Demo mode into a YouTube-ready MP4 with background music.
#
#   ./make-video.sh <recording.mov|.webm> <music.mp3> [start-seconds] [end-seconds]
#
# - CROP_TOP=<px> env var trims the browser toolbar from the top of a window recording
# - start/end trim the recording (e.g. skip the first 3 s where you clicked "Start demo")
# - output: 1920×1080, 30 fps, H.264 + AAC, with a fade in/out on both picture and music
# - the music loops if it is shorter than the video, and fades out at the end
set -euo pipefail

in="${1:?usage: make-video.sh recording.mov music.mp3 [start] [end]}"
music="${2:?usage: make-video.sh recording.mov music.mp3 [start] [end]}"
start="${3:-0}"
command -v ffmpeg >/dev/null || { echo "ffmpeg is not installed. Install it with: brew install ffmpeg"; exit 1; }

total=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$in")
# Chrome's MediaRecorder webm files carry no duration: read it from the last frame instead.
if [[ -z "$total" || "$total" == "N/A" ]]; then
  total=$(ffprobe -v error -select_streams v -show_entries packet=pts_time -of csv=p=0 "$in" | sort -n | tail -1)
fi
# CROP_TOP=112 ./make-video.sh … trims the browser tab/address bar off the top of a window recording.
crop=""
[[ -n "${CROP_TOP:-}" ]] && crop="crop=iw:ih-${CROP_TOP}:0:${CROP_TOP},"
end="${4:-$total}"
dur=$(echo "$end - $start" | bc -l)
fade_out=$(echo "$dur - 2" | bc -l)
out="${in%.*}-youtube.mp4"

ffmpeg -y -hide_banner -loglevel warning -stats \
  -ss "$start" -t "$dur" -i "$in" \
  -stream_loop -1 -i "$music" \
  -filter_complex "\
[0:v]${crop}scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x0f1116,fps=30,\
fade=t=in:st=0:d=0.8,fade=t=out:st=${fade_out}:d=2,format=yuv420p[v];\
[1:a]afade=t=in:st=0:d=1.5,afade=t=out:st=${fade_out}:d=2,volume=0.85[a]" \
  -map "[v]" -map "[a]" -t "$dur" \
  -c:v libx264 -preset slow -crf 18 -c:a aac -b:a 192k -movflags +faststart \
  "$out"

echo "Done: $out"
