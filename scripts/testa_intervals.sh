#!/bin/bash
# Testar att din intervals.icu API-nyckel fungerar och att Garmin-datan går att hämta.
# Kör i Terminal:  bash scripts/testa_intervals.sh
# Nyckeln skrivs inte ut och sparas inte någonstans.

read -rsp "Klistra in din intervals.icu API-nyckel (syns inte) och tryck Enter: " KEY
echo
KEY=$(printf '%s' "$KEY" | tr -d '[:space:]"'"'")   # ta bort mellanslag och citattecken
if [ -z "$KEY" ]; then
  echo "Ingen nyckel kom med. Kör testet igen och klistra in med Cmd+V innan du trycker Enter."
  exit 1
fi
echo "Nyckeln är ${#KEY} tecken lång."
export LC_ALL=en_US.UTF-8
API="https://intervals.icu/api/v1"
UA="Mozilla/5.0 (compatible; personal-running-page/1.0)"
TMP=$(mktemp -d)
OLDEST=$(date -v-60d +%Y-%m-%d)
TODAY=$(date +%Y-%m-%d)

get() { curl -s -A "$UA" -u "API_KEY:$KEY" -o "$TMP/$1" -w "%{http_code}" "$2"; }

echo "1/4 Aktiviteter senaste 60 dagarna..."
CODE=$(get acts.json "$API/athlete/0/activities?oldest=$OLDEST&newest=$TODAY")
echo "    HTTP $CODE"
if [ "$CODE" = "401" ] || [ "$CODE" = "403" ]; then
  echo
  echo "intervals.icu godkände inte nyckeln. Prova så här:"
  echo "  1. Gå till intervals.icu → Settings → Developer Settings."
  echo "  2. Kopiera nyckeln igen med kopieringsknappen bredvid den (inte Athlete ID)."
  echo "  3. Kör testet igen. Klistra in med Cmd+V och tryck sedan Enter."
  echo "Får du samma fel igen kan du skapa en ny nyckel där och testa med den."
  rm -rf "$TMP"; exit 1
fi
FIRST_RUN=$(/usr/bin/ruby -rjson -e '
  a = JSON.parse(File.read(ARGV[0])) rescue (STDERR.puts "    Kunde inte läsa svaret"; exit)
  stubs = a.count { |x| x["start_date_local"].nil? }
  runs = a.select { |x| %w[Run TrailRun VirtualRun].include?(x["type"]) }
  STDERR.puts "    #{a.size} aktiviteter, #{runs.size} löppass, #{stubs} tomma (blockerade)"
  STDERR.puts "    Källor: " + a.group_by { |x| x["source"] || "okänd" }.map { |k, v| "#{k}: #{v.size}" }.join(", ")
  r = runs.first
  if r
    keys = %w[id name start_date_local type distance moving_time total_elevation_gain average_heartrate max_heartrate average_cadence icu_training_load source]
    STDERR.puts "    Senaste löppasset: " + keys.map { |k| "#{k}=#{r[k].inspect}" }.join(", ")
    print r["id"]
  end
' "$TMP/acts.json")
echo

echo "2/4 Karta för senaste löppasset..."
if [ -n "$FIRST_RUN" ]; then
  CODE=$(get map.json "$API/activity/$FIRST_RUN/map")
  echo "    HTTP $CODE"
  /usr/bin/ruby -rjson -e '
    m = JSON.parse(File.read(ARGV[0])) rescue (puts "    Kunde inte läsa svaret"; exit)
    puts "    Fält: #{m.is_a?(Hash) ? m.keys.join(", ") : m.class}"
    pts = m.is_a?(Hash) ? m["latlngs"] : nil
    puts "    Antal GPS-punkter: #{pts ? pts.size : "inga"}"
  ' "$TMP/map.json"
fi
echo

echo "3/4 Personbästa (tempokurva)..."
CODE=$(get pace.json "$API/athlete/0/activity-pace-curves?oldest=2000-01-01&newest=$TODAY&type=Run&distances=1000,5000,10000,21097.5,42195")
echo "    HTTP $CODE"
/usr/bin/ruby -rjson -e '
  s = File.read(ARGV[0]); puts "    Början av svaret: #{s[0, 500]}"
' "$TMP/pace.json"
echo

echo "4/4 Hälsodata senaste 7 dagarna..."
CODE=$(get well.json "$API/athlete/0/wellness?oldest=$(date -v-7d +%Y-%m-%d)&newest=$TODAY")
echo "    HTTP $CODE"
/usr/bin/ruby -rjson -e '
  w = JSON.parse(File.read(ARGV[0])) rescue (puts "    Kunde inte läsa svaret"; exit)
  last = w.reverse.find { |x| x["restingHR"] || x["hrv"] || x["sleepSecs"] }
  if last
    puts "    Senaste dagen med data: " + %w[id restingHR hrv sleepSecs sleepScore vo2max ctl atl readiness].map { |k| "#{k}=#{last[k].inspect}" }.join(", ")
  else
    puts "    Ingen hälsodata hittades (#{w.size} dagar i svaret)"
  end
' "$TMP/well.json"

rm -rf "$TMP"
echo
echo "Klart. Kopiera allt ovanför och skicka till Claude, eller säg bara att du kört testet."
