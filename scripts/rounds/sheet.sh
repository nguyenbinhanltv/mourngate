#!/bin/bash
# One sheet of several pictures: scripts/rounds/sheet.sh <out.jpg> <columns> <width of each> <pictures...>
out=$1 cols=$2 wide=$3; shift 3
args=() chain="" stack="" n=0
for f in "$@"; do
  args+=(-i "$f")
  label=$(basename "$f" .jpg)
  chain+="[$n]scale=$wide:-2,setsar=1[v$n];"
  stack+="[v$n]"
  echo "$((n / cols + 1)).$((n % cols + 1)) $label"
  n=$((n + 1))
done
ffmpeg -v error -y "${args[@]}" -filter_complex "$chain${stack}concat=n=$n:v=1:a=0,tile=${cols}x$(((n + cols - 1) / cols))" -frames:v 1 -q:v 3 "$out"
