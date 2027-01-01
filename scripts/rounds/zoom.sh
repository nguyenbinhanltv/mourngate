#!/bin/bash
# The middle of every tile of a film, enlarged: scripts/rounds/zoom.sh <columns> <x> <y> <w> <h> <film.jpg>...
# x, y, w, h are a part of one tile, in its own pixels. Writes zoom-<name> next to each film.
cols=$1 x=$2 y=$3 w=$4 h=$5; shift 5
for f in "$@"; do
  IFS=, read -r wide high < <(ffprobe -v error -show_entries stream=width,height -of csv=p=0 "$f")
  tw=$((wide / cols)) th=$((wide / cols * 9 / 16)) rows=$((high / (wide / cols * 9 / 16)))
  n=$((cols * rows)) chain="[0]split=$n" cut="" all=""
  for ((k = 0; k < n; k++)); do
    chain+="[s$k]"
    cut+=";[s$k]crop=$w:$h:$((k % cols * tw + x)):$((k / cols * th + y)),scale=$((w * 2)):-1[c$k]"
    all+="[c$k]"
  done
  ffmpeg -v error -y -i "$f" -filter_complex "$chain$cut;${all}concat=n=$n:v=1:a=0,tile=${cols}x$rows" -frames:v 1 -q:v 3 "$(dirname "$f")/zoom-$(basename "$f")"
done
