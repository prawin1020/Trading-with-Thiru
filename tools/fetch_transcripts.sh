#!/bin/bash
# Downloads Tamil auto-captions for every upload on Kiru's two YouTube channels.
# Requires: pip install yt-dlp   (run from the repo root)
# Output: data/subs/*.json3 -> data/text/*.txt
set -u
D=data; mkdir -p $D/subs
for c in tradewithkiru Kirubakaran.Rajendran; do for t in videos streams shorts; do
  [ -s $D/list_${c}_$t.txt ] || yt-dlp --flat-playlist --print "%(id)s|%(duration)s|%(title)s" \
    "https://www.youtube.com/@$c/$t" > $D/list_${c}_$t.txt
done; done
cat $D/list_*_videos.txt $D/list_*_streams.txt $D/list_*_shorts.txt | cut -d'|' -f1 | awk '!s[$0]++' > $D/ids.txt
echo "$(wc -l < $D/ids.txt) videos"
cd $D/subs
while read id; do
  ls ${id}.*.json3 >/dev/null 2>&1 && continue
  out=$(yt-dlp --extractor-args "youtube:player_client=web_embedded" --ignore-no-formats-error --skip-download \
    --write-auto-subs --write-subs --sub-langs "ta" --sub-format json3 -o "%(id)s.%(ext)s" \
    "https://www.youtube.com/watch?v=$id" 2>&1 < /dev/null)
  if echo "$out" | grep -q 429; then echo "$id rate-limited; pausing 5 min"; sleep 300; else sleep 5; fi
done < ../ids.txt
cd ../..
python3 tools/totext.py $D/subs $D/text
