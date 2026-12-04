# encoding: utf-8
#
# Importerar äldre löppass från en CSV-export från Garmin Connect till data/history.json.
# Hämtningen från intervals.icu använder sedan de pass som är äldre än intervals.icu-historiken.
#
# Kör i Terminal (Ruby finns redan på Macen):
#   ruby scripts/importera_csv.rb ~/Downloads/Activities.csv
#
# Exportera från Garmin Connect på webben: Aktiviteter → Alla aktiviteter → rulla ner
# tills alla pass har laddats → "Exportera CSV". Bara inlästa rader kommer med i filen.

require "csv"
require "json"

RUN_TYPES = ["Löpning", "Löpband", "Terränglöpning", "Banlöpning", "Virtuell löpning", "Inomhuslöpning",
             "Running", "Treadmill Running", "Trail Running", "Track Running", "Virtual Run", "Indoor Running"].freeze
TRAIL = ["Terränglöpning", "Trail Running"].freeze

# Kolumnnamn i svensk och engelsk export
COLS = {
  type:     ["Aktivitetstyp", "Activity Type"],
  date:     ["Datum", "Date"],
  name:     ["Namn", "Title"],
  distance: ["Distans", "Distance"],
  time:     ["Tid", "Time"],
  moving:   ["Färdtid", "Moving Time"],
  elapsed:  ["Total tid", "Elapsed Time"],
  avg_hr:   ["Medelpuls", "Avg HR"],
  max_hr:   ["Maxpuls", "Max HR"],
  cadence:  ["Medellöpkadens", "Avg Run Cadence"],
  ascent:   ["Total stigning", "Total Ascent"],
}.freeze

def col(row, key)
  name = COLS[key].find { |c| row.headers.include?(c) }
  name && row[name]
end

def num(value)
  return nil if value.nil?
  s = value.to_s.delete("',").strip
  return nil if s.empty? || s == "--"
  Float(s) rescue nil
end

def seconds(value)
  return nil if value.nil? || value.strip.empty? || value.strip == "--"
  parts = value.strip.split(":").map(&:to_f)
  parts.reduce(0) { |acc, p| acc * 60 + p }.round
end

path = ARGV[0] or abort "Ange CSV-filen, t.ex.: ruby scripts/importera_csv.rb ~/Downloads/Activities.csv"
out_file = File.expand_path("../data/history.json", __dir__)

rows = CSV.read(File.expand_path(path), headers: true, encoding: "bom|utf-8")
abort "Hittar ingen kolumn för aktivitetstyp. Är det en CSV-export från Garmin Connect?" unless COLS[:type].any? { |c| rows.headers.include?(c) }

runs = rows.select { |r| RUN_TYPES.include?(col(r, :type).to_s.strip) }.map do |r|
  date = col(r, :date).to_s.strip.sub(" ", "T")
  km = num(col(r, :distance)) || 0
  moving = seconds(col(r, :moving)) || seconds(col(r, :time)) || 0
  {
    "id" => "csv-" + date.delete("-:T"),
    "name" => col(r, :name).to_s.strip.empty? ? "Löppass" : col(r, :name).strip,
    "date" => date,
    "type" => TRAIL.include?(col(r, :type).strip) ? "TrailRun" : "Run",
    "distance_m" => (km * 1000).round,
    "moving_s" => moving,
    "elapsed_s" => seconds(col(r, :elapsed)) || seconds(col(r, :time)) || moving,
    "elev_m" => (num(col(r, :ascent)) || 0).round,
    "avg_hr" => num(col(r, :avg_hr))&.round,
    "max_hr" => num(col(r, :max_hr))&.round,
    "cadence_spm" => num(col(r, :cadence))&.round,
    "route" => nil,
    "source" => "csv",
  }
end

# Slå ihop med tidigare import, så att flera exporter kan läggas till efter varandra
existing = File.exist?(out_file) ? JSON.parse(File.read(out_file, encoding: "utf-8")) : []
merged = (existing + runs).each_with_object({}) { |run, h| h[run["id"]] = run }.values
merged.sort_by! { |run| run["date"] }.reverse!

File.write(out_file, JSON.generate(merged), encoding: "utf-8")
skipped = rows.size - runs.size
puts "Läste #{rows.size} aktiviteter: #{runs.size} löppass, #{skipped} andra (hoppades över)."
puts "Totalt #{merged.size} pass i data/history.json, från #{merged.last["date"][0, 10]} till #{merged.first["date"][0, 10]}." unless merged.empty?
