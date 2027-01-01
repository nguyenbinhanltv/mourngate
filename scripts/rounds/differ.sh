#!/bin/bash
# Mean difference of brightness between pictures of the same name in two folders: scripts/rounds/differ.sh <a> <b>
for f in "$2"/*.jpg; do
  n=$(basename "$f"); [ -f "$1/$n" ] || continue
  echo "$n $(ffmpeg -v error -i "$1/$n" -i "$f" -filter_complex 'blend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-' -f null - 2>/dev/null | grep -o 'YAVG=.*')"
done
